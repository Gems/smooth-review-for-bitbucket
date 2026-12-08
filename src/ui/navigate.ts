// Change counts, navigation between changes, its keys, and the file tree that follows them (spec R22–R24, R32, R44).
import { nativeChangeRuns, openModal, treeEntries, treeEntryFile, treeScroller } from "../bitbucket/dom";

export type ChangeKind = "modified" | "added" | "removed";
export const CHANGE_KINDS: ChangeKind[] = ["modified", "added", "removed"];

/** A change is a block or a list item with a colored bar at the right edge. */
const kindSelector = (kind: ChangeKind) => `.brx-block-${kind}, .brx-li-${kind}`;
export const CHANGE_SELECTOR = CHANGE_KINDS.flatMap((k) => [`.brx-doc .brx-block-${k}`, `.brx-doc .brx-li-${k}`]).join(", ");

/** The class of the change in a rich diff view that the last navigation step went to. */
export const CURRENT_CLASS = "brx-current";
/** The attribute of the rows of the change in Bitbucket's diff that the last navigation step went to (R32). */
export const CURRENT_ROW_ATTR = "data-brx-current";
/** Marks a tabindex that the navigation added, so that it removes only its own. */
const OWN_TABINDEX_ATTR = "data-brx-tabindex";

export type Direction = 1 | -1;

/** Number of changes of each kind in one rendered document. */
export function countChanges(root: ParentNode): Record<ChangeKind, number> {
  const counts = { modified: 0, added: 0, removed: 0 };
  for (const kind of CHANGE_KINDS) counts[kind] = root.querySelectorAll(kindSelector(kind)).length;
  return counts;
}

/**
 * Index of the change to go to, or -1 when there is none.
 * With a current change, the step goes to its neighbor. Without one, it goes
 * to the first change below `refY` (next) or the last change above it (previous).
 */
export function pickIndex(tops: number[], current: number, refY: number, direction: Direction): number {
  if (current >= 0) {
    const i = current + direction;
    return i >= 0 && i < tops.length ? i : -1;
  }
  if (direction > 0) return tops.findIndex((top) => top > refY + 1);
  for (let i = tops.length - 1; i >= 0; i--) if ((tops[i] ?? 0) < refY - 1) return i;
  return -1;
}

function inViewport(el: Element, win: Window): boolean {
  const r = el.getBoundingClientRect();
  return r.bottom > 0 && r.top < win.innerHeight;
}

/** A change: a block or list item of a rich diff view, or a run of changed rows in Bitbucket's diff. */
type Change = { anchor: HTMLElement; rows: HTMLElement[] | null };

/** All changes under `root` that have a layout box, in document order. */
function allChanges(root: ParentNode): Change[] {
  const rich: Change[] = Array.from(root.querySelectorAll<HTMLElement>(CHANGE_SELECTOR), (anchor) => ({ anchor, rows: null }));
  const native: Change[] = nativeChangeRuns(root).map((rows) => ({ anchor: rows[0] as HTMLElement, rows }));
  // Changes in collapsed files, and Bitbucket's diff that Rich diff mode hides, have no layout box.
  return [...rich, ...native]
    .filter((c) => c.anchor.getClientRects().length > 0)
    .sort((a, b) => (a.anchor.compareDocumentPosition(b.anchor) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}

/** Removes the marks of the current change under `root`. */
function clearCurrent(root: ParentNode): void {
  for (const el of Array.from(root.querySelectorAll(`.${CURRENT_CLASS}`))) el.classList.remove(CURRENT_CLASS);
  for (const el of Array.from(root.querySelectorAll(`[${CURRENT_ROW_ATTR}]`))) el.removeAttribute(CURRENT_ROW_ATTR);
  for (const el of Array.from(root.querySelectorAll(`[${OWN_TABINDEX_ATTR}]`))) {
    el.removeAttribute("tabindex");
    el.removeAttribute(OWN_TABINDEX_ATTR);
  }
}

/** Marks a change as current, gives it the focus (unless a button started the step), and scrolls it to the middle. */
function goTo(root: ParentNode, target: Change, focus: boolean): HTMLElement {
  clearCurrent(root);
  if (target.rows) for (const row of target.rows) row.setAttribute(CURRENT_ROW_ATTR, "");
  else target.anchor.classList.add(CURRENT_CLASS);
  const anchor = target.anchor;
  if (focus) {
    if (!anchor.hasAttribute("tabindex")) {
      anchor.tabIndex = -1;
      anchor.setAttribute(OWN_TABINDEX_ATTR, "");
    }
    anchor.focus({ preventScroll: true });
  }
  anchor.scrollIntoView({ block: "center" });
  return anchor;
}

/**
 * Goes to the first or the last change inside `root`, for example a file card
 * (spec R33). Null when it has none. `focus` is false when a button started
 * the step: the button keeps the focus (D35, R45).
 */
export function goToEdgeChange(doc: Document, root: Element, edge: "first" | "last", focus = true): HTMLElement | null {
  const changes = allChanges(root);
  const target = edge === "first" ? changes[0] : changes[changes.length - 1];
  return target ? goTo(doc, target, focus) : null;
}

/**
 * Scrolls to the next or previous change on the page: in rich diff views and
 * in Bitbucket's own diffs (R32), in document order. The reference is the
 * current change while it is in the viewport; otherwise the bottom of `from`
 * (a navigation button), or the top of the viewport.
 * While a modal dialog is open, only the changes in it count, for example in
 * the modal of "View entire file" (R29); the page behind it does not scroll.
 * Without `from` (the keys), the change also gets the keyboard focus (spec D35):
 * otherwise the element that a click focused before, for example Bitbucket's
 * tab panel, shows its focus ring after the key press. A button keeps the focus.
 * Returns the change it went to (for Bitbucket's diff, its first row), or null.
 */
export function goToChange(doc: Document, direction: Direction, from?: Element): HTMLElement | null {
  const win = doc.defaultView;
  if (!win) return null;
  const root: ParentNode = openModal(doc) ?? doc;
  const changes = allChanges(root);
  const previous = root.querySelector<HTMLElement>(`.${CURRENT_CLASS}, [${CURRENT_ROW_ATTR}]`);
  const current = previous && inViewport(previous, win) ? changes.findIndex((c) => c.anchor === previous) : -1;
  const refY = from ? from.getBoundingClientRect().bottom : 0;
  const target = changes[pickIndex(changes.map((c) => c.anchor.getBoundingClientRect().top), current, refY, direction)];
  return target ? goTo(root, target, !from) : null;
}

/** Keys for the navigation (spec R24), written as in Bitbucket's shortcut dialog. */
export const SHORTCUTS: Record<"next" | "previous", string[]> = { next: ["e"], previous: ["Shift", "e"] };

/**
 * The extension's section in Bitbucket's shortcut dialog (spec R24). The keys
 * go through the changes of every diff, not only of rich diffs (R32).
 */
export const SHORTCUT_HELP = {
  title: "Change navigation",
  rows: [
    { action: "Next change", keys: SHORTCUTS.next },
    { action: "Previous change", keys: SHORTCUTS.previous },
  ],
};

/** The characters of the punctuation keys on the US layout, without and with Shift (spec D48). */
const US_PUNCTUATION: Record<string, [string, string]> = {
  Backquote: ["`", "~"],
  Minus: ["-", "_"],
  Equal: ["=", "+"],
  BracketLeft: ["[", "{"],
  BracketRight: ["]", "}"],
  Backslash: ["\\", "|"],
  Semicolon: [";", ":"],
  Quote: ["'", '"'],
  Comma: [",", "<"],
  Period: [".", ">"],
  Slash: ["/", "?"],
};

/** True when the event target takes text input, so letter keys must not navigate. */
function isEditable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  return el.isContentEditable || el.closest("input, textarea, select, [contenteditable]") !== null;
}

/** True for a key that can be a single-key shortcut: no Ctrl, Cmd, or Alt, no IME composition, not in a text field. */
function isShortcutKey(event: KeyboardEvent): boolean {
  return !event.ctrlKey && !event.metaKey && !event.altKey && !event.isComposing && !isEditable(event.target);
}

/** The character of the physical key on the US layout; case and shifted character follow Shift (spec D48). */
function usCharacter(event: KeyboardEvent): string | null {
  const letter = /^Key([A-Z])$/.exec(event.code)?.[1];
  if (letter) return event.shiftKey ? letter : letter.toLowerCase();
  return US_PUNCTUATION[event.code]?.[event.shiftKey ? 1 : 0] ?? null;
}

/** True when `key` is one character outside ASCII, for example a Cyrillic letter. */
function isNonAscii(key: string): boolean {
  const point = key.codePointAt(0) ?? 0;
  return point > 0x7f && String.fromCodePoint(point) === key;
}

/**
 * On a non-Latin layout, the character of Bitbucket's shortcut that a key
 * event runs: the character of the same physical key on the US layout (spec
 * R37, D48). Null when the key types an ASCII character, which Bitbucket reads
 * itself, and for digit keys, modifiers, IME composition, and text fields.
 */
export function relayedShortcut(event: KeyboardEvent): string | null {
  if (!isShortcutKey(event) || !isNonAscii(event.key)) return null;
  return usCharacter(event);
}

/**
 * The direction of a Bitbucket shortcut that can go to another file, in a
 * keypress event: from the keyboard, relayed (R37), or sent by R33. These are
 * j (next file), k (previous file), and v (mark file as viewed: with "Load
 * files: Individually" it goes on to the next file that is not viewed). Null
 * for other keys (spec R44, D56).
 */
export function fileSwitchKey(event: KeyboardEvent): Direction | null {
  if (!isShortcutKey(event)) return null;
  return event.key === "j" || event.key === "v" ? 1 : event.key === "k" ? -1 : null;
}

/** The number of next files that the file tree shows in the direction of a key (spec R44, D56). */
export const TREE_AHEAD = 3;

/**
 * Scrolls Bitbucket's file tree by the smallest distance that shows the entry
 * of the file and the entries of the next TREE_AHEAD files in the direction
 * of the key, fewer at the end of the list. Only the tree's own scroll
 * container scrolls: the page and the focus stay (spec R44, D56). The visible
 * part of the tree is the client box of the container, with its bottom clipped
 * to the window. The top is not clipped: right after the key, Bitbucket's
 * sticky tree can be above the window for a moment, before it sticks. When the
 * range is taller than the visible part, the entry keeps its edge that is
 * opposite to the direction at the same edge of that part. Returns true when
 * the tree moved.
 */
export function showInTree(doc: Document, path: string, direction: Direction): boolean {
  const win = doc.defaultView;
  const entries = treeEntries(doc);
  const index = entries.findIndex((e) => treeEntryFile(e) === path);
  const entry = entries[index];
  const scroller = entry ? treeScroller(entry) : null;
  if (!win || !entry || !scroller || entry.getClientRects().length === 0) return false;
  const box = scroller.getBoundingClientRect();
  const viewTop = box.top + scroller.clientTop;
  const viewBottom = Math.min(box.top + scroller.clientTop + scroller.clientHeight, win.innerHeight);
  if (viewBottom <= viewTop) return false;
  const ahead = entries[Math.min(Math.max(index + direction * TREE_AHEAD, 0), entries.length - 1)];
  const own = entry.getBoundingClientRect();
  const next = ahead && ahead.getClientRects().length > 0 ? ahead.getBoundingClientRect() : own;
  const top = Math.min(own.top, next.top);
  const bottom = Math.max(own.bottom, next.bottom);
  let delta = 0;
  if (bottom - top > viewBottom - viewTop) delta = direction > 0 ? own.top - viewTop : own.bottom - viewBottom;
  else if (top < viewTop) delta = top - viewTop;
  else if (bottom > viewBottom) delta = bottom - viewBottom;
  if (Math.abs(delta) < 1) return false;
  scroller.scrollTop += delta;
  return true;
}

/**
 * The navigation direction of a key event, or null when the event is not a
 * navigation key. The letter E counts on Latin layouts; on other layouts (for
 * example Russian), the physical E key counts (spec D48).
 */
export function navigationKey(event: KeyboardEvent): Direction | null {
  if (!isShortcutKey(event)) return null;
  const key = relayedShortcut(event) ?? event.key;
  if (key.toLowerCase() !== "e") return null;
  return event.shiftKey ? -1 : 1;
}

