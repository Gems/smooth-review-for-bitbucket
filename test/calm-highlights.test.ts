// Calm highlights (spec R46, D59): the content of fully added and removed
// blocks, list items, and table rows has marks instead of a tinted background.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { diffMarkdown } from "../src/markdown/blocks";
import { GATE_CLASS } from "../src/markdown/render";
import { DEL_CLASS, DEL_RULE_CLASS, INS_CLASS, INS_RULE_CLASS, markAll, markTable, markTableSides, ROW_FILLER_CLASS } from "../src/markdown/words";
import { countChanges } from "../src/ui/navigate";
import { applyLayout, buildRichView, buildSideBySide } from "../src/ui/side-by-side";
import { buildView, type ViewInput } from "../src/ui/views";
import { FILE, noSpace, render, texts } from "./helpers";

const FENCE = "```";
const STYLES = readFileSync(join(process.cwd(), "src/ui/styles.css"), "utf8");
const BLOCK_PARENTS = new Set(["UL", "OL", "LI", "BLOCKQUOTE", "TABLE", "THEAD", "TBODY", "TR", "DIV"]);

const OLD_FILE = { ...FILE, commit: "base000" };

function input(before: string, after: string): ViewInput {
  return { ops: diffMarkdown(before, after), oldFile: OLD_FILE, newFile: FILE, banners: [] };
}

/** An added or a removed file: the other file reference is missing (spec R4). */
function wholeFile(kind: "added" | "removed", text: string): ViewInput {
  return kind === "added"
    ? { ops: diffMarkdown("", text), oldFile: null, newFile: FILE, banners: [] }
    : { ops: diffMarkdown(text, ""), oldFile: OLD_FILE, newFile: null, banners: [] };
}

const WHOLE =
  `# Title\n\nText with **bold** and a [link](a.md).\n\n> A quote.\n\n${"```"}bash\nmake\n${"```"}\n\n---\n\n` +
  "![arch](a.png)\n\n![ext](https://other.example/x.png)\n\n- one\n- two\n\n| h |\n|---|\n| x |\n";
const ANY_MARK = `.${INS_CLASS}, .${DEL_CLASS}, .brx-ins-line, .brx-del-line, .${INS_RULE_CLASS}, .${DEL_RULE_CLASS}`;

/** The text nodes below the node that have visible text. */
function textNodes(node: Node): Text[] {
  const out: Text[] = [];
  const walk = (n: Node) => {
    for (const c of Array.from(n.childNodes)) {
      if (c.nodeType === Node.TEXT_NODE && (c as Text).data.trim()) out.push(c as Text);
      else walk(c);
    }
  };
  walk(node);
  return out;
}

/** The visible text nodes below the node that are not inside an element that matches the selector. */
const unmarked = (node: Node, selector: string) => textNodes(node).filter((t) => !t.parentElement?.closest(selector));
const INS = `.${INS_CLASS}, .brx-ins-line`;
const DEL = `.${DEL_CLASS}, .brx-del-line`;

/** A mark that holds only whitespace between block elements. */
const structuralMarks = (node: ParentNode) =>
  Array.from(node.querySelectorAll(`.${INS_CLASS}, .${DEL_CLASS}`)).filter(
    (m) => !(m.textContent ?? "").trim() && m.querySelector("img, br, ." + GATE_CLASS) === null && BLOCK_PARENTS.has(m.parentElement?.tagName ?? ""),
  );

describe("markAll (R46, D59)", () => {
  it("R46: marks all words of a paragraph and keeps its formatting and its text", () => {
    const node = render("Text with **bold words**, `a code span`, and a [link](a.md).\n");
    const before = node.textContent;
    markAll(node, "added");
    expect(unmarked(node, INS)).toEqual([]);
    expect(node.textContent).toBe(before);
    expect(texts(node, "strong > ins")).toEqual(["bold words"]);
    expect(texts(node, "code > ins")).toEqual(["a code span"]);
    expect(texts(node, "a > ins")).toEqual(["link"]);
    expect(node.querySelector("del")).toBeNull();
  });

  it("R46: marks a removed heading, quote, and nested list with <del>, not the whitespace between blocks", () => {
    const node = render("# Title\n\n> A quote\n> on two lines.\n\n- one\n  - two\n- three\n");
    const before = noSpace(node.textContent ?? "");
    markAll(node, "removed");
    expect(unmarked(node, DEL)).toEqual([]);
    expect(node.querySelector("ins")).toBeNull();
    expect(structuralMarks(node)).toEqual([]);
    expect(texts(node, "h1 > del")).toEqual(["Title"]);
    expect(noSpace(node.textContent ?? "")).toBe(before);
  });

  it("R46: marks every cell of a table and leaves an empty cell without a mark", () => {
    const node = render("| a | b |\n|---|---|\n| one | |\n");
    markAll(node, "added");
    expect(texts(node, "th > ins")).toEqual(["a", "b"]);
    expect(texts(node, "td > ins")).toEqual(["one"]);
    const empty = node.querySelectorAll("td")[1];
    expect(empty?.childNodes).toHaveLength(0);
  });

  it("R46: puts an image and an image placeholder inside a mark", () => {
    const node = render("![arch](a.png)\n\n![ext](https://other.example/x.png)\n");
    markAll(node, "added");
    expect(node.querySelector("ins > img")?.getAttribute("alt")).toBe("arch");
    expect(node.querySelector(`ins > .${GATE_CLASS}`)).not.toBeNull();
  });

  it("R46: gives a rule the class of an added or a removed rule", () => {
    const added = markAll(render("Text.\n\n---\n"), "added");
    expect(added.querySelector("hr")?.className).toBe(INS_RULE_CLASS);
    const removed = markAll(render("Text.\n\n***\n"), "removed");
    expect(removed.querySelector("hr")?.className).toBe(DEL_RULE_CLASS);
  });

  it("R46: marks each line of a code block as a line, not as words", () => {
    const node = render(`${FENCE}js\nconst a = 1;\n\nreturn a;\n${FENCE}\n`);
    markAll(node, "removed");
    expect(texts(node, ".brx-line.brx-del-line")).toEqual(["const a = 1;", "", "return a;"]);
    expect(node.querySelector("code")?.className).toBe("language-js");
    expect(node.querySelector("pre del, pre ins")).toBeNull();
  });

  it("R46: does not mark notes", () => {
    const box = document.createElement("div");
    const notes = document.createElement("div");
    notes.className = "brx-notes";
    notes.textContent = "Heading level 2 → 3";
    box.append(notes, render("Text.\n"));
    markAll(box, "added");
    expect(notes.querySelector("ins")).toBeNull();
    expect(texts(box, "p > ins")).toEqual(["Text."]);
  });
});

describe("table rows (R46)", () => {
  const table = (rows: string[]) => `| h1 | h2 |\n|---|---|\n${rows.map((r) => `${r}\n`).join("")}`;

  it("R46: marks the words of a removed row in the unified table", () => {
    const r = markTable(render(table(["| a | one |", "| b | two |"])), render(table(["| a | one |"])));
    expect(texts(r?.unified as DocumentFragment, "tr.brx-tr-removed td > del")).toEqual(["b", "two"]);
    expect(r?.unified.querySelector("tr:not(.brx-tr-removed) del, ins")).toBeNull();
  });

  it("R46: side by side, marks the removed row on the left and the added row on the right, and no filler row", () => {
    const r = markTableSides(render(table(["| a | one |", "| b | two |"])), render(table(["| a | one |", "| c | three |"])));
    if (!r) throw new Error("no side marks");
    expect(texts(r.old as DocumentFragment, "tr.brx-tr-removed td > del")).toEqual(["b", "two"]);
    expect(texts(r.new as DocumentFragment, "tr.brx-tr-added td > ins")).toEqual(["c", "three"]);
    for (const side of [r.old, r.new] as DocumentFragment[]) {
      for (const filler of Array.from(side.querySelectorAll(`.${ROW_FILLER_CLASS}`))) expect(filler.querySelector("ins, del")).toBeNull();
    }
  });
});

describe("views (R46)", () => {
  const BEFORE = `---\ntitle: Old\n---\n\nIntro.\n\nAlpha beta gamma delta.\n\n${FENCE}\nrm -rf build\n${FENCE}\n\n- a\n- b\n`;
  const AFTER = "Intro.\n\nNew paragraph with **bold** text.\n\n- a\n- c\n- d\n";

  it("R46: one column: the content of added and removed blocks and list items has marks; equal blocks have none", () => {
    const v = buildView(input(BEFORE, AFTER));
    const removed = Array.from(v.querySelectorAll(".brx-block-removed"));
    const added = Array.from(v.querySelectorAll(".brx-block-added"));
    expect(removed.length).toBeGreaterThanOrEqual(3);
    for (const box of removed) expect(unmarked(box, DEL)).toEqual([]);
    expect(v.querySelector(".brx-block-removed pre.brx-front-matter .brx-del-line")).not.toBeNull();
    expect(texts(v, ".brx-block-removed pre:not(.brx-front-matter) .brx-del-line")).toEqual(["rm -rf build"]);
    expect(texts(v, ".brx-block-removed p > del")).toEqual(["Alpha beta gamma delta."]);
    for (const box of added) expect(unmarked(box, INS)).toEqual([]);
    expect(texts(v, ".brx-block-added strong > ins")).toEqual(["bold"]);
    expect(texts(v, "li.brx-li-removed del")).toEqual(["b"]);
    expect(texts(v, "li.brx-li-added ins")).toEqual(["c", "d"]);
    expect(v.querySelector(".brx-block-equal :is(ins, del), li.brx-li-equal :is(ins, del)")).toBeNull();
  });

  it("R46: a changed paragraph that falls back to removed and added has marks in both blocks", () => {
    const v = buildView(input("Alpha beta gamma delta epsilon.\n", "One two three four five.\n"));
    expect(texts(v, ".brx-block-removed del")).toEqual(["Alpha beta gamma delta epsilon."]);
    expect(texts(v, ".brx-block-added ins")).toEqual(["One two three four five."]);
  });

  it("R46: the marks do not change the change counts of either layout", () => {
    const one = buildView(input(BEFORE, AFTER));
    const two = buildSideBySide(input(BEFORE, AFTER));
    expect(countChanges(one)).toEqual({ modified: 0, added: 3, removed: 4 });
    expect(countChanges(two)).toEqual(countChanges(one));
  });

  it("R46: side by side: the side with an added or removed block or item has the marks", () => {
    const v = buildSideBySide(input(BEFORE, AFTER));
    expect(texts(v, ".brx-block-removed > .brx-sbs-old p > del")).toEqual(["Alpha beta gamma delta."]);
    expect(texts(v, ".brx-block-removed > .brx-sbs-old pre:not(.brx-front-matter) .brx-del-line")).toEqual(["rm -rf build"]);
    expect(texts(v, ".brx-block-added > .brx-sbs-new strong > ins")).toEqual(["bold"]);
    expect(texts(v, ".brx-li-removed > .brx-sbs-old del")).toEqual(["b"]);
    expect(texts(v, ".brx-li-added > .brx-sbs-new ins")).toEqual(["c", "d"]);
    expect(v.querySelector(".brx-sbs-empty :is(ins, del)")).toBeNull();
  });

  it("R46: an added file and a removed file have no marks in either layout, and keep their bars", () => {
    for (const kind of ["added", "removed"] as const) {
      for (const build of [buildView, buildSideBySide]) {
        const v = build(wholeFile(kind, WHOLE));
        expect(v.querySelector(ANY_MARK), `${kind} ${build.name}`).toBeNull();
        expect(v.querySelectorAll(`.brx-block-${kind}`).length, `${kind} ${build.name}`).toBeGreaterThanOrEqual(8);
        expect(noSpace(v.textContent ?? "")).toContain(noSpace("Text with bold and a link."));
      }
    }
  });
});

describe("styles (R46, D59)", () => {
  /** Runs with styles.css in the document and a rich view of the input on the page. */
  function withView(viewInput: ViewInput, run: (sheet: CSSStyleSheet, view: HTMLElement) => void): void {
    const style = document.createElement("style");
    style.textContent = STYLES;
    document.head.append(style);
    const view = buildRichView(viewInput);
    document.body.append(view);
    try {
      run(style.sheet as CSSStyleSheet, view);
    } finally {
      view.remove();
      style.remove();
    }
  }

  /** Runs with styles.css in the document and a rich view of the texts on the page. */
  const withStyles = (before: string, after: string, run: (sheet: CSSStyleSheet, view: HTMLElement) => void) => withView(input(before, after), run);

  /** The style rules of the sheet, also inside media rules. */
  function rules(sheet: CSSStyleSheet): Array<{ rule: CSSStyleRule; media: string }> {
    const out: Array<{ rule: CSSStyleRule; media: string }> = [];
    for (const r of Array.from(sheet.cssRules)) {
      if (r instanceof CSSStyleRule) out.push({ rule: r, media: "" });
      else if (r instanceof CSSMediaRule) for (const x of Array.from(r.cssRules)) if (x instanceof CSSStyleRule) out.push({ rule: x, media: r.conditionText });
    }
    return out;
  }

  /** The selectors of the rules that give the element a background color or a tint. */
  const tints = (sheet: CSSStyleSheet, el: Element) =>
    rules(sheet)
      .filter(({ rule }) => {
        const bg = rule.style.getPropertyValue("background") || rule.style.getPropertyValue("background-color");
        return bg !== "" && !/^(none|transparent)$/u.test(bg) && el.matches(rule.selectorText);
      })
      .map(({ rule }) => rule.selectorText);

  it("D59: the light marks are the old tints of whole blocks, and the dark marks are softer with the text color of the parent", () => {
    withStyles("a\n", "b\n", (sheet) => {
      const vars = (selector: string, media = "") => {
        const found = rules(sheet).find(({ rule, media: m }) => rule.selectorText === selector && m === media && rule.style.getPropertyValue("--brx-ins-bg"));
        const s = found?.rule.style;
        return ["--brx-ins-bg", "--brx-ins-fg", "--brx-del-bg", "--brx-del-fg"].map((p) => s?.getPropertyValue(p).trim());
      };
      expect(vars(":root")).toEqual(["#e8faed", "#0b5323", "#ffeceb", "#8f1d10"]);
      const dark = ["#30493d", "currentColor", "#583935", "currentColor"];
      expect(vars('html[data-color-mode="dark"]')).toEqual(dark);
      expect(vars("html:not([data-color-mode])", "(prefers-color-scheme: dark)")).toEqual(dark);
    });
  });

  it("R46: added and removed blocks, list items, rows, and sides have no tint; marks have the mark background", () => {
    const before = "Keep.\n\nGone.\n\n- a\n- b\n\n| h |\n|---|\n| x |\n| y |\n";
    const after = "Keep.\n\nNew.\n\n- a\n- c\n\n| h |\n|---|\n| x |\n| z |\n";
    withStyles(before, after, (sheet, view) => {
      const targets = Array.from(view.querySelectorAll(".brx-block-added, .brx-block-removed, li.brx-li-added, li.brx-li-removed, tr.brx-tr-added > td, tr.brx-tr-removed > td"));
      expect(targets.length).toBeGreaterThanOrEqual(6);
      for (const el of targets) expect(tints(sheet, el), el.outerHTML).toEqual([]);
      expect(tints(sheet, view.querySelector(".brx-block-added ins") as Element)).toEqual([".brx-ins"]);
      expect(tints(sheet, view.querySelector(".brx-block-removed del") as Element)).toEqual([".brx-del"]);
      applyLayout(view, "split");
      const sides = Array.from(view.querySelectorAll(":is(.brx-block-added, .brx-li-added) > .brx-sbs-new, :is(.brx-block-removed, .brx-li-removed) > .brx-sbs-old"));
      expect(sides.length).toBeGreaterThanOrEqual(4);
      for (const el of sides) expect(tints(sheet, el), el.outerHTML).toEqual([]);
    });
  });

  it("R46: a deleted word has a line-through in a changed block and none in a fully removed block or row", () => {
    const before = "One two three four.\n\nGone for good.\n\n| h |\n|---|\n| x |\n| y |\n";
    const after = "One two five four.\n\n| h |\n|---|\n| x |\n";
    withStyles(before, after, (_sheet, view) => {
      const decoration = (selector: string) => getComputedStyle(view.querySelector(selector) as Element).textDecorationLine || getComputedStyle(view.querySelector(selector) as Element).textDecoration;
      expect(decoration(".brx-block-modified p del")).toContain("line-through");
      expect(decoration(".brx-block-removed del")).not.toContain("line-through");
      expect(decoration("tr.brx-tr-removed del")).not.toContain("line-through");
    });
  });

  it("R46: an image in a mark has a frame in the bar color, and a rule in an added block has the bar color", () => {
    withStyles("Keep.\n", "Keep.\n\n![arch](a.png)\n\n---\n\n![ext](https://other.example/x.png)\n", (sheet, view) => {
      const ruleOf = (property: string, text: string) =>
        rules(sheet).filter(({ rule }) => rule.style.getPropertyValue(property).includes(text)).map(({ rule }) => rule.selectorText);
      const img = view.querySelector(".brx-block-added ins > img") as Element;
      expect(ruleOf("outline", "--brx-added-bar").some((s) => img.matches(s))).toBe(true);
      const hr = view.querySelector(`.brx-block-added hr.${INS_RULE_CLASS}`) as Element;
      expect(ruleOf("border-color", "--brx-added-bar").some((s) => hr.matches(s))).toBe(true);
      const gate = view.querySelector(`.brx-block-added ins > .${GATE_CLASS}`) as Element;
      expect(tints(sheet, gate)).toContain(".brx-ins > .brx-img-gate");
    });
  });

  it("R46: an image, a placeholder, and a rule in an added file have no frame, background, or bar color; the block keeps its bar", () => {
    withView(wholeFile("added", WHOLE), (sheet, view) => {
      const ruleOf = (property: string, text: string) =>
        rules(sheet).filter(({ rule }) => rule.style.getPropertyValue(property).includes(text)).map(({ rule }) => rule.selectorText);
      const img = view.querySelector(".brx-block-added img") as Element;
      expect(ruleOf("outline", "--brx-added-bar").filter((s) => img.matches(s))).toEqual([]);
      const hr = view.querySelector(".brx-block-added hr") as Element;
      expect(ruleOf("border-color", "--brx-added-bar").filter((s) => hr.matches(s))).toEqual([]);
      const gate = view.querySelector(`.brx-block-added .${GATE_CLASS}`) as Element;
      expect(tints(sheet, gate)).toEqual([]);
      const block = view.querySelector(".brx-block-added") as Element;
      expect(ruleOf("border-right-color", "--brx-added-bar").some((s) => block.matches(s))).toBe(true);
    });
  });
});
