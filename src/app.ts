// Wiring (spec "Data flow"): route check, PR context, card attach, rendering.
import type { Api } from "./bitbucket/api";
import {
  addShortcutHelp,
  cardFile,
  cardsList,
  changeNavPlace,
  entireFileModal,
  findCard as defaultFindCard,
  hasDiff,
  hashFile,
  isSideBySide,
  menuOwner,
  openModal,
  pressShortcut,
  prHeader,
  savedIgnoreWhitespace,
  SELECTORS,
  showsDiffOf,
  type Card,
} from "./bitbucket/dom";
import { isOverview, parsePrPath, prKey, type PrRef } from "./bitbucket/route";
import { createRefresher } from "./builds/refresher";
import { memoryStatsStore, type StatsStore } from "./builds/stats";
import { createBuildBlock, type IconStore } from "./ui/build-block";
import { diffMarkdown } from "./markdown/blocks";
import type { FileRef } from "./markdown/render";
import { ContextStore, filePath, isMarkdownPath, type MdFile, type PrContext } from "./review/context";
import { WhitespaceSetting } from "./review/whitespace";
import { CardController, ForkError, LfsError } from "./ui/controller";
import { createModeSwitch, type Mode } from "./ui/switch";
import {
  goToChange,
  goToEdgeChange,
  fileSwitchKey,
  navigationKey,
  relayedShortcut,
  SHORTCUT_HELP,
  showInTree,
  type Direction,
} from "./ui/navigate";
import { applyLayout, buildRichView } from "./ui/side-by-side";
import { createStickyHeader } from "./ui/sticky-header";
import { applyTextWidth, TEXT_WIDTH_EVENT, textWidthOf, type TextWidth } from "./ui/text-width";
import { CHANGE_NAV_BETWEEN_CLASS, createChangeNav, createViewTools, type ViewTools } from "./ui/views";

/** Debounce delay of DOM observation (spec R11). */
export const TICK_DELAY_MS = 250;
/** The Files changed tab of a PR. */
const DIFF_TAB = /\/pull-requests\/\d+\/diff(?:\/|$)/;
/** Minimum time between two attempts to load PR data after a failure. */
export const CONTEXT_RETRY_MS = 30_000;
/** How long the keys wait for the next or previous file to show (spec R33). */
export const FILE_SWITCH_TIMEOUT_MS = 8000;
/** Without a new file in the URL hash after this time, Bitbucket had no file to go to, and the wait ends. */
export const FILE_SWITCH_START_MS = 1000;
/** The quiet time after the last DOM change before the keys go to a change of the new file. */
export const FILE_SETTLE_MS = 150;
/** The rich view in Bitbucket's modal of "View entire file"; styles.css hides the modal's own diff next to it (R29). */
export const MODAL_VIEW_CLASS = "brx-modal-view";
/** The buttons of the rich view in the header of the modal of "View entire file" (spec R43, D55). */
export const MODAL_TOOLS_CLASS = "brx-modal-tools";
/**
 * Sent on the document when an app starts. An app that runs already stops and
 * removes its changes: after an extension update, Safari starts the new
 * content script on open pages, and the old one keeps running (R39, D50).
 */
export const HANDOVER_EVENT = "brx-handover";

export type AppEnv = {
  doc: Document;
  location: { pathname: string };
  api: Api;
  findCard?: (path: string, doc: Document) => Card | null;
  now?: () => number;
  /** The mode saved before the page loaded (R21). */
  initialMode?: Mode;
  saveMode?: (mode: Mode) => void;
  /** The text width of the rich diff saved before the page loaded (R41); full width when missing. */
  initialTextWidth?: TextWidth;
  saveTextWidth?: (width: TextWidth) => void;
  /** Durations of past Pipelines runs (build-status-refresh B9); memory only when missing. */
  buildStats?: StatsStore;
  /** State icons learned from Bitbucket's build card (build-status-refresh BD14); memory only when missing. */
  buildIcons?: IconStore;
};

function banners(file: MdFile): string[] {
  if (file.status === "added") return ["New file"];
  if (file.status === "removed") return ["File deleted"];
  if (file.status === "renamed" && file.oldPath) return [`Renamed from ${file.oldPath}`];
  return [];
}

export function createApp(env: AppEnv) {
  const store = new ContextStore(env.api);
  const controllers = new Map<string, CardController>();
  const findCard = env.findCard ?? defaultFindCard;
  const now = env.now ?? (() => Date.now());
  const logged = new Set<string>();
  const stickyHeader = createStickyHeader(env.doc);
  // The mode selected last applies to all Markdown cards (spec R21) and is saved for the next page load.
  let selected: Mode = env.initialMode ?? "diff";
  // The text width of all rich diff views (R41), saved for the next page load.
  // `widthSet` is true from start() to stop(): a second stop() must not remove the width of a newer app.
  let textWidth: TextWidth = env.initialTextWidth ?? null;
  let widthSet = false;
  let current: PrRef | null = null;
  let failedAt: number | null = null;
  let observer: MutationObserver | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // After stop(), no tick attaches controllers, also one that was scheduled or running.
  let stopped = false;
  // The file anchor of the diff tab; `single` when Bitbucket shows one file at a time.
  let fileAnchor: Element | null = null;
  let single = false;
  let shownFile: string | null = null;
  // The file in the URL hash and the scroll position of the window at its last scroll event (D44).
  let scrolledFile: string | null = null;
  let scrolledTop = 0;
  // The file of the last key navigation: e and Shift+E move the file tree only to another file (R44, D56).
  let navFile: string | null = null;
  // The task after a j or k that reads the new file in the URL hash (R44, D56).
  let treeTimer: ReturnType<typeof setTimeout> | undefined;
  // The card whose "View entire file" opened Bitbucket's modal in Rich diff mode, and the rich view in that modal (R29).
  let entireModal: { controller: CardController; box: HTMLElement | null; view: HTMLElement | null; tools: ViewTools | null } | null = null;

  const logOnce = (key: string, message: string) => {
    if (logged.has(key)) return;
    logged.add(key);
    console.warn(`[brx] ${message}`);
  };

  // The build block on the Overview tab, in place of Bitbucket's card (build-status-refresh spec).
  const buildBlock = createBuildBlock(env.doc, {
    ...(env.buildIcons ? { icons: env.buildIcons } : {}),
    // A click on a check ring (build-status-refresh B15).
    onCheckNow: () => void builds.checkNow(),
  });
  // Bitbucket's setting "Whitespace changes" (spec R40, D51).
  const whitespace = new WhitespaceSetting(env.api, logOnce);

  const builds = createRefresher({
    api: env.api,
    stats: env.buildStats ?? memoryStatsStore(),
    now,
    onChange: showBuilds,
    onTime: () => buildBlock.updateTimes(now()),
    onSchedule: (schedule) => buildBlock.setSchedule(schedule, now()),
    warn: logOnce,
  });

  /** After a check with data: builds the block again and puts it in place. Without builds, Bitbucket's card shows. */
  function showBuilds(): void {
    const views = builds.views();
    if (stopped || !views || views.length === 0) {
      buildBlock.detach();
      return;
    }
    buildBlock.render(views, now());
    buildBlock.place(builds.urls());
  }

  /** On each tick, each DOM change, and visibilitychange: the active state of the block (B3), and the block back in place after Bitbucket renders its cards again (BD21). */
  function syncBuilds(pr: PrRef | null): void {
    const overview = pr !== null && isOverview(env.location.pathname) && cardsList(env.doc) !== null;
    builds.update({ pr, overview, visible: env.doc.visibilityState !== "hidden" });
    if (overview && builds.views()?.length) buildBlock.place(builds.urls());
  }

  const onVisibility = () => {
    if (!stopped) syncBuilds(parsePrPath(env.location.pathname));
  };

  function select(mode: Mode): void {
    selected = mode;
    env.saveMode?.(mode);
    for (const c of controllers.values()) void c.setMode(mode);
  }

  function detachAll(): void {
    for (const c of controllers.values()) c.detach();
    controllers.clear();
  }

  async function render(pr: PrRef, path: string, signal: AbortSignal): Promise<Node> {
    const { context, changed } = await store.refresh(pr, signal);
    if (changed) {
      for (const [p, c] of controllers) if (p !== path) c.invalidate();
    }
    if (context.fork) throw new ForkError();
    const file = context.files.find((f) => filePath(f) === path);
    if (!file) throw new Error("The file is no longer part of the pull request");
    if (file.lfs) throw new LfsError();
    const base = await context.mergeBase(signal);
    const oldRef: FileRef | null =
      file.status === "added" || !file.oldPath
        ? null
        : { fullName: context.destination.fullName, commit: base, path: file.oldPath };
    const newRef: FileRef | null =
      file.status === "removed" || !file.newPath
        ? null
        : { fullName: context.source.fullName, commit: context.source.commit, path: file.newPath };
    const [oldText, newText, ignoreWhitespace] = await Promise.all([
      oldRef ? env.api.fileText(oldRef.fullName, oldRef.commit, oldRef.path, signal) : Promise.resolve(""),
      newRef ? env.api.fileText(newRef.fullName, newRef.commit, newRef.path, signal) : Promise.resolve(""),
      whitespace.ignore(),
    ]);
    const options = { ignoreWhitespace };
    return buildRichView(
      { ops: diffMarkdown(oldText, newText, options), oldFile: oldRef, newFile: newRef, banners: banners(file), options },
      env.doc,
    );
  }

  /**
   * True while the controller's card still shows its file. In the mode
   * "Load files: Individually", Bitbucket keeps the anchor, card, header, and
   * body elements for the next file and changes only the anchor id and the content.
   */
  function showsFile(path: string, controller: CardController): boolean {
    if (!controller.attached) return false;
    const card = findCard(path, env.doc);
    return card !== null && card.root === controller.card.root && card.body === controller.card.body;
  }

  function attach(pr: PrRef, context: PrContext): void {
    for (const [path, controller] of controllers) {
      if (showsFile(path, controller)) continue;
      controller.detach();
      controllers.delete(path);
    }
    if (context.fork) {
      logOnce("fork", "pull requests from forks are not supported yet");
      return;
    }
    if (context.truncated) logOnce("truncated", "the diffstat has more pages than the limit; only the first files get the Diff / Rich diff switch");
    for (const file of context.files) {
      const path = filePath(file);
      if (controllers.has(path)) continue;
      const card = findCard(path, env.doc);
      if (!card) continue;
      const controller = new CardController(card, createModeSwitch(env.doc, select), (signal) => render(pr, path, signal));
      controllers.set(path, controller);
      if (selected !== "diff") void controller.setMode(selected);
    }
    // The rich diff follows Bitbucket's unified or side-by-side diff of each file (spec R30).
    for (const controller of controllers.values()) controller.setLayout(isSideBySide(controller.card.body) ? "split" : "unified");
  }

  /**
   * With "Load files: Individually", Bitbucket keeps the scroll position when
   * the file changes, so the new file can start far above the window. Scrolls
   * to the top of the new file, for any file type (spec R25). The anchor
   * element is searched only when the known one has left the page. With the
   * sticky header, the page scrolls only when the top of the new file is under
   * the header or above the window, so the header keeps its state (D39).
   */
  function followFileSwitch(): void {
    if (!DIFF_TAB.test(env.location.pathname)) return;
    if (!fileAnchor?.isConnected) {
      const anchors = env.doc.querySelectorAll(SELECTORS.anchor);
      fileAnchor = anchors[0] ?? null;
      single = anchors.length === 1;
    }
    if (!fileAnchor || !single) return;
    if (shownFile !== null && fileAnchor.id !== shownFile && startsAbove(fileAnchor)) fileAnchor.scrollIntoView({ block: "start" });
    shownFile = fileAnchor.id;
  }

  /**
   * On a file switch, Bitbucket names the new file in the URL hash and scrolls
   * the window to its top in a smooth scroll. On Bitbucket's own page, the
   * container scrolls and that call does nothing; with the sticky header, the
   * window scrolls (D41), so the header became full and the file tree moved.
   * At the first scroll event of the window up with a new file in the hash,
   * the window goes at once to the top of the new file below the sticky
   * header in its current state: the header and the file tree stay, and only
   * the diff changes (spec R25, D44). Until the new file shows, the anchor of
   * the single file that Bitbucket shows is at the same place.
   *
   * The first frames of the smooth scroll come before this scroll event. When
   * the window is at the top of a file below the compact header, as after a
   * file switch, these frames move the tabs, the filter bar, and the file tree
   * down. With the Navigation API, onNavigate ends the smooth scroll before
   * the first frame, and this listener stays as the fallback.
   */
  function onScroll(event: Event): void {
    const win = env.doc.defaultView;
    const view = env.doc.scrollingElement ?? env.doc.documentElement;
    if (!win || event.target !== env.doc) return;
    const file = hashFile(env.doc);
    const top = view.scrollTop;
    const switched = scrolledFile !== null && file !== null && file !== scrolledFile && top < scrolledTop;
    scrolledFile = file;
    scrolledTop = top;
    if (!switched || !DIFF_TAB.test(env.location.pathname) || stickyHeader.bottomInView() === null) return;
    const anchor = env.doc.getElementById(`chg-${file}`) ?? (single && fileAnchor?.isConnected ? fileAnchor : null);
    if (!anchor) return;
    jumpTo(win, view, anchor.getBoundingClientRect().top + top);
  }

  /**
   * Bitbucket asks for the smooth scroll and then puts the new file in the URL
   * hash, in the same task. The Navigation API tells of the new URL before the
   * browser draws the next frame, so the jump ends the smooth scroll before it
   * moves anything (D44). Only with one file at a time: the anchor of the
   * shown file is where the new file will start.
   */
  function onNavigate(event: Event): void {
    const win = env.doc.defaultView;
    const view = env.doc.scrollingElement ?? env.doc.documentElement;
    const { destination } = event as NavigateEvent;
    if (!win || !destination.sameDocument || !DIFF_TAB.test(env.location.pathname) || stickyHeader.bottomInView() === null) return;
    const file = hashFile(env.doc, new URL(destination.url).hash);
    if (file === null || file === hashFile(env.doc)) return;
    const anchors = env.doc.querySelectorAll(SELECTORS.anchor);
    const anchor = anchors.length === 1 ? anchors[0] : undefined;
    if (!anchor) return;
    jumpTo(win, view, anchor.getBoundingClientRect().top + view.scrollTop);
    scrolledFile = file;
  }

  /**
   * Moves the window at once to `target`. Only a scroll that changes the
   * position ends a smooth scroll, so a step of one pixel comes first, in the
   * direction that the page allows: at the end of a short file, the window
   * cannot go further down (D44).
   */
  function jumpTo(win: Window, view: Element, target: number): void {
    const step = target + 1 <= view.scrollHeight - view.clientHeight ? target + 1 : target - 1;
    win.scrollTo({ top: step, behavior: "instant" });
    win.scrollTo({ top: target, behavior: "instant" });
    scrolledTop = view.scrollTop;
  }

  /** True when the file of the anchor (its wrapper starts with the card) starts above the view below the sticky header. */
  function startsAbove(anchor: Element): boolean {
    const limit = stickyHeader.bottomInView();
    const top = anchor.parentElement?.getBoundingClientRect().top;
    return limit === null || top === undefined || top < limit - 1;
  }

  /** One observation run (spec R11): O(number of Markdown files). */
  async function tick(): Promise<void> {
    if (stopped) return;
    const pr = parsePrPath(env.location.pathname);
    stickyHeader.update(pr ? prHeader(env.doc) : null);
    syncBuilds(pr);
    if (!pr) {
      if (current) detachAll();
      current = null;
      return;
    }
    if (!current || prKey(current) !== prKey(pr)) {
      detachAll();
      store.clear();
      current = pr;
      failedAt = null;
      shownFile = null;
      navFile = null;
    }
    followFileSwitch();
    if (failedAt !== null && now() - failedAt < CONTEXT_RETRY_MS) return;
    try {
      const context = await store.get(pr);
      failedAt = null;
      if (!stopped && current && prKey(current) === prKey(pr)) attach(pr, context);
    } catch (err) {
      failedAt = now();
      logOnce(`context:${prKey(pr)}`, `could not load pull request data (${err instanceof Error ? err.name : "error"})`);
    }
  }

  /**
   * e and Shift+E go to the next and previous change while a diff is on a PR
   * page: rich or Bitbucket's (spec R24, R32). Other keys of a non-Latin layout
   * run Bitbucket's shortcut of the same physical key (spec R37).
   */
  function onKeyDown(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    const direction = navigationKey(event);
    if (direction === null || !parsePrPath(env.location.pathname) || !hasDiff(env.doc)) {
      relayShortcut(event);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    step(direction);
  }

  /**
   * One step of `e` or `Shift+E` (spec R24, R33), also from a button ↑ or ↓
   * of the filter bar (R45): `from` is the button, which keeps the focus.
   * A step in the same direction waits for the pending switch; the other
   * direction ends the wait.
   */
  function step(direction: Direction, from?: HTMLElement): void {
    if (pendingSwitch?.direction === direction) return;
    pendingSwitch?.end();
    const target = goToChange(env.doc, direction, from);
    if (target) {
      // With all files on the page, e can go on to a change in another file without j (R44).
      const file = cardFile(target);
      if (file !== null && file !== navFile) followInTree(file, direction);
    } else if (!openModal(env.doc)) switchFile(direction, from);
  }

  /** The buttons ↑ and ↓ of the filter bar (spec R45, D57). They do what the keys do. */
  const changeNav = createChangeNav(env.doc, (direction, button) => {
    if (hasDiff(env.doc)) step(direction, button);
  });

  /**
   * Puts the buttons ↑ and ↓ into the filter bar of the Files changed tab when
   * they are not at their place: between Bitbucket's file buttons, or before
   * the settings button (spec R45, D57). Bitbucket can render the bar again,
   * so this runs on each DOM change.
   */
  function placeChangeNav(): void {
    const place = !stopped && parsePrPath(env.location.pathname) ? changeNavPlace(env.doc, changeNav) : null;
    if (!place) {
      changeNav.remove();
      return;
    }
    if (changeNav.classList.contains(CHANGE_NAV_BETWEEN_CLASS) !== place.between) changeNav.classList.toggle(CHANGE_NAV_BETWEEN_CLASS, place.between);
    if (changeNav.parentElement !== place.parent || changeNav.nextElementSibling !== place.before) place.before.before(changeNav);
  }

  /**
   * Bitbucket's j, k, or v, from the keyboard, relayed (R37), or sent by R33.
   * Bitbucket names the new file in the URL hash with history.pushState in the
   * same task, without a hashchange event, so the next task reads it. When the
   * hash names another file, the file tree follows it (spec R44, D56). The key
   * v goes to another file only when it marks a file as viewed with "Load
   * files: Individually"; otherwise the hash stays.
   */
  function onKeyPress(event: KeyboardEvent): void {
    const direction = fileSwitchKey(event);
    if (direction === null || !parsePrPath(env.location.pathname)) return;
    const before = hashFile(env.doc);
    clearTimeout(treeTimer);
    treeTimer = setTimeout(() => {
      treeTimer = undefined;
      const file = hashFile(env.doc);
      if (!stopped && file !== null && file !== before) followInTree(file, direction);
    }, 0);
  }

  /**
   * Scrolls the file tree to the entry of the file that a key went to, with the
   * next files in the direction of the key, unless a modal is open (spec R44, D56).
   */
  function followInTree(file: string, direction: Direction): void {
    navFile = file;
    if (!openModal(env.doc)) showInTree(env.doc, file, direction);
  }

  /**
   * Sends Bitbucket the shortcut of a key of a non-Latin layout (spec R37, D48).
   * The canceled keydown stops the native keypress, so its character does not
   * go into a field that the shortcut focuses, for example **Filter files**.
   */
  function relayShortcut(event: KeyboardEvent): void {
    const key = relayedShortcut(event);
    if (key === null) return;
    event.preventDefault();
    pressShortcut(env.doc, key, { code: event.code, shiftKey: event.shiftKey });
  }

  /** The pending file switch and the function that ends its wait; null while none is pending. */
  let pendingSwitch: { direction: Direction; end: () => void } | null = null;

  /**
   * After the last change of a file, `e` goes on with Bitbucket's own shortcut
   * j (next file) and then to the first change of that file; after the first
   * change, Shift+E goes on with k (previous file) and then to its last change
   * (spec R33, D37). Bitbucket names the file in the URL hash "#chg-<path>".
   * The file is ready when its diff shows its own lines, or, for a Markdown
   * file in Rich diff mode, when its rich view has rendered. Bitbucket renders
   * the rows of a reused card one by one, so the keys go to the change only
   * after the page has had no DOM change for FILE_SETTLE_MS. A key in the same
   * direction waits while a switch is pending, and the other key ends the wait.
   * The wait also ends when the hash names no new file after FILE_SWITCH_START_MS
   * (no next or previous file, for example at the last file), and after
   * FILE_SWITCH_TIMEOUT_MS.
   */
  function switchFile(direction: Direction, from?: HTMLElement): void {
    const win = env.doc.defaultView;
    if (!win) return;
    const before = hashFile(env.doc);
    const readyCard = (): Card | null => {
      const path = hashFile(env.doc);
      if (!path || path === before) return null;
      const card = findCard(path, env.doc);
      if (!card) return null;
      if (selected !== "diff" && isMarkdownPath(path)) {
        const controller = controllers.get(path);
        const rendered = card.root.querySelector(".brx-view .brx-doc, .brx-view .brx-error") !== null;
        return controller?.card.root === card.root && rendered ? card : null;
      }
      return showsDiffOf(card.body, path) ? card : null;
    };
    let settle: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      clearTimeout(settle);
      if (!readyCard()) return;
      settle = setTimeout(() => {
        const card = readyCard();
        if (!card) return;
        end();
        goToEdgeChange(env.doc, card.root, direction > 0 ? "first" : "last", !from);
      }, FILE_SETTLE_MS);
    };
    const observer = new MutationObserver(check);
    const timer = setTimeout(() => end(), FILE_SWITCH_TIMEOUT_MS);
    const start = setTimeout(() => {
      if (hashFile(env.doc) === before) end();
    }, FILE_SWITCH_START_MS);
    const end = () => {
      observer.disconnect();
      clearTimeout(timer);
      clearTimeout(start);
      clearTimeout(settle);
      win.removeEventListener("hashchange", check);
      pendingSwitch = null;
    };
    pendingSwitch = { direction, end };
    observer.observe(env.doc.body, { childList: true, subtree: true });
    win.addEventListener("hashchange", check);
    pressShortcut(env.doc, direction > 0 ? "j" : "k");
    check();
  }

  /**
   * "View entire file" in a file menu: Bitbucket opens its modal. In Rich diff
   * mode, the modal gets the rich view of the entire file (spec R29). In Diff
   * mode, it keeps Bitbucket's diff.
   */
  function onClick(event: MouseEvent): void {
    const item = (event.target as Element | null)?.closest?.(SELECTORS.entireFileItem);
    if (!item) return;
    const menu = menuOwner(item, env.doc);
    const controller = menu ? Array.from(controllers.values()).find((c) => c.card.root === menu.card) : undefined;
    entireModal = controller && controller.mode !== "diff" ? { controller, box: null, view: null, tools: null } : null;
  }

  /**
   * Puts the rich view of the entire file into Bitbucket's modal of "View
   * entire file" (spec R29). Runs on each DOM change while that modal is
   * expected: when it opens, when the card's view has loaded, when Bitbucket
   * renders the modal body again, and when the modal's menu changes the layout.
   * Until the card's view has loaded, the modal shows Bitbucket's diff.
   */
  function fillEntireFileModal(): void {
    if (!entireModal) return;
    const modal = entireFileModal(env.doc);
    if (!modal) {
      // The modal has closed, or it has not opened yet.
      if (entireModal.box) entireModal = null;
      return;
    }
    if (!entireModal.box) {
      const view = entireModal.controller.entireFileView();
      if (!view) return;
      const box = env.doc.createElement("div");
      box.className = `brx-view ${MODAL_VIEW_CLASS}`;
      box.append(view);
      entireModal.box = box;
      entireModal.view = view;
      // The modal always shows the entire file, so its buttons have no toggle (R43, D55).
      const tools = createViewTools(env.doc, () => view, { entire: false, nav: true, header: false });
      tools.root.classList.add(MODAL_TOOLS_CLASS);
      entireModal.tools = tools;
    }
    if (entireModal.box.parentElement !== modal.body) modal.body.append(entireModal.box);
    const tools = entireModal.tools;
    if (tools && tools.root.nextElementSibling !== modal.menu) {
      modal.menu.before(tools.root);
      tools.sync();
    }
    const split = modal.sideBySide ?? entireModal.controller.layout === "split";
    if (entireModal.view) applyLayout(entireModal.view, split ? "split" : "unified");
  }

  /**
   * Save in Bitbucket's dialog "Global diff view settings" (spec R40, D51):
   * with a new value of "Whitespace changes", the rich views are built again.
   * The listener only reads the form; Bitbucket handles the submit.
   */
  function onSubmit(event: Event): void {
    const form = event.target;
    if (!(form instanceof Element)) return;
    const ignore = savedIgnoreWhitespace(form);
    if (ignore === null) return;
    void whitespace.save(ignore).then((changed) => {
      if (!changed || stopped) return;
      for (const c of controllers.values()) c.invalidate();
    });
  }

  /** An app of a newer content script has started (R39, D50). */
  const onHandover = () => stop();

  /** A width button of a view changed the text width of the page (R41). */
  const onTextWidth = () => {
    textWidth = textWidthOf(env.doc);
    env.saveTextWidth?.(textWidth);
  };

  function start(): void {
    const win = env.doc.defaultView;
    // First: an older app removes its changes before this app looks at the page.
    env.doc.dispatchEvent(new Event(HANDOVER_EVENT));
    env.doc.addEventListener(HANDOVER_EVENT, onHandover);
    stopped = false;
    // After the handover: the older app has removed its text width.
    applyTextWidth(env.doc, textWidth);
    widthSet = true;
    env.doc.addEventListener(TEXT_WIDTH_EVENT, onTextWidth);
    const schedule = () => {
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        void tick();
      }, TICK_DELAY_MS);
    };
    // A file switch with "Load files: Individually": the new file gets its switch at once (R11, D58).
    const runNow = () => {
      clearTimeout(timer);
      timer = undefined;
      void tick();
    };
    observer = new MutationObserver((records) => {
      // Not debounced: the section must be in Bitbucket's shortcut dialog when it opens.
      if (parsePrPath(env.location.pathname)) {
        for (const record of records) {
          for (const node of Array.from(record.addedNodes)) addShortcutHelp(node, SHORTCUT_HELP.title, SHORTCUT_HELP.rows);
        }
      }
      // Not debounced: Bitbucket's diff must not show in the modal before the rich view.
      fillEntireFileModal();
      // Not debounced: the buttons must not leave a gap between Bitbucket's file buttons (R45).
      placeChangeNav();
      // Not debounced: a build card that React renders again must not show before the next frame (build-status-refresh BD21).
      syncBuilds(parsePrPath(env.location.pathname));
      if (records.some((r) => r.type === "attributes" && (r.target as Element).matches(SELECTORS.anchor))) runNow();
      else schedule();
    });
    // The id filter catches a card that Bitbucket reuses for another file.
    observer.observe(env.doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["id"] });
    win?.addEventListener("popstate", schedule);
    // Capture phase: the keys reach the extension before Bitbucket's own shortcuts.
    win?.addEventListener("keydown", onKeyDown, true);
    // Capture phase: also the keypress that R33 and R37 send to the focused element (R44).
    win?.addEventListener("keypress", onKeyPress, true);
    // Capture phase: the extension sees the click also when Bitbucket stops it.
    win?.addEventListener("click", onClick, true);
    // Before the listener of the sticky header, which the first tick adds: the header sees the scroll position after the jump of D44.
    env.doc.addEventListener("scroll", onScroll, { capture: true, passive: true });
    // Not in all browsers: without the Navigation API, onScroll does the jump of D44.
    (win?.navigation as Navigation | undefined)?.addEventListener("navigate", onNavigate);
    // Not debounced: a check that is due runs as soon as the tab shows (B4).
    env.doc.addEventListener("visibilitychange", onVisibility);
    // Capture phase: the extension reads the settings form before Bitbucket's handler (R40, D51).
    env.doc.addEventListener("submit", onSubmit, true);
    placeChangeNav();
    void tick();
  }

  function stop(): void {
    stopped = true;
    env.doc.removeEventListener(HANDOVER_EVENT, onHandover);
    pendingSwitch?.end();
    clearTimeout(timer);
    timer = undefined;
    env.doc.defaultView?.removeEventListener("keydown", onKeyDown, true);
    env.doc.defaultView?.removeEventListener("keypress", onKeyPress, true);
    clearTimeout(treeTimer);
    treeTimer = undefined;
    env.doc.defaultView?.removeEventListener("click", onClick, true);
    env.doc.removeEventListener("scroll", onScroll, { capture: true });
    (env.doc.defaultView?.navigation as Navigation | undefined)?.removeEventListener("navigate", onNavigate);
    env.doc.removeEventListener("visibilitychange", onVisibility);
    env.doc.removeEventListener("submit", onSubmit, true);
    builds.stop();
    buildBlock.detach();
    observer?.disconnect();
    observer = null;
    entireModal?.tools?.root.remove();
    entireModal = null;
    changeNav.remove();
    stickyHeader.detach();
    detachAll();
    env.doc.removeEventListener(TEXT_WIDTH_EVENT, onTextWidth);
    if (widthSet) applyTextWidth(env.doc, null);
    widthSet = false;
  }

  return { tick, start, stop, controllers, builds };
}
