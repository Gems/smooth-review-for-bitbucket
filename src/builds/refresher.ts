// Checks the build statuses of the PR on the schedule of the build-status-refresh
// spec (B2–B6, B9, B10): only while the block is active, at the due times of the
// builds that are not final, and every 4 minutes when all are final.
import { HttpError, type Api, type BuildStatus, type RunInfo } from "../bitbucket/api";
import { parsePipelineUrl, prKey, type PrRef } from "../bitbucket/route";
import { dueTime, MINUTE_MS, SECOND_MS } from "./schedule";
import { addSample, hasBuild, statsKey, summarize, type BuildStats, type StatsStore } from "./stats";

/** The shortest time between two checks (B4, B6). */
export const MIN_GAP_MS = 10 * SECOND_MS;
/** The time between two checks when all builds are final or the PR has no build (B5). */
export const IDLE_MS = 4 * MINUTE_MS;
/** The time to the next check after a check without data. */
export const RETRY_MS = MINUTE_MS;
/** The shortest time to the next check after HTTP 429. */
export const BACKOFF_MS = 4 * MINUTE_MS;

export type DisplayState = "successful" | "failed" | "inprogress" | "paused" | "stopped" | "unknown";
export type BuildView = {
  name: string;
  description: string;
  url: string;
  state: DisplayState;
  /**
   * The state of the commit status alone, as Bitbucket's card shows it. It
   * differs from `state` while the run has ended and the status is not updated
   * yet, so the block learns Bitbucket's icons only by this state (BD24).
   */
  statusState: DisplayState;
  updatedOn: number;
  /** Final (B5): the schedule does not track a change of this build, so the block shows no check time for it (B13). */
  final: boolean;
};

/** A build status with its Pipelines run, when it has one and the run could be read. */
export type Build = { status: BuildStatus; run: RunInfo | null };

const FINAL_STATUSES = new Set(["SUCCESSFUL", "FAILED", "STOPPED"]);
/** Stages of a run that waits on a manual step (BD10). */
const WAITING_STAGES = new Set(["PAUSED", "HALTED"]);

const waits = (run: RunInfo) => run.state === "IN_PROGRESS" && run.stage !== null && WAITING_STAGES.has(run.stage);

/** B5: a completed or waiting run, or a final status of a build without a run. */
export function isFinal(build: Build): boolean {
  if (build.run) return build.run.state === "COMPLETED" || waits(build.run);
  return FINAL_STATUSES.has(build.status.state);
}

export function displayState(build: Build): DisplayState {
  const run = build.run;
  if (run?.state === "COMPLETED") return run.result === "SUCCESSFUL" ? "successful" : run.result === "STOPPED" ? "stopped" : "failed";
  if (run && waits(run)) return "paused";
  if (run?.state === "IN_PROGRESS" || run?.state === "PENDING") return "inprogress";
  return statusDisplayState(build.status);
}

/** The state of a commit status without its run: the state that Bitbucket's card shows (BD24). */
export function statusDisplayState(status: BuildStatus): DisplayState {
  switch (status.state) {
    case "SUCCESSFUL":
      return "successful";
    case "FAILED":
      return "failed";
    case "INPROGRESS":
      return "inprogress";
    case "STOPPED":
      return "stopped";
    default:
      return "unknown";
  }
}

/** The state of the checks for the check ring and its tooltip (B13–B15). Times are ms since the epoch. */
export type CheckSchedule = {
  /** The start of the last check that ran, also when it failed; null before the first check. */
  last: number | null;
  /** The planned start of the next check; null while no check is planned. */
  next: number | null;
  checking: boolean;
  /** The last check failed. */
  failed: boolean;
};

export type RefresherEnv = {
  api: Pick<Api, "prStatuses" | "pipeline">;
  stats: StatsStore;
  now: () => number;
  /** After a check with data, and when the PR changes. */
  onChange: () => void;
  /** Updates the relative times of the block and gives the time of their next change, or null (B12). */
  onTime: () => number | null;
  /** When a check starts or ends and when the next check is planned (B13). */
  onSchedule?: (schedule: CheckSchedule) => void;
  warn: (key: string, message: string) => void;
};

export type RefresherInput = {
  pr: PrRef | null;
  /** The Overview tab of the PR shows, with Bitbucket's cards list (B3). */
  overview: boolean;
  /** The browser tab is visible (B3). */
  visible: boolean;
};

const describe = (err: unknown) => (err instanceof HttpError ? `HTTP ${err.status}` : err instanceof Error ? err.name : "error");

export function createRefresher(env: RefresherEnv) {
  let pr: PrRef | null = null;
  let active = false;
  let builds: Build[] | null = null;
  let lastCheck: number | null = null;
  // The start of the last check with data (B13).
  let checkedAt: number | null = null;
  let notBefore = 0;
  // The planned start of the next check, while its timer is set; whether the last check failed (B13, B14).
  let due: number | null = null;
  let failed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The timer of the relative times (B12, BD16).
  let ticker: ReturnType<typeof setTimeout> | undefined;
  let checking: AbortController | null = null;
  // Status URLs of this PR, also from earlier checks: they find Bitbucket's card (BD13).
  const urls = new Set<string>();
  // Completed runs, read once per page (B2).
  const completedRuns = new Map<string, RunInfo>();
  let stats: BuildStats | null = null;

  function notify(): void {
    env.onSchedule?.({ last: lastCheck, next: due, checking: checking !== null, failed });
  }

  function stopTimers(): void {
    clearTimeout(timer);
    timer = undefined;
    due = null;
    clearTimeout(ticker);
    ticker = undefined;
  }

  /** Updates the relative times now and sets one timer to their next change, while active (B12). */
  function tickTimes(): void {
    clearTimeout(ticker);
    ticker = undefined;
    if (!active || !builds) return;
    const next = env.onTime();
    if (next !== null) ticker = setTimeout(tickTimes, Math.max(0, next - env.now()));
  }

  function reset(next: PrRef | null): void {
    checking?.abort();
    checking = null;
    stopTimers();
    pr = next;
    active = false;
    builds = null;
    lastCheck = null;
    checkedAt = null;
    notBefore = 0;
    failed = false;
    urls.clear();
    completedRuns.clear();
    env.onChange();
  }

  function summaryOf(build: Build) {
    return build.run && stats ? summarize(stats[statsKey(build.run)]) : null;
  }

  /** The due time of the next check after the check at `last` (B5, B6). */
  function nextDue(last: number): number {
    if (builds === null) return last + RETRY_MS;
    const open = builds.filter((b) => !isFinal(b));
    if (open.length === 0) return last + IDLE_MS;
    return Math.min(...open.map((b) => dueTime(b.run?.createdOn ?? b.status.updatedOn, summaryOf(b), last)));
  }

  function schedule(): void {
    clearTimeout(timer);
    timer = undefined;
    due = null;
    if (!active || checking || !pr) return;
    const now = env.now();
    due = lastCheck === null ? now : Math.max(nextDue(lastCheck), lastCheck + MIN_GAP_MS, notBefore);
    timer = setTimeout(
      () => {
        timer = undefined;
        void check();
      },
      Math.max(0, due - now),
    );
    notify();
  }

  async function withRun(status: BuildStatus, signal: AbortSignal): Promise<Build> {
    const ref = parsePipelineUrl(status.url);
    if (!ref) return { status, run: null };
    const id = `${ref.fullName}#${ref.buildNumber}`;
    const known = completedRuns.get(id);
    if (known) return { status, run: known };
    try {
      const run = await env.api.pipeline(ref.fullName, ref.buildNumber, signal);
      if (run.state === "COMPLETED") completedRuns.set(id, run);
      return { status, run };
    } catch (err) {
      if (signal.aborted) throw err;
      env.warn(`run:${id}`, `could not read pipeline run ${ref.buildNumber} (${describe(err)})`);
      return { status, run: null };
    }
  }

  /** Each successful run that is not in the statistics of its key becomes a sample (B9). */
  async function record(list: Build[]): Promise<void> {
    for (const { run } of list) {
      if (!run || run.state !== "COMPLETED" || run.result !== "SUCCESSFUL" || run.completedOn === null) continue;
      const key = statsKey(run);
      if (hasBuild(stats?.[key], run.buildNumber)) continue;
      const seconds = Math.round((run.completedOn - run.createdOn) / 100) / 10;
      if (seconds < 0) continue;
      const sample = { build: run.buildNumber, seconds, at: run.completedOn };
      const now = env.now();
      const entry = await env.stats.save(key, sample, now);
      // Without storage, the sample still counts on this page.
      stats = { ...stats, [key]: entry ?? addSample(stats?.[key], sample, now) };
    }
  }

  async function check(): Promise<void> {
    const ref = pr;
    if (!ref) return;
    const controller = new AbortController();
    checking = controller;
    clearTimeout(timer);
    timer = undefined;
    due = null;
    const started = env.now();
    notify();
    try {
      stats ??= await env.stats.load();
      const statuses = await env.api.prStatuses(ref, controller.signal);
      const next = await Promise.all(statuses.map((status) => withRun(status, controller.signal)));
      if (controller.signal.aborted) return;
      builds = next;
      checkedAt = started;
      failed = false;
      for (const status of statuses) urls.add(status.url);
      await record(next);
      if (controller.signal.aborted) return;
      env.onChange();
      tickTimes();
    } catch (err) {
      if (controller.signal.aborted) return;
      failed = true;
      if (err instanceof HttpError && err.status === 429) notBefore = started + BACKOFF_MS;
      env.warn(`statuses:${prKey(ref)}`, `could not read the build statuses (${describe(err)})`);
    } finally {
      if (checking === controller) {
        checking = null;
        lastCheck = started;
        schedule();
      }
    }
  }

  return {
    /** Called on each tick and on visibilitychange. */
    update(input: RefresherInput): void {
      if ((input.pr ? prKey(input.pr) : null) !== (pr ? prKey(pr) : null)) reset(input.pr);
      const next = input.pr !== null && input.overview && input.visible;
      if (next === active) return;
      active = next;
      if (!active) {
        stopTimers();
        return;
      }
      tickTimes();
      schedule();
    },

    /** The builds of the last check with data; null before it. */
    views(): BuildView[] | null {
      return (
        builds?.map((b) => ({
          name: b.status.name,
          description: b.status.description,
          url: b.status.url,
          state: displayState(b),
          statusState: statusDisplayState(b.status),
          updatedOn: b.status.updatedOn,
          final: isFinal(b),
        })) ?? null
      );
    },

    /** The start of the last check with data; null before it (BD17). */
    checkedAt(): number | null {
      return checkedAt;
    },

    /**
     * A check at once, also inside the 10 s gap (B15, BD20). False, and no
     * check, while the block is not active, while a check runs, and while the
     * schedule waits after HTTP 429.
     */
    checkNow(): boolean {
      if (!active || !pr || checking || env.now() < notBefore) return false;
      void check();
      return true;
    },

    /** All status URLs of this PR seen on this page. */
    urls(): ReadonlySet<string> {
      return urls;
    },

    get active(): boolean {
      return active;
    },

    stop(): void {
      reset(null);
    },
  };
}
