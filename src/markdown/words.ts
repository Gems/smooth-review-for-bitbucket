// Word-level and line-level marks (spec R17–R20, R46, R47, D14, D17, D18, D59, D61, D62).
// Works on rendered, sanitized nodes. Builds marks with DOM methods only (I2).
import { diffArrays } from "diff";
import { align, itemScore, MIN_WORD_SIMILARITY, rowKey, similarity, withoutWhitespace, type DiffOptions, type Item } from "./blocks";
import { GATE_CLASS, GATE_SRC_ATTR, SOURCE_URL_ATTR } from "./render";
import { groupChanges, joinShortRuns } from "./runs";
import { segment } from "./segment";

/** Above this number of atoms in one block, no word marks are made (spec "Limit"). */
export const MAX_ATOMS = 5000;
export const INS_CLASS = "brx-ins";
export const DEL_CLASS = "brx-del";
export const INS_LINE_CLASS = "brx-ins-line";
export const DEL_LINE_CLASS = "brx-del-line";
/** A changed code line with word marks: only its marked words changed (spec R47). */
export const LINE_WORDS_CLASS = "brx-line-words";
/** A horizontal rule in a fully added or removed node (spec R46). */
export const INS_RULE_CLASS = "brx-ins-rule";
export const DEL_RULE_CLASS = "brx-del-rule";
export const ROW_ADDED_CLASS = "brx-tr-added";
export const ROW_REMOVED_CLASS = "brx-tr-removed";
/** Empty rows and lines that keep the two sides of a side-by-side view aligned. */
export const ROW_FILLER_CLASS = "brx-tr-filler";
export const FILLER_LINE_CLASS = "brx-filler-line";

export type MarkResult<T extends Node> = {
  /** New block with added words in <ins> and removed words inserted as <del>. */
  unified: T;
  /** False when no word or punctuation changed. */
  changed: boolean;
};

type Atom = {
  /** Compare text; a whitespace run is one space. */
  text: string;
  /** Ancestor tags up to the block root, with link and image targets. */
  sig: string;
  space: boolean;
  /** A word, a number, or an image; counts for joining short kept runs (spec D29). */
  word: boolean;
  /** Whitespace between block elements: never used as an anchor or wrapped. */
  structural: boolean;
  node: Node;
};

type Run = { kind: "equal" | "removed" | "added"; old: Atom[]; new: Atom[]; at: number };

const BLOCK_TAGS = new Set([
  "P", "UL", "OL", "LI", "PRE", "BLOCKQUOTE", "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TD", "TH",
  "H1", "H2", "H3", "H4", "H5", "H6", "HR", "DIV", "DL", "DT", "DD", "DETAILS", "SUMMARY",
]);
const SPACE_ONLY = /^\s+$/u;

function isBlockOrNone(node: Node | null): boolean {
  return node === null || (node.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has((node as Element).tagName));
}

/** The URL as written in the Markdown; the rewritten URL contains the commit. */
function sourceUrl(el: Element, attr: "href" | "src"): string | null {
  return el.getAttribute(SOURCE_URL_ATTR) ?? el.getAttribute(attr);
}

function imageAtom(el: Element, path: string[]): Atom {
  const isGate = el.classList.contains(GATE_CLASS);
  const src = (isGate ? el.getAttribute(GATE_SRC_ATTR) : sourceUrl(el, "src")) ?? "";
  const alt = isGate ? (el.querySelector(".brx-img-gate-alt")?.textContent ?? "") : (el.getAttribute("alt") ?? "");
  return { text: `[image: ${alt}]`, sig: [...path, `img(${src})`].join(">"), space: false, word: true, structural: false, node: el };
}

/** Splits a text node into one text node per segment and records an atom for each. */
function atomizeText(textNode: Text, path: string[], out: Atom[]): void {
  const data = textNode.data;
  if (!data) return;
  const structural =
    SPACE_ONLY.test(data) && isBlockOrNone(textNode.previousSibling) && isBlockOrNone(textNode.nextSibling);
  const sig = path.join(">");
  const segments = segment(data);
  let node = textNode;
  let consumed = 0;
  segments.forEach((s, k) => {
    let atomNode = node;
    if (k < segments.length - 1) {
      const rest = node.splitText(s.end - consumed);
      atomNode = node;
      node = rest;
      consumed = s.end;
    }
    out.push({ text: s.text, sig, space: s.space, word: s.wordLike, structural, node: atomNode });
  });
}

function visit(parent: Node, path: string[], out: Atom[]): void {
  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      atomizeText(child as Text, path, out);
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const el = child as Element;
      const tag = el.tagName.toLowerCase();
      if (tag === "img" || el.classList.contains(GATE_CLASS)) {
        out.push(imageAtom(el, path));
      } else if (tag === "br") {
        out.push({ text: " ", sig: path.join(">"), space: true, word: false, structural: false, node: el });
      } else if (tag === "p" && parent.nodeName === "LI") {
        // A loose list item wraps its text in <p>, a tight one does not (D46).
        visit(el, path, out);
      } else {
        visit(el, [...path, tag === "a" ? `a(${sourceUrl(el, "href") ?? ""})` : tag], out);
      }
    }
  }
}

function collect(root: Node): Atom[] {
  const out: Atom[] = [];
  visit(root, [], out);
  return out;
}

const wordCount = (atoms: Atom[]) => atoms.reduce((n, x) => (x.word ? n + 1 : n), 0);

/**
 * Diffs two atom lists. A kept run of one or two words between two larger
 * edits joins the edits (spec D29). Each edit gives one removed run, then one added run.
 */
function diffAtoms(a: Atom[], b: Atom[]): Run[] {
  const changes = diffArrays(a, b, { comparator: (x, y) => x.text === y.text && x.sig === y.sig });
  const runs: Run[] = [];
  let j = 0;
  for (const g of joinShortRuns(groupChanges(a, b, changes), wordCount)) {
    if (g.equal) {
      runs.push({ kind: "equal", old: g.old, new: g.new, at: j });
    } else {
      if (g.old.length > 0) runs.push({ kind: "removed", old: g.old, new: [], at: j });
      if (g.new.length > 0) runs.push({ kind: "added", old: [], new: g.new, at: j });
    }
    j += g.new.length;
  }
  return runs;
}

const visible = (atoms: Atom[]) => atoms.some((x) => !x.space);

/** Drops leading and trailing whitespace atoms. */
function core(atoms: Atom[]): Atom[] {
  let s = 0;
  let e = atoms.length;
  while (s < e && atoms[s]?.space) s++;
  while (e > s && atoms[e - 1]?.space) e--;
  return atoms.slice(s, e);
}

function isMark(node: Node | null): node is Element {
  return node !== null && node.nodeType === Node.ELEMENT_NODE && (node as Element).classList.contains(INS_CLASS);
}

/** Wraps atoms in mark elements (<ins> or <del>); one element per run of adjacent sibling nodes. */
function wrapAtoms(atoms: Atom[], tag: "ins" | "del", className: string): void {
  const groups: Node[][] = [];
  for (const atom of atoms) {
    if (atom.structural) {
      groups.push([]);
      continue;
    }
    const last = groups[groups.length - 1];
    const prev = last?.[last.length - 1];
    if (last && prev && prev.nextSibling === atom.node) last.push(atom.node);
    else groups.push([atom.node]);
  }
  for (const group of groups) {
    const first = group[0];
    if (!first?.parentNode) continue;
    const mark = (first.ownerDocument ?? document).createElement(tag);
    mark.className = className;
    first.parentNode.insertBefore(mark, first);
    mark.append(...group);
  }
}

/** Inline elements that removed text leaves when it sits at their edge (spec D18). */
const INLINE_TAGS = new Set(["STRONG", "B", "EM", "I", "CODE", "A", "S", "DEL", "U", "MARK", "SUB", "SUP", "SPAN", "SMALL"]);

function canLeave(parent: ParentNode | null, root: Node): parent is Element {
  if (!parent || parent === root || parent.nodeType !== Node.ELEMENT_NODE) return false;
  return isMark(parent) || INLINE_TAGS.has((parent as Element).tagName);
}

/** The outermost node that starts with this node, below the block root. */
function outerBefore(node: Node, root: Node): Node {
  let n = node;
  while (canLeave(n.parentNode, root) && n.parentNode.firstChild === n) n = n.parentNode;
  return n;
}

/** The outermost node that ends with this node, below the block root. */
function outerAfter(node: Node, root: Node): Node {
  let n = node;
  while (canLeave(n.parentNode, root) && n.parentNode.lastChild === n) n = n.parentNode;
  return n;
}

/** Inserts the text of a removed run into the unified block (spec D18: no formatting). */
function insertRemoved(run: Run, next: Run | undefined, atoms: Atom[], root: Node): void {
  const doc = root.ownerDocument ?? document;
  const kept = core(run.old);
  const del = doc.createElement("del");
  del.className = DEL_CLASS;
  del.textContent = kept.map((a) => a.text).join("");
  const nodes: Node[] = [];
  if (run.old[0]?.space) nodes.push(doc.createTextNode(" "));
  nodes.push(del);
  if (run.old[run.old.length - 1]?.space) nodes.push(doc.createTextNode(" "));

  const followedByAdded = next?.kind === "added" && visible(next.new);
  if (followedByAdded) {
    const anchor = atoms[run.at];
    if (anchor) {
      const target = outerBefore(anchor.node, root);
      target.parentNode?.insertBefore(fragmentOf(doc, nodes), target);
      return;
    }
  }
  for (let k = run.at - 1; k >= 0; k--) {
    const prev = atoms[k];
    if (prev && !prev.structural) {
      const target = outerAfter(prev.node, root);
      target.parentNode?.insertBefore(fragmentOf(doc, nodes), target.nextSibling);
      return;
    }
  }
  for (let k = run.at; k < atoms.length; k++) {
    const nextAtom = atoms[k];
    if (nextAtom && !nextAtom.structural) {
      const target = outerBefore(nextAtom.node, root);
      target.parentNode?.insertBefore(fragmentOf(doc, nodes), target);
      return;
    }
  }
  root.appendChild(fragmentOf(doc, nodes));
}

function fragmentOf(doc: Document, nodes: Node[]): DocumentFragment {
  const f = doc.createDocumentFragment();
  f.append(...nodes);
  return f;
}

/**
 * Marks words in the unified root in place: added runs are wrapped in <ins>,
 * and the text of removed runs is inserted as <del>. The old root only gives
 * the old atoms. Returns whether a visible change exists, or null over the atom limit.
 */
function markInto(oldRoot: Node, uniRoot: Node): boolean | null {
  const oldAtoms = collect(oldRoot);
  const uniAtoms = collect(uniRoot);
  if (oldAtoms.length > MAX_ATOMS || uniAtoms.length > MAX_ATOMS) return null;
  const runs = diffAtoms(oldAtoms, uniAtoms);

  let changed = false;
  for (const run of runs) {
    if (run.kind === "removed" && visible(run.old)) {
      changed = true;
    } else if (run.kind === "added" && visible(run.new)) {
      changed = true;
      wrapAtoms(core(run.new), "ins", INS_CLASS);
    }
  }
  runs.forEach((run, k) => {
    if (run.kind === "removed" && visible(run.old)) insertRemoved(run, runs[k + 1], uniAtoms, uniRoot);
  });
  uniRoot.normalize();
  return changed;
}

/** Word-level marks for a pair of rendered blocks (spec R17). Null over the atom limit. */
export function markWords<T extends Node>(oldNode: T, newNode: T): MarkResult<T> | null {
  const unified = newNode.cloneNode(true) as T;
  const changed = markInto(oldNode.cloneNode(true), unified);
  return changed === null ? null : { unified, changed };
}

/**
 * Marks for the two sides of a side-by-side view (spec R31, D34): a copy of
 * the old block with removed words in <del>, and a copy of the new block with
 * added words in <ins>. Both copies keep their own formatting.
 */
export type SideMarks<T extends Node> = { old: T; new: T; changed: boolean };

/** Marks removed atoms in the old root and added atoms in the new root, in place. Null over the atom limit. */
function markSidesInto(oldRoot: Node, newRoot: Node): boolean | null {
  const oldAtoms = collect(oldRoot);
  const newAtoms = collect(newRoot);
  if (oldAtoms.length > MAX_ATOMS || newAtoms.length > MAX_ATOMS) return null;
  let changed = false;
  for (const run of diffAtoms(oldAtoms, newAtoms)) {
    if (run.kind === "removed" && visible(run.old)) {
      changed = true;
      wrapAtoms(core(run.old), "del", DEL_CLASS);
    } else if (run.kind === "added" && visible(run.new)) {
      changed = true;
      wrapAtoms(core(run.new), "ins", INS_CLASS);
    }
  }
  oldRoot.normalize();
  newRoot.normalize();
  return changed;
}

/** Word-level marks for the two sides of a side-by-side view (spec R31). Null over the atom limit. */
export function markWordSides<T extends Node>(oldNode: T, newNode: T): SideMarks<T> | null {
  const old = oldNode.cloneNode(true) as T;
  const neu = newNode.cloneNode(true) as T;
  const changed = markSidesInto(old, neu);
  return changed === null ? null : { old, new: neu, changed };
}

/** A fully added or a fully removed block, list item, or table row (spec R46). */
export type WholeKind = "added" | "removed";

/** Whether a node is below one of the elements, inside the root. */
function inside(node: Node, elements: Set<Node>, root: Node): boolean {
  for (let p = node.parentNode; p && p !== root; p = p.parentNode) if (elements.has(p)) return true;
  return false;
}

/**
 * Marks all content of a fully added or removed node in place (spec R46, D59):
 * each run of adjacent atoms goes into <ins> or <del>, so the text keeps its
 * formatting, and each line of a rendered code block becomes an added or a
 * removed line. A rule gets a class for the bar color. Notes get no marks.
 * No diff runs, so the atom limit does not apply.
 */
export function markAll<T extends Node>(node: T, kind: WholeKind): T {
  const doc = node.ownerDocument ?? document;
  const lineClass = kind === "added" ? INS_LINE_CLASS : DEL_LINE_CLASS;
  const skip = new Set<Node>();
  const root = node as unknown as ParentNode;
  for (const code of Array.from(root.querySelectorAll("pre > code"))) {
    if (code.childElementCount > 0) continue;
    code.replaceChildren(...splitLines(code.textContent ?? "").map((line) => lineSpan(doc, line, lineClass)));
    skip.add(code);
  }
  for (const notes of Array.from(root.querySelectorAll(".brx-notes"))) skip.add(notes);
  for (const hr of Array.from(root.querySelectorAll("hr"))) hr.classList.add(kind === "added" ? INS_RULE_CLASS : DEL_RULE_CLASS);
  const atoms = collect(node).filter((atom) => !inside(atom.node, skip, node));
  if (kind === "added") wrapAtoms(atoms, "ins", INS_CLASS);
  else wrapAtoms(atoms, "del", DEL_CLASS);
  node.normalize();
  return node;
}

/** Marks every cell of a fully added or removed table row (spec R46). */
function markRowAll(row: HTMLTableRowElement, kind: WholeKind): void {
  for (const cell of Array.from(row.cells)) markAll(cell, kind);
}

function findTable(node: Node): HTMLTableElement | null {
  if (node instanceof HTMLTableElement) return node;
  return (node as unknown as ParentNode).querySelector?.("table") ?? null;
}

const headRow = (table: HTMLTableElement) => table.tHead?.rows[0] ?? null;
const bodyRows = (table: HTMLTableElement) => Array.from(table.tBodies[0]?.rows ?? []);
const cellText = (cell: Element) => (cell.textContent ?? "").replace(/\s+/gu, " ").trim();

/**
 * Marks a rewritten cell (spec D28): the whole old text in one <del>, then the
 * whole new content in one <ins>. Scattered marks on common words like "the"
 * are harder to read than the two texts.
 */
function replaceCell(oldCell: Element, uniCell: Element): void {
  const doc = uniCell.ownerDocument;
  const oldText = core(collect(oldCell)).map((a) => a.text).join("");
  const nodes: Node[] = [];
  if (oldText) {
    const del = doc.createElement("del");
    del.className = DEL_CLASS;
    del.textContent = oldText;
    nodes.push(del, doc.createTextNode(" "));
  }
  if (uniCell.hasChildNodes()) {
    const ins = doc.createElement("ins");
    ins.className = INS_CLASS;
    ins.append(...Array.from(uniCell.childNodes));
    nodes.push(ins);
  }
  uniCell.replaceChildren(...nodes);
}

/** Wraps all content of a cell in one mark element. */
function wrapCell(cell: Element, tag: "ins" | "del", className: string): void {
  if (!cell.hasChildNodes()) return;
  const mark = cell.ownerDocument.createElement(tag);
  mark.className = className;
  mark.append(...Array.from(cell.childNodes));
  cell.append(mark);
}

/**
 * Marks each cell pair of two rows: word marks, or for a cell that keeps less
 * than a quarter of its words, the whole old and new text (D28). With `sides`,
 * the marks go into both rows (spec R31); otherwise into the new row only.
 * Null over the atom limit or for different cell counts.
 */
function markRow(a: HTMLTableRowElement, u: HTMLTableRowElement, sides = false): boolean | null {
  const ca = Array.from(a.cells);
  const cu = Array.from(u.cells);
  if (ca.length !== cu.length) return null;
  let changed = false;
  for (let c = 0; c < ca.length; c++) {
    const [x, z] = [ca[c], cu[c]];
    if (!x || !z) return null;
    if (similarity(cellText(x), cellText(z)) < MIN_WORD_SIMILARITY) {
      if (sides) {
        wrapCell(x, "del", DEL_CLASS);
        wrapCell(z, "ins", INS_CLASS);
      } else {
        replaceCell(x, z);
      }
      changed = true;
      continue;
    }
    const cellChanged = sides ? markSidesInto(x, z) : markInto(x, z);
    if (cellChanged === null) return null;
    changed ||= cellChanged;
  }
  return changed;
}

type Row = Item & { index: number };

function rowsOf(rows: HTMLTableRowElement[], options: DiffOptions): Row[] {
  return rows.map((row, index) => {
    const cells = Array.from(row.cells, cellText);
    return { index, key: rowKey(cells, options), text: cells.join(" "), first: cells[0] };
  });
}

/** One aligned body row: the old row, the new row, or both. */
type RowPair = { old: HTMLTableRowElement | null; new: HTMLTableRowElement | null };

type TablePair = {
  oldTable: HTMLTableElement;
  newTable: HTMLTableElement;
  /** Whether the header has marks. */
  changed: boolean;
  rows: RowPair[];
};

/**
 * Finds the tables in two copies, marks the header, and aligns the body rows
 * like blocks: equal rows match, and in each replace region similar rows pair.
 * Null when the numbers of columns differ or a header cell is over the atom limit.
 */
function pairTables(oldCopy: Node, newCopy: Node, sides: boolean, options: DiffOptions): TablePair | null {
  const oldTable = findTable(oldCopy);
  const newTable = findTable(newCopy);
  if (!oldTable || !newTable) return null;
  const ho = headRow(oldTable);
  const hn = headRow(newTable);
  if (!ho || !hn || ho.cells.length !== hn.cells.length) return null;
  const changed = markRow(ho, hn, sides);
  if (changed === null) return null;

  const oldRows = bodyRows(oldTable);
  const newRows = bodyRows(newTable);
  const ops = align(rowsOf(oldRows, options), rowsOf(newRows, options), { key: (r) => r.key, text: (r) => r.text, score: itemScore });
  const rows = ops.map((op) => ({
    old: op.op === "added" ? null : (oldRows[op.old.index] ?? null),
    new: op.op === "removed" ? null : (newRows[op.new.index] ?? null),
  }));
  return { oldTable, newTable, changed, rows };
}

function setBodyRows(table: HTMLTableElement, rows: HTMLTableRowElement[]): void {
  if (rows.length === 0) return;
  const body = table.tBodies[0] ?? table.appendChild(table.ownerDocument.createElement("tbody"));
  body.replaceChildren(...rows);
}

/**
 * Marks for two rendered tables with the same number of columns (spec R19).
 * Body rows are aligned like blocks. Paired rows and the header get word marks
 * per cell. Added rows get the class brx-tr-added. Removed rows get the class
 * brx-tr-removed and are shown in their old position. The words of added and
 * removed rows are marked (spec R46).
 * With `ignoreWhitespace`, rows that differ only in whitespace are equal (D52).
 * Null when the numbers of columns differ or a cell is over the atom limit.
 */
export function markTable<T extends Node>(oldNode: T, newNode: T, options: DiffOptions = {}): MarkResult<T> | null {
  const unified = newNode.cloneNode(true) as T;
  const t = pairTables(oldNode.cloneNode(true), unified, false, options);
  if (!t) return null;
  let changed = t.changed;
  const ordered: HTMLTableRowElement[] = [];
  for (const pair of t.rows) {
    if (pair.old && pair.new) {
      const rowChanged = markRow(pair.old, pair.new);
      if (rowChanged === null) return null;
      changed ||= rowChanged;
      ordered.push(pair.new);
    } else if (pair.old) {
      pair.old.classList.add(ROW_REMOVED_CLASS);
      markRowAll(pair.old, "removed");
      ordered.push(pair.old);
      changed = true;
    } else if (pair.new) {
      pair.new.classList.add(ROW_ADDED_CLASS);
      markRowAll(pair.new, "added");
      ordered.push(pair.new);
      changed = true;
    } else {
      return null;
    }
  }
  setBodyRows(t.newTable, ordered);
  return { unified, changed };
}

/** An empty row that keeps the rows of the other side on the same line. */
function fillerRow(doc: Document, cells: number): HTMLTableRowElement {
  const row = doc.createElement("tr");
  row.className = ROW_FILLER_CLASS;
  for (let c = 0; c < cells; c++) row.append(doc.createElement("td"));
  return row;
}

/**
 * Marks for the two sides of a table pair in a side-by-side view (spec R31).
 * Both tables get the same number of body rows in the same order: a removed
 * row (class brx-tr-removed) has an empty filler row on the new side, and an
 * added row (class brx-tr-added) has one on the old side. Paired rows get side
 * marks per cell, and the words of added and removed rows are marked (R46). Null in the same cases as the function markTable.
 */
export function markTableSides<T extends Node>(oldNode: T, newNode: T, options: DiffOptions = {}): SideMarks<T> | null {
  const old = oldNode.cloneNode(true) as T;
  const neu = newNode.cloneNode(true) as T;
  const t = pairTables(old, neu, true, options);
  if (!t) return null;
  const columns = headRow(t.newTable)?.cells.length ?? 0;
  let changed = t.changed;
  const left: HTMLTableRowElement[] = [];
  const right: HTMLTableRowElement[] = [];
  for (const pair of t.rows) {
    if (pair.old && pair.new) {
      const rowChanged = markRow(pair.old, pair.new, true);
      if (rowChanged === null) return null;
      changed ||= rowChanged;
      left.push(pair.old);
      right.push(pair.new);
    } else if (pair.old) {
      pair.old.classList.add(ROW_REMOVED_CLASS);
      markRowAll(pair.old, "removed");
      left.push(pair.old);
      right.push(fillerRow(t.newTable.ownerDocument, columns));
      changed = true;
    } else if (pair.new) {
      pair.new.classList.add(ROW_ADDED_CLASS);
      markRowAll(pair.new, "added");
      left.push(fillerRow(t.oldTable.ownerDocument, columns));
      right.push(pair.new);
      changed = true;
    } else {
      return null;
    }
  }
  setBodyRows(t.oldTable, left);
  setBodyRows(t.newTable, right);
  return { old, new: neu, changed };
}

function lineSpan(doc: Document, text: string, className: string | null): HTMLSpanElement {
  const span = doc.createElement("span");
  span.className = className ? `brx-line ${className}` : "brx-line";
  span.textContent = text;
  return span;
}

function codeBlock(doc: Document, lang: string | undefined): { pre: HTMLPreElement; code: HTMLElement } {
  const pre = doc.createElement("pre");
  const code = doc.createElement("code");
  if (lang) code.className = `language-${lang}`;
  pre.append(code);
  return { pre, code };
}

/** The lines of a code text; a text without a final line break still ends its last line, and an empty text is one empty line. */
function splitLines(text: string): string[] {
  const lines = (text.endsWith("\n") ? text : `${text}\n`).split("\n");
  lines.pop();
  return lines;
}

/** A run of equal, removed, or added lines, with the lines of each side: an equal run has both. */
type LineRun = { kind: "equal" | "removed" | "added"; old: string[]; new: string[] };

/**
 * Line changes of two code texts. With `ignoreWhitespace`, two lines that
 * differ only in whitespace are equal, as in `git diff -w` (spec D52).
 */
function lineChanges(oldText: string, newText: string, options: DiffOptions): LineRun[] {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  const key = options.ignoreWhitespace ? withoutWhitespace : (line: string) => line;
  let oi = 0;
  let ni = 0;
  return diffArrays(a.map(key), b.map(key)).map((change): LineRun => {
    const n = change.count;
    if (change.removed) return { kind: "removed", old: a.slice(oi, (oi += n)), new: [] };
    if (change.added) return { kind: "added", old: [], new: b.slice(ni, (ni += n)) };
    return { kind: "equal", old: a.slice(oi, (oi += n)), new: b.slice(ni, (ni += n)) };
  });
}

/** A line run with the line elements of each side. */
type SpanRun = { kind: LineRun["kind"]; old: HTMLSpanElement[]; new: HTMLSpanElement[] };

/** An atom between two lines of one side: a line break compares as a space and is never marked (spec D61). */
function lineBreakAtom(line: HTMLSpanElement): Atom {
  return { text: " ", sig: "", space: true, word: false, structural: true, node: line };
}

/** The atoms of the lines of one side, with a line break atom between two lines. */
function regionAtoms(lines: Atom[][], spans: HTMLSpanElement[]): Atom[] {
  return lines.flatMap((atoms, k) => (k === 0 ? atoms : [lineBreakAtom(spans[k] as HTMLSpanElement), ...atoms]));
}

/**
 * Wraps the changed atoms of each line of a region with word marks, also on a
 * line without a kept atom, so unmarked text is always kept text (spec R47, D62).
 */
function markLineWords(spans: HTMLSpanElement[], lines: Atom[][], changed: Set<Atom>, tag: "ins" | "del", className: string): void {
  spans.forEach((span, k) => {
    const atoms = lines[k] ?? [];
    span.classList.add(LINE_WORDS_CLASS);
    let piece: Atom[] = [];
    const flush = () => {
      wrapAtoms(core(piece), tag, className);
      piece = [];
    };
    for (const atom of atoms) {
      if (changed.has(atom)) piece.push(atom);
      else flush();
    }
    flush();
  });
}

/** The atoms that a diff of the two atom lists does not keep. */
function changedAtoms(a: Atom[], b: Atom[]): Set<Atom> {
  const changed = new Set<Atom>();
  for (const run of diffAtoms(a, b)) if (run.kind !== "equal") for (const atom of [...run.old, ...run.new]) changed.add(atom);
  return changed;
}

/** The start of the tail of a line: the first atom after its last gap of two or more whitespace characters that follows text; -1 without such a gap (spec D62). */
function tailStart(atoms: Atom[]): number {
  let text = false;
  let start = -1;
  atoms.forEach((x, k) => {
    if (!x.space) text = true;
    else if (text && k < atoms.length - 1 && (x.node.textContent ?? "").length >= 2) start = k + 1;
  });
  return start;
}

/** The heads and the tails of the lines of one side, each column as one atom list with line break atoms (spec D62). */
function columns(lines: Atom[][], spans: HTMLSpanElement[]): { head: Atom[]; tail: Atom[] } {
  const head: Atom[] = [];
  const tail: Atom[] = [];
  lines.forEach((atoms, k) => {
    const t = tailStart(atoms);
    if (k > 0) head.push(lineBreakAtom(spans[k] as HTMLSpanElement));
    head.push(...(t < 0 ? atoms : atoms.slice(0, t)));
    if (t >= 0) {
      if (tail.length > 0) tail.push(lineBreakAtom(spans[k] as HTMLSpanElement));
      tail.push(...atoms.slice(t));
    }
  });
  return { head, tail };
}

/**
 * Word marks inside the lines of one change region (spec R47, D61): the atoms
 * of all old lines and of all new lines are diffed as the atoms of a block.
 * When the lines have tails, for example a column of comments, the heads and
 * the tails are also diffed as two columns, and the result with fewer changed
 * words wins (D62). No marks when the region is not similar enough or over
 * the atom limit.
 */
function markRegionWords(oldSpans: HTMLSpanElement[], newSpans: HTMLSpanElement[], oldLines: string[], newLines: string[]): void {
  if (similarity(oldLines.join("\n"), newLines.join("\n")) < MIN_WORD_SIMILARITY) return;
  const oldAtoms = oldSpans.map((span) => collect(span));
  const newAtoms = newSpans.map((span) => collect(span));
  const a = regionAtoms(oldAtoms, oldSpans);
  const b = regionAtoms(newAtoms, newSpans);
  if (a.length <= MAX_ATOMS && b.length <= MAX_ATOMS) {
    let changed = changedAtoms(a, b);
    const oc = columns(oldAtoms, oldSpans);
    const nc = columns(newAtoms, newSpans);
    if (oc.tail.length > 0 || nc.tail.length > 0) {
      const split = new Set([...changedAtoms(oc.head, nc.head), ...changedAtoms(oc.tail, nc.tail)]);
      if (wordCount([...split]) < wordCount([...changed])) changed = split;
    }
    markLineWords(oldSpans, oldAtoms, changed, "del", DEL_CLASS);
    markLineWords(newSpans, newAtoms, changed, "ins", INS_CLASS);
  }
  for (const span of [...oldSpans, ...newSpans]) span.normalize();
}

/**
 * The line runs of two code texts with their line elements (spec R18, R47).
 * The removed and added runs between two equal runs are one change region:
 * each line has its line mark, and the region gets word marks when its lines
 * are similar. Each side of an equal run has its own text (D52).
 */
function codeRuns(oldText: string, newText: string, doc: Document, options: DiffOptions): SpanRun[] {
  const runs = lineChanges(oldText, newText, options);
  const out: SpanRun[] = [];
  for (let i = 0; i < runs.length; ) {
    const run = runs[i] as LineRun;
    if (run.kind === "equal") {
      out.push({ kind: "equal", old: run.old.map((l) => lineSpan(doc, l, null)), new: run.new.map((l) => lineSpan(doc, l, null)) });
      i++;
      continue;
    }
    let end = i;
    while (end < runs.length && runs[end]?.kind !== "equal") end++;
    const region = runs.slice(i, end);
    const oldLines = region.flatMap((r) => r.old);
    const newLines = region.flatMap((r) => r.new);
    const oldSpans = oldLines.map((l) => lineSpan(doc, l, DEL_LINE_CLASS));
    const newSpans = newLines.map((l) => lineSpan(doc, l, INS_LINE_CLASS));
    if (oldSpans.length > 0 && newSpans.length > 0) markRegionWords(oldSpans, newSpans, oldLines, newLines);
    for (const r of region) out.push({ kind: r.kind, old: oldSpans.splice(0, r.old.length), new: newSpans.splice(0, r.new.length) });
    i = end;
  }
  return out;
}

/** Line-level marks for two code blocks, with word marks inside the changed lines (spec R18, R47, D17, D61). An equal line shows its new text (D52). */
export function markCodeLines(
  oldText: string,
  newText: string,
  lang: string | undefined,
  doc: Document = document,
  options: DiffOptions = {},
): MarkResult<HTMLPreElement> {
  const { pre, code } = codeBlock(doc, lang);
  let changed = false;
  for (const run of codeRuns(oldText, newText, doc, options)) {
    if (run.kind !== "equal") changed = true;
    code.append(...(run.kind === "removed" ? run.old : run.new));
  }
  return { unified: pre, changed };
}

/**
 * Line-level marks for the two sides of a code block pair (spec R31): removed
 * lines on the old side, added lines on the new side. Empty filler lines keep
 * each unchanged line on the same row on both sides. Each side shows its own
 * text of an unchanged line (D52).
 */
export function markCodeSides(
  oldText: string,
  newText: string,
  lang: string | undefined,
  doc: Document = document,
  options: DiffOptions = {},
): SideMarks<HTMLPreElement> {
  const left = codeBlock(doc, lang);
  const right = codeBlock(doc, lang);
  let changed = false;
  // Old lines minus new lines since the last unchanged line.
  let ahead = 0;
  const fill = () => {
    for (; ahead > 0; ahead--) right.code.append(lineSpan(doc, "", FILLER_LINE_CLASS));
    for (; ahead < 0; ahead++) left.code.append(lineSpan(doc, "", FILLER_LINE_CLASS));
  };
  for (const run of codeRuns(oldText, newText, doc, options)) {
    if (run.kind === "removed") {
      changed = true;
      ahead += run.old.length;
      left.code.append(...run.old);
    } else if (run.kind === "added") {
      changed = true;
      ahead -= run.new.length;
      right.code.append(...run.new);
    } else {
      fill();
      left.code.append(...run.old);
      right.code.append(...run.new);
    }
  }
  fill();
  return { old: left.pre, new: right.pre, changed };
}
