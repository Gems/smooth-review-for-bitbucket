// The rich diff view built from block operations (spec "Views").
import type { Tokens } from "marked";
import { FRONT_MATTER, type Block, type BlockOp, type DiffOptions, type FrontMatterToken } from "../markdown/blocks";
import { FRONT_MATTER_CLASS, loadGatedImage, renderListItem, renderTokens, type FileRef } from "../markdown/render";
import { markAll, markCodeLines, markTable, markWords, type MarkResult, type WholeKind } from "../markdown/words";
import { collapseUnchanged, ENTIRE_BUTTON_CLASS, expandGap, GAP_BUTTON_CLASS, isEntireFile, setEntireFile, type Expand } from "./gaps";
import { CHANGE_KINDS, countChanges, goToChange, SHORTCUTS, type ChangeKind, type Direction } from "./navigate";
import { keepHeaderEvents, strokeIcon } from "./switch";
import { DISABLED_ATTR, stepTextWidth, syncWidthButtons, textWidthOf, WIDTH_BUTTON_CLASS, widthButtons, wrapForTextWidth } from "./text-width";

/** Class of the side-by-side document. */
export const SPLIT_CLASS = "brx-sbs";
/** Class of a view that shows the side-by-side document. */
export const SPLIT_VIEW_CLASS = "brx-content-sbs";

export type ViewInput = {
  ops: BlockOp[];
  oldFile: FileRef | null;
  newFile: FileRef | null;
  /** Notes shown above the document, for example "Renamed from a.md". */
  banners: string[];
  /** The options of the block alignment that gave `ops`; code lines and table rows compare with the same rule (spec R40, D52). */
  options?: DiffOptions;
};

export const COMMENTS_NOTE = "Inline comments are visible only in Diff mode.";

const KIND_LABELS: Record<ChangeKind, string> = { modified: "changed", added: "added", removed: "removed" };

/** Navigation buttons: next change first in the modal (↓↑); the filter bar shows them the other way round (R45). The icons are arrows down and up (D55, D57). */
export const NAV_BUTTONS: Array<{ direction: Direction; label: string; keys: string[]; paths: string[] }> = [
  { direction: 1, label: "Next change", keys: SHORTCUTS.next, paths: ["M8 2.5v11", "M3.75 9.25 8 13.5l4.25-4.25"] },
  { direction: -1, label: "Previous change", keys: SHORTCUTS.previous, paths: ["M8 13.5v-11", "M3.75 6.75 8 2.5l4.25 4.25"] },
];

/** The icon of Entire file: two chevrons away from a dashed line (D55). */
const ENTIRE_ICON = ["M5 4.75 8 1.75l3 3", "M5 11.25 8 14.25l3-3", "M3 8h1.5", "M7.25 8h1.5", "M11.5 8h1.5"];

/** The buttons of a rich view in Bitbucket's file header (spec R43, D55). */
export const TOOLS_CLASS = "brx-tools";
/** The buttons ↑ and ↓ in Bitbucket's filter bar (spec R45, D57). */
export const CHANGE_NAV_CLASS = "brx-change-nav";
/** On the buttons ↑ and ↓ while they are between Bitbucket's file buttons (D57). */
export const CHANGE_NAV_BETWEEN_CLASS = "brx-change-nav-between";

export function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string) {
  const e = doc.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function renderBlock(block: Block, file: FileRef | null): DocumentFragment {
  return renderTokens([block.token], file);
}

/**
 * A fully added or removed block with all its content marked instead of a tint
 * (spec R46, D59). In an added or removed file (R4), one file reference is
 * missing, and the block has no marks: only its bar shows the change.
 */
export function renderWhole(block: Block, input: ViewInput, kind: WholeKind): DocumentFragment {
  const node = renderBlock(block, kind === "added" ? input.newFile : input.oldFile);
  return input.oldFile && input.newFile ? markAll(node, kind) : node;
}

/** Word, line, or cell marks for a modified block pair; null to fall back to removed + added. */
function markPair(op: Extract<BlockOp, { op: "modified" }>, input: ViewInput, doc: Document): MarkResult<Node> | null {
  const { oldFile, newFile, options = {} } = input;
  const type = op.new.token.type;
  if (type === "code") {
    const a = op.old.token as Tokens.Code;
    const b = op.new.token as Tokens.Code;
    return markCodeLines(a.text, b.text, b.lang, doc, options);
  }
  if (type === FRONT_MATTER) {
    const a = op.old.token as FrontMatterToken;
    const b = op.new.token as FrontMatterToken;
    const marks = markCodeLines(a.text, b.text, "yaml", doc, options);
    marks.unified.classList.add(FRONT_MATTER_CLASS);
    return marks;
  }
  const oldFrag = renderBlock(op.old, oldFile);
  const newFrag = renderBlock(op.new, newFile);
  return type === "table" ? markTable(oldFrag, newFrag, options) : markWords(oldFrag, newFrag);
}

export function notesEl(doc: Document, notes: string[]): HTMLElement | null {
  if (notes.length === 0) return null;
  const box = el(doc, "div", "brx-notes");
  for (const n of notes) box.append(el(doc, "div", "brx-note", n));
  return box;
}

function blockBox(doc: Document, kind: string, content: Node, notes: string[] = []): HTMLElement {
  const box = el(doc, "div", `brx-block brx-block-${kind}`);
  const n = notesEl(doc, notes);
  if (n) box.append(n);
  box.append(content);
  return box;
}

type ItemRender = { li: HTMLLIElement; kind: string; notes: string[] };

/** Renders the item operations of a list in document order. */
function listItems(op: Extract<BlockOp, { op: "list" }>, oldFile: FileRef | null, newFile: FileRef | null): ItemRender[] {
  const oldList = op.old.token as Tokens.List;
  const newList = op.new.token as Tokens.List;
  const oldItem = (b: Block) => renderListItem(oldList, b.token as Tokens.ListItem, oldFile);
  const newItem = (b: Block) => renderListItem(newList, b.token as Tokens.ListItem, newFile);
  // A fully removed or added item has its content marked (R46).
  const removed = (b: Block): ItemRender => ({ li: markAll(oldItem(b), "removed"), kind: "removed", notes: [] });
  const added = (b: Block): ItemRender => ({ li: markAll(newItem(b), "added"), kind: "added", notes: [] });
  const out: ItemRender[] = [];
  for (const item of op.items) {
    switch (item.op) {
      case "equal":
        out.push({ li: newItem(item.new), kind: "equal", notes: [] });
        break;
      case "removed":
        out.push(removed(item.old));
        break;
      case "added":
        out.push(added(item.new));
        break;
      case "modified":
      case "list": {
        const marks = markWords(oldItem(item.old), newItem(item.new));
        if (!marks) {
          out.push(removed(item.old), added(item.new));
        } else {
          // A changed source with the same rendered text has the bar and no marks (R20).
          out.push({ li: marks.unified, kind: "modified", notes: item.notes });
        }
        break;
      }
    }
  }
  return out;
}

export function listContainer(doc: Document, list: Tokens.List): HTMLOListElement | HTMLUListElement {
  if (!list.ordered) return el(doc, "ul", "brx-list");
  const ol = el(doc, "ol", "brx-list");
  if (typeof list.start === "number" && list.start !== 1) ol.start = list.start;
  return ol;
}

function fillList(container: HTMLOListElement | HTMLUListElement, items: ItemRender[], numbered: boolean, start: number): void {
  let n = start;
  for (const item of items) {
    item.li.classList.add(`brx-li-${item.kind}`);
    if (numbered) {
      if (item.kind === "removed") item.li.classList.add("brx-li-unnumbered");
      else item.li.value = n++;
    }
    const notes = notesEl(container.ownerDocument, item.notes);
    if (notes) item.li.prepend(notes);
    container.append(item.li);
  }
}

export function startOf(list: Tokens.List): number {
  return typeof list.start === "number" ? list.start : 1;
}

function documentView(input: ViewInput, doc: Document): HTMLElement {
  const root = el(doc, "div", "brx-doc");
  for (const op of input.ops) {
    if (op.op === "equal") {
      root.append(blockBox(doc, "equal", renderBlock(op.new, input.newFile)));
    } else if (op.op === "removed") {
      root.append(blockBox(doc, "removed", renderWhole(op.old, input, "removed")));
    } else if (op.op === "added") {
      root.append(blockBox(doc, "added", renderWhole(op.new, input, "added")));
    } else if (op.op === "modified") {
      const marks = markPair(op, input, doc);
      if (!marks) {
        root.append(blockBox(doc, "removed", renderWhole(op.old, input, "removed")));
        root.append(blockBox(doc, "added", renderWhole(op.new, input, "added")));
      } else {
        // A changed source with the same rendered text has the bar and no marks (R20).
        root.append(blockBox(doc, "modified", marks.unified, op.notes));
      }
    } else {
      const newList = op.new.token as Tokens.List;
      const container = listContainer(doc, newList);
      fillList(container, listItems(op, input.oldFile, input.newFile), newList.ordered, startOf(newList));
      // A list with a note (for example, bulleted to numbered) is a changed block; its items have their own bars.
      root.append(blockBox(doc, op.notes.length > 0 ? "modified" : "list", container, op.notes));
    }
  }
  return root;
}

/** Counts of changed, added, and removed blocks (spec R22). */
function summaryEl(doc: Document, counts: Record<ChangeKind, number>): HTMLElement {
  const box = el(doc, "div", "brx-summary");
  for (const kind of CHANGE_KINDS) {
    const n = counts[kind];
    box.append(el(doc, "span", `brx-count brx-count-${kind}${n === 0 ? " brx-count-zero" : ""}`, `${n} ${KIND_LABELS[kind]}`));
  }
  return box;
}

/** Buttons that go to the next and the previous change (spec R23), in the order of `buttons`. */
function navEl<K extends "div" | "span">(doc: Document, tag: K, className: string, buttons = NAV_BUTTONS): HTMLElementTagNameMap[K] {
  const box = el(doc, tag, className);
  for (const { direction, label, keys, paths } of buttons) {
    const b = el(doc, "button", "brx-nav-button");
    b.type = "button";
    b.dataset["direction"] = String(direction);
    b.title = `${label} (${keys.join(" + ")})`;
    b.setAttribute("aria-label", label);
    b.append(strokeIcon(doc, paths));
    box.append(b);
  }
  return box;
}

/**
 * The buttons ↑ and ↓ of Bitbucket's filter bar (spec R45, D57): previous
 * change first, so that the order is ←, ↑, ↓, → with Bitbucket's file buttons.
 * A click calls `onStep` with its direction and its button.
 */
export function createChangeNav(doc: Document, onStep: (direction: Direction, button: HTMLButtonElement) => void): HTMLElement {
  const box = navEl(doc, "span", CHANGE_NAV_CLASS, [...NAV_BUTTONS].reverse());
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "Change navigation");
  box.addEventListener("click", (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>(".brx-nav-button");
    if (button) onStep(button.dataset["direction"] === "-1" ? -1 : 1, button);
  });
  return box;
}

/** Toggle between only the changes with their context and the entire file (spec R28, R29). */
function entireButton(doc: Document): HTMLButtonElement {
  const b = el(doc, "button", ENTIRE_BUTTON_CLASS);
  b.type = "button";
  b.title = "Show the entire file, or only the changes";
  b.setAttribute("aria-label", "Entire file");
  b.setAttribute("aria-pressed", "false");
  b.append(strokeIcon(doc, ENTIRE_ICON));
  return b;
}

export type ViewTools = {
  root: HTMLElement;
  /** Shows the state of the view: the width, the entire-file state, and whether it has changes. */
  sync(): void;
};

/**
 * The buttons of a rich view for Bitbucket's file header (spec R43, D55):
 * Narrower text and Wider text (R41), Entire file (R29) when `entire` is
 * true, and next and previous change (R23) when `nav` is true: only in the
 * modal of "View entire file", which covers the filter bar of R45. They act
 * on the view that `view` gives. In a file header, `header` keeps the events
 * that collapse the file; the modal has no such header.
 */
export function createViewTools(
  doc: Document,
  view: () => Element | null,
  options: { entire: boolean; nav: boolean; header: boolean },
): ViewTools {
  const root = el(doc, "div", TOOLS_CLASS);
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", "Rich diff");
  if (options.header) keepHeaderEvents(root);
  const toggle = options.entire ? entireButton(doc) : null;
  root.append(widthButtons(doc), ...(toggle ? [toggle] : []), ...(options.nav ? [navEl(doc, "div", "brx-nav")] : []));

  const sync = () => {
    const current = view();
    // Without a rendered view (loading, error), all buttons are disabled (R43, D55).
    if (current) root.removeAttribute(DISABLED_ATTR);
    else root.setAttribute(DISABLED_ATTR, "true");
    syncWidthButtons(root, textWidthOf(doc));
    if (toggle) {
      toggle.disabled = current === null;
      toggle.setAttribute("aria-pressed", String(current !== null && isEntireFile(current)));
    }
    const body = current?.querySelector(":scope > .brx-doc");
    const counts = body ? countChanges(body) : null;
    const enabled = counts !== null && counts.modified + counts.added + counts.removed > 0;
    for (const b of Array.from(root.querySelectorAll<HTMLButtonElement>(".brx-nav-button"))) b.disabled = !enabled;
  };

  root.addEventListener("click", (event) => {
    const target = event.target as Element | null;
    const current = view();
    if (!target || !current) return;
    const nav = target.closest<HTMLButtonElement>(".brx-nav-button");
    if (nav) goToChange(doc, nav.dataset["direction"] === "-1" ? -1 : 1, nav);
    const width = target.closest<HTMLButtonElement>(`.${WIDTH_BUTTON_CLASS}`);
    if (width) stepTextWidth(current, width.dataset["direction"] === "-1" ? -1 : 1, current.classList.contains(SPLIT_VIEW_CLASS) ? 2 : 1);
    if (target.closest(`.${ENTIRE_BUTTON_CLASS}`)) {
      setEntireFile(current, !isEntireFile(current));
      sync();
    }
  });
  sync();
  return { root, sync };
}

/**
 * Builds the rich diff view of one file: the changes with their context; runs
 * of unchanged blocks are collapsed. The top row has the notes and the counts;
 * the buttons are in the file header (createViewTools, R43).
 */
export function buildView(input: ViewInput, doc: Document = document): HTMLElement {
  const view = el(doc, "div", "brx-content");
  const body = documentView(input, doc);
  wrapForTextWidth(body);
  const counts = countChanges(body);
  const head = el(doc, "div", "brx-banners");
  for (const b of input.banners) head.append(el(doc, "div", "brx-banner", b));
  head.append(summaryEl(doc, counts), el(doc, "div", "brx-banner", COMMENTS_NOTE));
  collapseUnchanged(body);
  view.append(head, body);
  view.addEventListener("click", (event) => {
    const target = event.target as Element | null;
    const gate = target?.closest?.(".brx-img-gate-button")?.closest(".brx-img-gate");
    if (gate) loadGatedImage(gate);
    const gapButton = target?.closest?.<HTMLButtonElement>(`.${GAP_BUTTON_CLASS}`);
    const gap = gapButton?.parentElement;
    if (gapButton && gap) expandGap(gap, event.shiftKey ? "all" : ((gapButton.dataset["expand"] ?? "all") as Expand));
  });
  return view;
}
