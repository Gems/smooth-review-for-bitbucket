import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError, type BuildStatus, type RunInfo } from "../src/bitbucket/api";
import { BACKOFF_MS, createRefresher, IDLE_MS, type CheckSchedule, type RefresherInput } from "../src/builds/refresher";
import { memoryStatsStore, statsKey, type BuildStats } from "../src/builds/stats";

const S = Date.parse("2026-11-30T15:00:00Z");
const PR = { workspace: "ws", repo: "repo", id: 7 };
const ON: RefresherInput = { pr: PR, overview: true, visible: true };
const sec = (s: number) => s * 1000;
const url = (n: number) => `https://bitbucket.org/ws/repo/pipelines/results/${n}`;

const status = (n: number, state = "INPROGRESS", updatedOn = S): BuildStatus => ({ key: "prs:**:main", name: "Pipeline", description: "", state, url: url(n), updatedOn });
const run = (n: number, extra: Partial<RunInfo> = {}): RunInfo => ({
  fullName: "ws/repo",
  buildNumber: n,
  state: "IN_PROGRESS",
  result: null,
  stage: "RUNNING",
  createdOn: S,
  completedOn: null,
  selectorType: "pull-requests",
  selectorPattern: "**",
  destination: "main",
  ...extra,
});
const KEY = statsKey(run(0));
const done = (n: number, seconds: number, start = S): RunInfo =>
  run(n, { state: "COMPLETED", result: "SUCCESSFUL", stage: null, createdOn: start, completedOn: start + sec(seconds) });

/** Stats with one key whose summary is min 78, median 95, mean 130, max 208 (seconds). */
const STATS: BuildStats = {
  [KEY]: { samples: [78, 95, 95, 174, 208].map((seconds, i) => ({ build: i + 1, seconds, at: i })), updated: S },
};

function setup(initial: BuildStats = STATS) {
  let statuses: BuildStatus[] | Error = [status(10)];
  const runs = new Map<number, RunInfo | Error>([[10, run(10)]]);
  const checks: number[] = [];
  const api = {
    prStatuses: vi.fn(async () => {
      checks.push((Date.now() - S) / 1000);
      if (statuses instanceof Error) throw statuses;
      return statuses;
    }),
    pipeline: vi.fn(async (_fullName: string, n: number) => {
      const r = runs.get(n);
      if (!r || r instanceof Error) throw r ?? new HttpError(404, String(n));
      return r;
    }),
  };
  const stats = memoryStatsStore(initial);
  const onChange = vi.fn();
  const onTime = vi.fn((): number | null => null);
  const schedules: CheckSchedule[] = [];
  const onSchedule = (s: CheckSchedule) => void schedules.push(s);
  const warn = vi.fn();
  const refresher = createRefresher({ api, stats, now: () => Date.now(), onChange, onTime, onSchedule, warn });
  return {
    refresher,
    api,
    stats,
    onChange,
    onTime,
    schedules,
    warn,
    checks,
    runs,
    setStatuses: (value: BuildStatus[] | Error) => (statuses = value),
  };
}

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("refresher (B2–B6, B10)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(S);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("checks at once on the first activation, then at the due times of the run", async () => {
    const t = setup();
    t.refresher.update(ON);
    await advance(sec(900));
    expect(t.checks).toEqual([0, 60, 78, 95, 130, 190, 208, 238, 298, 418, 658, 898]);
    expect(t.refresher.views()).toEqual([{ name: "Pipeline", description: "", url: url(10), state: "inprogress", statusState: "inprogress", updatedOn: S, final: false }]);
  });

  it("shows a completed run before its status changes, and gives the status state apart (BD24)", async () => {
    const t = setup();
    t.runs.set(10, done(10, 80));
    t.refresher.update(ON);
    await advance(0);
    expect(t.refresher.views()?.[0]).toMatchObject({ state: "successful", statusState: "inprogress", final: true });
    t.runs.set(11, run(11, { state: "COMPLETED", result: "FAILED", stage: null, completedOn: S + sec(30) }));
    t.setStatuses([status(11, "SUCCESSFUL")]);
    await advance(IDLE_MS);
    expect(t.refresher.views()?.[0]).toMatchObject({ state: "failed", statusState: "successful" });
  });

  it("does not check and sets no timer while the tab is hidden or another PR tab shows (BI1)", async () => {
    const t = setup();
    t.refresher.update({ ...ON, visible: false });
    t.refresher.update({ ...ON, overview: false });
    await advance(sec(600));
    expect(t.checks).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    t.refresher.update(ON);
    await advance(0);
    t.refresher.update({ ...ON, overview: false });
    expect(vi.getTimerCount()).toBe(0);
    await advance(sec(600));
    expect(t.checks).toEqual([600]);
  });

  it("checks at once when the tab shows again after a due time has passed, else at the due time (B4)", async () => {
    const t = setup();
    t.refresher.update(ON);
    await advance(sec(20));
    t.refresher.update({ ...ON, visible: false });
    await advance(sec(20));
    t.refresher.update(ON);
    await advance(0);
    expect(t.checks).toEqual([0]);
    await advance(sec(20));
    expect(t.checks).toEqual([0, 60]);
    t.refresher.update({ ...ON, visible: false });
    await advance(sec(100));
    t.refresher.update(ON);
    await advance(0);
    expect(t.checks).toEqual([0, 60, 160]);
  });

  it("keeps 10 s between two checks", async () => {
    // min 65 s: the mark comes 5 s after the check at the cap (60 s).
    const t = setup({ [KEY]: { samples: [65, 200].map((seconds, i) => ({ build: i + 1, seconds, at: i })), updated: S } });
    t.refresher.update(ON);
    await advance(sec(69));
    expect(t.checks).toEqual([0, 60]);
    await advance(sec(1));
    expect(t.checks).toEqual([0, 60, 70]);
  });

  it("checks every 4 minutes when all builds are final, and starts the schedule again for a rerun (B5)", async () => {
    const t = setup();
    t.runs.set(10, done(10, 80));
    t.setStatuses([status(10, "SUCCESSFUL")]);
    t.refresher.update(ON);
    await advance(IDLE_MS * 2);
    expect(t.checks).toEqual([0, 240, 480]);
    // The completed run is read once (B2).
    expect(t.api.pipeline).toHaveBeenCalledTimes(1);
    // The rerun starts at the check at 720 s; its first mark is capped at 1 minute.
    t.runs.set(11, run(11, { createdOn: S + sec(720) }));
    t.setStatuses([status(11)]);
    await advance(sec(240 + 60));
    expect(t.checks).toEqual([0, 240, 480, 720, 780]);
  });

  it("treats a paused run as final and reads it again on each check (BD10)", async () => {
    const t = setup();
    t.runs.set(10, run(10, { stage: "PAUSED" }));
    t.refresher.update(ON);
    await advance(IDLE_MS);
    expect(t.checks).toEqual([0, 240]);
    expect(t.api.pipeline).toHaveBeenCalledTimes(2);
    expect(t.refresher.views()?.[0]).toMatchObject({ state: "paused", final: true });
  });

  it("checks every 4 minutes when the PR has no build", async () => {
    const t = setup();
    t.setStatuses([]);
    t.refresher.update(ON);
    await advance(IDLE_MS);
    expect(t.checks).toEqual([0, 240]);
    expect(t.refresher.views()).toEqual([]);
  });

  it("records a successful run once, also when it shows on a later check (B9)", async () => {
    const t = setup({});
    t.runs.set(10, done(10, 80.44));
    t.setStatuses([status(10, "SUCCESSFUL")]);
    t.refresher.update(ON);
    await advance(IDLE_MS * 2);
    expect(t.stats.data[KEY]?.samples).toEqual([{ build: 10, seconds: 80.4, at: S + sec(80.44) }]);
    const save = vi.spyOn(t.stats, "save");
    await advance(IDLE_MS);
    expect(save).not.toHaveBeenCalled();
  });

  it("does not record a failed run", async () => {
    const t = setup({});
    t.runs.set(10, run(10, { state: "COMPLETED", result: "FAILED", stage: null, completedOn: S + sec(30) }));
    t.refresher.update(ON);
    await advance(0);
    expect(t.stats.data).toEqual({});
    expect(t.refresher.views()?.[0]?.state).toBe("failed");
  });

  it("uses the new statistics for the next run", async () => {
    const t = setup({});
    t.runs.set(10, done(10, 100));
    t.setStatuses([status(10, "SUCCESSFUL")]);
    t.refresher.update(ON);
    await advance(0);
    t.runs.set(11, run(11, { createdOn: S + sec(200) }));
    t.setStatuses([status(11)]);
    await advance(sec(240));
    // One sample of 100 s: marks at the run start + 100 s, then the tail.
    await advance(sec(400));
    expect(t.checks).toEqual([0, 240, 300, 330, 390, 510]);
  });

  it("waits 4 minutes after HTTP 429", async () => {
    const t = setup();
    t.setStatuses(new HttpError(429, "x"));
    t.refresher.update(ON);
    await advance(BACKOFF_MS);
    expect(t.checks).toEqual([0, 240]);
    expect(t.warn).toHaveBeenCalledWith("statuses:ws/repo#7", "could not read the build statuses (HTTP 429)");
  });

  it("checks again after 1 minute when the first check has no data", async () => {
    const t = setup();
    t.setStatuses(new HttpError(500, "x"));
    t.refresher.update(ON);
    await advance(sec(60));
    expect(t.checks).toEqual([0, 60]);
    expect(t.refresher.views()).toBeNull();
  });

  it("uses the status and the timeline without statistics when the run cannot be read", async () => {
    const t = setup();
    t.runs.set(10, new HttpError(403, "x"));
    t.setStatuses([status(10, "INPROGRESS", S - sec(30))]);
    t.refresher.update(ON);
    await advance(sec(100));
    expect(t.checks).toEqual([0, 30, 90]);
    expect(t.refresher.views()?.[0]?.state).toBe("inprogress");
  });

  it("drops the state of a PR on navigation to another PR (B10)", async () => {
    const t = setup();
    t.refresher.update(ON);
    await advance(0);
    expect(t.refresher.views()).not.toBeNull();
    t.refresher.update({ ...ON, pr: { ...PR, id: 8 } });
    expect(t.refresher.views()).toBeNull();
    expect(t.refresher.urls().size).toBe(0);
    await advance(0);
    expect(t.checks).toEqual([0, 0]);
    t.refresher.update({ pr: null, overview: false, visible: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("updates the relative times at their next change while active, and at once on return (B12)", async () => {
    const t = setup();
    // The block's times show seconds: the next change is one second later.
    t.onTime.mockImplementation(() => Date.now() + 1000);
    t.refresher.update(ON);
    await advance(0);
    expect(t.onTime).toHaveBeenCalledTimes(1);
    await advance(3000);
    expect(t.onTime).toHaveBeenCalledTimes(4);
    t.refresher.update({ ...ON, visible: false });
    await advance(5000);
    expect(t.onTime).toHaveBeenCalledTimes(4);
    t.refresher.update(ON);
    expect(t.onTime).toHaveBeenCalledTimes(5);
    // Times in minutes: the next change is a minute later, not every second.
    t.onTime.mockImplementation(() => Date.now() + 60_000);
    await advance(1000);
    const calls = t.onTime.mock.calls.length;
    // Up to 59 s: no check is due yet (the cap of 1 minute after the check at 0 s).
    await advance(50_000);
    expect(t.onTime.mock.calls.length).toBe(calls);
  });

  it("gives no times before the first data and sets no time timer without a next change", async () => {
    const t = setup();
    t.setStatuses(new HttpError(500, "x"));
    t.refresher.update(ON);
    await advance(0);
    expect(t.onTime).not.toHaveBeenCalled();
    expect(t.refresher.checkedAt()).toBeNull();
  });

  it("keeps the start of the last check with data as the check time (B13)", async () => {
    const t = setup();
    t.refresher.update(ON);
    await advance(0);
    expect(t.refresher.checkedAt()).toBe(S);
    t.setStatuses(new HttpError(500, "x"));
    await advance(sec(60));
    expect(t.checks).toEqual([0, 60]);
    expect(t.refresher.checkedAt()).toBe(S);
    t.setStatuses([status(10)]);
    // The next mark after the failed check is min = 78 s.
    await advance(sec(18));
    expect(t.checks).toEqual([0, 60, 78]);
    expect(t.refresher.checkedAt()).toBe(S + sec(78));
    t.refresher.update({ ...ON, pr: { ...PR, id: 8 } });
    expect(t.refresher.checkedAt()).toBeNull();
  });

  it("keeps the status URLs of earlier checks", async () => {
    const t = setup();
    t.refresher.update(ON);
    await advance(0);
    t.runs.set(11, run(11));
    t.setStatuses([status(11)]);
    await advance(sec(60));
    expect([...t.refresher.urls()]).toEqual([url(10), url(11)]);
  });

  it("tells the block when a check starts and when the next one is planned (B13)", async () => {
    const t = setup();
    t.refresher.update(ON);
    await advance(0);
    expect(t.schedules).toEqual([
      { last: null, next: S, checking: false, failed: false },
      { last: null, next: null, checking: true, failed: false },
      { last: S, next: S + sec(60), checking: false, failed: false },
    ]);
    t.setStatuses(new HttpError(500, "x"));
    await advance(sec(60));
    expect(t.schedules.at(-1)).toEqual({ last: S + sec(60), next: S + sec(78), checking: false, failed: true });
  });

  it("checks now on demand, also inside the 10 s gap, and goes on from that check (B15)", async () => {
    const t = setup();
    t.refresher.update(ON);
    await advance(sec(3));
    expect(t.refresher.checkNow()).toBe(true);
    await advance(0);
    expect(t.checks).toEqual([0, 3]);
    expect(t.schedules.at(-1)).toMatchObject({ last: S + sec(3), next: S + sec(63) });
    await advance(sec(60));
    expect(t.checks).toEqual([0, 3, 63]);
  });

  it("does not check on demand while a check runs, while not active, or while it waits after HTTP 429 (BD20)", async () => {
    const t = setup();
    let release: () => void = () => undefined;
    t.api.prStatuses.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          t.checks.push(0);
          release = () => resolve([status(10)]);
        }),
    );
    t.refresher.update(ON);
    await advance(0);
    expect(t.refresher.checkNow()).toBe(false);
    release();
    await advance(0);
    t.refresher.update({ ...ON, visible: false });
    expect(t.refresher.checkNow()).toBe(false);
    t.refresher.update(ON);
    t.setStatuses(new HttpError(429, "x"));
    expect(t.refresher.checkNow()).toBe(true);
    await advance(0);
    expect(t.refresher.checkNow()).toBe(false);
    expect(t.checks).toEqual([0, 0]);
  });
});
