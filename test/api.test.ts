import { describe, expect, it } from "vitest";
import { createApi, HttpError, MAX_DIFFSTAT_PAGES, MAX_FILE_BYTES, NetworkError, toSameOrigin, TooLargeError } from "../src/bitbucket/api";
import { parsePrPath, prKey } from "../src/bitbucket/route";
import { DIFFSTAT_URL, diffstatBody, fakeFetcher, json, MERGE_BASE_URL, PR_URL, prBody, text } from "./fakes";

const PR = { workspace: "ws", repo: "repo", id: 7 };
const DEST = { fullName: "ws/repo", commit: "dst1" };
const SRC = { fullName: "ws/repo", commit: "src1" };

describe("route", () => {
  it("parses PR paths and ignores other pages", () => {
    expect(parsePrPath("/ws/repo/pull-requests/12/diff")).toEqual({ workspace: "ws", repo: "repo", id: 12 });
    expect(parsePrPath("/ws/repo/pull-requests/12")).toEqual({ workspace: "ws", repo: "repo", id: 12 });
    expect(parsePrPath("/ws/repo/pull-requests/")).toBeNull();
    expect(parsePrPath("/ws/repo/src/main/README.md")).toBeNull();
    expect(prKey({ workspace: "ws", repo: "repo", id: 1 })).toBe("ws/repo#1");
  });
});

describe("api", () => {
  it("reads PR commits with same-origin, credentialed requests that never follow redirects", async () => {
    const { api, calls } = fakeFetcher({ [PR_URL]: json(prBody()) });
    expect(await api.pullRequest(PR)).toEqual({ source: SRC, destination: DEST });
    expect(calls[0]?.url).toBe(PR_URL);
    expect(calls[0]?.init.credentials).toBe("include");
    expect(calls[0]?.init.redirect).toBe("error");
  });

  it("asks Bitbucket again for the PR commits, not the browser cache, and keeps the cache for data by commit (D60)", async () => {
    // Bitbucket sends the PR with Cache-Control: max-age=900 (checked on 2026-12-14).
    const { api, calls } = fakeFetcher({ [PR_URL]: json(prBody()), [DIFFSTAT_URL]: json(diffstatBody) });
    await api.pullRequest(PR);
    await api.diffstat(DEST, SRC);
    expect(calls.map((c) => c.init.cache)).toEqual(["no-cache", undefined]);
  });

  it("follows diffstat pages and converts next links to same-origin paths", async () => {
    const next = "https://api.bitbucket.org/2.0/repositories/ws/repo/diffstat/src1..dst1?topic=true&page=2";
    const { api, calls } = fakeFetcher({
      [DIFFSTAT_URL]: json({ values: diffstatBody.values.slice(0, 2), next }),
      "/!api/2.0/repositories/ws/repo/diffstat/src1..dst1?topic=true&page=2": json({ values: diffstatBody.values.slice(2) }),
    });
    const { entries, truncated } = await api.diffstat(DEST, SRC);
    expect(truncated).toBe(false);
    expect(calls.map((c) => c.url)).toEqual([DIFFSTAT_URL, "/!api/2.0/repositories/ws/repo/diffstat/src1..dst1?topic=true&page=2"]);
    expect(entries).toEqual([
      { status: "modified", oldPath: "docs/a.md", newPath: "docs/a.md", lfs: false },
      { status: "renamed", oldPath: "old.md", newPath: "new.md", lfs: false },
      { status: "added", newPath: "src/code.ts", lfs: false },
      { status: "removed", oldPath: "gone.markdown", lfs: false },
      { status: "modified", oldPath: "big.md", newPath: "big.md", lfs: true },
    ]);
  });

  it("stops after the page limit and reports truncation", async () => {
    let page = 0;
    const fetcher = async () => {
      page++;
      return new Response(JSON.stringify({ values: [], next: `https://api.bitbucket.org/2.0/x?page=${page + 1}` }), { status: 200 });
    };
    const { entries, truncated } = await createApi(fetcher).diffstat(DEST, SRC);
    expect(entries).toEqual([]);
    expect(truncated).toBe(true);
    expect(page).toBe(MAX_DIFFSTAT_PAGES);
  });

  it("refuses links to other hosts", () => {
    expect(() => toSameOrigin("https://evil.example/2.0/x")).toThrow();
    expect(toSameOrigin("https://bitbucket.org/!api/2.0/x?y=1")).toBe("/!api/2.0/x?y=1");
  });

  it("reads the merge base", async () => {
    const { api } = fakeFetcher({ [MERGE_BASE_URL]: json({ hash: "base1" }) });
    expect(await api.mergeBase(DEST, SRC)).toBe("base1");
  });

  it("encodes each path segment of a file", async () => {
    const url = "/!api/2.0/repositories/ws/repo/src/abc/docs/a%20b%231%3F%C3%BC.md";
    const { api, calls } = fakeFetcher({ [url]: text("# Hi") });
    expect(await api.fileText("ws/repo", "abc", "docs/a b#1?ü.md")).toBe("# Hi");
    expect(calls[0]?.url).toBe(url);
  });

  it("rejects files above the size limit", async () => {
    const big = "/!api/2.0/repositories/ws/repo/src/abc/big.md";
    const { api } = fakeFetcher({ [big]: text("x", { "Content-Length": String(MAX_FILE_BYTES + 1) }) });
    await expect(api.fileText("ws/repo", "abc", "big.md")).rejects.toBeInstanceOf(TooLargeError);
  });

  it("maps HTTP and network failures to typed errors", async () => {
    const { api } = fakeFetcher({ [PR_URL]: json({}, 401) });
    await expect(api.pullRequest(PR)).rejects.toMatchObject({ name: "HttpError", status: 401 });
    const failing = createApi(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(failing.pullRequest(PR)).rejects.toBeInstanceOf(NetworkError);
    await expect(api.fileText("ws/repo", "abc", "missing.md")).rejects.toBeInstanceOf(HttpError);
  });
});
