import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, CONTEXT_RETRY_MS, FILE_SWITCH_START_MS, TICK_DELAY_MS } from "../src/app";
import { addShortcutHelp, cardFile, changeNavPlace, findCard, isSideBySide } from "../src/bitbucket/dom";
import type { Mode } from "../src/ui/switch";
import { SHORTCUT_HELP } from "../src/ui/navigate";
import { DIFFSTAT_URL, fakeFetcher, json, MERGE_BASE_URL, PR_URL, prBody, text } from "./fakes";
import { addFileTree, type FileTree } from "./helpers";
import PAGE from "./fixtures/bitbucket-pr.html?raw";
// Vitest turns CSS imports into empty modules, so the styles are read from the file.
const STYLES = readFileSync(join(process.cwd(), "src/ui/styles.css"), "utf8");

function setupPage() {
  document.body.replaceChildren();
  document.body.insertAdjacentHTML("beforeend", PAGE);
}

function routes() {
  return {
    [PR_URL]: json(prBody()),
    [DIFFSTAT_URL]: json({
      values: [
        { status: "modified", old: { path: "docs/guide.md" }, new: { path: "docs/guide.md" } },
        { status: "modified", old: { path: "src/app.ts" }, new: { path: "src/app.ts" } },
        { status: "added", old: null, new: { path: "docs/later.md" } },
      ],
    }),
    [MERGE_BASE_URL]: json({ hash: "base1" }),
    "/!api/2.0/repositories/ws/repo/src/base1/docs/guide.md": text("The service runs in two regions.\n"),
    "/!api/2.0/repositories/ws/repo/src/src1/docs/guide.md": text("The service runs in three regions.\n"),
    "/!api/2.0/repositories/ws/repo/src/src1/docs/later.md": text("A new page.\n"),
  };
}

const PR_PAGE = { pathname: "/ws/repo/pull-requests/7/diff" };

/** The right group of the fixture's filter bar and its settings button (spec R45, D57). */
const filterRight = () => document.querySelector(".filter-right") as HTMLElement;
const settingsButton = () => filterRight().lastElementChild as HTMLElement;

/** Bitbucket's counter and file buttons, as with Load files: Individually (checked on 2026-12-03). */
function addFileButtons(): HTMLElement {
  const counter = document.createElement("span");
  counter.innerHTML = "<h6>1 of 3</h6>";
  const files = document.createElement("span");
  files.className = "file-buttons";
  files.innerHTML =
    '<div role="presentation"><button type="button" disabled><span>Previous</span></button></div>' +
    '<div role="presentation"><button type="button"><span>Next</span></button></div>';
  settingsButton().before(counter, files);
  return files;
}

describe("dom", () => {
  beforeEach(setupPage);

  it("finds the card, header, and body of a loaded file", () => {
    const card = findCard("docs/guide.md", document);
    expect(card?.root.getAttribute("data-qa")).toBe("branch-diff-file");
    expect(card?.header.getAttribute("data-qa")).toBe("bk-file__header");
    expect(card?.body.getAttribute("data-qa")).toBe("bk-file__content");
  });

  it("R45, D57: finds the place of the buttons in the filter bar by structure", () => {
    expect(changeNavPlace(document)).toEqual({ parent: filterRight(), before: settingsButton(), between: false });
    const files = addFileButtons();
    const own = document.createElement("span");
    files.firstElementChild?.after(own);
    // The buttons of the extension between the file buttons do not count as a child.
    expect(changeNavPlace(document, own)).toEqual({ parent: files, before: files.lastElementChild, between: true });
    expect(changeNavPlace(document)).toEqual({ parent: filterRight(), before: settingsButton(), between: false });
    document.querySelector(".filter-bar")?.remove();
    expect(changeNavPlace(document)).toBeNull();
  });

  describe("side-by-side state of Bitbucket's diff (R30)", () => {
    const body = () => findCard("docs/guide.md", document)?.body as HTMLElement;
    const grid = () => body().querySelector('[role="grid"]') as HTMLElement;

    it("is off for the unified diff", () => {
      expect(isSideBySide(body())).toBe(false);
    });

    it("is on when the diff grid has the class side-by-side", () => {
      grid().classList.add("side-by-side");
      expect(isSideBySide(body())).toBe(true);
    });

    it("is on when a row has two code line cells", () => {
      const cell = grid().querySelector('[data-qa="code-line"]') as HTMLElement;
      cell.after(cell.cloneNode(true));
      expect(isSideBySide(body())).toBe(true);
    });

    it("is off without a diff grid", () => {
      grid().remove();
      expect(isSideBySide(body())).toBe(false);
    });
  });

  it("gives the file of the card around an element, also of a rich view, and none outside a card (R44, D56)", () => {
    expect(cardFile(document.querySelector('[data-qa="code-line"]') as Element)).toBe("docs/guide.md");
    const view = document.createElement("div");
    findCard("src/app.ts", document)?.body.after(view);
    expect(cardFile(view)).toBe("src/app.ts");
    expect(cardFile(document.querySelector('[data-testid="pr-diff-placeholder-wrapper"]') as Element)).toBeNull();
    expect(cardFile(document.body)).toBeNull();
  });

  it("returns null without a warning while the card is a placeholder", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(findCard("docs/later.md", document)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("shortcut dialog (R24)", () => {
  // Anonymized structure of Bitbucket's keyboard shortcut dialog, observed on 2026-11-25.
  function dialog() {
    const section = document.createElement("section");
    section.setAttribute("role", "dialog");
    section.setAttribute("data-testid", "modal-dialog");
    const body = document.createElement("div");
    body.setAttribute("data-testid", "modal-dialog--body");
    const group = document.createElement("div");
    group.className = "group";
    const h5 = document.createElement("h5");
    h5.className = "title";
    h5.textContent = "Group";
    const dl = document.createElement("dl");
    const row = document.createElement("div");
    row.className = "row";
    const dt = document.createElement("dt");
    dt.textContent = "Action";
    const dd = document.createElement("dd");
    const keys = document.createElement("div");
    keys.className = "keys";
    const kbd = document.createElement("kbd");
    kbd.className = "key";
    kbd.textContent = "Shift";
    const plus = document.createElement("span");
    plus.className = "plus";
    plus.textContent = "+";
    const kbd2 = kbd.cloneNode(true) as HTMLElement;
    kbd2.textContent = "a";
    keys.append(kbd, plus, kbd2);
    dd.append(keys);
    row.append(dt, dd);
    dl.append(row);
    group.append(h5, dl);
    body.append(group);
    section.append(body);
    document.body.append(section);
    return { section, body };
  }

  it("adds one section with the keys in Bitbucket's style (R24)", () => {
    const { section, body } = dialog();
    expect(addShortcutHelp(section, SHORTCUT_HELP.title, SHORTCUT_HELP.rows)).toBe(true);
    expect(addShortcutHelp(section, SHORTCUT_HELP.title, SHORTCUT_HELP.rows)).toBe(false);
    const added = body.lastElementChild as HTMLElement;
    expect(added.className).toBe("group");
    // The keys work in every diff (R32), so the section is not named after rich diffs.
    expect(added.querySelector("h5")?.textContent).toBe("Change navigation");
    expect(Array.from(added.querySelectorAll("dt"), (e) => e.textContent)).toEqual(["Next change", "Previous change"]);
    expect(Array.from(added.querySelectorAll("dd"), (e) => e.textContent)).toEqual(["e", "Shift+e"]);
    expect(added.querySelector("kbd")?.className).toBe("key");
    expect(added.querySelector("dd span")?.className).toBe("plus");
  });

  it("finds the dialog from a node added inside it", () => {
    const { body } = dialog();
    expect(addShortcutHelp(body.querySelector("dt") as Node, "T", [{ action: "A", keys: ["e"] }])).toBe(true);
  });

  it("leaves other dialogs alone", () => {
    const { section, body } = dialog();
    body.querySelector("dl")?.remove();
    expect(addShortcutHelp(section, "T", [{ action: "A", keys: ["e"] }])).toBe(false);
  });
});

describe("app", () => {
  beforeEach(setupPage);

  it("adds one switch per loaded Markdown card after many ticks (invariant I5)", async () => {
    const { api } = fakeFetcher(routes());
    const app = createApp({ doc: document, location: PR_PAGE, api });
    await app.tick();
    await app.tick();
    await app.tick();
    expect(document.querySelectorAll(".brx-switch")).toHaveLength(1);
    expect(document.querySelector('[data-qa="bk-file__actions"] > .brx-switch:first-child')).not.toBeNull();
  });

  it("attaches when a lazy-loaded card replaces its placeholder", async () => {
    const { api } = fakeFetcher(routes());
    const app = createApp({ doc: document, location: PR_PAGE, api });
    await app.tick();
    const placeholder = document.querySelector('[data-testid="pr-diff-placeholder-wrapper"]');
    const card = document.querySelector('article[data-qa="branch-diff-file"]')?.cloneNode(true) as HTMLElement;
    card.querySelector(".brx-switch")?.remove();
    placeholder?.parentElement?.replaceWith(card);
    await app.tick();
    expect(document.querySelectorAll(".brx-switch")).toHaveLength(2);
  });

  it("changes nothing but the switch in Diff mode (invariant I1)", async () => {
    const before = document.body.cloneNode(true) as HTMLElement;
    const { api } = fakeFetcher(routes());
    const app = createApp({ doc: document, location: PR_PAGE, api });
    await app.tick();
    const after = document.body.cloneNode(true) as HTMLElement;
    after.querySelector(".brx-switch")?.remove();
    expect(after.isEqualNode(before)).toBe(true);
  });

  it("renders the old side at the merge base (invariant I4)", async () => {
    const { api, calls } = fakeFetcher(routes());
    const app = createApp({ doc: document, location: PR_PAGE, api });
    await app.tick();
    document.querySelector<HTMLButtonElement>('.brx-switch-button[data-mode="rich"]')?.click();
    await vi.waitFor(() => expect(document.querySelector(".brx-block-modified")).not.toBeNull());
    expect(calls.map((c) => c.url)).toContain("/!api/2.0/repositories/ws/repo/src/base1/docs/guide.md");
    expect(document.querySelector(".brx-block-modified del")?.textContent).toBe("two");
    expect(document.querySelector(".brx-block-modified ins")?.textContent).toBe("three");
    expect(document.querySelector('[data-qa="bk-file__content"]')?.classList.contains("brx-diff-hidden")).toBe(true);
  });

  it("keeps file-level comments and the file comment form visible in Rich diff mode (R27)", async () => {
    const style = document.createElement("style");
    style.textContent = STYLES;
    document.head.append(style);
    const body = document.querySelector('[data-qa="bk-file__content"]') as HTMLElement;
    const form = document.createElement("div");
    form.innerHTML = '<div contenteditable="true">What do you want to say?</div>';
    body.prepend(form);
    try {
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api });
      await app.tick();
      document.querySelector<HTMLButtonElement>('.brx-switch-button[data-mode="rich"]')?.click();
      await vi.waitFor(() => expect(document.querySelector(".brx-block-modified")).not.toBeNull());
      const display = (el: Element | null) => (el ? getComputedStyle(el).display : null);
      expect(display(body.querySelector(':scope > [role="grid"]'))).toBe("none");
      expect(display(body)).not.toBe("none");
      expect(display(form)).not.toBe("none");
      expect(body.nextElementSibling?.classList.contains("brx-view")).toBe(true);
    } finally {
      style.remove();
    }
  });

  describe("side-by-side layout (R30)", () => {
    const grid = () => document.querySelector('[data-qa="bk-file__content"] > [role="grid"]') as HTMLElement;

    async function rich() {
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api });
      await app.tick();
      document.querySelector<HTMLButtonElement>('.brx-switch-button[data-mode="rich"]')?.click();
      await vi.waitFor(() => expect(document.querySelector(".brx-view .brx-doc")).not.toBeNull());
      return app;
    }

    it("follows Bitbucket's side-by-side diff of the file and back", async () => {
      const app = await rich();
      expect(document.querySelector(".brx-sbs")).toBeNull();
      grid().classList.add("side-by-side");
      await app.tick();
      expect(document.querySelector(".brx-view .brx-sbs .brx-sbs-old del")?.textContent).toBe("two");
      expect(document.querySelector(".brx-view .brx-sbs .brx-sbs-new ins")?.textContent).toBe("three");
      grid().classList.remove("side-by-side");
      await app.tick();
      expect(document.querySelector(".brx-sbs")).toBeNull();
      expect(document.querySelector(".brx-view .brx-block-modified del")?.textContent).toBe("two");
    });

    it("starts side by side when Bitbucket already shows the file side by side", async () => {
      grid().classList.add("side-by-side");
      await rich();
      await vi.waitFor(() => expect(document.querySelector(".brx-view .brx-sbs")).not.toBeNull());
    });

    it("changes nothing but the switch in Diff mode (invariant I1)", async () => {
      grid().classList.add("side-by-side");
      const before = document.body.cloneNode(true) as HTMLElement;
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api });
      await app.tick();
      await app.tick();
      const after = document.body.cloneNode(true) as HTMLElement;
      after.querySelector(".brx-switch")?.remove();
      expect(after.isEqualNode(before)).toBe(true);
    });
  });

  // Bitbucket's mode "Load files: Individually" keeps the card elements and changes the anchor id.
  describe("when Bitbucket reuses a card for another file", () => {
    const body = () => document.querySelector('[data-qa="bk-file__content"]');
    const anchor = () => document.getElementById("chg-docs/guide.md") as HTMLElement;

    async function richGuide() {
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api });
      await app.tick();
      document.querySelector<HTMLButtonElement>('.brx-switch-button[data-mode="rich"]')?.click();
      await vi.waitFor(() => expect(document.querySelector(".brx-block-modified")).not.toBeNull());
      return app;
    }

    it("removes the switch and the view and shows the diff of a non-Markdown file", async () => {
      const app = await richGuide();
      const a = anchor();
      document.getElementById("chg-src/app.ts")?.parentElement?.remove();
      a.id = "chg-src/app.ts";
      await app.tick();
      expect(document.querySelector(".brx-switch, .brx-view")).toBeNull();
      expect(body()?.matches(".brx-body-hidden, .brx-diff-hidden")).toBe(false);
      expect(app.controllers.size).toBe(0);

      a.id = "chg-docs/guide.md";
      await app.tick();
      expect(document.querySelectorAll(".brx-switch")).toHaveLength(1);
    });

    it("attaches a new controller in the selected mode for another Markdown file (R21)", async () => {
      const app = await richGuide();
      const a = anchor();
      document.getElementById("chg-docs/later.md")?.parentElement?.remove();
      a.id = "chg-docs/later.md";
      await app.tick();
      expect(document.querySelectorAll(".brx-switch")).toHaveLength(1);
      expect([...app.controllers.keys()]).toEqual(["docs/later.md"]);
      expect(app.controllers.get("docs/later.md")?.mode).toBe("rich");
      await vi.waitFor(() => expect(document.querySelector(".brx-view .brx-block-added")?.textContent).toContain("A new page."));
      expect(document.querySelectorAll(".brx-view")).toHaveLength(1);
    });

    it("stops the app that runs already and keeps one switch per card (R39, D50)", async () => {
      const { api } = fakeFetcher(routes());
      const older = createApp({ doc: document, location: PR_PAGE, api });
      const newer = createApp({ doc: document, location: PR_PAGE, api });
      try {
        older.start();
        await vi.waitFor(() => expect(document.querySelector(".brx-switch")).not.toBeNull());
        newer.start();
        expect(document.querySelector(".brx-switch")).toBeNull();
        await vi.waitFor(() => expect(document.querySelector(".brx-switch")).not.toBeNull());
        await new Promise((resolve) => setTimeout(resolve, TICK_DELAY_MS * 2));
        expect(document.querySelectorAll(".brx-switch")).toHaveLength(1);
      } finally {
        older.stop();
        newer.stop();
      }
    });

    it("runs a tick after only the anchor id changes", async () => {
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api });
      app.start();
      await vi.waitFor(() => expect(document.querySelector(".brx-switch")).not.toBeNull());
      anchor().id = "chg-other.txt";
      await vi.waitFor(() => expect(document.querySelector(".brx-switch")).toBeNull());
      app.stop();
    });

    it("R11, D58: attaches the controller of the new file at once, before the delay of 250 ms ends", async () => {
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api });
      try {
        app.start();
        await vi.waitFor(() => expect(app.controllers.has("docs/guide.md")).toBe(true));
        // No scheduled run is left that could attach the new file.
        await new Promise((resolve) => setTimeout(resolve, TICK_DELAY_MS * 2));
        document.getElementById("chg-docs/later.md")?.parentElement?.remove();
        anchor().id = "chg-docs/later.md";
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect([...app.controllers.keys()]).toEqual(["docs/later.md"]);
        expect(document.querySelectorAll(".brx-switch")).toHaveLength(1);
      } finally {
        app.stop();
      }
    });
  });

  describe("selected mode (R21)", () => {
    /** Replaces the placeholder of docs/later.md with a loaded card. */
    function loadLaterCard() {
      const placeholder = document.querySelector('[data-testid="pr-diff-placeholder-wrapper"]');
      const card = document.querySelector('article[data-qa="branch-diff-file"]')?.cloneNode(true) as HTMLElement;
      card.querySelectorAll(".brx-switch, .brx-view").forEach((e) => e.remove());
      card.querySelector('[data-qa="bk-file__content"]')?.classList.remove("brx-body-hidden", "brx-diff-hidden");
      placeholder?.parentElement?.replaceWith(card);
    }
    const pressed = () => Array.from(document.querySelectorAll('.brx-switch-button[aria-pressed="true"]'), (b) => b.getAttribute("data-mode"));
    const click = (n: number, mode: string) =>
      document.querySelectorAll<HTMLButtonElement>(`.brx-switch-button[data-mode="${mode}"]`)[n]?.click();

    it("applies a mode selected in one card to all Markdown cards", async () => {
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api });
      await app.tick();
      loadLaterCard();
      await app.tick();
      click(1, "rich");
      await vi.waitFor(() => expect(document.querySelectorAll(".brx-view .brx-doc")).toHaveLength(2));
      expect(pressed()).toEqual(["rich", "rich"]);
      click(0, "diff");
      expect(pressed()).toEqual(["diff", "diff"]);
      expect(document.querySelector(".brx-view, .brx-body-hidden, .brx-diff-hidden")).toBeNull();
    });

    it("starts a card that loads later in the selected mode", async () => {
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api });
      await app.tick();
      click(0, "rich");
      loadLaterCard();
      await app.tick();
      expect(pressed()).toEqual(["rich", "rich"]);
      await vi.waitFor(() => expect(document.querySelectorAll(".brx-view .brx-doc")).toHaveLength(2));
    });

    it("keeps the selected mode in another PR of the same tab", async () => {
      const { api } = fakeFetcher(routes());
      const location = { pathname: PR_PAGE.pathname };
      const app = createApp({ doc: document, location, api });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      await app.tick();
      click(0, "rich");
      location.pathname = "/ws/repo/pull-requests/8/diff";
      await app.tick();
      expect(app.controllers.size).toBe(0);
      location.pathname = PR_PAGE.pathname;
      await app.tick();
      expect(app.controllers.get("docs/guide.md")?.mode).toBe("rich");
      warn.mockRestore();
    });
  });

  it("takes the e key while a diff is on the PR page, rich or Bitbucket's (R24, R32)", async () => {
    const { api } = fakeFetcher(routes());
    const app = createApp({ doc: document, location: PR_PAGE, api });
    app.start();
    await vi.waitFor(() => expect(document.querySelector(".brx-switch")).not.toBeNull());
    const press = (target: EventTarget = document.body) => {
      const event = new KeyboardEvent("keydown", { key: "e", code: "KeyE", bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    // Diff mode: Bitbucket's diff is on the page.
    expect(press()).toBe(true);
    document.querySelector<HTMLButtonElement>('.brx-switch-button[data-mode="rich"]')?.click();
    await vi.waitFor(() => expect(document.querySelector(".brx-doc")).not.toBeNull());
    expect(press()).toBe(true);
    const input = document.createElement("input");
    document.body.append(input);
    expect(press(input)).toBe(false);
    app.stop();
    expect(press()).toBe(false);
  });

  describe("going on to the next or previous file (R33)", () => {
    /** Gives the diff of src/app.ts rows with layout boxes: "-" removed, "+" added, " " unchanged. */
    function showAppTs(lines: string) {
      const grid = document.getElementById("chg-src/app.ts")?.parentElement?.querySelector('[data-qa="bk-file__content"] > [role="grid"]') as HTMLElement;
      grid.innerHTML = `<div role="rowgroup">${Array.from(lines, (ch, i) => {
        const type = ch === "-" ? "type-del" : ch === "+" ? "type-add" : "type-normal";
        return `<div role="row" data-key="code-line" tabindex="-1"><div data-qa="code-line-permalink" id="Lsrc/app.tsF${i + 1}"></div><div data-qa="code-line" class="line-wrapper ${type}">${ch}${i}</div></div>`;
      }).join("")}</div>`;
      grid.querySelectorAll<HTMLElement>('[role="row"]').forEach((row, i) => {
        row.getClientRects = () => [new DOMRect(0, 100 + i * 20, 10, 20)] as unknown as DOMRectList;
        row.getBoundingClientRect = () => new DOMRect(0, 100 + i * 20, 10, 20);
      });
      window.location.hash = "#chg-src/app.ts";
    }

    let keys: string[];
    const record = (event: KeyboardEvent) => keys.push(event.key);
    const press = (shiftKey = false) =>
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: shiftKey ? "E" : "e", code: "KeyE", shiftKey, bubbles: true, cancelable: true }));
    const marked = () => Array.from(document.querySelectorAll("[data-brx-current]"), (row) => row.textContent);

    async function startApp() {
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api });
      app.start();
      await vi.waitFor(() => expect(document.querySelector(".brx-switch")).not.toBeNull());
      return app;
    }

    beforeEach(() => {
      keys = [];
      document.addEventListener("keypress", record);
      Element.prototype.scrollIntoView = vi.fn();
    });

    afterEach(() => {
      document.removeEventListener("keypress", record);
      delete (Element.prototype as Partial<Element>).scrollIntoView;
      history.replaceState(null, "", window.location.pathname);
    });

    it("R45: a click on the button ↓ of the filter bar sends j after the last change, and the button keeps the focus", async () => {
      const app = await startApp();
      try {
        const next = document.querySelector<HTMLButtonElement>('.brx-change-nav [data-direction="1"]') as HTMLButtonElement;
        next.focus();
        next.click();
        expect(keys).toEqual(["j"]);
        showAppTs(" -+ - ");
        await vi.waitFor(() => expect(marked()).toEqual(["-1", "+2"]));
        expect(document.activeElement).toBe(next);
        // In the new file, the next click goes to its next change.
        next.click();
        expect(marked()).toEqual(["-4"]);
        expect(document.activeElement).toBe(next);
      } finally {
        app.stop();
      }
    });

    it("R45: a click on the button ↑ of the filter bar sends k before the first change", async () => {
      const app = await startApp();
      try {
        document.querySelector<HTMLButtonElement>('.brx-change-nav [data-direction="-1"]')?.click();
        expect(keys).toEqual(["k"]);
        showAppTs(" -+ - ");
        await vi.waitFor(() => expect(marked()).toEqual(["-4"]));
      } finally {
        app.stop();
      }
    });

    it("sends j after the last change and goes to the first change of the next file", async () => {
      const app = await startApp();
      try {
        // jsdom has no layout, so the rows of docs/guide.md have no box: there is no next change.
        press();
        press();
        expect(keys).toEqual(["j"]);
        showAppTs(" -+ - ");
        await vi.waitFor(() => expect(marked()).toEqual(["-1", "+2"]));
        expect(document.activeElement?.textContent).toBe("-1");
      } finally {
        app.stop();
      }
    });

    it("sends k before the first change and goes to the last change of the previous file", async () => {
      const app = await startApp();
      try {
        press(true);
        expect(keys).toEqual(["k"]);
        showAppTs(" -+ - ");
        await vi.waitFor(() => expect(marked()).toEqual(["-4"]));
      } finally {
        app.stop();
      }
    });

    it("waits until the diff shows the lines of the new file", async () => {
      const app = await startApp();
      try {
        press();
        // Bitbucket reuses the card: the hash names the new file before its lines arrive.
        window.location.hash = "#chg-src/app.ts";
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(marked()).toEqual([]);
        showAppTs("-");
        await vi.waitFor(() => expect(marked()).toEqual(["-0"]));
      } finally {
        app.stop();
      }
    });

    it("waits for the rich view of a Markdown file in Rich diff mode", async () => {
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api, initialMode: "rich" });
      app.start();
      const proto = Element.prototype as unknown as Record<string, unknown>;
      const original = { rects: proto["getClientRects"], box: proto["getBoundingClientRect"] };
      try {
        await vi.waitFor(() => expect(document.querySelector(".brx-doc")).not.toBeNull());
        // jsdom has no layout: the change of docs/guide.md has no box, so e sends j.
        press();
        expect(keys).toEqual(["j"]);
        // Only the rich view of docs/later.md gets layout boxes; Rich diff mode hides Bitbucket's rows.
        proto["getClientRects"] = function (this: Element) {
          return this.closest("#later-card .brx-view") ? [new DOMRect(0, 100, 10, 20)] : [];
        };
        proto["getBoundingClientRect"] = function () {
          return new DOMRect(0, 100, 10, 20);
        };
        const placeholder = document.querySelector('[data-testid="pr-diff-placeholder-wrapper"]');
        const card = document.querySelector('article[data-qa="branch-diff-file"]')?.cloneNode(true) as HTMLElement;
        card.querySelectorAll(".brx-switch, .brx-view").forEach((e) => e.remove());
        card.querySelector('[data-qa="bk-file__content"]')?.classList.remove("brx-body-hidden", "brx-diff-hidden");
        card.id = "later-card";
        placeholder?.parentElement?.replaceWith(card);
        window.location.hash = "#chg-docs/later.md";
        await vi.waitFor(() => expect(document.querySelector("#later-card .brx-current")?.textContent).toContain("A new page."), { timeout: 3000 });
      } finally {
        proto["getClientRects"] = original.rects;
        proto["getBoundingClientRect"] = original.box;
        app.stop();
      }
    });

    it("goes back with Shift+E while j waits for a next file that does not exist", async () => {
      const app = await startApp();
      // Two changes in docs/guide.md, with layout boxes.
      const grid = document.querySelector('[data-qa="bk-file__content"] > [role="grid"]') as HTMLElement;
      grid.innerHTML = `<div role="rowgroup">${Array.from(" -+ - ", (ch, i) => {
        const type = ch === "-" ? "type-del" : ch === "+" ? "type-add" : "type-normal";
        return `<div role="row" data-key="code-line" tabindex="-1"><div data-qa="code-line" class="line-wrapper ${type}">${ch}${i}</div></div>`;
      }).join("")}</div>`;
      grid.querySelectorAll<HTMLElement>('[role="row"]').forEach((row, i) => {
        row.getClientRects = () => [new DOMRect(0, 100 + i * 20, 10, 20)] as unknown as DOMRectList;
        row.getBoundingClientRect = () => new DOMRect(0, 100 + i * 20, 10, 20);
      });
      try {
        press();
        press();
        expect(marked()).toEqual(["-4"]);
        // No change after the last one: j, and Bitbucket has no next file.
        press();
        expect(keys).toEqual(["j"]);
        press(true);
        expect(marked()).toEqual(["-1", "+2"]);
        expect(keys).toEqual(["j"]);
      } finally {
        app.stop();
      }
    });

    it("ends the wait when Bitbucket names no new file", async () => {
      const app = await startApp();
      vi.useFakeTimers();
      try {
        press();
        press();
        expect(keys).toEqual(["j"]);
        await vi.advanceTimersByTimeAsync(FILE_SWITCH_START_MS + 50);
        press();
        expect(keys).toEqual(["j", "j"]);
      } finally {
        vi.useRealTimers();
        app.stop();
      }
    });

    it("does not go to another file while a modal is open", async () => {
      const app = await startApp();
      const modal = document.createElement("section");
      modal.setAttribute("data-testid", "modal-dialog");
      document.body.append(modal);
      try {
        press();
        expect(keys).toEqual([]);
      } finally {
        modal.remove();
        app.stop();
      }
    });
  });

  describe("file tree that follows the keys (R44, D56)", () => {
    // src/app.ts is entry 12: below the visible part of the tree (y 100–300) until the tree scrolls.
    const PATHS = ["docs/guide.md", ...Array.from({ length: 10 }, (_, i) => `docs/more-${i}.md`), "docs/later.md", "src/app.ts"];
    let tree: FileTree;
    // The file that Bitbucket's j, k, or v goes to; null at the last or the first file, and for v that goes to no file.
    let bitbucketTarget: string | null;
    /** Bitbucket's own j, k, and v: they name the file in the URL hash with pushState, in the same task (D56). */
    const bitbucket = (event: KeyboardEvent) => {
      if (["j", "k", "v"].includes(event.key) && bitbucketTarget) history.pushState(null, "", `#chg-${bitbucketTarget}`);
    };
    const keypress = (key: string) => document.body.dispatchEvent(new KeyboardEvent("keypress", { key, bubbles: true, cancelable: true }));
    const keydown = (init: KeyboardEventInit) => document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
    /** Waits longer than the task after the key that reads the hash. */
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
    const shownInTree = (path: string) => {
      const { top, bottom } = tree.entry(path).getBoundingClientRect();
      return top >= 100 && bottom <= 300;
    };

    async function startApp(initialMode: Mode = "diff") {
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api, initialMode });
      app.start();
      await vi.waitFor(() => expect(document.querySelector(".brx-switch")).not.toBeNull());
      if (initialMode === "rich") await vi.waitFor(() => expect(document.querySelector(".brx-doc")).not.toBeNull());
      return app;
    }

    /** Gives the diff of a file rows with layout boxes from y = `top`: "-" removed, "+" added, " " unchanged. */
    function showRows(path: string, lines: string, top: number) {
      const grid = document.getElementById(`chg-${path}`)?.parentElement?.querySelector('[data-qa="bk-file__content"] > [role="grid"]') as HTMLElement;
      grid.innerHTML = `<div role="rowgroup">${Array.from(lines, (ch, i) => {
        const type = ch === "-" ? "type-del" : ch === "+" ? "type-add" : "type-normal";
        return `<div role="row" data-key="code-line" tabindex="-1"><div data-qa="code-line-permalink" id="L${path}F${i + 1}"></div><div data-qa="code-line" class="line-wrapper ${type}">${ch}${i}</div></div>`;
      }).join("")}</div>`;
      grid.querySelectorAll<HTMLElement>('[role="row"]').forEach((row, i) => {
        row.getClientRects = () => [new DOMRect(0, top + i * 20, 10, 20)] as unknown as DOMRectList;
        row.getBoundingClientRect = () => new DOMRect(0, top + i * 20, 10, 20);
      });
    }

    beforeEach(() => {
      tree = addFileTree(PATHS);
      bitbucketTarget = "src/app.ts";
      document.addEventListener("keypress", bitbucket);
      Element.prototype.scrollIntoView = vi.fn();
    });

    afterEach(() => {
      document.removeEventListener("keypress", bitbucket);
      delete (Element.prototype as Partial<Element>).scrollIntoView;
      history.replaceState(null, "", window.location.pathname);
    });

    it.each<Mode>(["diff", "rich"])("j moves the tree to the new file and the next three in %s mode and changes no element of it (R44, I1)", async (mode) => {
      const app = await startApp(mode);
      const html = tree.section.outerHTML;
      bitbucketTarget = "docs/more-5.md";
      try {
        expect(shownInTree("docs/more-5.md")).toBe(false);
        keypress("j");
        await vi.waitFor(() => expect(shownInTree("docs/more-5.md")).toBe(true));
        // The smallest move that also shows the next three files: the third ends at the bottom of the visible part.
        expect(tree.entry("docs/more-8.md").getBoundingClientRect().bottom).toBe(300);
        expect(tree.section.outerHTML).toBe(html);
      } finally {
        app.stop();
      }
    });

    it("k moves the tree up to the previous file and the three files before it (R44)", async () => {
      const app = await startApp();
      history.pushState(null, "", "#chg-docs/more-6.md");
      tree.scroller.scrollTop = 300;
      bitbucketTarget = "docs/more-5.md";
      try {
        keypress("k");
        await vi.waitFor(() => expect(shownInTree("docs/more-5.md")).toBe(true));
        expect(tree.entry("docs/more-2.md").getBoundingClientRect().top).toBe(100);
      } finally {
        app.stop();
      }
    });

    it("v that marks a file as viewed with one file at a time moves the tree to the next file that is not viewed (R44)", async () => {
      const app = await startApp();
      bitbucketTarget = "docs/more-5.md";
      try {
        expect(shownInTree("docs/more-5.md")).toBe(false);
        keypress("v");
        await vi.waitFor(() => expect(shownInTree("docs/more-5.md")).toBe(true));
        expect(tree.entry("docs/more-8.md").getBoundingClientRect().bottom).toBe(300);
      } finally {
        app.stop();
      }
    });

    it.each(["j", "v"])("does not move the tree when %s leaves the hash unchanged (R44)", async (key) => {
      // For v: it unmarks a file, or it marks one with Load files → All at once.
      const app = await startApp();
      bitbucketTarget = null;
      try {
        keypress(key);
        await settle();
        expect(tree.scroller.scrollTop).toBe(0);
      } finally {
        app.stop();
      }
    });

    it.each([
      ["j", "о", "KeyJ"],
      ["v", "м", "KeyV"],
    ])("moves the tree after %s of a non-Latin layout (R37, R44)", async (_, key, code) => {
      const app = await startApp();
      try {
        keydown({ key, code });
        await vi.waitFor(() => expect(shownInTree("src/app.ts")).toBe(true));
      } finally {
        app.stop();
      }
    });

    it("moves the tree when e goes on to the next file with j (R33, R44)", async () => {
      const app = await startApp();
      try {
        // jsdom has no layout, so no change has a box: e sends j at once.
        keydown({ key: "e", code: "KeyE" });
        await vi.waitFor(() => expect(shownInTree("src/app.ts")).toBe(true));
      } finally {
        app.stop();
      }
    });

    it("moves the tree when the button ↓ of the filter bar goes on to the next file with j (R44, R45)", async () => {
      const app = await startApp();
      bitbucketTarget = "docs/more-5.md";
      try {
        document.querySelector<HTMLButtonElement>('.brx-change-nav [data-direction="1"]')?.click();
        await vi.waitFor(() => expect(shownInTree("docs/more-5.md")).toBe(true));
        expect(tree.entry("docs/more-8.md").getBoundingClientRect().bottom).toBe(300);
      } finally {
        app.stop();
      }
    });

    it("moves the tree when e goes to a change in another file, and not in the same file after a hand scroll (R44)", async () => {
      const app = await startApp();
      showRows("docs/guide.md", " - - ", 100);
      showRows("src/app.ts", " + ", 400);
      try {
        keydown({ key: "e", code: "KeyE" });
        expect(document.activeElement?.textContent).toBe("-1");
        // The entry of docs/guide.md is in view.
        expect(tree.scroller.scrollTop).toBe(0);
        // The user scrolls the tree by hand: docs/guide.md and src/app.ts are out of view.
        tree.scroller.scrollTop = 400;
        keydown({ key: "e", code: "KeyE" });
        expect(document.activeElement?.textContent).toBe("-3");
        expect(tree.scroller.scrollTop).toBe(400);
        keydown({ key: "e", code: "KeyE" });
        expect(document.activeElement?.textContent).toBe("+1");
        expect(tree.entry("src/app.ts").getBoundingClientRect().top).toBe(100);
      } finally {
        app.stop();
      }
    });

    it("moves the tree with one file at a time, where Bitbucket reuses the card (R25, R44)", async () => {
      // Only the card of docs/guide.md: Bitbucket changes the anchor id for the next file.
      document.querySelectorAll(".file-wrapper").forEach((wrapper, i) => {
        if (i > 0) wrapper.remove();
      });
      const app = await startApp();
      const reuse = (event: KeyboardEvent) => {
        if (event.key === "j") (document.getElementById("chg-docs/guide.md") as HTMLElement).id = "chg-src/app.ts";
      };
      document.addEventListener("keypress", reuse);
      try {
        keypress("j");
        await vi.waitFor(() => expect(shownInTree("src/app.ts")).toBe(true));
      } finally {
        document.removeEventListener("keypress", reuse);
        app.stop();
      }
    });

    it("does not move the tree while a modal is open or after stop() (R44)", async () => {
      const app = await startApp();
      const modal = document.createElement("section");
      modal.setAttribute("data-testid", "modal-dialog");
      document.body.append(modal);
      try {
        keypress("j");
        await settle();
        expect(tree.scroller.scrollTop).toBe(0);
      } finally {
        modal.remove();
        app.stop();
      }
      history.replaceState(null, "", window.location.pathname);
      keypress("j");
      await settle();
      expect(tree.scroller.scrollTop).toBe(0);
    });
  });

  it("leaves the e key to Bitbucket on a PR page without a diff", async () => {
    document.querySelectorAll('[role="grid"]').forEach((g) => g.remove());
    const { api } = fakeFetcher(routes());
    const app = createApp({ doc: document, location: PR_PAGE, api });
    app.start();
    try {
      const event = new KeyboardEvent("keydown", { key: "e", code: "KeyE", bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    } finally {
      app.stop();
    }
  });

  describe("change buttons in the filter bar (R45, D57)", () => {
    const nav = () => document.querySelector<HTMLElement>(".brx-change-nav");
    const labels = () => Array.from(nav()?.querySelectorAll("button") ?? [], (b) => b.getAttribute("aria-label"));

    it("R45: puts ↑ and ↓ before the settings button in Diff mode, between the file buttons, and back after a new render; stop() removes them", async () => {
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api });
      app.start();
      try {
        await vi.waitFor(() => expect(nav()).not.toBeNull());
        expect(nav()?.nextElementSibling).toBe(settingsButton());
        expect(nav()?.classList.contains("brx-change-nav-between")).toBe(false);
        expect(labels()).toEqual(["Previous change", "Next change"]);
        expect(Array.from(nav()?.querySelectorAll("button") ?? [], (b) => b.title)).toEqual(["Previous change (Shift + e)", "Next change (e)"]);
        // Load files: Individually.
        const files = addFileButtons();
        await vi.waitFor(() => expect(nav()?.parentElement).toBe(files));
        expect(Array.from(files.children, (c) => c.className || c.getAttribute("role"))).toEqual(["presentation", "brx-change-nav brx-change-nav-between", "presentation"]);
        // Bitbucket renders the right group again, without the buttons.
        const copy = filterRight().cloneNode(true) as HTMLElement;
        copy.querySelector(".brx-change-nav")?.remove();
        filterRight().replaceWith(copy);
        await vi.waitFor(() => expect(copy.querySelector(".file-buttons > .brx-change-nav")).not.toBeNull());
        expect(document.querySelectorAll(".brx-change-nav")).toHaveLength(1);
      } finally {
        app.stop();
      }
      expect(nav()).toBeNull();
    });

    it("R45: has no buttons outside a PR page", () => {
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: { pathname: "/ws/repo/src/main/" }, api });
      app.start();
      try {
        expect(nav()).toBeNull();
      } finally {
        app.stop();
      }
    });

    it("R45, D57: the buttons are 32 × 32 px with a border of 1 px, as Bitbucket's file buttons", async () => {
      const style = document.createElement("style");
      style.textContent = STYLES;
      document.head.append(style);
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api });
      app.start();
      try {
        await vi.waitFor(() => expect(nav()).not.toBeNull());
        for (const b of Array.from(nav()?.querySelectorAll("button") ?? [])) {
          const s = getComputedStyle(b);
          expect([s.width, s.height, s.borderTopWidth, s.borderTopStyle, s.boxSizing]).toEqual(["32px", "32px", "1px", "solid", "border-box"]);
        }
        expect(getComputedStyle(nav() as HTMLElement).marginRight).toBe("0px");
        addFileButtons();
        await vi.waitFor(() => expect(nav()?.classList.contains("brx-change-nav-between")).toBe(true));
        expect(getComputedStyle(nav() as HTMLElement).marginRight).toBe("4px");
      } finally {
        app.stop();
        style.remove();
      }
    });
  });

  describe("Bitbucket's shortcuts on a non-Latin layout (R37, D48)", () => {
    let pressed: { key: string; code: string; shiftKey: boolean }[];
    const record = (event: KeyboardEvent) => pressed.push({ key: event.key, code: event.code, shiftKey: event.shiftKey });
    /** Sends a keydown and returns true when the app canceled it. */
    const keyDown = (init: KeyboardEventInit, target: EventTarget = document.body) => {
      const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };

    beforeEach(() => {
      pressed = [];
      document.addEventListener("keypress", record);
    });

    afterEach(() => document.removeEventListener("keypress", record));

    it("sends the shortcut of the physical key and cancels the keydown, also on a page that is not a PR page", () => {
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: { pathname: "/ws/repo/src/main/" }, api });
      app.start();
      try {
        expect(keyDown({ key: "о", code: "KeyJ" })).toBe(true);
        expect(keyDown({ key: "Ф", code: "KeyA", shiftKey: true })).toBe(true);
        expect(keyDown({ key: "ъ", code: "BracketRight" })).toBe(true);
        expect(pressed).toEqual([
          { key: "j", code: "KeyJ", shiftKey: false },
          { key: "A", code: "KeyA", shiftKey: true },
          { key: "]", code: "BracketRight", shiftKey: false },
        ]);
      } finally {
        app.stop();
      }
      expect(keyDown({ key: "о", code: "KeyJ" })).toBe(false);
      expect(pressed).toHaveLength(3);
    });

    it("leaves Latin keys and text fields alone", () => {
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api });
      app.start();
      const input = document.createElement("input");
      document.body.append(input);
      try {
        expect(keyDown({ key: "j", code: "KeyJ" })).toBe(false);
        expect(keyDown({ key: "о", code: "KeyJ" }, input)).toBe(false);
        expect(pressed).toEqual([]);
      } finally {
        app.stop();
      }
    });

    it("keeps the physical E key for the navigation on a PR page with a diff (R24)", async () => {
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api });
      app.start();
      try {
        await vi.waitFor(() => expect(document.querySelector(".brx-switch")).not.toBeNull());
        expect(keyDown({ key: "у", code: "KeyE" })).toBe(true);
        expect(pressed.map((p) => p.key)).not.toContain("e");
      } finally {
        app.stop();
      }
    });
  });

  it("runs no scheduled tick after stop()", async () => {
    vi.useFakeTimers();
    try {
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api });
      app.start();
      // The first tick is still loading the PR data, and a DOM change schedules another tick.
      document.body.append(document.createElement("div"));
      await Promise.resolve();
      app.stop();
      await vi.advanceTimersByTimeAsync(1000);
      expect(document.querySelector(".brx-switch")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  describe("View entire file (R29)", () => {
    /** Lets the mutation observer run. */
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    /** Bitbucket's modal of "View entire file", with the structure checked on 2026-11-26. */
    function bitbucketModal(): HTMLElement {
      const portal = document.createElement("div");
      portal.innerHTML = `<section role="dialog" data-testid="modal-dialog" aria-modal="true">
        <div data-testid="modal-dialog--header"><h1 data-testid="modal-dialog--title"><span><h2 data-qa="bk-filepath">guide.md</h2></span></h1>
          <button data-testid="view-entire-file-dropdown-menu--trigger">More</button></div>
        <div data-testid="modal-dialog--scrollable"><div data-testid="modal-dialog--body"><div><div><div>
          <div role="grid" class="bitkit-diff-wrapper-diff"><div role="row" data-key="code-line"><div data-qa="code-line" class="type-normal">P0.</div></div></div>
        </div></div></div></div></div>
        <div data-testid="modal-dialog--footer"><button>Close</button></div></section>`;
      return portal;
    }

    async function setup() {
      const paragraphs = (changed: boolean) => `${Array.from({ length: 10 }, (_, i) => (changed && i === 5 ? `P${i} changed.` : `P${i}.`)).join("\n\n")}\n`;
      const { api } = fakeFetcher({
        ...routes(),
        "/!api/2.0/repositories/ws/repo/src/base1/docs/guide.md": text(paragraphs(false)),
        "/!api/2.0/repositories/ws/repo/src/src1/docs/guide.md": text(paragraphs(true)),
      });
      const app = createApp({ doc: document, location: PR_PAGE, api });
      app.start();
      await vi.waitFor(() => expect(document.querySelector(".brx-switch")).not.toBeNull());
      // Bitbucket's menu is in a portal; the "…" button names it with aria-controls.
      const trigger = document.querySelector('[data-qa="bk-file__menu"] button') as HTMLButtonElement;
      trigger.setAttribute("aria-controls", "menu-guide");
      const menu = document.createElement("div");
      menu.id = "menu-guide";
      menu.innerHTML = '<div role="menu"><button role="menuitem" data-qa="pr-diff-file-view-entire-file">View entire file</button></div>';
      document.body.append(menu);
      const item = menu.querySelector("button") as HTMLButtonElement;
      // Bitbucket opens its modal after the click, in a portal at the end of the page.
      const opened: HTMLElement[] = [];
      const bitbucket = (event: Event) => {
        if (!(event.target as Element).closest('[data-qa="pr-diff-file-view-entire-file"]')) return;
        const portal = bitbucketModal();
        opened.push(portal);
        setTimeout(() => document.body.append(portal), 0);
      };
      document.addEventListener("click", bitbucket);
      const style = document.createElement("style");
      style.textContent = STYLES;
      document.head.append(style);
      const modalBody = () => opened.at(-1)?.querySelector('[data-testid="modal-dialog--body"]') as HTMLElement;
      const cleanup = () => {
        document.removeEventListener("click", bitbucket);
        style.remove();
        app.stop();
      };
      return { app, item, opened, modalBody, cleanup };
    }

    it("keeps Bitbucket's diff in the modal in Diff mode", async () => {
      const { item, opened, modalBody, cleanup } = await setup();
      try {
        item.click();
        await vi.waitFor(() => expect(opened.at(-1)?.isConnected).toBe(true));
        await settle();
        expect(modalBody().querySelector(".brx-view")).toBeNull();
        expect(getComputedStyle(modalBody().querySelector('[role="grid"]') as Element).display).not.toBe("none");
      } finally {
        cleanup();
      }
    });

    it("shows the rich view of the entire file in Bitbucket's modal in Rich diff mode", async () => {
      const { item, opened, modalBody, cleanup } = await setup();
      try {
        document.querySelector<HTMLButtonElement>('.brx-switch-button[data-mode="rich"]')?.click();
        await vi.waitFor(() => expect(document.querySelector(".brx-doc")).not.toBeNull());
        item.click();
        await vi.waitFor(() => expect(modalBody()?.querySelector(":scope > .brx-modal-view .brx-doc")).not.toBeNull());
        const view = modalBody().querySelector(".brx-modal-view") as HTMLElement;
        expect(view.querySelectorAll(".brx-gap, .brx-collapsed")).toHaveLength(0);
        expect(view.querySelector(".brx-block-modified ins")?.textContent).toBe("changed");
        // R43, D55: the buttons are in the modal header, before its "…" menu, without the toggle Entire file.
        const menuButton = opened.at(-1)?.querySelector('[data-testid="view-entire-file-dropdown-menu--trigger"]');
        const tools = menuButton?.previousElementSibling;
        expect(tools?.classList.contains("brx-modal-tools")).toBe(true);
        expect(Array.from(tools?.querySelectorAll("button") ?? [], (b) => b.getAttribute("aria-label"))).toEqual(["Narrower text", "Wider text", "Next change", "Previous change"]);
        expect(view.querySelector("button")).toBeNull();
        // Bitbucket's diff in the modal is hidden; the card keeps its view with the changes and their context.
        expect(getComputedStyle(modalBody().firstElementChild as Element).display).toBe("none");
        expect(getComputedStyle(view).display).not.toBe("none");
        expect(document.querySelectorAll('[data-qa="bk-file__content"] + .brx-view .brx-gap')).toHaveLength(2);

        // The modal's menu toggles the side-by-side diff; Bitbucket renders its rows again.
        const grid = modalBody().querySelector('[role="grid"]') as HTMLElement;
        grid.classList.add("side-by-side");
        grid.append(document.createElement("div"));
        await vi.waitFor(() => expect(view.querySelector(".brx-sbs")).not.toBeNull());
        expect(view.querySelectorAll(".brx-gap, .brx-collapsed")).toHaveLength(0);

        // Bitbucket renders the modal body again without the view.
        view.remove();
        await vi.waitFor(() => expect(view.parentElement).toBe(modalBody()));
        expect(opened.at(-1)?.querySelectorAll(".brx-tools")).toHaveLength(1);

        // After the modal has closed, another modal keeps Bitbucket's diff.
        opened.at(-1)?.remove();
        await settle();
        const other = bitbucketModal();
        document.body.append(other);
        await settle();
        expect(other.querySelector(".brx-view")).toBeNull();
      } finally {
        cleanup();
      }
    });

    it("fills the modal when the card's view loads after the modal has opened", async () => {
      const { item, modalBody, opened, cleanup } = await setup();
      try {
        document.querySelector<HTMLButtonElement>('.brx-switch-button[data-mode="rich"]')?.click();
        // The item is selected before the view has loaded.
        item.click();
        await vi.waitFor(() => expect(opened.at(-1)?.isConnected).toBe(true));
        await vi.waitFor(() => expect(modalBody().querySelector(".brx-modal-view .brx-doc")).not.toBeNull());
      } finally {
        cleanup();
      }
    });

    it("R43: the file header has the buttons in Rich diff mode, and stop() removes them from the header and the modal", async () => {
      const { app, item, opened, cleanup } = await setup();
      try {
        const header = document.querySelector('[data-qa="bk-file__header"]') as HTMLElement;
        expect(header.querySelector(".brx-tools")).toBeNull();
        document.querySelector<HTMLButtonElement>('.brx-switch-button[data-mode="rich"]')?.click();
        await vi.waitFor(() => expect(header.querySelector(".brx-tools + .brx-switch")).not.toBeNull());
        item.click();
        await vi.waitFor(() => expect(opened.at(-1)?.querySelector(".brx-modal-tools")).not.toBeNull());
        app.stop();
        expect(document.querySelector(".brx-tools")).toBeNull();
      } finally {
        cleanup();
      }
    });
  });

  describe("saved mode (R21)", () => {
    it("starts cards in the mode saved before the page loaded", async () => {
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api, initialMode: "rich" });
      await app.tick();
      expect(app.controllers.get("docs/guide.md")?.mode).toBe("rich");
      await vi.waitFor(() => expect(document.querySelector(".brx-view .brx-doc")).not.toBeNull());
    });

    it("saves each selected mode", async () => {
      const { api } = fakeFetcher(routes());
      const saved: string[] = [];
      const app = createApp({ doc: document, location: PR_PAGE, api, saveMode: (m) => saved.push(m) });
      await app.tick();
      document.querySelector<HTMLButtonElement>('.brx-switch-button[data-mode="rich"]')?.click();
      document.querySelector<HTMLButtonElement>('.brx-switch-button[data-mode="diff"]')?.click();
      expect(saved).toEqual(["rich", "diff"]);
    });
  });

  describe("text width (R41, D53)", () => {
    const width = () => document.documentElement.style.getPropertyValue("--brx-text-width");

    it("R41: applies the saved width at start and removes it at stop", () => {
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api, initialTextWidth: 85 });
      try {
        expect(width()).toBe("");
        app.start();
        expect(width()).toBe("566px");
      } finally {
        app.stop();
      }
      expect(width()).toBe("");
    });

    it("R41: saves the width after a click on a width button", async () => {
      const { api } = fakeFetcher(routes());
      const saved: unknown[] = [];
      const app = createApp({ doc: document, location: PR_PAGE, api, initialMode: "rich", saveTextWidth: (w) => saved.push(w) });
      try {
        app.start();
        await vi.waitFor(() => expect(document.querySelector('[data-qa="bk-file__header"] .brx-tools .brx-width-button')).not.toBeNull());
        document.querySelector<HTMLButtonElement>('.brx-width-button[data-direction="-1"]')?.click();
        document.querySelector<HTMLButtonElement>('.brx-width-button[data-direction="-1"]')?.click();
        expect(saved).toEqual([140, 120]);
        expect(width()).toBe("799px");
      } finally {
        app.stop();
      }
    });

    it("R41, D50: a newer app keeps its width when the older one stops again", () => {
      const { api } = fakeFetcher(routes());
      const older = createApp({ doc: document, location: PR_PAGE, api, initialTextWidth: 70 });
      const newer = createApp({ doc: document, location: PR_PAGE, api, initialTextWidth: 100 });
      try {
        older.start();
        newer.start();
        expect(width()).toBe("666px");
        older.stop();
        expect(width()).toBe("666px");
      } finally {
        older.stop();
        newer.stop();
      }
    });
  });

  describe("file switch with one file at a time (R25)", () => {
    function oneFilePage() {
      // "Load files: Individually": one file wrapper on the page.
      for (const id of ["chg-src/app.ts", "chg-docs/later.md"]) document.getElementById(id)?.parentElement?.remove();
      const anchor = document.getElementById("chg-docs/guide.md") as HTMLElement;
      anchor.scrollIntoView = vi.fn();
      return anchor;
    }

    it("scrolls to the top of the new file when the shown file changes", async () => {
      const anchor = oneFilePage();
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api });
      await app.tick();
      expect(anchor.scrollIntoView).not.toHaveBeenCalled();
      anchor.id = "chg-src/app.ts";
      await app.tick();
      expect(anchor.scrollIntoView).toHaveBeenCalledWith({ block: "start" });
      await app.tick();
      expect(anchor.scrollIntoView).toHaveBeenCalledTimes(1);
    });

    it("does not scroll when all files are on the page", async () => {
      const anchor = document.getElementById("chg-docs/guide.md") as HTMLElement;
      anchor.scrollIntoView = vi.fn();
      const { api } = fakeFetcher(routes());
      const app = createApp({ doc: document, location: PR_PAGE, api });
      await app.tick();
      anchor.id = "chg-other.md";
      await app.tick();
      expect(anchor.scrollIntoView).not.toHaveBeenCalled();
    });
  });

  it("removes switches when the page is no longer a PR page", async () => {
    const { api } = fakeFetcher(routes());
    const location = { pathname: PR_PAGE.pathname };
    const app = createApp({ doc: document, location, api });
    await app.tick();
    location.pathname = "/ws/repo/src/main";
    await app.tick();
    expect(document.querySelector(".brx-switch")).toBeNull();
  });

  it("waits before it tries to load failed PR data again", async () => {
    let now = 0;
    const { api, calls } = fakeFetcher({});
    const app = createApp({ doc: document, location: PR_PAGE, api, now: () => now });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await app.tick();
    await app.tick();
    expect(calls).toHaveLength(1);
    now = CONTEXT_RETRY_MS + 1;
    await app.tick();
    expect(calls).toHaveLength(2);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
