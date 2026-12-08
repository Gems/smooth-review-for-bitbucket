// Side-by-side layout of the rich diff (spec R30, R31, R46, D33, D34): the old
// document on the left and the new one on the right. Each block operation,
// list item, and table pair is one row, so the two sides stay aligned.
import type { Tokens } from "marked";
import { FRONT_MATTER, type Block, type BlockOp, type FrontMatterToken } from "../markdown/blocks";
import { FRONT_MATTER_CLASS, renderListItem, renderTokens, type FileRef } from "../markdown/render";
import { markAll, markCodeSides, markTableSides, markWordSides, type SideMarks } from "../markdown/words";
import { collapseUnchanged, expandAll, isEntireFile } from "./gaps";
import { wrapForTextWidth } from "./text-width";
import { buildView, el, listContainer, notesEl, renderWhole, SPLIT_CLASS, SPLIT_VIEW_CLASS, startOf, type ViewInput } from "./views";

export { SPLIT_CLASS, SPLIT_VIEW_CLASS };

/** Bitbucket's diff layout that the rich diff follows (spec R30). */
export type Layout = "unified" | "split";

type ModifiedOp = Extract<BlockOp, { op: "modified" }>;
type ListOp = Extract<BlockOp, { op: "list" }>;

function renderBlock(block: Block, file: FileRef | null): DocumentFragment {
  return renderTokens([block.token], file);
}

function sideEl(doc: Document, side: "old" | "new", content: Node | null): HTMLElement {
  const box = el(doc, "div", `brx-sbs-side brx-sbs-${side}`);
  if (content) box.append(content);
  else box.classList.add("brx-sbs-empty");
  return box;
}

/**
 * One row with the old content on the left and the new content on the right.
 * The row has the change class (for example brx-block-added), so the change
 * counts and the navigation see one change per row.
 */
function row(doc: Document, className: string, oldContent: Node | null, newContent: Node | null, notes: string[] = []): HTMLElement {
  const box = el(doc, "div", `brx-sbs-row ${className}`);
  const n = notesEl(doc, notes);
  if (n) box.append(n);
  box.append(sideEl(doc, "old", oldContent), sideEl(doc, "new", newContent));
  return box;
}

/** Side marks for a modified block pair; null to fall back to a removed and an added row. */
function markSides(op: ModifiedOp, input: ViewInput, doc: Document): SideMarks<Node> | null {
  const { oldFile, newFile, options = {} } = input;
  const type = op.new.token.type;
  if (type === "code") {
    const a = op.old.token as Tokens.Code;
    const b = op.new.token as Tokens.Code;
    return markCodeSides(a.text, b.text, b.lang, doc, options);
  }
  if (type === FRONT_MATTER) {
    const a = op.old.token as FrontMatterToken;
    const b = op.new.token as FrontMatterToken;
    const marks = markCodeSides(a.text, b.text, "yaml", doc, options);
    marks.old.classList.add(FRONT_MATTER_CLASS);
    marks.new.classList.add(FRONT_MATTER_CLASS);
    return marks;
  }
  const oldFrag = renderBlock(op.old, oldFile);
  const newFrag = renderBlock(op.new, newFile);
  return type === "table" ? markTableSides(oldFrag, newFrag, options) : markWordSides(oldFrag, newFrag);
}

/**
 * A table pair. The two tables have the same rows (markTableSides adds filler
 * rows), and the rows share their heights across the sides through CSS
 * subgrid (D34). The custom properties give the grid its numbers of rows and columns.
 */
function tableRow(doc: Document, marks: SideMarks<Node>, notes: string[]): HTMLElement {
  const table = (marks.new as ParentNode).querySelector("table");
  const pair = el(doc, "div", "brx-sbs-pair");
  pair.style.setProperty("--brx-rows", String(table?.rows.length ?? 1));
  pair.style.setProperty("--brx-cols", String(table?.rows[0]?.cells.length ?? 1));
  pair.append(sideEl(doc, "old", marks.old), sideEl(doc, "new", marks.new));
  const box = el(doc, "div", "brx-sbs-row brx-block-modified brx-sbs-table");
  const n = notesEl(doc, notes);
  if (n) box.append(n);
  box.append(pair);
  return box;
}

/** A list: one row per item operation, numbered by the old list on the left and by the new list on the right. */
function listRows(op: ListOp, oldFile: FileRef | null, newFile: FileRef | null, doc: Document): HTMLElement {
  const oldList = op.old.token as Tokens.List;
  const newList = op.new.token as Tokens.List;
  // A list with a note (for example, bulleted to numbered) is a changed block; its items have their own bars.
  const group = el(doc, "div", `brx-sbs-list brx-block-${op.notes.length > 0 ? "modified" : "list"}`);
  const n = notesEl(doc, op.notes);
  if (n) group.append(n);

  let oldNumber = startOf(oldList);
  let newNumber = startOf(newList);
  const wrap = (list: Tokens.List, li: HTMLLIElement | null, number: number): HTMLElement | null => {
    if (!li) return null;
    if (list.ordered) li.value = number;
    const container = listContainer(doc, list);
    container.append(li);
    return container;
  };
  const add = (kind: string, oldLi: HTMLLIElement | null, newLi: HTMLLIElement | null, notes: string[] = []) => {
    const left = wrap(oldList, oldLi, oldNumber);
    const right = wrap(newList, newLi, newNumber);
    if (oldLi) oldNumber++;
    if (newLi) newNumber++;
    group.append(row(doc, `brx-sbs-item brx-li-${kind}`, left, right, notes));
  };
  const oldItem = (b: Block) => renderListItem(oldList, b.token as Tokens.ListItem, oldFile);
  const newItem = (b: Block) => renderListItem(newList, b.token as Tokens.ListItem, newFile);
  // A fully removed or added item has its content marked (R46).
  const removed = (b: Block) => add("removed", markAll(oldItem(b), "removed"), null);
  const added = (b: Block) => add("added", null, markAll(newItem(b), "added"));

  for (const item of op.items) {
    switch (item.op) {
      case "equal":
        add("equal", oldItem(item.old), newItem(item.new));
        break;
      case "removed":
        removed(item.old);
        break;
      case "added":
        added(item.new);
        break;
      case "modified":
      case "list": {
        const marks = markWordSides(oldItem(item.old), newItem(item.new));
        if (marks) {
          add("modified", marks.old, marks.new, item.notes);
        } else {
          removed(item.old);
          added(item.new);
        }
        break;
      }
    }
  }
  return group;
}

/** Builds the side-by-side document of one file (spec R31). */
export function buildSideBySide(input: ViewInput, doc: Document = document): HTMLElement {
  const root = el(doc, "div", `brx-doc ${SPLIT_CLASS}`);
  const { oldFile, newFile } = input;
  for (const op of input.ops) {
    if (op.op === "equal") {
      root.append(row(doc, "brx-block-equal", renderBlock(op.old, oldFile), renderBlock(op.new, newFile)));
    } else if (op.op === "removed") {
      root.append(row(doc, "brx-block-removed", renderWhole(op.old, input, "removed"), null));
    } else if (op.op === "added") {
      root.append(row(doc, "brx-block-added", null, renderWhole(op.new, input, "added")));
    } else if (op.op === "modified") {
      const marks = markSides(op, input, doc);
      if (!marks) {
        root.append(row(doc, "brx-block-removed", renderWhole(op.old, input, "removed"), null));
        root.append(row(doc, "brx-block-added", null, renderWhole(op.new, input, "added")));
      } else if (op.new.token.type === "table") {
        root.append(tableRow(doc, marks, op.notes));
      } else {
        // A changed source with the same rendered text has the bar and no marks (R20).
        root.append(row(doc, "brx-block-modified", marks.old, marks.new, op.notes));
      }
    } else {
      root.append(listRows(op, oldFile, newFile, doc));
    }
  }
  wrapForTextWidth(root);
  return root;
}

type ViewState = { input: ViewInput; doc: Document; layout: Layout; bodies: Map<Layout, HTMLElement> };

const states = new WeakMap<Node, ViewState>();

/**
 * Builds the rich diff view of one file in the unified layout and keeps its
 * input, so that the function applyLayout can show it side by side later.
 */
export function buildRichView(input: ViewInput, doc: Document = document): HTMLElement {
  const view = buildView(input, doc);
  const body = view.querySelector<HTMLElement>(":scope > .brx-doc");
  if (body) states.set(view, { input, doc, layout: "unified", bodies: new Map([["unified", body]]) });
  return view;
}

/** A new view with the input of a view of the function buildRichView, or null for another node. */
export function copyRichView(view: Node): HTMLElement | null {
  const state = states.get(view);
  return state ? buildRichView(state.input, state.doc) : null;
}

/**
 * Shows a view of the function buildRichView in the unified or the side-by-side
 * layout (spec R30). The side-by-side document is built on first use and kept.
 * The shown document gets the view's entire-file state: all blocks, or the
 * changes with collapsed gaps (R28, R29); gaps opened in the other layout close.
 * Other nodes are not changed. If the build fails, the view stays unified.
 */
export function applyLayout(view: Node, layout: Layout): void {
  const state = states.get(view);
  if (!state || state.layout === layout) return;
  let next = state.bodies.get(layout);
  if (!next) {
    try {
      next = buildSideBySide(state.input, state.doc);
    } catch (err) {
      console.error("[brx] side-by-side layout failed", err);
      return;
    }
    state.bodies.set(layout, next);
  }
  if (isEntireFile(view as Element)) expandAll(next);
  else collapseUnchanged(next);
  state.bodies.get(state.layout)?.replaceWith(next);
  state.layout = layout;
  (view as Element).classList.toggle(SPLIT_VIEW_CLASS, layout === "split");
}
