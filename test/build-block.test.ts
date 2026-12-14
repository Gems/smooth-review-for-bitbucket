import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, TICK_DELAY_MS } from "../src/app";
import { buildCards } from "../src/bitbucket/dom";
import type { BuildView } from "../src/builds/refresher";
import {
  BLOCK_ATTR,
  COLLAPSED_ATTR,
  countText,
  createBuildBlock,
  HIDDEN_ATTR,
  overallState,
  PANEL_MS,
  parseIcons,
  readIcon,
  type Icons,
} from "../src/ui/build-block";
import { CHECK_ATTR, RING_LENGTH, TOOLTIP_DELAY_MS, TOOLTIP_ID } from "../src/ui/check-ring";
import { fullTime, nextChange, relativeTime } from "../src/ui/times";
import { DIFFSTAT_URL, fakeFetcher, json, PR_URL, prBody } from "./fakes";

const S = Date.parse("2026-11-30T15:00:00Z");
const URL10 = "https://bitbucket.org/ws/repo/pipelines/results/10";
const STATUSES_URL = "/!api/2.0/repositories/ws/repo/pullrequests/7/statuses?pagelen=100";
const RUN_URL = "/!api/2.0/repositories/ws/repo/pipelines/10";
const PROGRESS_PATH = "M8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0m0 3v5h4";
const CARD = '[data-testid="pr-cards-list"] > section[aria-label="Build statuses"]:not([data-brx-builds])';

/**
 * Anonymized structure of Bitbucket's build card on the Overview tab, observed
 * on 2026-12-01 (generated class names shortened): one row in progress.
 */
function cards(expanded = true, time = S): string {
  return `
  <div data-testid="pr-cards-list">
    <section aria-label="Build statuses">
      <div class="css-1clxt0x"><div class="css-17ub08v">
        <div role="none" class="_2rkofajl">
          <div data-panel-button-wrapper="true"><button aria-expanded="${expanded}" class="css-1w42fc6" type="button"><span><span role="img" aria-label="collapse" style="color: currentcolor;"><svg fill="none" viewBox="0 0 16 16" role="presentation" class="_1reo15vq"><path fill="currentcolor" d="m14.53 6.03-6 6-6-6 1.06-1.06L8 10.44l5.47-5.47z"></path></svg></span></span></button></div>
          <span><h2 class="css-16hfd8t"><div class="css-dqa1mt"><span aria-hidden="true"><svg viewBox="-4 -4 24 24"><path d="M2.5 3.67V1H1v5z"></path></svg></span><div class="css-i6vizt"><strong>0 of 1</strong> build passed</div></div></h2></span>
        </div>
        <div class="rah-static rah-static--height-auto panel-content" aria-hidden="false" style="height: auto; overflow: visible;"><div>
          <div class="_1e0c1txw">
            <div class="_16jlidpf"><span role="img" aria-label="In progress" class="_1e0c1o8l" style="color: var(--ds-icon-information, #1D7AFC);"><svg fill="none" viewBox="-4 -4 24 24" role="presentation" class="_1reo15vq"><path fill="currentcolor" fill-rule="evenodd" d="${PROGRESS_PATH}" clip-rule="evenodd"></path></svg></span></div>
            <div class="_1ul9idpf"><div title="Pipeline" class="_1reo15vq"><a href="${URL10}">Pipeline</a></div>
              <div class="_1e0c1txw"><small title="" class="_1reo15vq"></small><small class="_19pkyh40"><span title="${fullTime(time)}">1 second ago</span></small></div></div>
          </div>
        </div></div>
      </div></div>
    </section>
    <section aria-label="Merge checks status"><hr><div>0 checks</div></section>
  </div>`;
}

function setupCards(expanded = true, time = S): Element {
  document.body.replaceChildren();
  document.body.insertAdjacentHTML("beforeend", cards(expanded, time));
  return document.querySelector('[data-testid="pr-cards-list"]') as Element;
}

/** A build view; a completed or paused build is final (B5), and the status of a paused run is in progress, as the refresher gives it. */
const view = (state: BuildView["state"], extra: Partial<BuildView> = {}): BuildView => ({
  name: "Pipeline",
  description: "",
  url: URL10,
  state,
  statusState: state === "paused" ? "inprogress" : state,
  updatedOn: S,
  final: ["successful", "failed", "stopped", "paused"].includes(state),
  ...extra,
});
const urls = new Set([URL10]);
const native = () => document.querySelector(CARD) as HTMLElement;

describe("build block texts (B1)", () => {
  it("writes the count as Bitbucket does", () => {
    expect(countText([view("successful")])).toEqual({ count: "1 of 1", rest: " build passed" });
    expect(countText([view("inprogress"), view("successful")])).toEqual({ count: "1 of 2", rest: " builds passed" });
    expect(countText([view("failed"), view("successful")])).toEqual({ count: "1 of 2", rest: " builds failed" });
  });

  it("has an overall state, relative times, and Bitbucket's full time", () => {
    expect(overallState([view("successful"), view("failed"), view("inprogress")])).toBe("failed");
    expect(overallState([view("successful"), view("paused")])).toBe("paused");
    expect(overallState([view("successful")])).toBe("successful");
    expect(overallState([])).toBe("unknown");
    expect(relativeTime(S, S + 1000)).toBe("1 second ago");
    expect(relativeTime(S, S + 20 * 3_600_000 + 5)).toBe("20 hours ago");
    expect(relativeTime(S, S + 86_400_000 + 5)).toBe("1 day ago");
    expect(relativeTime(S + 5000, S)).toBe("0 seconds ago");
    expect(fullTime(S)).toBe(new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeStyle: "long" }).format(new Date(S)));
  });
});

describe("live times (B12)", () => {
  it("gives the next change of a relative time at each unit", () => {
    // Below one minute, every 5 seconds after the time.
    expect(nextChange(S, S)).toBe(S + 5000);
    expect(nextChange(S, S + 1000)).toBe(S + 5000);
    expect(nextChange(S, S + 12_300)).toBe(S + 15_000);
    expect(nextChange(S, S + 58_500)).toBe(S + 60_000);
    expect(nextChange(S, S + 59_000)).toBe(S + 60_000);
    expect(nextChange(S, S + 60_000)).toBe(S + 120_000);
    expect(nextChange(S, S + 3_599_999)).toBe(S + 3_600_000);
    expect(nextChange(S, S + 3_600_000)).toBe(S + 7_200_000);
    expect(nextChange(S, S + 86_400_000 + 5)).toBe(S + 2 * 86_400_000);
    expect(nextChange(S + 5000, S)).toBe(S + 10_000);
    expect(relativeTime(S, S + 59_000)).toBe("59 seconds ago");
    expect(relativeTime(S, S + 60_000)).toBe("1 minute ago");
  });
});

describe("icons (BD14)", () => {
  it("reads the shape of Bitbucket's icon", () => {
    setupCards();
    expect(readIcon(native().querySelector('.panel-content [role="img"]') as Element)).toEqual({
      color: "var(--ds-icon-information, #1D7AFC)",
      viewBox: "-4 -4 24 24",
      paths: [{ d: PROGRESS_PATH, fillRule: "evenodd", clipRule: "evenodd" }],
    });
  });

  it("drops stored icons without the expected shape", () => {
    const good = { color: "var(--ds-icon-success, #6A9A23)", viewBox: "-4 -4 24 24", paths: [{ d: "M8 0a8 8 0 1 1 0 16z", fillRule: null, clipRule: null }] };
    expect(parseIcons({ successful: good })).toEqual({ successful: good });
    expect(parseIcons({ successful: { ...good, color: "red; background: url(x)" } })).toEqual({});
    expect(parseIcons({ successful: { ...good, paths: [{ d: "javascript:alert(1)" }] } })).toEqual({});
    expect(parseIcons({ other: good, failed: { ...good, viewBox: "x" } })).toEqual({});
    expect(parseIcons(null)).toEqual({});
  });

  it("drops a stored shape that two states share, as learned before BD24", () => {
    const progress = { color: "var(--ds-icon-information, #1D7AFC)", viewBox: "-4 -4 24 24", paths: [{ d: PROGRESS_PATH, fillRule: null, clipRule: null }] };
    const good = { ...progress, color: "var(--ds-icon-success, #6A9A23)" };
    expect(parseIcons({ inprogress: progress, successful: progress, failed: progress, stopped: good })).toEqual({ stopped: good });
  });
});

describe("build block without Bitbucket's card", () => {
  beforeEach(() => {
    document.body.replaceChildren();
    document.body.insertAdjacentHTML("beforeend", '<div data-testid="pr-cards-list"><section aria-label="Merge checks status"></section></div>');
  });

  it("shows its own form first in the list", () => {
    const block = createBuildBlock(document);
    block.render([view("successful", { description: "520 tests passed" }), view("inprogress", { name: "Sonar", url: "https://ci.example/1", updatedOn: S - 90_000 })], S);
    expect(block.place(urls)).toBe(true);
    const el = block.element;
    expect(el.parentElement?.firstElementChild).toBe(el);
    expect(el.hasAttribute(BLOCK_ATTR)).toBe(true);
    expect(el.querySelector(".brx-builds-header")?.textContent).toBe("1 of 2 builds passed");
    const links = Array.from(el.querySelectorAll<HTMLAnchorElement>("a.brx-builds-name"));
    expect(links.map((a) => [a.textContent, a.href, a.rel])).toEqual([
      ["Pipeline", URL10, "noreferrer"],
      ["Sonar", "https://ci.example/1", "noreferrer"],
    ]);
    expect(Array.from(el.querySelectorAll(".brx-builds-time"), (t) => t.textContent)).toEqual(["520 tests passed", "0 seconds ago", "1 minute ago"]);
    expect(Array.from(el.querySelectorAll('.brx-builds-row [role="img"]'), (i) => i.getAttribute("aria-label"))).toEqual(["Successful", "In progress"]);
    // The check ring follows the status time of the build that is not final only (B13).
    const lines = Array.from(el.querySelectorAll(".brx-builds-row"), (r) => r.querySelector(`[${CHECK_ATTR}]`));
    expect(lines.map((ring) => ring !== null)).toEqual([false, true]);
    expect(lines[1]?.previousElementSibling?.textContent).toBe("1 minute ago");
    // The second time (S − 90 s) shows "2 minutes ago" first, at S + 90 s.
    expect(block.updateTimes(S + 70_000)).toBe(S + 90_000);
  });

  it("shows a build URL that is not a web link as text, and returns false without the list", () => {
    const block = createBuildBlock(document);
    block.render([view("failed", { url: "javascript:alert(1)" })], S);
    expect(block.element.querySelector("a")).toBeNull();
    expect(block.element.querySelector(".brx-builds-header")?.textContent).toBe("1 of 1 build failed");
    document.body.replaceChildren();
    expect(block.place(urls)).toBe(false);
  });
});

describe("build block as a copy of Bitbucket's card (B1, BD1, BD13–BD15)", () => {
  let list: Element;
  beforeEach(() => {
    list = setupCards();
  });

  it("finds Bitbucket's card by a status URL, not by its label", () => {
    expect(buildCards(list, urls)).toEqual([native()]);
    expect(buildCards(list, new Set(["https://bitbucket.org/ws/repo/pipelines/results/11"]))).toEqual([]);
    expect(buildCards(list, new Set())).toEqual([]);
  });

  it("copies Bitbucket's card with the new data and hides the card", () => {
    const block = createBuildBlock(document);
    block.render([view("inprogress")], S);
    block.place(urls);
    block.render([view("successful", { description: "520 tests passed", updatedOn: S + 80_000 })], S + 90_000);
    const el = block.element;
    expect(native().hasAttribute(HIDDEN_ATTR)).toBe(true);
    expect(el.nextElementSibling).toBe(native());
    expect(el.hasAttribute(HIDDEN_ATTR)).toBe(false);
    expect(el.firstElementChild?.className).toBe("css-1clxt0x");
    expect(el.querySelector("h2")?.textContent).toBe("1 of 1 build passed");
    expect(el.querySelector('[data-panel-button-wrapper] button')).not.toBeNull();
    const row = el.querySelector(".panel-content > div > div") as Element;
    expect(row.querySelector("a")?.textContent).toBe("Pipeline");
    expect(row.querySelector("[title='Pipeline'] a")?.getAttribute("rel")).toBe("noreferrer");
    expect(row.querySelector("small[title]")?.textContent).toBe("520 tests passed");
    expect(row.querySelector("small > span")?.getAttribute("title")).toBe(fullTime(S + 80_000));
    expect(row.querySelector("small > span")?.textContent).toBe("10 seconds ago");
    // A final build has no check ring (B13).
    const timeLine = row.querySelector("small > span")?.parentElement as HTMLElement;
    expect(timeLine.textContent).toBe("10 seconds ago");
    expect(row.querySelector(`[${CHECK_ATTR}]`)).toBeNull();
    expect(row.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Successful");
    expect(block.updateTimes(S + 3 * 3_600_000)).toBe(S + 80_000 + 3 * 3_600_000);
    expect(timeLine.textContent).toBe("2 hours ago");
  });

  it("puts a check ring after the status time of a build that is not final (B13)", () => {
    const block = createBuildBlock(document);
    block.render([view("inprogress")], S);
    block.place(urls);
    block.render([view("inprogress", { updatedOn: S + 80_000 }), view("failed", { name: "Sonar", url: "https://ci.example/1" })], S + 90_000);
    const rows = Array.from(block.element.querySelectorAll(".panel-content > div > div"));
    const rings = rows.map((r) => r.querySelector(`[${CHECK_ATTR}]`));
    expect(rings.map((r) => r !== null)).toEqual([true, false]);
    // In the same small element as the status time, directly after it.
    expect(rings[0]?.previousElementSibling?.matches("small > span[title]")).toBe(true);
    expect(rings[0]?.getAttribute("aria-describedby")).toBe(TOOLTIP_ID);
    expect(rows[1]?.querySelector("small > span")?.parentElement?.textContent).toBe("1 minute ago");
  });

  it("shows the same progress on each ring and a full ring while a check runs (B13)", () => {
    const block = createBuildBlock(document);
    block.render([view("inprogress"), view("inprogress", { name: "Sonar", url: "https://ci.example/1" })], S);
    block.place(urls);
    const offsets = () => Array.from(block.element.querySelectorAll(".brx-check-fill"), (f) => Number(f.getAttribute("stroke-dashoffset")));
    expect(offsets()).toEqual([RING_LENGTH, RING_LENGTH]);
    block.setSchedule({ last: S, next: S + 60_000, checking: false, failed: false }, S + 15_000);
    expect(offsets().map((o) => Math.round((o / RING_LENGTH) * 100))).toEqual([75, 75]);
    block.setSchedule({ last: S, next: null, checking: true, failed: false }, S + 60_000);
    expect(offsets()).toEqual([0, 0]);
    expect(block.element.querySelector(`[${CHECK_ATTR}]`)?.getAttribute("aria-busy")).toBe("true");
    // A ring built later starts at the progress of the schedule.
    block.setSchedule({ last: S + 60_000, next: S + 120_000, checking: false, failed: false }, S + 60_000);
    block.render([view("inprogress")], S + 90_000);
    // Half of the way to the next check: half of the ring is open.
    expect(offsets().map((o) => Math.round((o / RING_LENGTH) * 100))).toEqual([50]);
  });

  it("checks now on a click of the ring, also by key, without Bitbucket seeing the click (B15)", () => {
    const checks = vi.fn();
    const block = createBuildBlock(document, { onCheckNow: checks });
    block.render([view("inprogress")], S);
    block.place(urls);
    const seen = vi.fn();
    document.addEventListener("click", seen);
    const ring = block.element.querySelector(`[${CHECK_ATTR}]`) as HTMLButtonElement;
    expect(ring.tagName).toBe("BUTTON");
    expect(ring.type).toBe("button");
    ring.click();
    document.removeEventListener("click", seen);
    expect(checks).toHaveBeenCalledTimes(1);
    expect(seen).not.toHaveBeenCalled();
  });

  it("shows the tooltip after the delay, changes it every second, and moves it to the new ring after a render (B14)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(S + 12_000);
    try {
      const block = createBuildBlock(document);
      block.render([view("inprogress")], S + 12_000);
      block.place(urls);
      block.setSchedule({ last: S, next: S + 60_000, checking: false, failed: false }, S + 12_000);
      const ring = () => block.element.querySelector(`[${CHECK_ATTR}]`) as HTMLElement;
      const tip = () => document.getElementById(TOOLTIP_ID);
      ring().dispatchEvent(new Event("pointerenter"));
      vi.advanceTimersByTime(TOOLTIP_DELAY_MS - 1);
      expect(tip()?.hidden ?? true).toBe(true);
      vi.advanceTimersByTime(1);
      expect(tip()?.hidden).toBe(false);
      expect(tip()?.getAttribute("role")).toBe("tooltip");
      expect(tip()?.textContent).toBe("Checked 12 seconds ago · Next check in 48 seconds");
      vi.advanceTimersByTime(1000);
      expect(tip()?.textContent).toBe("Checked 13 seconds ago · Next check in 47 seconds");
      block.render([view("inprogress", { updatedOn: S + 1000 })], Date.now());
      expect(tip()?.hidden).toBe(false);
      vi.advanceTimersByTime(1000);
      expect(tip()?.textContent).toBe("Checked 14 seconds ago · Next check in 46 seconds");
      ring().dispatchEvent(new Event("pointerleave"));
      expect(tip()?.hidden).toBe(true);
      ring().dispatchEvent(new Event("focus"));
      expect(tip()?.hidden).toBe(false);
      block.setSchedule({ last: S, next: null, checking: true, failed: false }, Date.now());
      expect(tip()?.textContent).toBe("Checking…");
      block.detach();
      expect(tip()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("learns Bitbucket's icon of a state and uses it, also from the store", async () => {
    const saved: Icons[] = [];
    const block = createBuildBlock(document, { icons: { load: async () => ({}), save: (icons) => void saved.push(icons) } });
    block.render([view("inprogress")], S);
    block.place(urls);
    expect(saved).toHaveLength(1);
    const icon = block.element.querySelector('.panel-content [role="img"]') as HTMLElement;
    expect(icon.querySelector("path")?.getAttribute("d")).toBe(PROGRESS_PATH);
    expect(icon.querySelector("svg")?.getAttribute("class")).toBe("_1reo15vq");
    // A state that Bitbucket has not shown gets the extension's icon in Bitbucket's place.
    block.render([view("failed", { updatedOn: S + 1000 })], S + 2000);
    const failed = block.element.querySelector('.panel-content [role="img"]') as HTMLElement;
    expect(failed.getAttribute("aria-label")).toBe("Failed");
    expect(failed.style.getPropertyValue("color")).toBe("var(--ds-icon-danger, #C9372C)");
    expect(failed.querySelector("path")?.getAttribute("stroke")).toBe("currentcolor");

    const next = createBuildBlock(document, { icons: { load: async () => saved[0] ?? {}, save: () => undefined } });
    await Promise.resolve();
    next.render([view("inprogress", { updatedOn: S + 5000 })], S + 6000);
    expect(next.element.querySelector('[role="img"] path')?.getAttribute("d")).toBe(PROGRESS_PATH);
  });

  it("learns the icon of the status state, not of a run that ended before its status changed (BD24)", () => {
    // Bitbucket's card shows the status in progress; the run has completed, and the status has the same time.
    const saved: Icons[] = [];
    const block = createBuildBlock(document, { icons: { load: async () => ({}), save: (icons) => void saved.push(icons) } });
    block.render([view("successful", { statusState: "inprogress" })], S);
    block.place(urls);
    expect(Object.keys(saved.at(-1) ?? {})).toEqual(["inprogress"]);
    const icon = block.element.querySelector('.panel-content [role="img"]') as HTMLElement;
    expect(icon.getAttribute("aria-label")).toBe("Successful");
    expect(icon.querySelector("path")?.getAttribute("d")).not.toBe(PROGRESS_PATH);
  });

  it("moves a stored shape from a wrong state to the state of the status (BD24)", async () => {
    const progress = readIcon(native().querySelector('.panel-content [role="img"]') as Element) ?? undefined;
    // A stored icon of an old version: the shape of the in-progress icon as the successful icon.
    const saved: Icons[] = [];
    const block = createBuildBlock(document, { icons: { load: async () => ({ successful: progress }), save: (icons) => void saved.push(icons) } });
    await Promise.resolve();
    block.render([view("inprogress")], S);
    block.place(urls);
    expect(saved.at(-1)).toEqual({ inprogress: progress });
    block.render([view("successful", { updatedOn: S + 1000 })], S + 2000);
    expect(block.element.querySelector('.panel-content [role="img"] path')?.getAttribute("d")).not.toBe(PROGRESS_PATH);
  });

  it("keeps a learned shape when the store gives it for another state (BD24)", async () => {
    const progress = readIcon(native().querySelector('.panel-content [role="img"]') as Element) ?? undefined;
    const saved: Icons[] = [];
    const block = createBuildBlock(document, { icons: { load: async () => ({ successful: progress }), save: (icons) => void saved.push(icons) } });
    // The block learns before the store answers.
    block.render([view("inprogress")], S);
    block.place(urls);
    await Promise.resolve();
    await Promise.resolve();
    block.render([view("successful", { updatedOn: S + 1000 })], S + 2000);
    expect(block.element.querySelector('.panel-content [role="img"] path')?.getAttribute("d")).not.toBe(PROGRESS_PATH);
  });

  it("does not learn from a row that shows an older status", () => {
    setupCards(true, S - 60_000);
    const saved: Icons[] = [];
    const block = createBuildBlock(document, { icons: { load: async () => ({}), save: (icons) => void saved.push(icons) } });
    block.render([view("successful")], S);
    block.place(urls);
    expect(saved).toEqual([]);
    expect(block.element.querySelector('.panel-content [role="img"] path')?.getAttribute("stroke")).toBe("currentcolor");
  });

  it("collapses and opens like Bitbucket's card, and passes the click to the hidden card", () => {
    vi.useFakeTimers();
    try {
      const block = createBuildBlock(document);
      block.render([view("inprogress")], S);
      block.place(urls);
      const clicks = vi.fn();
      native().querySelector("button")?.addEventListener("click", clicks);
      const button = () => block.element.querySelector("[data-panel-button-wrapper] button") as HTMLElement;
      const panel = () => block.element.querySelector(".panel-content") as HTMLElement;
      button().click();
      expect(clicks).toHaveBeenCalledTimes(1);
      expect(button().getAttribute("aria-expanded")).toBe("false");
      expect(button().querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("expand");
      expect(block.element.hasAttribute(COLLAPSED_ATTR)).toBe(true);
      expect(panel().getAttribute("aria-hidden")).toBe("true");
      vi.advanceTimersByTime(PANEL_MS);
      expect(panel().style.height).toBe("0px");
      // A new check keeps the state.
      block.render([view("successful", { updatedOn: S + 1000 })], S + 2000);
      expect(block.element.hasAttribute(COLLAPSED_ATTR)).toBe(true);
      button().click();
      vi.advanceTimersByTime(PANEL_MS);
      expect(clicks).toHaveBeenCalledTimes(2);
      expect(button().getAttribute("aria-expanded")).toBe("true");
      expect(panel().style.height).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts collapsed when Bitbucket's card is collapsed", () => {
    setupCards(false);
    const block = createBuildBlock(document);
    block.render([view("inprogress")], S);
    block.place(urls);
    expect(block.element.hasAttribute(COLLAPSED_ATTR)).toBe(true);
    expect((block.element.querySelector(".panel-content") as HTMLElement).style.height).toBe("0px");
  });

  it("changes nothing on the next place and restores the list on detach (BI4)", () => {
    const before = list.innerHTML;
    const block = createBuildBlock(document);
    block.render([view("inprogress")], S);
    block.place(urls);
    const records: MutationRecord[] = [];
    const observer = new MutationObserver((r) => records.push(...r));
    observer.observe(list, { childList: true, subtree: true, attributes: true });
    block.place(urls);
    expect(observer.takeRecords()).toEqual([]);
    observer.disconnect();
    block.detach();
    expect(list.innerHTML).toBe(before);
  });

  it("hides a card that Bitbucket renders again", () => {
    const block = createBuildBlock(document);
    block.render([view("inprogress")], S);
    block.place(urls);
    const again = native().cloneNode(true) as Element;
    again.removeAttribute(HIDDEN_ATTR);
    native().replaceWith(again);
    block.place(new Set([URL10, "https://bitbucket.org/ws/repo/pipelines/results/11"]));
    expect(again.hasAttribute(HIDDEN_ATTR)).toBe(true);
    expect(list.querySelectorAll(`[${BLOCK_ATTR}]`)).toHaveLength(1);
  });

  it("hides each of Bitbucket's build cards, also two at once, and shows none again before detach (BD21)", () => {
    const block = createBuildBlock(document);
    block.render([view("inprogress")], S);
    block.place(urls);
    const old = native();
    const again = old.cloneNode(true) as Element;
    again.removeAttribute(HIDDEN_ATTR);
    list.prepend(again);
    block.place(urls);
    expect(again.hasAttribute(HIDDEN_ATTR)).toBe(true);
    expect(old.hasAttribute(HIDDEN_ATTR)).toBe(true);
    expect(block.element.nextElementSibling).toBe(again);
    old.remove();
    block.place(urls);
    expect(list.querySelectorAll(`[${HIDDEN_ATTR}]`)).toHaveLength(1);
    block.detach();
    expect(list.querySelector(`[${HIDDEN_ATTR}]`)).toBeNull();
  });

  it("replaces its own form with the copy when Bitbucket's card shows later", () => {
    const card = native();
    card.remove();
    const block = createBuildBlock(document);
    block.render([view("inprogress")], S);
    block.place(urls);
    expect(block.element.classList.contains("brx-builds")).toBe(true);
    list.append(card);
    block.place(urls);
    expect(list.querySelectorAll(`[${BLOCK_ATTR}]`)).toHaveLength(1);
    expect(block.element.firstElementChild?.className).toBe("css-1clxt0x");
    expect(block.element.nextElementSibling).toBe(card);
  });
});

describe("build refresh in the app (B1–B4, B10)", () => {
  const location = { pathname: "/ws/repo/pull-requests/7" };
  let statusState = "INPROGRESS";

  function start() {
    const { api, calls } = fakeFetcher({
      [PR_URL]: json(prBody()),
      [DIFFSTAT_URL]: json({ values: [] }),
      [STATUSES_URL]: () =>
        json({ values: [{ key: "prs:**:main", name: "Pipeline", state: statusState, url: URL10, updated_on: new Date(S).toISOString() }] })(),
      [RUN_URL]: () =>
        json({
          build_number: 10,
          created_on: new Date(S).toISOString(),
          completed_on: statusState === "SUCCESSFUL" ? new Date(S + 80_000).toISOString() : null,
          state: statusState === "SUCCESSFUL" ? { name: "COMPLETED", result: { name: "SUCCESSFUL" } } : { name: "IN_PROGRESS", stage: { name: "RUNNING" } },
          target: { type: "pipeline_pullrequest_target", destination: "main", selector: { type: "pull-requests", pattern: "**" } },
        })(),
    });
    const app = createApp({ doc: document, location, api, now: () => Date.now() });
    app.start();
    const statusCalls = () => calls.filter((c) => c.url === STATUSES_URL).length;
    return { app, statusCalls };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(S);
    location.pathname = "/ws/repo/pull-requests/7";
    statusState = "INPROGRESS";
    setupCards();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  const block = () => document.querySelector(`[${BLOCK_ATTR}]`);

  it("replaces Bitbucket's card on the Overview tab and updates it on the schedule", async () => {
    const { app, statusCalls } = start();
    await vi.advanceTimersByTimeAsync(TICK_DELAY_MS);
    const list = document.querySelector('[data-testid="pr-cards-list"]') as Element;
    expect(list.firstElementChild).toBe(block());
    expect(block()?.querySelector("h2")?.textContent).toBe("0 of 1 build passed");
    expect(list.querySelector(`[${HIDDEN_ATTR}]`)?.getAttribute("aria-label")).toBe("Build statuses");
    statusState = "SUCCESSFUL";
    await vi.advanceTimersByTimeAsync(60_000);
    expect(statusCalls()).toBe(2);
    expect(block()?.querySelector("h2")?.textContent).toBe("1 of 1 build passed");
    app.stop();
    expect(block()).toBeNull();
    expect(document.querySelector(`[${HIDDEN_ATTR}]`)).toBeNull();
  });

  it("stops on another PR tab and checks again on the way back when a check is due (B3, B4)", async () => {
    const { app, statusCalls } = start();
    await vi.advanceTimersByTimeAsync(TICK_DELAY_MS);
    expect(statusCalls()).toBe(1);
    location.pathname = "/ws/repo/pull-requests/7/diff";
    document.body.replaceChildren();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(statusCalls()).toBe(1);
    location.pathname = "/ws/repo/pull-requests/7/overview";
    setupCards();
    await vi.advanceTimersByTimeAsync(TICK_DELAY_MS + 1);
    expect(statusCalls()).toBe(2);
    expect(document.querySelectorAll(`[${BLOCK_ATTR}]`)).toHaveLength(1);
    app.stop();
  });

  it("stops while the browser tab is hidden", async () => {
    const { app, statusCalls } = start();
    await vi.advanceTimersByTimeAsync(TICK_DELAY_MS);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(statusCalls()).toBe(1);
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(statusCalls()).toBe(2);
    visibility.mockRestore();
    app.stop();
  });

  it("puts the block back after Bitbucket renders its cards again (I5)", async () => {
    const { app } = start();
    await vi.advanceTimersByTimeAsync(TICK_DELAY_MS);
    setupCards();
    await vi.advanceTimersByTimeAsync(TICK_DELAY_MS * 3);
    expect(document.querySelectorAll(`[${BLOCK_ATTR}]`)).toHaveLength(1);
    expect(document.querySelector(`[${HIDDEN_ATTR}]`)?.getAttribute("aria-label")).toBe("Build statuses");
    app.stop();
  });

  /** Counts the callbacks of an observer of the page; at `limit`, stops the apps, so an endless loop of DOM changes ends. */
  function watchdog(apps: { stop(): void }[], limit = 200) {
    let calls = 0;
    const observer = new MutationObserver(() => {
      if (++calls === limit) for (const app of apps) app.stop();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true });
    return { calls: () => calls, disconnect: () => observer.disconnect() };
  }

  it("stops the app that runs already, so one block shows (R39, D50)", async () => {
    const { app: older } = start();
    await vi.advanceTimersByTimeAsync(TICK_DELAY_MS);
    const { app: newer } = start();
    const guard = watchdog([older, newer]);
    try {
      await vi.advanceTimersByTimeAsync(TICK_DELAY_MS * 3);
      expect(guard.calls()).toBeLessThan(20);
      const list = document.querySelector('[data-testid="pr-cards-list"]') as Element;
      expect(list.querySelectorAll(`[${BLOCK_ATTR}]`)).toHaveLength(1);
      expect(list.firstElementChild).toBe(block());
      expect(block()?.nextElementSibling).toBe(native());
    } finally {
      guard.disconnect();
      older.stop();
      newer.stop();
    }
  });

  it("does not move the blocks in turn without end next to a content script that does not stop (B16, BD22)", async () => {
    const { app: older } = start();
    await vi.advanceTimersByTimeAsync(TICK_DELAY_MS);
    // An older content script without the handover of D50 does not get the event.
    const dispatch = vi.spyOn(document, "dispatchEvent").mockReturnValue(true);
    const { app: newer } = start();
    dispatch.mockRestore();
    const guard = watchdog([older, newer]);
    try {
      await vi.advanceTimersByTimeAsync(TICK_DELAY_MS * 3);
      expect(guard.calls()).toBeLessThan(20);
      const list = document.querySelector('[data-testid="pr-cards-list"]') as Element;
      const children = Array.from(list.children);
      expect(children.slice(0, 2).every((c) => c.hasAttribute(BLOCK_ATTR))).toBe(true);
      expect(children[2]).toBe(document.querySelector(`[${HIDDEN_ATTR}]:not([${BLOCK_ATTR}])`));
    } finally {
      guard.disconnect();
      older.stop();
      newer.stop();
    }
  });

  it("hides a card that Bitbucket renders again before the next frame, not at the next tick (BD21)", async () => {
    const { app } = start();
    try {
      await vi.advanceTimersByTimeAsync(TICK_DELAY_MS);
      const stale = document.querySelector(`[${HIDDEN_ATTR}]`) as Element;
      // React renders its card again from its own state: a new element without the attribute.
      const again = stale.cloneNode(true) as Element;
      again.removeAttribute(HIDDEN_ATTR);
      stale.replaceWith(again);
      // The observer's callback is a microtask: after React's commit, before the browser paints.
      await Promise.resolve();
      expect(again.hasAttribute(HIDDEN_ATTR)).toBe(true);
      expect(block()?.nextElementSibling).toBe(again);
    } finally {
      app.stop();
    }
  });
});
