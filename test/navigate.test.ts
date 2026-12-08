import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { diffMarkdown } from "../src/markdown/blocks";
import { nativeChangeRuns, treeEntry, treeScroller } from "../src/bitbucket/dom";
import {
  CURRENT_CLASS,
  CURRENT_ROW_ATTR,
  goToChange,
  fileSwitchKey,
  navigationKey,
  pickIndex,
  relayedShortcut,
  showInTree,
  TREE_AHEAD,
} from "../src/ui/navigate";
import { buildView, createViewTools } from "../src/ui/views";
import { addFileTree, FILE, texts, type FileTree } from "./helpers";

describe("pickIndex", () => {
  const tops = [100, 300, 500];

  it("steps from the current change", () => {
    expect(pickIndex(tops, 0, 0, 1)).toBe(1);
    expect(pickIndex(tops, 2, 0, 1)).toBe(-1);
    expect(pickIndex(tops, 1, 0, -1)).toBe(0);
    expect(pickIndex(tops, 0, 0, -1)).toBe(-1);
  });

  it("starts from the reference line without a current change", () => {
    expect(pickIndex(tops, -1, 200, 1)).toBe(1);
    expect(pickIndex(tops, -1, 200, -1)).toBe(0);
    expect(pickIndex(tops, -1, 600, 1)).toBe(-1);
    expect(pickIndex(tops, -1, 50, -1)).toBe(-1);
  });
});

describe("navigationKey", () => {
  const key = (init: KeyboardEventInit, target?: Element) => {
    const event = new KeyboardEvent("keydown", { bubbles: true, ...init });
    if (target) Object.defineProperty(event, "target", { value: target });
    return navigationKey(event);
  };

  it("maps e to next and Shift+E to previous", () => {
    expect(key({ key: "e", code: "KeyE" })).toBe(1);
    expect(key({ key: "E", code: "KeyE", shiftKey: true })).toBe(-1);
  });

  it("uses the physical E key on a non-Latin layout", () => {
    expect(key({ key: "у", code: "KeyE" })).toBe(1);
    expect(key({ key: "У", code: "KeyE", shiftKey: true })).toBe(-1);
  });

  it("ignores other keys, modifiers, and text fields", () => {
    expect(key({ key: "r", code: "KeyR" })).toBeNull();
    expect(key({ key: "e", code: "KeyE", ctrlKey: true })).toBeNull();
    expect(key({ key: "e", code: "KeyE", metaKey: true })).toBeNull();
    expect(key({ key: "e", code: "KeyE" }, document.createElement("textarea"))).toBeNull();
    expect(key({ key: "у", code: "KeyE", isComposing: true })).toBeNull();
  });
});

describe("relayedShortcut (R37, D48)", () => {
  const relay = (init: KeyboardEventInit, target?: Element) => {
    const event = new KeyboardEvent("keydown", { bubbles: true, ...init });
    if (target) Object.defineProperty(event, "target", { value: target });
    return relayedShortcut(event);
  };

  it("gives the US character of a letter key on a non-Latin layout, with the case of Shift", () => {
    expect(relay({ key: "о", code: "KeyJ" })).toBe("j");
    expect(relay({ key: "Ф", code: "KeyA", shiftKey: true })).toBe("A");
    // Caps Lock: an uppercase letter without Shift.
    expect(relay({ key: "О", code: "KeyJ" })).toBe("j");
    expect(relay({ key: "ε", code: "KeyE" })).toBe("e");
  });

  it("gives the US character of a punctuation key on a non-Latin layout", () => {
    expect(relay({ key: "ъ", code: "BracketRight" })).toBe("]");
    expect(relay({ key: "Ъ", code: "BracketRight", shiftKey: true })).toBe("}");
    expect(relay({ key: "ю", code: "Period" })).toBe(".");
  });

  it("leaves ASCII characters, digit keys, and other keys to Bitbucket", () => {
    expect(relay({ key: "j", code: "KeyJ" })).toBeNull();
    // A Russian PC layout types "." on the Slash key.
    expect(relay({ key: ".", code: "Slash" })).toBeNull();
    expect(relay({ key: "№", code: "Digit3", shiftKey: true })).toBeNull();
    expect(relay({ key: "Enter", code: "Enter" })).toBeNull();
    expect(relay({ key: "Dead", code: "BracketLeft" })).toBeNull();
  });

  it("ignores modifiers, IME composition, and text fields", () => {
    expect(relay({ key: "о", code: "KeyJ", ctrlKey: true })).toBeNull();
    expect(relay({ key: "о", code: "KeyJ", metaKey: true })).toBeNull();
    expect(relay({ key: "ø", code: "KeyO", altKey: true })).toBeNull();
    expect(relay({ key: "о", code: "KeyJ", isComposing: true })).toBeNull();
    expect(relay({ key: "о", code: "KeyJ" }, document.createElement("input"))).toBeNull();
  });
});

/** Rows of Bitbucket's diff: "-" removed, "+" added, " " unchanged, "|" a new hunk. */
function bitbucketDiff(lines: string, sideBySide = false): HTMLElement {
  const body = document.createElement("div");
  body.setAttribute("data-qa", "bk-file__content");
  const grid = document.createElement("div");
  grid.setAttribute("role", "grid");
  body.append(grid);
  let hunk = document.createElement("div");
  hunk.setAttribute("role", "rowgroup");
  grid.append(hunk);
  for (const ch of lines) {
    if (ch === "|") {
      hunk = document.createElement("div");
      hunk.setAttribute("role", "rowgroup");
      grid.append(hunk);
      continue;
    }
    const row = document.createElement("div");
    row.setAttribute("role", "row");
    row.setAttribute("data-key", "code-line");
    row.tabIndex = -1;
    const type = ch === "-" ? "type-del" : ch === "+" ? "type-add" : "type-normal";
    const cells = sideBySide ? [type, ch === " " ? "type-normal" : ch === "-" ? "type-add" : "type-del"] : [type];
    for (const cls of cells) {
      const cell = document.createElement("div");
      cell.setAttribute("data-qa", "code-line");
      cell.className = `line-wrapper ${cls}`;
      cell.textContent = ch;
      row.append(cell);
    }
    hunk.append(row);
  }
  return body;
}

describe("change runs in Bitbucket's diff (R32)", () => {
  beforeEach(() => document.body.replaceChildren());
  const runs = () => nativeChangeRuns(document).map((run) => run.map((row) => row.textContent).join(""));

  it("groups adjacent added and removed lines and splits at unchanged lines and hunks", () => {
    document.body.append(bitbucketDiff(" --+ - |+ "));
    expect(runs()).toEqual(["--+", "-", "+"]);
  });

  it("finds changed lines side by side", () => {
    document.body.append(bitbucketDiff(" - ", true));
    expect(nativeChangeRuns(document)).toHaveLength(1);
  });

  it("uses the line numbers when a line cell has no type class", () => {
    document.body.append(bitbucketDiff(" - "));
    const cells = Array.from(document.querySelectorAll('[data-qa="code-line"]'));
    cells.forEach((cell, i) => {
      cell.className = "line-wrapper";
      const n = document.createElement("div");
      n.setAttribute("data-key", "code-line-number");
      n.setAttribute("data-old-line-number", String(i + 1));
      if (i !== 1) n.setAttribute("data-new-line-number", String(i + 1));
      cell.prepend(n);
    });
    expect(nativeChangeRuns(document)).toHaveLength(1);
  });
});

describe("change counts and navigation", () => {
  const before = "Intro.\n\nOne two three four.\n\nOld block here.\n\n- a\n- b\n";
  const after = "Intro.\n\nOne two three five.\n\n- a\n- b\n- c\n\nNew block.\n";
  let view: HTMLElement;

  const newView = () => buildView({ ops: diffMarkdown(before, after), oldFile: { ...FILE, commit: "base000" }, newFile: FILE, banners: [] });

  /** jsdom has no layout: gives each change of the view a box at its position in the view. */
  function layOut(root: ParentNode): void {
    const changes = Array.from(root.querySelectorAll<HTMLElement>(".brx-block-modified, .brx-block-added, .brx-block-removed, .brx-li-added"));
    changes.forEach((el, i) => {
      el.getClientRects = () => [new DOMRect(0, 100 + i * 200, 10, 20)] as unknown as DOMRectList;
      el.getBoundingClientRect = () => new DOMRect(0, 100 + i * 200, 10, 20);
    });
  }

  beforeEach(() => {
    document.body.replaceChildren();
    view = newView();
    document.body.append(view);
    layOut(view);
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  /** The buttons of `of` as in the header of the modal of "View entire file", above it (R43, D55). */
  function toolsOf(of: Element): HTMLElement {
    const tools = createViewTools(document, () => of, { entire: false, nav: true, header: false });
    of.before(tools.root);
    return tools.root;
  }

  it("counts changed, added, and removed blocks and list items (R22)", () => {
    expect(texts(view, ".brx-count")).toEqual(["1 changed", "2 added", "1 removed"]);
    expect(view.querySelector(".brx-count-zero")).toBeNull();
  });

  it("goes through the changes in document order and back (R23)", () => {
    const seen = () => document.querySelector(`.${CURRENT_CLASS}`)?.textContent?.replace(/\s+/g, " ").trim();
    goToChange(document, 1);
    expect(seen()).toBe("One two three fourfive.");
    goToChange(document, 1);
    expect(seen()).toBe("Old block here.");
    goToChange(document, 1);
    expect(seen()).toBe("c");
    goToChange(document, 1);
    expect(seen()).toBe("New block.");
    expect(goToChange(document, 1)).toBeNull();
    goToChange(document, -1);
    expect(seen()).toBe("c");
    expect(document.querySelectorAll(`.${CURRENT_CLASS}`)).toHaveLength(1);
  });

  it("goes through rich changes and Bitbucket's change runs in document order (R32)", () => {
    // Bitbucket's diff of another file, after the rich view.
    const diff = bitbucketDiff(" -+ |- ");
    document.body.append(diff);
    const rows = Array.from(diff.querySelectorAll<HTMLElement>('[role="row"]'));
    // Below the rich changes (100 to 700) and inside jsdom's 768 px window: the stubbed scrollIntoView does not scroll.
    rows.forEach((row, i) => {
      row.getClientRects = () => [new DOMRect(0, 710 + i * 10, 10, 8)] as unknown as DOMRectList;
      row.getBoundingClientRect = () => new DOMRect(0, 710 + i * 10, 10, 8);
    });
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) {
      const target = goToChange(document, 1);
      if (!target) break;
      seen.push(target.hasAttribute(CURRENT_ROW_ATTR) ? `rows:${document.querySelectorAll(`[${CURRENT_ROW_ATTR}]`).length}` : "rich");
    }
    expect(seen).toEqual(["rich", "rich", "rich", "rich", "rows:2", "rows:1"]);
    // Bitbucket's row keeps its own tabindex and gets the focus.
    const last = document.querySelector<HTMLElement>(`[${CURRENT_ROW_ATTR}]`);
    expect(document.activeElement).toBe(last);
    expect(last?.getAttribute("tabindex")).toBe("-1");
    goToChange(document, -1);
    expect(document.querySelectorAll(`[${CURRENT_ROW_ATTR}]`)).toHaveLength(2);
    expect(last?.hasAttribute(CURRENT_ROW_ATTR)).toBe(false);
    expect(last?.getAttribute("tabindex")).toBe("-1");
    expect(document.querySelector(`.${CURRENT_CLASS}`)).toBeNull();
  });

  it("goes only through the changes in an open modal dialog (R29)", () => {
    const behind = goToChange(document, 1);
    // Bitbucket's modal of "View entire file" with a rich view, in a portal after the card.
    const modal = document.createElement("section");
    modal.setAttribute("data-testid", "modal-dialog");
    const inModal = newView();
    modal.append(inModal);
    document.body.append(modal);
    layOut(inModal);
    const first = goToChange(document, 1);
    expect(inModal.contains(first)).toBe(true);
    expect(inModal.querySelector(`.${CURRENT_CLASS}`)?.classList.contains("brx-block-modified")).toBe(true);
    expect(goToChange(document, 1)?.textContent?.trim()).toBe("Old block here.");
    expect(modal.querySelectorAll(`.${CURRENT_CLASS}`)).toHaveLength(1);
    // The change behind the modal keeps its mark.
    expect(behind?.classList.contains(CURRENT_CLASS)).toBe(true);
    // A modal without changes, for example the shortcut dialog: the page behind does not scroll.
    modal.replaceChildren();
    expect(goToChange(document, 1)).toBeNull();
  });

  it("moves the keyboard focus to the change on a key, but not from a button (D35)", () => {
    // A click focuses Bitbucket's tab panel; a key press would show its focus ring.
    const panel = document.createElement("div");
    panel.tabIndex = -1;
    document.body.prepend(panel);
    panel.focus();
    const first = goToChange(document, 1);
    expect(document.activeElement).toBe(first);
    expect(first?.getAttribute("tabindex")).toBe("-1");
    const second = goToChange(document, 1);
    expect(document.activeElement).toBe(second);
    expect(first?.hasAttribute("tabindex")).toBe(false);
    const button = toolsOf(view).querySelector<HTMLButtonElement>('.brx-nav-button[data-direction="1"]') as HTMLButtonElement;
    button.focus();
    button.click();
    expect(document.activeElement).toBe(button);
  });

  it("goes to the next change from a button click in the modal header (R23, R43)", () => {
    expect(view.querySelector(".brx-nav-button")).toBeNull();
    toolsOf(view).querySelector<HTMLButtonElement>('.brx-nav-button[data-direction="1"]')?.click();
    expect(document.querySelector(`.${CURRENT_CLASS}`)?.classList.contains("brx-block-modified")).toBe(true);
  });

  it("disables the buttons and dims the counts when nothing changed", () => {
    const same = buildView({ ops: diffMarkdown("Same.\n", "Same.\n"), oldFile: FILE, newFile: FILE, banners: [] });
    expect(texts(same, ".brx-count-zero")).toEqual(["0 changed", "0 added", "0 removed"]);
    const buttons = Array.from(toolsOf(same).querySelectorAll<HTMLButtonElement>(".brx-nav-button"));
    expect(buttons.map((b) => b.disabled)).toEqual([true, true]);
    expect(buttons.map((b) => b.getAttribute("title"))).toEqual(["Next change (e)", "Previous change (Shift + e)"]);
    expect(Array.from(toolsOf(view).querySelectorAll<HTMLButtonElement>(".brx-nav-button"), (b) => b.disabled)).toEqual([false, false]);
  });
});

describe("file tree that follows the keys (R44, D56)", () => {
  const PATHS = Array.from({ length: 20 }, (_, i) => `src/file-${String(i).padStart(2, "0")}.ts`);
  const top = (tree: FileTree, i: number) => tree.entry(PATHS[i] as string).getBoundingClientRect().top;
  const bottom = (tree: FileTree, i: number) => tree.entry(PATHS[i] as string).getBoundingClientRect().bottom;

  afterEach(() => document.body.replaceChildren());

  describe("keys", () => {
    const key = (init: KeyboardEventInit, target?: Element) => {
      const event = new KeyboardEvent("keypress", { bubbles: true, ...init });
      if (target) Object.defineProperty(event, "target", { value: target });
      return fileSwitchKey(event);
    };

    it("takes Bitbucket's j forward and k back (R44)", () => {
      expect(key({ key: "j" })).toBe(1);
      expect(key({ key: "k" })).toBe(-1);
    });

    it("takes Bitbucket's v forward: it goes on to the next file that is not viewed (R44)", () => {
      expect(key({ key: "v" })).toBe(1);
      expect(key({ key: "v", metaKey: true })).toBeNull();
      expect(key({ key: "v" }, document.createElement("textarea"))).toBeNull();
    });

    it("ignores other keys, modifiers, and text fields (R44)", () => {
      expect(key({ key: "J", shiftKey: true })).toBeNull();
      expect(key({ key: "V", shiftKey: true })).toBeNull();
      expect(key({ key: "e" })).toBeNull();
      expect(key({ key: "j", ctrlKey: true })).toBeNull();
      expect(key({ key: "k", metaKey: true })).toBeNull();
      expect(key({ key: "j", altKey: true })).toBeNull();
      expect(key({ key: "j" }, document.createElement("input"))).toBeNull();
    });
  });

  describe("tree lookup (D56)", () => {
    it("finds the entry of a path, also when the link is encoded", () => {
      const tree = addFileTree(["docs/guide.md", "docs/my%20file.md"]);
      expect(treeEntry(document, "docs/guide.md")).toBe(tree.entry("docs/guide.md"));
      expect(treeEntry(document, "docs/my file.md")).toBe(tree.entry("docs/my%20file.md"));
    });

    it("finds no entry for a file in a collapsed folder or without a tree", () => {
      expect(treeEntry(document, "docs/guide.md")).toBeNull();
      addFileTree(["docs/guide.md"]);
      // A collapsed folder has no list of its files in the DOM.
      expect(treeEntry(document, "docs/hidden/readme.md")).toBeNull();
    });

    it("takes the nearest ancestor that scrolls as the scroll container", () => {
      const tree = addFileTree(["docs/guide.md"]);
      expect(treeScroller(tree.entry("docs/guide.md"))).toBe(tree.scroller);
      tree.scroller.style.overflowY = "visible";
      expect(treeScroller(tree.entry("docs/guide.md"))).toBeNull();
    });
  });

  describe("scroll (R44, D56)", () => {
    // The visible part is y 100–300; entry i is at 148 + 24 i before a scroll.

    it("forward, scrolls down by the smallest distance that shows the entry and the next three files", () => {
      const tree = addFileTree(PATHS);
      expect(TREE_AHEAD).toBe(3);
      expect(showInTree(document, PATHS[5] as string, 1)).toBe(true);
      expect(bottom(tree, 8)).toBe(300);
      expect(top(tree, 5)).toBeGreaterThanOrEqual(100);
    });

    it("back, scrolls up by the smallest distance that shows the entry and the three files before it", () => {
      const tree = addFileTree(PATHS);
      tree.scroller.scrollTop = 300;
      expect(showInTree(document, PATHS[10] as string, -1)).toBe(true);
      expect(top(tree, 7)).toBe(100);
      expect(bottom(tree, 10)).toBeLessThanOrEqual(300);
    });

    it("shows fewer files at the end and at the start of the list", () => {
      const tree = addFileTree(PATHS);
      expect(showInTree(document, PATHS[18] as string, 1)).toBe(true);
      expect(bottom(tree, 19)).toBe(300);
      expect(showInTree(document, PATHS[1] as string, -1)).toBe(true);
      expect(top(tree, 0)).toBe(100);
    });

    it("counts files, not folder rows, and shows the folder rows between them", () => {
      const tree = addFileTree(PATHS);
      // A folder row of 24 px before entry 7 moves the entries 7–19 down.
      for (const i of [7, 8, 9, 10]) {
        const entry = tree.entry(PATHS[i] as string);
        const box = entry.getBoundingClientRect.bind(entry);
        entry.getBoundingClientRect = () => {
          const r = box();
          return new DOMRect(r.x, r.y + 24, r.width, r.height);
        };
      }
      expect(showInTree(document, PATHS[5] as string, 1)).toBe(true);
      expect(bottom(tree, 8)).toBe(300);
    });

    it("does not move when the entry and the next files are in view, or for a missing entry or a hidden tree", () => {
      const tree = addFileTree(PATHS);
      expect(showInTree(document, PATHS[1] as string, 1)).toBe(false);
      expect(showInTree(document, PATHS[4] as string, -1)).toBe(false);
      expect(showInTree(document, "src/missing.ts", 1)).toBe(false);
      tree.entry(PATHS[10] as string).getClientRects = () => [] as unknown as DOMRectList;
      expect(showInTree(document, PATHS[10] as string, 1)).toBe(false);
      expect(tree.scroller.scrollTop).toBe(0);
    });

    it("keeps the entry at the edge opposite to the direction when the view is too short for all files", () => {
      const tree = addFileTree(PATHS, { top: 100, height: 60 });
      expect(showInTree(document, PATHS[10] as string, 1)).toBe(true);
      expect(top(tree, 10)).toBe(100);
      expect(showInTree(document, PATHS[3] as string, -1)).toBe(true);
      expect(bottom(tree, 3)).toBe(160);
    });

    it("forward, puts an entry above the view at the top edge", () => {
      const tree = addFileTree(PATHS);
      tree.scroller.scrollTop = 400;
      expect(showInTree(document, PATHS[5] as string, 1)).toBe(true);
      expect(top(tree, 5)).toBe(100);
    });

    it("clips the visible part to the window", () => {
      // The container reaches from y = 600 below the bottom of the window (768 px in jsdom).
      const tree = addFileTree(PATHS, { top: 600, height: 400 });
      expect(window.innerHeight).toBe(768);
      expect(showInTree(document, PATHS[2] as string, 1)).toBe(true);
      expect(bottom(tree, 5)).toBe(768);
    });

    it("does not clip the top to the window, where Bitbucket's sticky tree is above it for a moment after j", () => {
      // Live on 2026-12-03: the container is at y = -122 in the task after j, and sticks at y = 229 later.
      const tree = addFileTree(PATHS, { top: -122, height: 150 });
      expect(showInTree(document, PATHS[11] as string, 1)).toBe(true);
      expect(bottom(tree, 14)).toBe(28);
      expect(top(tree, 11)).toBeGreaterThanOrEqual(-122);
    });

    it("scrolls only the tree container and leaves the page and the focus", () => {
      const tree = addFileTree(PATHS);
      const button = document.createElement("button");
      document.body.append(button);
      button.focus();
      const scrollIntoView = vi.fn();
      Element.prototype.scrollIntoView = scrollIntoView;
      const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
      try {
        expect(showInTree(document, PATHS[15] as string, 1)).toBe(true);
        expect(tree.scroller.scrollTop).toBeGreaterThan(0);
        expect(scrollIntoView).not.toHaveBeenCalled();
        expect(scrollTo).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(button);
      } finally {
        scrollTo.mockRestore();
        delete (Element.prototype as Partial<Element>).scrollIntoView;
      }
    });
  });
});
