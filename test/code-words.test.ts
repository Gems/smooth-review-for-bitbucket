// Words in changed code lines (spec R47, D61, D62): the changed lines of one
// change region keep their line marks, and only the changed words inside them get marks.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { diffMarkdown } from "../src/markdown/blocks";
import {
  DEL_CLASS,
  DEL_LINE_CLASS,
  FILLER_LINE_CLASS,
  INS_CLASS,
  INS_LINE_CLASS,
  LINE_WORDS_CLASS,
  markCodeLines,
  markCodeSides,
  MAX_ATOMS,
} from "../src/markdown/words";
import { applyLayout, buildRichView } from "../src/ui/side-by-side";
import { buildView, type ViewInput } from "../src/ui/views";
import { FILE, texts } from "./helpers";

const FENCE = "```";
const IGNORE = { ignoreWhitespace: true };
const STYLES = readFileSync(join(process.cwd(), "src/ui/styles.css"), "utf8");

const REFLOW_OLD = `types:
  ClientAttrs:
    { clientGroup: string, personType: string, riskRating: string, pep: boolean, ownAccount: boolean,
      registerPeerGroup: string, clientPeerGroup: string, enhancedMonitoring: boolean }
  TmContext: { tx: transaction, attrs: ClientAttrs }`;
const REFLOW_NEW = `types:
  ClientAttrs:
    { clientGroup: string, personType: string, riskRating: string, monitoringType: string, pep: boolean,
      investorRegType: string, ownAccount: boolean, registerPeerGroup: string, clientPeerGroup: string,
      enhancedMonitoring: boolean }
  TmContext: { tx: transaction, attrs: ClientAttrs }`;

const COLUMN_OLD = `steps:
  - let: ctx      = { tx: tx, attrs: map(event, ClientAttrs) }      # facts at trade time, kept in the snapshot
  - let: attrs    = { 'clientGroup': dictionary(ctx.attrs.clientGroup, 'client-aml-types'),   # for the finding
                      'personType': dictionary(ctx.attrs.personType, 'person-types'),         # card, with the
                      'riskRating': dictionary(ctx.attrs.riskRating, 'risk-ratings'),         # CMES labels
                      'pep': ctx.attrs.pep, 'ownAccount': ctx.attrs.ownAccount }
  - let: levels   = tm-levels(ctx: ctx)                             # every scope goes into the snapshot`;
const COLUMN_NEW = `steps:
  - let: ctx      = { tx: tx, attrs: map(event, ClientAttrs) }      # facts at trade time, kept in the snapshot
  - let: attrs    = { 'clientId': tx.clientId,                                                # for the finding
                      'amlType': dictionary(ctx.attrs.clientGroup, 'client-aml-types'),       # card, with the
                      'personType': dictionary(ctx.attrs.personType, 'person-types'),         # CMES labels
                      'riskRating': dictionary(ctx.attrs.riskRating, 'risk-ratings'),
                      'monitoringType': dictionary(ctx.attrs.monitoringType, 'monitoring-types'),
                      'investorRegType': dictionary(ctx.attrs.investorRegType, 'client-reg-types'),
                      'ownAccount': ctx.attrs.ownAccount ? 'Y' : 'N',
                      'registerPeerGroup': ctx.attrs.registerPeerGroup,
                      'clientPeerGroup': ctx.attrs.clientPeerGroup }
  - let: levels   = tm-levels(ctx: ctx)                             # every scope goes into the snapshot`;

const VALUES_OLD = "retry:\n  attempts: 3\n  backoff: linear\ntimeout: 30s";
const VALUES_NEW = "retry:\n  attempts: 5\n  backoff: exponential\n  jitter: true\ntimeout: 30s";

const lines = (text: string) => text.split("\n");
const words = (node: ParentNode) => node.querySelectorAll(`.${INS_CLASS}, .${DEL_CLASS}`).length;
/** Lines as "-text", "+text", "~" (filler), or "text"; "*" after the sign marks a line with word marks. */
const shape = (node: ParentNode) =>
  Array.from(node.querySelectorAll(".brx-line"), (l) => {
    if (l.classList.contains(FILLER_LINE_CLASS)) return "~";
    const sign = l.classList.contains(DEL_LINE_CLASS) ? "-" : l.classList.contains(INS_LINE_CLASS) ? "+" : "";
    return `${sign}${l.classList.contains(LINE_WORDS_CLASS) ? "*" : ""}${l.textContent}`;
  });

describe("words in changed code lines (R47, D61)", () => {
  it("R47: marks only the new fields when the lines of a region are wrapped again", () => {
    const r = markCodeLines(REFLOW_OLD, REFLOW_NEW, "yaml");
    expect(texts(r.unified, `.${INS_CLASS}`)).toEqual(["monitoringType: string,", "investorRegType: string,"]);
    expect(texts(r.unified, `.${DEL_CLASS}`)).toEqual([]);
    const old = Array.from(r.unified.querySelectorAll(`.${DEL_LINE_CLASS}`));
    expect(old).toHaveLength(2);
    for (const line of old) expect(line.classList.contains(LINE_WORDS_CLASS)).toBe(true);
    expect(r.unified.querySelectorAll(`.${INS_LINE_CLASS}`)).toHaveLength(3);
    expect(r.changed).toBe(true);
  });

  it("R47: marks changed values and all text of an added line (D61)", () => {
    const r = markCodeLines(VALUES_OLD, VALUES_NEW, undefined);
    expect(texts(r.unified, `.${DEL_CLASS}`)).toEqual(["3", "linear"]);
    expect(texts(r.unified, `.${INS_CLASS}`)).toEqual(["5", "exponential", "jitter: true"]);
    expect(shape(r.unified)).toEqual([
      "retry:",
      "-*  attempts: 3",
      "-*  backoff: linear",
      "+*  attempts: 5",
      "+*  backoff: exponential",
      "+*  jitter: true",
      "timeout: 30s",
    ]);
  });

  it("D62: a line added above a column of comments marks only the new and changed entries", () => {
    const r = markCodeLines(COLUMN_OLD, COLUMN_NEW, "yaml");
    expect(texts(r.unified, `.${DEL_CLASS}`)).toEqual(["clientGroup':", "'pep': ctx.attrs.pep, 'ownAccount': ctx.attrs.ownAccount"]);
    expect(texts(r.unified, `.${INS_CLASS}`)).toEqual([
      "clientId': tx.clientId,",
      "'amlType':",
      "'monitoringType': dictionary(ctx.attrs.monitoringType, 'monitoring-types'),",
      "'investorRegType': dictionary(ctx.attrs.investorRegType, 'client-reg-types'),",
      "'ownAccount': ctx.attrs.ownAccount ? 'Y' : 'N',",
      "'registerPeerGroup': ctx.attrs.registerPeerGroup,",
      "'clientPeerGroup': ctx.attrs.clientPeerGroup",
    ]);
    const sides = markCodeSides(COLUMN_OLD, COLUMN_NEW, "yaml");
    expect(texts(sides.old, `.${DEL_CLASS}`)).toEqual(texts(r.unified, `.${DEL_CLASS}`));
    expect(texts(sides.new, `.${INS_CLASS}`)).toEqual(texts(r.unified, `.${INS_CLASS}`));
  });

  it("D62: a value realigned with fewer spaces after its key gets no word marks", () => {
    const r = markCodeLines("name:  build\nrun:   make", "name: build\nrun: make", "yaml");
    expect(words(r.unified)).toBe(0);
    expect(shape(r.unified)).toEqual(["-*name:  build", "-*run:   make", "+*name: build", "+*run: make"]);
  });

  it("D61: a region under the similarity threshold gets line marks only", () => {
    const r = markCodeLines("a\nalpha beta gamma\nz", "a\ndelta epsilon zeta\nz", undefined);
    expect(words(r.unified)).toBe(0);
    expect(shape(r.unified)).toEqual(["a", "-alpha beta gamma", "+delta epsilon zeta", "z"]);
  });

  it("D61: a region over the atom limit gets line marks only", () => {
    const long = Array.from({ length: Math.ceil(MAX_ATOMS / 2) + 1 }, (_, k) => `w${k}`);
    const changed = [...long];
    changed[3] = "other";
    const r = markCodeLines(long.join(" "), changed.join(" "), undefined);
    expect(words(r.unified)).toBe(0);
    expect(shape(r.unified).map((l) => l.slice(0, 3))).toEqual(["-w0", "+w0"]);
  });

  it("R47: a line that changed only in whitespace keeps its line marks and gets no word marks", () => {
    const r = markCodeLines("if (a) {\n  run();\n}", "if (a) {\n    run();\n}", "js");
    expect(words(r.unified)).toBe(0);
    expect(shape(r.unified)).toEqual(["if (a) {", "-*  run();", "+*    run();", "}"]);
  });

  it("R47: marks the words of a changed line while whitespace changes are hidden (D52)", () => {
    const r = markCodeLines("if (a) {\n  run();\n  stop(now);\n}", "if (a) {\n    run();\n    stop(later);\n}", "js", document, IGNORE);
    expect(texts(r.unified, `.${DEL_CLASS}`)).toEqual(["now"]);
    expect(texts(r.unified, `.${INS_CLASS}`)).toEqual(["later"]);
    expect(shape(r.unified)).toEqual(["if (a) {", "    run();", "-*  stop(now);", "+*    stop(later);", "}"]);
  });

  it("R47: marks removed words on the left and added words on the right, with filler lines (R31)", () => {
    const r = markCodeSides(VALUES_OLD, VALUES_NEW, undefined);
    expect(texts(r.old, `.${DEL_CLASS}`)).toEqual(["3", "linear"]);
    expect(texts(r.old, `.${INS_CLASS}`)).toEqual([]);
    expect(texts(r.new, `.${DEL_CLASS}`)).toEqual([]);
    expect(shape(r.old)).toEqual(["retry:", "-*  attempts: 3", "-*  backoff: linear", "~", "timeout: 30s"]);
    expect(texts(r.new, `.${INS_CLASS}`)).toEqual(["5", "exponential", "jitter: true"]);
    expect(shape(r.new)).toEqual(["retry:", "+*  attempts: 5", "+*  backoff: exponential", "+*  jitter: true", "timeout: 30s"]);
  });

  it("R47: marks the words of a changed front matter block in both layouts", () => {
    const old = "---\ntitle: Old guide\ntags: [a]\n---\n\nText.\n";
    const neu = "---\ntitle: New guide\ntags: [a]\n---\n\nText.\n";
    const input: ViewInput = { ops: diffMarkdown(old, neu), oldFile: FILE, newFile: FILE, banners: [] };
    const view = buildRichView(input);
    expect(texts(view, `pre.brx-front-matter .${DEL_CLASS}`)).toEqual(["Old"]);
    expect(texts(view, `pre.brx-front-matter .${INS_CLASS}`)).toEqual(["New"]);
    applyLayout(view, "split");
    expect(texts(view, `.brx-sbs-old pre.brx-front-matter .${DEL_CLASS}`)).toEqual(["Old"]);
    expect(texts(view, `.brx-sbs-new pre.brx-front-matter .${INS_CLASS}`)).toEqual(["New"]);
  });

  it("I8: the word marks keep the text of each line", () => {
    const cases: Array<[string, string]> = [
      [REFLOW_OLD, REFLOW_NEW],
      [VALUES_OLD, VALUES_NEW],
      [COLUMN_OLD, COLUMN_NEW],
      ["x = f(a,  b)\n\ny = 2", "x = f(a, c)\n\n\ny = 3 // new"],
      ["  - name: build\n    run: make", "  - name: test\n    run: make check\n  - name: build"],
    ];
    for (const [before, after] of cases) {
      const r = markCodeLines(before, after, undefined);
      const removed = texts(r.unified, `.${DEL_LINE_CLASS}`);
      const added = texts(r.unified, `.${INS_LINE_CLASS}`);
      for (const line of removed) expect(lines(before)).toContain(line);
      for (const line of added) expect(lines(after)).toContain(line);
      const sides = markCodeSides(before, after, undefined);
      expect(texts(sides.old, ".brx-line:not(.brx-filler-line)")).toEqual(lines(before));
      expect(texts(sides.new, ".brx-line:not(.brx-filler-line)")).toEqual(lines(after));
    }
  });

  it("R47: the words have the stronger mark, and only removed words have a line-through in one column", () => {
    const dissimilar = "\nnotes:\nalpha beta gamma";
    const style = document.createElement("style");
    style.textContent = STYLES;
    document.head.append(style);
    const input: ViewInput = {
      ops: diffMarkdown(`${FENCE}\n${VALUES_OLD}${dissimilar}\n${FENCE}\n`, `${FENCE}\n${VALUES_NEW}\nnotes:\ndelta epsilon zeta\n${FENCE}\n`),
      oldFile: FILE,
      newFile: FILE,
      banners: [],
    };
    const view = buildView(input);
    document.body.append(view);
    try {
      const css = (selector: string) => getComputedStyle(view.querySelector(selector) as Element);
      const decoration = (selector: string) => css(selector).textDecorationLine || css(selector).textDecoration;
      expect(decoration(`.${DEL_LINE_CLASS}.${LINE_WORDS_CLASS}`)).not.toContain("line-through");
      expect(decoration(`.${LINE_WORDS_CLASS} .${DEL_CLASS}`)).toContain("line-through");
      expect(decoration(`.${DEL_LINE_CLASS}:not(.${LINE_WORDS_CLASS})`)).toContain("line-through");
      expect(decoration(`.${INS_LINE_CLASS}.${LINE_WORDS_CLASS}`)).not.toContain("line-through");
      const sheet = style.sheet as CSSStyleSheet;
      const backgrounds = (selector: string) =>
        Array.from(sheet.cssRules)
          .filter((r): r is CSSStyleRule => r instanceof CSSStyleRule && (view.querySelector(selector) as Element).matches(r.selectorText))
          .map((r) => r.style.getPropertyValue("background"))
          .filter(Boolean);
      expect(backgrounds(`.${LINE_WORDS_CLASS} .${INS_CLASS}`).at(-1)).toBe("var(--brx-ins-strong-bg)");
      expect(backgrounds(`.${LINE_WORDS_CLASS} .${DEL_CLASS}`).at(-1)).toBe("var(--brx-del-strong-bg)");
    } finally {
      view.remove();
      style.remove();
    }
  });

  it("D61: light and dark themes define the stronger marks", () => {
    for (const [name, value] of [
      ["--brx-ins-strong-bg", "#ccf5d6"],
      ["--brx-del-strong-bg", "#ffd5d2"],
      ["--brx-ins-strong-bg", "#346a52"],
      ["--brx-del-strong-bg", "#874a43"],
    ]) {
      expect(STYLES).toContain(`${name}: ${value};`);
    }
    expect(STYLES.match(/--brx-ins-strong-bg: #346a52;/gu)).toHaveLength(2);
  });
});
