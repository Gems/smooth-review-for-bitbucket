<h1 align="center">Smooth Review for Bitbucket</h1>

<p align="center">
  <img src="icons/icon-256.png" alt="" width="96" height="96">
</p>

A browser extension for Chrome, Firefox, and Safari. On Bitbucket Cloud pull-request pages, it adds two icon buttons to the header of each changed Markdown file, next to **Viewed**: **Rich diff** shows the rendered file with the changes marked, and **Diff** shows Bitbucket's diff. In a changed paragraph, only the changed words are highlighted. In a changed code block, the changed lines are highlighted, and inside them the changed words have a stronger color. In added and removed paragraphs, list items, and table rows, the words are highlighted, not the whole block. An added or removed file has no highlights, only the colored bars at the right edge. The selected mode applies to all Markdown files and stays after a page reload.

**Rich diff** follows Bitbucket's setting **Whitespace changes** (the gear button in the filter bar, group **Show**). While the setting is off, blocks, table rows, and code lines that changed only in whitespace show as unchanged, for example a reflowed paragraph or a reindented code line. A new value applies when you save the setting.

In **Rich diff**, the file header has more buttons next to **Rich diff** and **Diff**: **Narrower text**, **Wider text**, and **Entire file**. Bitbucket keeps the file header at the top while you scroll through the file, so these buttons stay in view. They show at once, also after a switch to another file, and become active when the file has rendered. The top row of the rendered file shows the number of changed, added, and removed blocks. **Entire file** shows the whole file, or only the changes with their context.

The buttons **↑** and **↓** in the filter bar, or the keys `Shift+E` and `e`, go to the previous and the next change, in **Diff** and in **Rich diff**. After the last change of a file, they go on to the next file. With **Load files → Individually**, the buttons are between Bitbucket's buttons for the previous and the next file. Bitbucket's keyboard shortcut dialog lists the keys.

The buttons **Narrower text** and **Wider text** set the text width: about 70, 85, 100, 120, or 140 characters per line, or the full width. Headings, paragraphs, and list items fit in this width. Tables, code blocks, and images keep the full width. A table cell keeps to the width when its text can wrap. On a wide screen, the text is in the middle of the view, with the same space at the left and the right. A code block, a table, or an image that is wider than the text grows equally to both sides. The width applies to all Markdown files and stays after a page reload.

On a non-Latin keyboard layout, Bitbucket's own single-key shortcuts, such as `j`, `k`, and `Shift+A`, work with the same physical keys as on the US layout.

When Bitbucket's `j` and `k`, `v` (it marks a file as viewed and, with **Load files → Individually**, goes on to the next file that is not viewed), `e` and `Shift+E`, or the buttons ↑ and ↓, go to another file, the file tree scrolls by the smallest distance that shows the entry of that file and the next three files in the same direction, fewer at the end of the list. A tree that you scroll by hand stays where it is until a key goes to another file.

With Bitbucket's setting **Load files → Individually**, the page scrolls to the top of each file you open.

On the **Overview** tab, the build block stays current: Bitbucket's own block shows the state from the page load only. The extension checks the build statuses around the expected end of each Bitbucket Pipelines run, from the durations of earlier runs of the same pipeline, and then less often. Checks run only while the browser tab is visible and the Overview tab shows. The times in the block count up live (every 5 seconds, then by the minute, and so on), and a row whose build still runs has a small blue ring: it fills up from one check to the next, its tooltip tells when the last check ran and when the next one comes, and a click on it checks at once.

Changes: [CHANGELOG.md](CHANGELOG.md). Data: see [Privacy](#privacy).

Status: the page selectors and API calls were checked on a public Bitbucket PR. A check with the extension loaded in Chrome and Firefox on a private PR is still open.

## Privacy

This section is the privacy policy of the extension. Atlassian does not make, endorse, or support this extension. Bitbucket is a trademark of Atlassian.

What the extension reads:

- The pull request pages on `https://bitbucket.org` that you open.
- From Bitbucket's API, with your existing Bitbucket session: the pull request, its list of changed files, the merge base, the contents of the changed Markdown files, the build statuses, and the Bitbucket Pipelines runs of these builds.
- In **Rich diff**, also from Bitbucket's API: the ID of your Bitbucket account, and the value of your Bitbucket setting **Whitespace changes**. The extension does not store them.
- When you save Bitbucket's diff settings: the value of **Whitespace changes** in that dialog.

Where requests go:

- Only to `https://bitbucket.org`. The extension sends nothing to the developer or to any other server.
- An image from another host in a rendered Markdown file loads only after you click it. Then your browser requests the image from that host, as for any web page.

What the extension stores, in its own storage in your browser (`storage.local`). Web pages cannot read this storage.

- `mode`: the selected mode, **Diff** or **Rich diff**.
- `textWidth`: the selected text width of **Rich diff**.
- `buildStats`: the durations of the last 20 successful Bitbucket Pipelines runs of each pipeline, with the repository name, the pipeline type and pattern, and the destination branch. A pipeline without a new run for 90 days is removed.
- `buildIcons`: the build state icons, copied from Bitbucket's build card.

What the extension does not do:

- No telemetry, no analytics, no ads, and no background script.
- It does not sell user data, and it does not give user data to the developer or to third parties.
- It reacts to keyboard shortcuts on the pull request page. It does not record or send keys.

To delete the stored data, remove the extension.

Questions: open an issue in [Gems/smooth-review-for-bitbucket](https://github.com/Gems/smooth-review-for-bitbucket/issues).

## Preview without Bitbucket

`npm run dev` builds the extension and serves a page with Bitbucket's card structure and sample Markdown at `http://localhost:5179/ws/repo/pull-requests/1/diff` (add `?theme=dark` for the dark theme).

## Build

Requirements: Node.js 26, `zip` (for `npm run package` only), and Xcode (for `npm run safari:app` only).

```bash
npm ci
npm run check     # type check, lint, tests, build, Firefox package lint
npm run build     # writes dist/chrome, dist/firefox, and dist/safari
npm run package   # also writes zip files in dist/
npm run safari:app  # builds and installs the Safari app (macOS), prints its build number
```

## Load the extension

- Chrome: open `chrome://extensions`, turn on **Developer mode**, select **Load unpacked**, and select the folder `dist/chrome`.
- Firefox: open `about:debugging#/runtime/this-firefox`, select **Load Temporary Add-on…**, and select the file `dist/firefox/manifest.json`.
- Safari 18.4 or later, temporary extension: in **Settings > Advanced**, turn on **Show features for web developers**. In **Settings > Developer**, turn on **Allow unsigned extensions**, select **Add Temporary Extension…**, and select the folder `dist/safari`. Safari removes a temporary extension when you quit Safari, or after 24 hours.
- Safari, installed app: run `npm run safari:app`. The script wraps `dist/safari` in an unsigned macOS app, installs it as `~/Applications/Smooth Review for Bitbucket.app`, and opens it. In Safari, turn on **Allow unsigned extensions** as for the temporary extension. Then turn on the extension in **Settings > Extensions**. Safari turns off **Allow unsigned extensions** each time it quits, so turn it on again after each start. To remove the extension, delete the app. Each run gives the app a larger build number: the UTC time of the build as `YYMMDDHHmm`.
- Safari, toolbar button: a click on the extension's button shows the version, the build number, and the change log. So you can see which build runs.
- Safari, app window: the window of the installed app shows the same version line and change log. The app opens it after each install and each time you open the app.
- Safari, both ways: allow the extension on `bitbucket.org`: in **Settings > Extensions**, select it, and select **Edit Websites…**.

## License

Source available, all rights reserved: see [LICENSE](LICENSE). You may read the code, build it, and use the unmodified extension, also at work. You may not change, copy, or distribute it, or present it as your own work.

The build writes the licenses of the bundled libraries to `THIRD_PARTY_LICENSES.txt` in each folder `dist/<browser>`, so each zip file also has it. The repository does not have this file.
