# Change log

## 2026-12-14

- The build block on the Overview tab shows a successful or failed build as soon as the pipeline ends. Before, it could show the build in progress for up to 15 minutes, and after that keep the in-progress icon for a finished build.
- After a new push to the PR, **Rich diff** shows the new commits at once. Before, it could compare the old commits for up to 15 minutes.
- In a changed code block or front matter in **Rich diff**, the changed lines also highlight the changed words, with a stronger color. Words that only moved to another line are not highlighted, and neither are unchanged comments in a column next to the code. Only removed words have a line-through.

## 2026-12-08

- With **Load files → Individually**, the file tree also follows the key `v`: when it marks a file as viewed and goes on to the next file that is not viewed, the tree shows the entry of that file and the next three files.
- In **Rich diff**, the green and red highlights are calmer. Added and removed paragraphs, list items, and table rows highlight their words instead of the whole block, row, or cell, and removed blocks have no line-through. An added or removed file shows only the colored bars at the right edge, with no highlights.

## 2026-12-03

- With **Load files → Individually**, the mode switch of a Markdown file shows at once after a switch to the file, not a quarter of a second later.
- The mode switch shows **Rich diff** on the left and **Diff** on the right, so **Rich diff** is next to the buttons that act on it.
- In **Rich diff**, the buttons **Narrower text**, **Wider text**, and **Entire file** are in the file header, next to the mode switch. The header stays at the top while you scroll, so the buttons stay in view. The buttons show at once, also after a switch to another file, and become active when the file has rendered.
- The buttons for the previous and the next change are in the filter bar, between Bitbucket's buttons for the previous and the next file. They work in **Diff** and in **Rich diff**, as the keys `Shift+E` and `e`, and go on to the next file after the last change.
- **Rich diff** has the buttons **Narrower text** and **Wider text**. Headings, paragraphs, and list items fit in the selected width, and table cells keep to it where they can. Tables, code blocks, and images keep the full width.
- With a text width in **Rich diff**, the text is in the middle of the view, with the same space at the left and the right. Wider code blocks, tables, and images grow equally to both sides.
- When `j`, `k`, `e`, `Shift+E`, or a button for the previous or the next change goes to another file, the file tree scrolls so that the entry of that file and the next three files in the same direction are in view. The page and the keyboard focus stay.

## 2026-12-02

- **Rich diff** follows Bitbucket's setting **Whitespace changes**. While the setting is off, text, tables, and code lines that changed only in whitespace show as unchanged.
- The extension is now called Smooth Review for Bitbucket. The Safari app has the new name too: delete the old Markdown Review for Bitbucket app.

## 2026-12-01

- The extension's button in the Safari toolbar shows the version, the build number, and this change log. Each new Safari app has a larger build number.
- On the **Overview** tab, the build block stays current. The extension checks the build statuses around the expected end of each pipeline run. The times count up live, and a ring next to a running build fills up until the next check. A click on the ring checks at once.
- The section of the extension in Bitbucket's keyboard shortcut dialog is now "Change navigation".
- On a non-Latin keyboard layout, Bitbucket's own shortcuts, such as `j`, `k`, and `Shift+A`, work with the same keys as on the English layout.
- The extension's details in Firefox show its author.
- On the **Overview** tab, Bitbucket's own build card with old data no longer flashes next to the extension's build block.
- The window of the Safari app shows the version, the build number, and the change log.
- After an update of the extension, open PR pages keep working. Before, a page with a build block could stop responding to clicks, links, and reloads.

## 2026-11-30

- The sticky PR header fades between its full and its compact form. The compact form shows the PR title.

## 2026-11-27

- The sticky PR header becomes compact as one box, one step at a time.
- On a file switch, the sticky header and the file tree stay in place. Only the diff changes.
- In Safari, no gray frame shows around the panel of the PR tabs.
- When a list becomes loose (blank lines between its items), the rich diff marks only the changed words of an item.

## 2026-11-26

- The PR header stays at the top of the page while you scroll, in place of Bitbucket's compact header. It collapses and expands in a short animation.
- A PR page does not bounce at its top and bottom. In Safari, the sticky parts keep up with a fast scroll.
- `e` and `Shift+E` also go through the changes in Bitbucket's own diff, for all file types.
- After the last change of a file, `e` goes on to the next file. Before the first change, `Shift+E` goes back to the previous file.
- `e` and `Shift+E` move the focus to the change and highlight it with a tint and a bar.
- The rich diff shows side by side when Bitbucket shows the file side by side.
- Unchanged blocks collapse into bars, as in Bitbucket's diff. File comments stay visible in **Rich diff** mode.
- **View entire file** shows the whole rendered file in **Rich diff** mode.
- Each changed block has a colored bar at its right edge.
- A rewritten paragraph or table row pairs with its old version by the phrases that it keeps, so more edits show as changed words.
- The Safari app runs on macOS 13 and later, on Apple silicon and Intel.

## 2026-11-25

- **Diff** and **Rich diff** are two icon buttons in the file header, next to **Viewed**.
- The rich diff shows the number of changes. The buttons **↓** and **↑**, or the keys `e` and `Shift+E`, go to the next and the previous change.
- The selected mode stays after a page reload.
- With Bitbucket's setting **Load files → Individually**, the page scrolls to the top of each file that you open.
- YAML front matter shows as a YAML code block.
- The extension has an icon: the Bitbucket mark with a Markdown badge.
- Safari: `npm run safari:app` builds and installs the extension as a macOS app.

## 2026-11-24

- First version. Each changed Markdown file gets a switch between **Diff** and **Rich diff**. **Rich diff** shows the rendered file, and in a changed paragraph it marks only the changed words.
- The selected mode applies to all Markdown files of the page.
- Table rows are aligned, also when a table or a list gets more rows.
- Unchanged relative links and images are not marked as changed.
