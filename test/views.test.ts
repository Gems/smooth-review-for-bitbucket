import { describe, expect, it } from "vitest";
import { diffMarkdown } from "../src/markdown/blocks";
import { buildView, COMMENTS_NOTE } from "../src/ui/views";
import { FILE, texts } from "./helpers";

const FENCE = "```";

function view(before: string, after: string) {
  // The old file is read at the merge base, the new file at the source commit.
  const oldFile = { ...FILE, commit: "base000" };
  return buildView({ ops: diffMarkdown(before, after), oldFile, newFile: FILE, banners: ["Renamed from x.md"] });
}

describe("rich diff view", () => {
  it("shows a changed paragraph once with word marks", () => {
    const v = view("Intro.\n\nThe service runs in two regions.\n", "Intro.\n\nThe service runs in three regions.\n");
    expect(v.querySelectorAll(".brx-block")).toHaveLength(2);
    const modified = v.querySelector(".brx-block-modified");
    expect(texts(modified as Element, "del")).toEqual(["two"]);
    expect(texts(modified as Element, "ins")).toEqual(["three"]);
    expect(v.querySelector(".brx-block-removed")).toBeNull();
  });

  it("shows banners and the inline comments note", () => {
    const v = view("a\n", "b c\n");
    expect(texts(v, ".brx-banner")).toEqual(["Renamed from x.md", COMMENTS_NOTE]);
  });

  it("numbers list items by the new list and skips removed items", () => {
    const v = view("1. one\n2. two\n3. three\n", "1. one\n2. three\n3. four\n");
    const items = Array.from(v.querySelectorAll<HTMLLIElement>("ol > li"));
    expect(items.map((li) => li.className.includes("removed"))).toEqual([false, true, false, false]);
    expect(items.filter((li) => !li.className.includes("removed")).map((li) => li.value)).toEqual([1, 2, 3]);
  });

  it("marks lines inside a changed code block", () => {
    const v = view(`${FENCE}\na\nb\n${FENCE}\n`, `${FENCE}\na\nc\n${FENCE}\n`);
    expect(texts(v, ".brx-del-line")).toEqual(["b"]);
    expect(texts(v, ".brx-ins-line")).toEqual(["c"]);
  });

  it("shows a table with a new row once and marks only that row (R46)", () => {
    const t = (rows: string) => `| a | b |\n|---|---|\n${rows}`;
    const v = view(t("| 1 | one two three |\n"), t("| 1 | one two three |\n| 3 | four |\n"));
    expect(v.querySelectorAll("table")).toHaveLength(1);
    expect(v.querySelector(".brx-block-modified tr.brx-tr-added")?.textContent?.replace(/\s+/g, "")).toBe("3four");
    expect(texts(v, "tr.brx-tr-added ins")).toEqual(["3", "four"]);
    expect(v.querySelector(".brx-block-removed, .brx-block-added, del, tr:not(.brx-tr-added) ins")).toBeNull();
  });

  it("shows a one-row table that gets two rows once", () => {
    const head = "| Property | Default | Description |\n|---|---|---|\n";
    const old = `${head}| audit.enabled | true | Enables audit logging. |\n`;
    const added =
      "| audit.session-cache-size | 50 | Number of sessions to the embedded message broker each node keeps open to publish audit events. |\n" +
      "| audit.consumer.concurrency | 2 | Number of audit event consumers each node opens, in order of the assigned messages. |\n";
    const v = view(old, old + added);
    expect(v.querySelectorAll("table")).toHaveLength(1);
    expect(v.querySelectorAll("tr.brx-tr-added")).toHaveLength(2);
    expect(v.querySelectorAll("tr.brx-tr-added ins")).toHaveLength(6);
    expect(v.querySelector(".brx-block-removed, .brx-block-added, del, tr:not(.brx-tr-added) ins")).toBeNull();
  });

  it("shows a table with a new column as removed and added", () => {
    const v = view("| a | b |\n|---|---|\n| 1 | 2 |\n", "| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |\n");
    expect(v.querySelector(".brx-block-removed table")).not.toBeNull();
    expect(v.querySelector(".brx-block-added table")).not.toBeNull();
  });

  it("shows a reflowed paragraph as changed, without marks or notes (R20)", () => {
    const v = view("one two\nthree four\n", "one two three\nfour\n");
    expect(v.querySelectorAll(".brx-block-modified")).toHaveLength(1);
    expect(v.querySelector(".brx-note, ins, del")).toBeNull();
  });

  it("shows a reflowed list item as changed, without marks or notes (R20)", () => {
    const v = view("- one\n- two three\n  four\n", "- one\n- two\n  three four\n");
    expect(texts(v, ".brx-li-modified").map((t) => t.replace(/\s+/g, " "))).toEqual(["two three four"]);
    expect(v.querySelector(".brx-note, ins, del")).toBeNull();
  });

  it("shows a list with a note as a changed block", () => {
    const v = view("- one\n- two\n", "1. one\n2. two\n");
    expect(texts(v, ".brx-block-modified .brx-note")).toEqual(["List changed from bulleted to numbered"]);
    expect(v.querySelector(".brx-li-added, .brx-li-removed, .brx-li-modified")).toBeNull();
  });

  it("loads a gated image after a click on its button", () => {
    const v = view("x\n", "![logo](https://cdn.example/logo.png)\n");
    v.querySelector<HTMLButtonElement>(".brx-img-gate-button")?.click();
    expect(v.querySelector("img")?.getAttribute("src")).toBe("https://cdn.example/logo.png");
  });

  it("marks lines inside a changed front matter block", () => {
    const v = view("---\nname: a\ntitle: one\n---\n\nBody.\n", "---\nname: a\ntitle: two\n---\n\nBody.\n");
    const pre = v.querySelector(".brx-block-modified pre.brx-front-matter");
    expect(pre).not.toBeNull();
    expect(texts(pre as Element, ".brx-del-line")).toEqual(["title: one"]);
    expect(texts(pre as Element, ".brx-ins-line")).toEqual(["title: two"]);
  });
});
