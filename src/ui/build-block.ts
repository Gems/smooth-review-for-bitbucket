// The extension's build block on the PR Overview tab, in place of Bitbucket's
// build card (build-status-refresh spec B1, BD1, BD13–BD15). The block is a
// copy of Bitbucket's own card with fresh data, so it looks the same; without
// Bitbucket's card, it is a block of the extension. Built with DOM methods (I2).
import { buildCardParts, buildCards, buildRowParts, cardsList } from "../bitbucket/dom";
import type { BuildView, CheckSchedule, DisplayState } from "../builds/refresher";
import { createRing, createTooltip, showProgress, tooltipText } from "./check-ring";
import { fullTime, nextChange, relativeTime } from "./times";

/** On the extension's block, both forms. */
export const BLOCK_ATTR = "data-brx-builds";
/** The class of the extension's own form of the block, without Bitbucket's card. */
export const BLOCK_CLASS = "brx-builds";
/** Hides Bitbucket's build card; the same attribute is in styles.css. */
export const HIDDEN_ATTR = "data-brx-hidden";
/** On the block while its panel is collapsed; styles.css turns the chevron. */
export const COLLAPSED_ATTR = "data-brx-collapsed";
/** Bitbucket's panel opens and closes in this time (checked on 2026-12-01). */
export const PANEL_MS = 200;

const SVG_NS = "http://www.w3.org/2000/svg";

/** The shape of a state icon, as Bitbucket draws it (BD14). */
export type IconShape = {
  color: string;
  viewBox: string;
  paths: Array<{ d: string; fillRule: string | null; clipRule: string | null }>;
};
export type Icons = Partial<Record<DisplayState, IconShape>>;
/** Where the icons learned from Bitbucket's card are kept: storage.local in the extension (settings.ts). */
export type IconStore = { load(): Promise<Icons>; save(icons: Icons): void };

const STATES: readonly DisplayState[] = ["successful", "failed", "inprogress", "paused", "stopped", "unknown"];

const LABELS: Record<DisplayState, string> = {
  successful: "Successful",
  failed: "Failed",
  inprogress: "In progress",
  paused: "Paused",
  stopped: "Stopped",
  unknown: "Unknown",
};

/** Colors of the extension's icons, as Bitbucket's tokens with Bitbucket's fallbacks. */
const COLORS: Record<DisplayState, string> = {
  successful: "var(--ds-icon-success, #6A9A23)",
  failed: "var(--ds-icon-danger, #C9372C)",
  inprogress: "var(--ds-icon-information, #1D7AFC)",
  paused: "var(--ds-icon-warning, #E56910)",
  stopped: "var(--ds-icon-subtle, #626F86)",
  unknown: "var(--ds-icon-subtle, #626F86)",
};

/** The extension's icons for states whose icon Bitbucket has not shown yet: a ring and a mark on a 16 × 16 grid. */
const RING = "M8 1.5A6.5 6.5 0 1 1 8 14.5A6.5 6.5 0 1 1 8 1.5Z";
const MARKS: Record<DisplayState, string[]> = {
  successful: [RING, "M5 8.2 7.1 10.3 11 5.9"],
  failed: [RING, "M5.6 5.6 10.4 10.4M10.4 5.6 5.6 10.4"],
  inprogress: ["M8 1.5A6.5 6.5 0 1 1 1.5 8"],
  paused: [RING, "M6.5 5.5V10.5M9.5 5.5V10.5"],
  stopped: [RING, "M5.8 5.8H10.2V10.2H5.8Z"],
  unknown: [RING],
};

/** The state of the whole block: failed before in progress, paused, stopped, and successful. */
export function overallState(builds: BuildView[]): DisplayState {
  for (const state of ["failed", "inprogress", "paused", "stopped", "unknown"] as const) {
    if (builds.some((b) => b.state === state)) return state;
  }
  return builds.length > 0 ? "successful" : "unknown";
}

/** Bitbucket's title of the card: "1 of 1 build failed" when a build failed, else "0 of 2 builds passed". */
export function countText(builds: BuildView[]): { count: string; rest: string } {
  const failed = builds.filter((b) => b.state === "failed").length;
  const passed = builds.filter((b) => b.state === "successful").length;
  const noun = builds.length === 1 ? "build" : "builds";
  return failed > 0 ? { count: `${failed} of ${builds.length}`, rest: ` ${noun} failed` } : { count: `${passed} of ${builds.length}`, rest: ` ${noun} passed` };
}

/** Only web links; other URLs from a build tool show as text. */
function safeUrl(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

const COLOR = /^(?:var\(--ds-[a-z0-9-]+(?:, ?#[0-9a-fA-F]{3,8})?\)|#[0-9a-fA-F]{3,8}|currentcolor)$/;
const VIEW_BOX = /^-?[\d.]+(?: -?[\d.]+){3}$/;
const PATH = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]{1,4000}$/;
const RULE = /^(?:evenodd|nonzero)$/;

function validShape(value: unknown): IconShape | null {
  const shape = value as Partial<IconShape> | null;
  if (!shape || typeof shape.color !== "string" || !COLOR.test(shape.color) || typeof shape.viewBox !== "string" || !VIEW_BOX.test(shape.viewBox)) return null;
  if (!Array.isArray(shape.paths) || shape.paths.length === 0 || shape.paths.length > 8) return null;
  const paths: IconShape["paths"] = [];
  for (const raw of shape.paths as unknown[]) {
    const path = raw as Partial<IconShape["paths"][number]> | null;
    if (!path || typeof path.d !== "string" || !PATH.test(path.d)) return null;
    const rule = (r: unknown) => (typeof r === "string" && RULE.test(r) ? r : null);
    paths.push({ d: path.d, fillRule: rule(path.fillRule), clipRule: rule(path.clipRule) });
  }
  return { color: shape.color, viewBox: shape.viewBox, paths };
}

/**
 * Reads stored icons; drops every icon that does not have the expected shape,
 * and every shape that two states share. Bitbucket draws each state with its
 * own icon, so a shared shape was learned for a wrong state, as before BD24.
 */
export function parseIcons(value: unknown): Icons {
  const icons: Icons = {};
  if (typeof value !== "object" || value === null) return icons;
  const shapes = STATES.map((state) => [state, validShape((value as Record<string, unknown>)[state])] as const);
  for (const [state, shape] of shapes) {
    if (shape && !shapes.some(([other, known]) => other !== state && sameShape(known ?? undefined, shape))) icons[state] = shape;
  }
  return icons;
}

/** The shape of an icon in Bitbucket's card: its color and the paths of its SVG. */
export function readIcon(icon: Element): IconShape | null {
  const svg = icon.querySelector("svg");
  const paths = Array.from(svg?.querySelectorAll("path") ?? [], (p) => ({
    d: p.getAttribute("d"),
    fillRule: p.getAttribute("fill-rule"),
    clipRule: p.getAttribute("clip-rule"),
  }));
  return validShape({ color: (icon as HTMLElement).style.getPropertyValue("color").trim(), viewBox: svg?.getAttribute("viewBox"), paths });
}

function sameShape(a: IconShape | undefined, b: IconShape): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The icons of `over`, and the icons of `base` whose shapes are not in `over`: a shape belongs to one state (BD24). */
function mergeIcons(base: Icons, over: Icons): Icons {
  const kept = Object.entries(base).filter(([, shape]) => !Object.values(over).some((known) => sameShape(known, shape)));
  return { ...Object.fromEntries(kept), ...over };
}

/** Draws the icon of a state into an icon element: Bitbucket's shape when it is known, else the extension's. */
function drawIcon(doc: Document, box: HTMLElement, state: DisplayState, shape: IconShape | undefined): void {
  box.setAttribute("role", "img");
  box.setAttribute("aria-label", LABELS[state]);
  box.style.setProperty("color", shape?.color ?? COLORS[state]);
  box.toggleAttribute("data-brx-turn", !shape && state === "inprogress");
  let svg = box.querySelector("svg");
  if (!svg) {
    svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("fill", "none");
    svg.setAttribute("role", "presentation");
    box.append(svg);
  }
  svg.setAttribute("viewBox", shape?.viewBox ?? "-4 -4 24 24");
  const paths = shape
    ? shape.paths.map((p) => {
        const path = doc.createElementNS(SVG_NS, "path");
        path.setAttribute("fill", "currentcolor");
        path.setAttribute("d", p.d);
        if (p.fillRule) path.setAttribute("fill-rule", p.fillRule);
        if (p.clipRule) path.setAttribute("clip-rule", p.clipRule);
        return path;
      })
    : MARKS[state].map((d) => {
        const path = doc.createElementNS(SVG_NS, "path");
        path.setAttribute("d", d);
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", "currentcolor");
        path.setAttribute("stroke-width", "1.5");
        path.setAttribute("stroke-linecap", "round");
        path.setAttribute("stroke-linejoin", "round");
        return path;
      });
  svg.replaceChildren(...paths);
}

/** The next sibling that is not a block of the extension (B16, BD22). */
function nextNotBlock(element: Element): Element | null {
  let next = element.nextElementSibling;
  while (next?.hasAttribute(BLOCK_ATTR)) next = next.nextElementSibling;
  return next;
}

/** A copy of Bitbucket's card without rows, and a copy of its first row (BD1). */
type Template = { card: Element; row: Element };

function makeTemplate(native: Element): { template: Template; expanded: boolean } | null {
  const card = native.cloneNode(true) as Element;
  card.removeAttribute(HIDDEN_ATTR);
  const parts = buildCardParts(card);
  const first = parts.rows?.firstElementChild;
  if (!parts.button || !parts.count || !parts.panel || !parts.rows || !first) return null;
  const row = buildRowParts(first);
  if (!row.icon || !row.link || !row.time) return null;
  const expanded = parts.button.getAttribute("aria-expanded") !== "false";
  // The panel's own height and transition come from Bitbucket's animation; the block sets its own.
  parts.panel.removeAttribute("style");
  const template = { card, row: first.cloneNode(true) as Element };
  parts.rows.replaceChildren();
  return { template, expanded };
}

export type BuildBlockOptions = {
  icons?: IconStore;
  /** A click on a check ring: a check now (B15). */
  onCheckNow?: () => void;
};

export function createBuildBlock(doc: Document, options: BuildBlockOptions = {}) {
  let template: Template | null = null;
  let element: HTMLElement = own();
  // Bitbucket's cards that the block replaces, while they are hidden; the first is the one before the block (BD21).
  let hidden: Element[] = [];
  let expanded = true;
  let icons: Icons = {};
  let last: { builds: BuildView[]; now: number } | null = null;
  // The time elements of the rows and the times they show (B12).
  let times = new Map<Element, number>();
  // The check rings of the last render and the state of the checks (B13).
  let rings: Element[] = [];
  let schedule: CheckSchedule = { last: null, next: null, checking: false, failed: false };
  const tooltip = createTooltip(doc, () => tooltipText(schedule, Date.now()));

  void options.icons
    ?.load()
    .then((loaded) => {
      icons = mergeIcons(loaded, icons);
      if (last) render(last.builds, last.now);
    })
    .catch(() => undefined);

  function own(): HTMLElement {
    const section = doc.createElement("section");
    section.className = BLOCK_CLASS;
    section.setAttribute(BLOCK_ATTR, "");
    section.setAttribute("aria-label", "Builds");
    return section;
  }

  /** Sets the text and title of a time element and keeps it for the timer (B12). */
  function showTime(el: HTMLElement, at: number, now: number): void {
    el.title = fullTime(at);
    el.textContent = relativeTime(at, now);
    times.set(el, at);
  }

  /** The check ring after the status time, only for a build whose change the schedule tracks (B13). */
  function checkRing(build: BuildView, now: number): Node[] {
    if (build.final) return [];
    const ring = createRing(doc, () => options.onCheckNow?.());
    tooltip.attach(ring);
    showProgress(ring, schedule, now);
    rings.push(ring);
    return [ring];
  }

  function ownContent(builds: BuildView[], now: number): Node[] {
    const header = doc.createElement("h2");
    header.className = "brx-builds-header";
    const count = doc.createElement("strong");
    const text = countText(builds);
    count.textContent = text.count;
    const label = doc.createElement("span");
    label.className = "brx-builds-count";
    label.append(count, text.rest);
    const overall = doc.createElement("span");
    overall.className = "brx-builds-icon";
    drawIcon(doc, overall, overallState(builds), icons[overallState(builds)]);
    header.append(overall, label);
    const list = doc.createElement("ul");
    list.className = "brx-builds-list";
    for (const build of builds) {
      const row = doc.createElement("li");
      row.className = "brx-builds-row";
      const icon = doc.createElement("span");
      icon.className = "brx-builds-icon";
      drawIcon(doc, icon, build.state, icons[build.state]);
      const body = doc.createElement("span");
      body.className = "brx-builds-text";
      const href = safeUrl(build.url);
      const name = doc.createElement(href ? "a" : "span");
      name.className = "brx-builds-name";
      name.textContent = build.name;
      name.title = build.name;
      if (href && name instanceof HTMLAnchorElement) {
        name.href = href;
        name.rel = "noreferrer";
      }
      const line = doc.createElement("span");
      line.className = "brx-builds-time";
      const time = doc.createElement("span");
      showTime(time, build.updatedOn, now);
      line.append(time, ...checkRing(build, now));
      body.append(name);
      if (build.description) {
        const description = doc.createElement("span");
        description.className = "brx-builds-time";
        description.title = build.description;
        description.textContent = build.description;
        body.append(description);
      }
      body.append(line);
      row.append(icon, body);
      list.append(row);
    }
    return [header, list];
  }

  function fillRow(row: Element, build: BuildView, now: number): Element {
    const parts = buildRowParts(row);
    if (parts.icon) drawIcon(doc, parts.icon, build.state, icons[build.state]);
    const href = safeUrl(build.url);
    if (parts.link) {
      parts.link.textContent = build.name;
      if (href) {
        parts.link.href = href;
        parts.link.rel = "noreferrer";
      } else {
        parts.link.removeAttribute("href");
      }
    }
    parts.name?.setAttribute("title", build.name);
    if (parts.description) {
      parts.description.title = build.description;
      parts.description.textContent = build.description;
    }
    if (parts.time) {
      showTime(parts.time, build.updatedOn, now);
      parts.time.after(...checkRing(build, now));
    }
    return row;
  }

  function fromTemplate(t: Template, builds: BuildView[], now: number): HTMLElement {
    const card = t.card.cloneNode(true) as HTMLElement;
    card.setAttribute(BLOCK_ATTR, "");
    const parts = buildCardParts(card);
    if (parts.count) {
      const text = countText(builds);
      parts.count.textContent = text.count;
      while (parts.count.nextSibling) parts.count.nextSibling.remove();
      parts.count.after(text.rest);
    }
    parts.rows?.replaceChildren(...builds.map((b) => fillRow(t.row.cloneNode(true) as Element, b, now)));
    parts.button?.addEventListener("click", toggle);
    showExpanded(card, false);
    return card;
  }

  /** Shows the panel open or closed; with `animate`, its height changes in PANEL_MS, as in Bitbucket's card. */
  function showExpanded(card: HTMLElement, animate: boolean): void {
    const { button, panel } = buildCardParts(card);
    card.toggleAttribute(COLLAPSED_ATTR, !expanded);
    button?.setAttribute("aria-expanded", String(expanded));
    button?.querySelector("[role='img']")?.setAttribute("aria-label", expanded ? "collapse" : "expand");
    if (!panel) return;
    panel.setAttribute("aria-hidden", String(!expanded));
    if (!animate) {
      panel.style.removeProperty("transition");
      panel.style.setProperty("height", expanded ? "" : "0px");
      panel.style.setProperty("overflow", expanded ? "" : "hidden");
      return;
    }
    const from = panel.getBoundingClientRect().height;
    panel.style.setProperty("overflow", "hidden");
    panel.style.setProperty("height", `${from}px`);
    void panel.offsetHeight;
    panel.style.setProperty("transition", `height ${PANEL_MS}ms linear`);
    panel.style.setProperty("height", expanded ? `${panel.scrollHeight}px` : "0px");
    const open = expanded;
    setTimeout(() => {
      if (expanded !== open) return;
      panel.style.removeProperty("transition");
      if (open) {
        panel.style.removeProperty("height");
        panel.style.removeProperty("overflow");
      }
    }, PANEL_MS);
  }

  /** The collapse button: the block opens or closes, and Bitbucket's hidden card gets the click, so Bitbucket keeps the state for the next page (BD15). */
  function toggle(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    expanded = !expanded;
    if (hidden[0]) buildCardParts(hidden[0]).button?.click();
    showExpanded(element, true);
  }

  /** Builds the block from the builds of the last check. A showing tooltip moves to the ring in the same place (B14). */
  function render(builds: BuildView[], now: number): void {
    last = { builds, now };
    times = new Map();
    const tipIndex = tooltip.anchor ? rings.indexOf(tooltip.anchor) : -1;
    rings = [];
    if (!template) {
      element.replaceChildren(...ownContent(builds, now));
    } else {
      const next = fromTemplate(template, builds, now);
      if (element.isConnected) element.replaceWith(next);
      element = next;
    }
    if (tipIndex >= 0) tooltip.retarget(rings[tipIndex] ?? null);
  }

  /** The state of the checks: the rings show it, and a showing tooltip changes its text (B13, B14). */
  function setSchedule(next: CheckSchedule, now: number): void {
    schedule = next;
    for (const ring of rings) showProgress(ring, schedule, now);
    tooltip.update();
  }

  /**
   * Learns the icon of a state from a row of Bitbucket's card when the row
   * shows the same status as the last check: the same link and the same full
   * time in its title (BD14). Bitbucket shows the state as of its page load,
   * so a row with another time may show another state. The row shows the
   * state of the commit status, not of the run (BD24), and a shape belongs to
   * one state only.
   */
  function learn(native: Element): void {
    if (!last) return;
    const byUrl = new Map(last.builds.map((b) => [b.url, b]));
    let changed = false;
    for (const row of Array.from(buildCardParts(native).rows?.children ?? [])) {
      const parts = buildRowParts(row);
      const build = parts.link ? (byUrl.get(parts.link.href) ?? byUrl.get(parts.link.getAttribute("href") ?? "")) : undefined;
      if (!build || !parts.icon || parts.time?.getAttribute("title") !== fullTime(build.updatedOn)) continue;
      const shape = readIcon(parts.icon);
      if (!shape || sameShape(icons[build.statusState], shape)) continue;
      icons = mergeIcons(icons, { [build.statusState]: shape });
      changed = true;
    }
    if (!changed) return;
    options.icons?.save(icons);
    render(last.builds, last.now);
  }

  /**
   * Puts the block in Bitbucket's cards list, directly before the first of
   * Bitbucket's build cards, and hides each of them (BD21). The first card
   * found becomes the template of the block. Without the card, the block goes
   * first. Changes the page only when the block or the attribute is not in
   * place, so a call after a DOM change does not change the DOM again. False
   * without the list.
   *
   * A block of another content script is not a card, and the block is in place
   * also when such blocks are between it and the card. Two content scripts then
   * do not move their blocks in turn without end (B16, BD22).
   */
  function place(urls: ReadonlySet<string>): boolean {
    const list = cardsList(doc);
    if (!list) return false;
    const found = buildCards(list, urls).filter((c) => !c.hasAttribute(BLOCK_ATTR));
    const cards = found.length > 0 ? found : hidden.filter((c) => c.parentElement === list);
    for (const old of hidden) if (!cards.includes(old)) old.removeAttribute(HIDDEN_ATTR);
    hidden = cards;
    const card = cards[0];
    if (card) {
      if (!template) {
        const made = makeTemplate(card);
        if (made) {
          template = made.template;
          expanded = made.expanded;
          if (last) render(last.builds, last.now);
        }
      }
      learn(card);
      for (const c of cards) if (!c.hasAttribute(HIDDEN_ATTR)) c.setAttribute(HIDDEN_ATTR, "");
      if (element.parentElement !== list || nextNotBlock(element) !== card) list.insertBefore(element, card);
    } else if (element.parentElement !== list) {
      list.prepend(element);
    }
    return true;
  }

  /** Updates the relative times and gives the time of their next change; null without times (B12). */
  function updateTimes(now: number): number | null {
    let next: number | null = null;
    for (const [el, at] of times) {
      el.textContent = relativeTime(at, now);
      const change = nextChange(at, now);
      if (next === null || change < next) next = change;
    }
    return next;
  }

  /** Removes the block and shows Bitbucket's card again (B10, BI4). */
  function detach(): void {
    tooltip.remove();
    element.remove();
    for (const c of hidden) c.removeAttribute(HIDDEN_ATTR);
    hidden = [];
  }

  return {
    get element(): HTMLElement {
      return element;
    },
    render,
    place,
    detach,
    updateTimes,
    setSchedule,
  };
}
