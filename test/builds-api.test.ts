import { describe, expect, it } from "vitest";
import { MAX_STATUS_PAGES } from "../src/bitbucket/api";
import { isOverview, parsePipelineUrl } from "../src/bitbucket/route";
import { fakeFetcher, json } from "./fakes";

const PR = { workspace: "ws", repo: "repo", id: 7 };
export const STATUSES_URL = "/!api/2.0/repositories/ws/repo/pullrequests/7/statuses?pagelen=100";

export const runBody = (n: number, extra: Record<string, unknown> = {}) => ({
  build_number: n,
  created_on: "2026-11-30T15:27:11.701252219Z",
  completed_on: "2026-11-30T15:28:32.114920691Z",
  state: { name: "COMPLETED", result: { name: "SUCCESSFUL" } },
  target: { type: "pipeline_pullrequest_target", destination: "pre-release/27.0", selector: { type: "pull-requests", pattern: "**" } },
  ...extra,
});

describe("route (B2, B3)", () => {
  it("knows the Overview tab of a PR", () => {
    expect(isOverview("/ws/repo/pull-requests/12")).toBe(true);
    expect(isOverview("/ws/repo/pull-requests/12/")).toBe(true);
    expect(isOverview("/ws/repo/pull-requests/12/overview")).toBe(true);
    expect(isOverview("/ws/repo/pull-requests/12/diff")).toBe(false);
    expect(isOverview("/ws/repo/pull-requests/12/commits")).toBe(false);
    expect(isOverview("/ws/repo/pull-requests/")).toBe(false);
  });

  it("reads the run of a Pipelines result URL on bitbucket.org only", () => {
    expect(parsePipelineUrl("https://bitbucket.org/ws/repo/pipelines/results/2787")).toEqual({ fullName: "ws/repo", buildNumber: 2787 });
    expect(parsePipelineUrl("https://bitbucket.org/ws/repo/pipelines/results/2787/steps/%7Bx%7D")).toEqual({ fullName: "ws/repo", buildNumber: 2787 });
    expect(parsePipelineUrl("https://evil.example/ws/repo/pipelines/results/1")).toBeNull();
    expect(parsePipelineUrl("http://bitbucket.org/ws/repo/pipelines/results/1")).toBeNull();
    expect(parsePipelineUrl("https://ci.example/job/12")).toBeNull();
    expect(parsePipelineUrl("not a url")).toBeNull();
  });
});

describe("api (B2)", () => {
  it("reads the statuses of all pages and leaves out statuses without a key or URL", async () => {
    const next = "https://api.bitbucket.org/2.0/repositories/ws/repo/pullrequests/7/statuses?pagelen=100&page=2";
    const { api, calls } = fakeFetcher({
      [STATUSES_URL]: json({
        values: [
          { key: "prs:**:main", name: "Pipeline", description: "1 / 520 tests failed", state: "INPROGRESS", url: "https://bitbucket.org/ws/repo/pipelines/results/5", updated_on: "2026-11-30T15:27:13.910025+00:00" },
          { key: "no-url", state: "SUCCESSFUL" },
        ],
        next,
      }),
      "/!api/2.0/repositories/ws/repo/pullrequests/7/statuses?pagelen=100&page=2": json({
        values: [{ key: "jenkins", state: "FAILED", url: "https://ci.example/job/1" }],
      }),
    });
    expect(await api.prStatuses(PR)).toEqual([
      { key: "prs:**:main", name: "Pipeline", description: "1 / 520 tests failed", state: "INPROGRESS", url: "https://bitbucket.org/ws/repo/pipelines/results/5", updatedOn: Date.parse("2026-11-30T15:27:13.910Z") },
      { key: "jenkins", name: "jenkins", description: "", state: "FAILED", url: "https://ci.example/job/1", updatedOn: 0 },
    ]);
    expect(calls).toHaveLength(2);
  });

  it("asks Bitbucket again for statuses and runs, not the browser cache (BD23)", async () => {
    // Bitbucket sends the statuses with Cache-Control: max-age=900 (checked on 2026-12-14).
    const { api, calls } = fakeFetcher({
      [STATUSES_URL]: json({ values: [] }),
      "/!api/2.0/repositories/ws/repo/pipelines/5": json(runBody(5)),
    });
    await api.prStatuses(PR);
    await api.pipeline("ws/repo", 5);
    expect(calls.map((c) => c.init.cache)).toEqual(["no-cache", "no-cache"]);
  });

  it("stops after MAX_STATUS_PAGES pages", async () => {
    let page = 0;
    const fetcher = async () => {
      page++;
      return new Response(JSON.stringify({ values: [], next: `https://api.bitbucket.org/2.0/x?page=${page + 1}` }), { status: 200 });
    };
    const { createApi } = await import("../src/bitbucket/api");
    expect(await createApi(fetcher).prStatuses(PR)).toEqual([]);
    expect(page).toBe(MAX_STATUS_PAGES);
  });

  it("reads a Pipelines run by its build number", async () => {
    const { api, calls } = fakeFetcher({ "/!api/2.0/repositories/ws/repo/pipelines/2787": json(runBody(2787)) });
    expect(await api.pipeline("ws/repo", 2787)).toEqual({
      fullName: "ws/repo",
      buildNumber: 2787,
      state: "COMPLETED",
      result: "SUCCESSFUL",
      stage: null,
      createdOn: Date.parse("2026-11-30T15:27:11.701Z"),
      completedOn: Date.parse("2026-11-30T15:28:32.114Z"),
      selectorType: "pull-requests",
      selectorPattern: "**",
      destination: "pre-release/27.0",
    });
    expect(calls[0]?.init.credentials).toBe("include");
  });

  it("reads the stage of a paused run and no destination for a branch run", async () => {
    const { api } = fakeFetcher({
      "/!api/2.0/repositories/ws/repo/pipelines/9": json(
        runBody(9, {
          completed_on: null,
          state: { name: "IN_PROGRESS", stage: { name: "PAUSED" } },
          target: { type: "pipeline_ref_target", destination: "x", selector: { type: "branches", pattern: "main" } },
        }),
      ),
    });
    const run = await api.pipeline("ws/repo", 9);
    expect(run).toMatchObject({ state: "IN_PROGRESS", result: null, stage: "PAUSED", completedOn: null, destination: null, selectorType: "branches" });
  });

  it("refuses a run without a start time", async () => {
    const { api } = fakeFetcher({ "/!api/2.0/repositories/ws/repo/pipelines/3": json({ build_number: 3, state: { name: "PENDING" } }) });
    await expect(api.pipeline("ws/repo", 3)).rejects.toThrow();
  });
});
