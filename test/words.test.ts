import { describe, expect, it } from "vitest";
import { diffMarkdown } from "../src/markdown/blocks";
import { renderListItem } from "../src/markdown/render";
import {
  markCodeLines,
  markTable,
  markTableSides,
  markWords,
  markWordSides,
  MAX_ATOMS,
  ROW_ADDED_CLASS,
  ROW_REMOVED_CLASS,
} from "../src/markdown/words";
import type { Tokens } from "marked";
import { FILE, noSpace, render, rng, texts, textWithout } from "./helpers";

function mark(before: string, after: string) {
  const result = markWords(render(before), render(after));
  if (!result) throw new Error("over the atom limit");
  return result;
}

describe("markWords", () => {
  it("marks exactly the changed words in a long paragraph", () => {
    const r = mark(
      "The quick brown fox jumps over the lazy dog near the river bank today.",
      "The quick red fox leaps over the lazy cat near the river bank today.",
    );
    expect(r.changed).toBe(true);
    expect(texts(r.unified, "del")).toEqual(["brown", "jumps", "dog"]);
    expect(texts(r.unified, "ins")).toEqual(["red", "leaps", "cat"]);
    expect(r.unified.textContent).toContain("The quick brownred fox jumpsleaps over the lazy dogcat near");
  });

  it("marks one added comma", () => {
    const r = mark("Apples pears and plums.", "Apples, pears and plums.");
    expect(texts(r.unified, "ins")).toEqual([","]);
    expect(texts(r.unified, "del")).toEqual([]);
  });

  it("marks a word that becomes bold", () => {
    const r = mark("Make it fast.", "Make it **fast**.");
    expect(texts(r.unified, "del")).toEqual(["fast"]);
    expect(r.unified.querySelector("strong ins, ins strong")?.textContent).toBe("fast");
  });

  it("keeps removed text outside the formatting of the added text (D18)", () => {
    const r = mark("Review cadence: monthly", "Review cadence: **weekly**");
    expect(r.unified.querySelector("strong del")).toBeNull();
    expect(r.unified.querySelector("del + strong ins")?.textContent).toBe("weekly");
  });

  it("marks link text when the link target changes", () => {
    const r = mark("Read [the guide](a.md) first.", "Read [the guide](b.md) first.");
    expect(texts(r.unified, "del")).toEqual(["the guide"]);
    expect(texts(r.unified, "ins")).toEqual(["the guide"]);
  });

  it("does not mark relative links and images when only the commit differs", () => {
    const base = { ...FILE, commit: "base000" };
    const text = (word: string) => `See [the guide](../guide.md) and ![arch](img/a.png) ${word}.`;
    const r = markWords(render(text("today"), base), render(text("tomorrow")));
    expect(texts(r?.unified ?? new DocumentFragment(), "del")).toEqual(["today"]);
    expect(texts(r?.unified ?? new DocumentFragment(), "ins")).toEqual(["tomorrow"]);
  });

  it("reports no change for a reflowed paragraph", () => {
    const op = diffMarkdown("one two\nthree four\n", "one two three\nfour\n")[0];
    expect(op?.op).toBe("modified");
    expect(mark("one two\nthree four", "one two three\nfour").changed).toBe(false);
  });

  it("segments Cyrillic and CJK text", () => {
    const ru = mark("Быстрая рыжая лиса прыгает.", "Быстрая серая лиса прыгает.");
    expect(texts(ru.unified, "del")).toEqual(["рыжая"]);
    expect(texts(ru.unified, "ins")).toEqual(["серая"]);
    const zh = mark("我喜欢猫和书", "我喜欢狗和书");
    expect(texts(zh.unified, "del").join("")).toBe("猫");
    expect(texts(zh.unified, "ins").join("")).toBe("狗");
  });

  it("marks an image whose source changed", () => {
    const r = mark("Diagram: ![arch](a.png)", "Diagram: ![arch](b.png)");
    expect(r.unified.querySelector("ins img")).not.toBeNull();
    expect(texts(r.unified, "del")).toEqual(["[image: arch]"]);
  });

  it("marks a removed run that crosses a strong boundary", () => {
    const r = mark("plain **bold words here** end", "plain **bold** end");
    expect(noSpace(texts(r.unified, "del").join(""))).toBe("wordshere");
    expect(r.unified.querySelector("strong")?.textContent).toBe("bold");
  });

  it("marks only the changed words when a list becomes loose (D46)", () => {
    const op = diffMarkdown("- **Ack.** With a window the broker hands it on.\n- Other item.\n", "- **Ack.** The broker hands it on.\n\n- Other item.\n")[0];
    if (op?.op !== "list") throw new Error("no list pair");
    const item = op.items[0];
    if (item?.op !== "modified") throw new Error("no item pair");
    const a = renderListItem(op.old.token as Tokens.List, item.old.token as Tokens.ListItem, FILE);
    const b = renderListItem(op.new.token as Tokens.List, item.new.token as Tokens.ListItem, FILE);
    expect(a.querySelector("p")).toBeNull();
    expect(b.querySelector("p")).not.toBeNull();
    const r = markWords(a, b);
    expect(texts(r?.unified as Element, "del")).toEqual(["With a window the"]);
    expect(texts(r?.unified as Element, "ins")).toEqual(["The"]);
    const sides = markWordSides(a, b);
    expect(texts(sides?.old as Element, "del")).toEqual(["With a window the"]);
    expect(texts(sides?.new as Element, "ins")).toEqual(["The"]);
  });

  it("returns null over the atom limit", () => {
    const long = Array.from({ length: MAX_ATOMS }, (_, i) => `w${i}`).join(" ");
    expect(markWords(render(long), render(`${long} more`))).toBeNull();
  });
});

describe("short kept runs (D29)", () => {
  function marks(before: string, after: string) {
    const r = markWords(render(before), render(after));
    if (!r) throw new Error("no marks");
    return { del: texts(r.unified, "del"), ins: texts(r.unified, "ins") };
  }

  it("joins one or two kept words between larger edits into one mark", () => {
    expect(marks("Alpha beta gamma the delta epsilon zeta.\n", "Eta theta iota the kappa lambda mu.\n")).toEqual({
      del: ["Alpha beta gamma the delta epsilon zeta"],
      ins: ["Eta theta iota the kappa lambda mu"],
    });
  });

  it("keeps a kept phrase of three words between edits", () => {
    expect(marks("Alpha beta the big house gamma delta.\n", "Eta theta the big house iota kappa.\n")).toEqual({
      del: ["Alpha beta", "gamma delta"],
      ins: ["Eta theta", "iota kappa"],
    });
  });

  it("keeps a kept word between edits of one word", () => {
    expect(marks("Keeps one standby replica.\n", "Keeps two standby replicas.\n")).toEqual({ del: ["one", "replica"], ins: ["two", "replicas"] });
  });
});

describe("markCodeLines", () => {
  it("marks one removed and one added line", () => {
    const r = markCodeLines("a\nb\nc", "a\nB\nc", "js");
    expect(r.changed).toBe(true);
    expect(texts(r.unified, ".brx-del-line")).toEqual(["b"]);
    expect(texts(r.unified, ".brx-ins-line")).toEqual(["B"]);
    expect(texts(r.unified, ".brx-line")).toEqual(["a", "b", "B", "c"]);
    expect(r.unified.querySelector("code")?.className).toBe("language-js");
  });
});

describe("markTable", () => {
  const table = (rows: string[], head = "| h1 | h2 |") => `${head}\n${head.replace(/[^|]+/g, "---")}\n${rows.map((r) => `${r}\n`).join("")}`;
  const ADDED = `.${ROW_ADDED_CLASS}`;
  const REMOVED = `.${ROW_REMOVED_CLASS}`;

  function markT(before: string[], after: string[]) {
    const r = markTable(render(table(before)), render(table(after)));
    if (!r) throw new Error("no table marks");
    return r;
  }

  const rowTexts = (node: ParentNode) =>
    Array.from(node.querySelectorAll("tbody tr"), (tr) => noSpace(tr.textContent ?? ""));

  it("marks a changed cell in a table of the same shape", () => {
    const r = markT(["| 1 | two words |"], ["| 1 | two birds |"]);
    expect(texts(r.unified, "del")).toEqual(["words"]);
    expect(texts(r.unified, "ins")).toEqual(["birds"]);
  });

  it("marks the words of an added row and leaves the other rows unmarked (R46)", () => {
    const r = markT(["| a | one |", "| c | three |"], ["| a | one |", "| b | two |", "| c | three |"]);
    expect(r.changed).toBe(true);
    expect(texts(r.unified, ADDED).map(noSpace)).toEqual(["btwo"]);
    expect(texts(r.unified, `${ADDED} td > ins`)).toEqual(["b", "two"]);
    expect(r.unified.querySelector(`del, tr:not(${ADDED}) ins, ${REMOVED}`)).toBeNull();
  });

  it("shows a removed row in its old position in the unified table", () => {
    const r = markT(["| a | one |", "| b | two |", "| c | three |"], ["| a | one |", "| c | three |"]);
    expect(rowTexts(r.unified)).toEqual(["aone", "btwo", "cthree"]);
    expect(texts(r.unified, REMOVED).map(noSpace)).toEqual(["btwo"]);
  });

  it("marks only the changed words of a changed row next to an added row", () => {
    const r = markT(
      ["| db | DOWN while the service cannot reach its database. |", "| ssl | Certificate expired. |"],
      ["| db | DOWN while the service cannot reach the database. |", "| audit | UP with a pending count. |", "| ssl | Certificate expired. |"],
    );
    expect(texts(r.unified, "del")).toEqual(["its"]);
    expect(texts(r.unified, `tr:not(${ADDED}) ins`)).toEqual(["the"]);
    expect(texts(r.unified, ADDED).map(noSpace)).toEqual(["auditUPwithapendingcount."]);
    expect(rowTexts(r.unified)).toHaveLength(3);
  });

  it("shows a rewritten row as a removed row and an added row", () => {
    const r = markT(["| a | alpha beta gamma |"], ["| z | delta epsilon zeta |"]);
    expect(texts(r.unified, REMOVED).map(noSpace)).toEqual(["aalphabetagamma"]);
    expect(texts(r.unified, ADDED).map(noSpace)).toEqual(["zdeltaepsilonzeta"]);
  });

  it("pairs a rewritten row that keeps its first cell and shows the whole old and new text", () => {
    const r = markT(
      ["| LESC-030 | A visited route must record the instance that visited it. |", "| LESC-031 | When a leg has closed every route it owns, completion must re-read the entry. |"],
      ["| LESC-030 | A visited route must record the instance that visited it. |", "| LESC-031 | Retired (IB-335 stage 2): one consumer applies every route of the entry. |"],
    );
    expect(r.unified.querySelector(`${ADDED}, ${REMOVED}`)).toBeNull();
    expect(texts(r.unified, "del")).toEqual(["When a leg has closed every route it owns, completion must re-read the entry."]);
    expect(texts(r.unified, "ins")).toEqual(["Retired (IB-335 stage 2): one consumer applies every route of the entry."]);
    expect(rowTexts(r.unified)).toHaveLength(2);
  });

  it("pairs a row by similarity before its first cell when a row is inserted in a numbered table", () => {
    const r = markT(
      ["| 1 | Build the container image |", "| 2 | Push the container image to the registry |", "| 3 | Run the database migration |"],
      [
        "| 1 | Build the container image |",
        "| 2 | Scan the image for known vulnerabilities |",
        "| 3 | Push the container image to the registry |",
        "| 4 | Run the database migration |",
      ],
    );
    expect(texts(r.unified, ADDED).map(noSpace)).toEqual(["2Scantheimageforknownvulnerabilities"]);
    expect(r.unified.querySelector(REMOVED)).toBeNull();
    expect(texts(r.unified, "td del")).toEqual(["2", "3"]);
    expect(texts(r.unified, `tr:not(${ADDED}) td ins`)).toEqual(["3", "4"]);
  });

  it("marks words in a changed header", () => {
    const r = markTable(render(table(["| 1 | 2 |"], "| Name | Old title |")), render(table(["| 1 | 2 |"], "| Name | New title |")));
    expect(texts(r?.unified ?? new DocumentFragment(), "th del")).toEqual(["Old"]);
    expect(texts(r?.unified ?? new DocumentFragment(), "th ins")).toEqual(["New"]);
  });

  it("keeps removed rows when the new table has no rows", () => {
    const r = markT(["| a | one |"], []);
    expect(texts(r.unified, REMOVED).map(noSpace)).toEqual(["aone"]);
  });

  it("returns null when a column is added", () => {
    const before = render(table(["| 1 | 2 |"]));
    const after = render(table(["| 1 | 2 | 3 |"], "| h1 | h2 | h3 |"));
    expect(markTable(before, after)).toBeNull();
  });
});

// Invariant I8: word marks lose and duplicate no text.
describe("invariant I8", () => {
  const vocabulary = ["alpha", "beta", "gamma", "delta", "**bold**", "*em*", "`code`", "[link](x.md)", ",", ".", "!", "«quote»", "über", "数据"];

  function edit(words: string[], next: () => number): string[] {
    const out = [...words];
    const edits = 1 + Math.floor(next() * 4);
    for (let e = 0; e < edits; e++) {
      const at = Math.floor(next() * (out.length + 1));
      const word = vocabulary[Math.floor(next() * vocabulary.length)] ?? "x";
      const kind = next();
      if (kind < 0.34) out.splice(at, 0, word);
      else if (kind < 0.67) out.splice(at, 1);
      else out.splice(at, 1, word);
    }
    return out;
  }

  function check(oldNode: Node, newNode: Node, r: { unified: Node; changed: boolean }, sides: { old: Node; new: Node; changed: boolean } | null) {
    const oldText = noSpace(oldNode.textContent ?? "");
    const newText = noSpace(newNode.textContent ?? "");
    expect(noSpace(textWithout(r.unified, `del, .${ROW_REMOVED_CLASS}`))).toBe(newText);
    expect(noSpace(textWithout(r.unified, `ins, .${ROW_ADDED_CLASS}`))).toBe(oldText);
    // Side marks (R31): each side keeps the text of its block and has only its own marks.
    expect(sides).not.toBeNull();
    if (!sides) return;
    expect(noSpace(sides.old.textContent ?? "")).toBe(oldText);
    expect(noSpace(sides.new.textContent ?? "")).toBe(newText);
    expect((sides.old as ParentNode).querySelector("ins")).toBeNull();
    expect((sides.new as ParentNode).querySelector("del")).toBeNull();
    expect(sides.changed).toBe(r.changed);
  }

  it("holds for generated paragraph edits", () => {
    const next = rng(42);
    for (let n = 0; n < 300; n++) {
      const base = Array.from({ length: 4 + Math.floor(next() * 12) }, () => vocabulary[Math.floor(next() * vocabulary.length)] ?? "x");
      const before = render(base.join(" "));
      const after = render(edit(base, next).join(" "));
      const r = markWords(before, after);
      if (r) check(before, after, r, markWordSides(before, after));
    }
  });

  it("holds for generated list item edits", () => {
    const next = rng(7);
    for (let n = 0; n < 100; n++) {
      const base = Array.from({ length: 6 }, () => vocabulary[Math.floor(next() * vocabulary.length)] ?? "x");
      const oldOp = diffMarkdown(`- ${base.join(" ")}\n`, `- ${edit(base, next).join(" ")}\n`)[0];
      if (oldOp?.op !== "list") continue;
      const oldList = oldOp.old.token as Tokens.List;
      const newList = oldOp.new.token as Tokens.List;
      const a = renderListItem(oldList, oldList.items[0] as Tokens.ListItem, FILE);
      const b = renderListItem(newList, newList.items[0] as Tokens.ListItem, FILE);
      const r = markWords(a, b);
      if (r) check(a, b, r, markWordSides(a, b));
    }
  });

  it("holds for generated table cell edits", () => {
    const next = rng(99);
    for (let n = 0; n < 100; n++) {
      const base = Array.from({ length: 5 }, () => vocabulary[Math.floor(next() * vocabulary.length)] ?? "x");
      const cell = (w: string[]) => w.join(" ").replaceAll("|", "");
      const before = render(`| a | b |\n|---|---|\n| ${cell(base)} | fixed |\n`);
      const after = render(`| a | b |\n|---|---|\n| ${cell(edit(base, next))} | fixed |\n`);
      const r = markTable(before, after);
      if (r) check(before, after, r, markTableSides(before, after));
    }
  });

  it("holds for generated table row edits", () => {
    const next = rng(2024);
    const row = () => `| ${vocabulary[Math.floor(next() * vocabulary.length)] ?? "x"} | ${edit(["alpha", "beta", "gamma"], next).join(" ").replaceAll("|", "")} |`;
    for (let n = 0; n < 150; n++) {
      const base = Array.from({ length: 1 + Math.floor(next() * 5) }, row);
      const changed = [...base];
      const edits = 1 + Math.floor(next() * 3);
      for (let e = 0; e < edits; e++) {
        const at = Math.floor(next() * (changed.length + 1));
        const kind = next();
        if (kind < 0.34) changed.splice(at, 0, row());
        else if (kind < 0.67) changed.splice(at, 1);
        else changed.splice(at, 1, row());
      }
      const body = (rows: string[]) => `| a | b |\n|---|---|\n${rows.map((x) => `${x}\n`).join("")}`;
      const before = render(body(base));
      const after = render(body(changed));
      const r = markTable(before, after);
      expect(r).not.toBeNull();
      if (r) check(before, after, r, markTableSides(before, after));
    }
  });
});
