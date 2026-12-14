// Same-origin client for Bitbucket's /!api/2.0 (spec D6) and for one internal
// endpoint, the user preference of Bitbucket's setting "Whitespace changes"
// (spec D51). This is the only module that sends requests (invariant I3).
// Redirects are never followed, so a response cannot lead to another host (for
// example, Git LFS storage).
import { encodePath } from "../markdown/render";
import type { PrRef } from "./route";

export const API_BASE = "/!api/2.0";
/** Bitbucket's internal API; only the user preferences are read (spec D51). */
export const INTERNAL_API_BASE = "/!api/internal";
export const MAX_DIFFSTAT_PAGES = 20;
export const MAX_FILE_BYTES = 1024 * 1024;
/** The build statuses of a PR are read up to this number of pages of 100 (spec B2). */
export const MAX_STATUS_PAGES = 5;

/** A build status of the PR head (spec B2). The state is SUCCESSFUL, FAILED, INPROGRESS, STOPPED, or a new one. */
export type BuildStatus = { key: string; name: string; description: string; state: string; url: string; updatedOn: number };

/** A Bitbucket Pipelines run (spec B2, BD3). Times are ms since the epoch. */
export type RunInfo = {
  fullName: string;
  buildNumber: number;
  /** PENDING, IN_PROGRESS, or COMPLETED. */
  state: string;
  /** For a completed run: SUCCESSFUL, FAILED, ERROR, STOPPED, and others. */
  result: string | null;
  /** For a run in progress: RUNNING, PAUSED, HALTED, and others. */
  stage: string | null;
  createdOn: number;
  completedOn: number | null;
  selectorType: string | null;
  selectorPattern: string | null;
  /** The destination branch of a PR run; null for other runs. */
  destination: string | null;
};

export type RepoRev = { fullName: string; commit: string };
export type PrInfo = { source: RepoRev; destination: RepoRev };
export type FileStatus = "added" | "removed" | "modified" | "renamed";

export type DiffstatEntry = {
  status: FileStatus;
  oldPath?: string;
  newPath?: string;
  lfs: boolean;
};

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`HTTP ${status} for ${url}`);
    this.name = "HttpError";
  }
}

export class NetworkError extends Error {
  constructor(readonly url: string) {
    super(`Network error for ${url}`);
    this.name = "NetworkError";
  }
}

export class TooLargeError extends Error {
  constructor(readonly bytes: number) {
    super(`File is too large (${bytes} bytes)`);
    this.name = "TooLargeError";
  }
}

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

const defaultFetcher: Fetcher = (url, init) => fetch(url, init);

/** Converts a Bitbucket API URL (for example, a "next" link) to a same-origin path. */
export function toSameOrigin(url: string): string {
  if (url.startsWith(`${API_BASE}/`)) return url;
  const u = new URL(url, "https://bitbucket.org/");
  if (u.hostname === "api.bitbucket.org" && u.pathname.startsWith("/2.0/")) {
    return `/!api${u.pathname}${u.search}`;
  }
  if (u.hostname === "bitbucket.org" && u.pathname.startsWith(`${API_BASE}/`)) {
    return `${u.pathname}${u.search}`;
  }
  throw new Error(`Refusing to follow a link to another host: ${u.hostname}`);
}

type RawPr = {
  source?: { commit?: { hash?: string }; repository?: { full_name?: string } };
  destination?: { commit?: { hash?: string }; repository?: { full_name?: string } };
};

type RawStatus = { key?: string; name?: string; description?: string; state?: string; url?: string; updated_on?: string };
type RawStatuses = { values?: RawStatus[]; next?: string };
type RawRun = {
  build_number?: number;
  created_on?: string;
  completed_on?: string | null;
  state?: { name?: string; result?: { name?: string } | null; stage?: { name?: string } | null };
  target?: { type?: string; destination?: string; selector?: { type?: string; pattern?: string } };
};

/** A time from the API in ms since the epoch; null when it is missing or not a time. */
function time(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

type RawCommitFile = { path?: string; attributes?: string };
type RawDiffstat = { values?: Array<{ status?: string; old?: RawCommitFile | null; new?: RawCommitFile | null }>; next?: string };

function toEntry(raw: { status?: string; old?: RawCommitFile | null; new?: RawCommitFile | null }): DiffstatEntry {
  const oldPath = raw.old?.path;
  const newPath = raw.new?.path;
  let status: FileStatus;
  if (raw.status === "added" || raw.status === "removed" || raw.status === "modified" || raw.status === "renamed") {
    status = raw.status;
  } else if (!oldPath) {
    status = "added";
  } else if (!newPath) {
    status = "removed";
  } else {
    status = oldPath === newPath ? "modified" : "renamed";
  }
  const entry: DiffstatEntry = { status, lfs: raw.new?.attributes === "lfs" || raw.old?.attributes === "lfs" };
  if (oldPath) entry.oldPath = oldPath;
  if (newPath) entry.newPath = newPath;
  return entry;
}

export type Api = ReturnType<typeof createApi>;

export function createApi(fetcher: Fetcher = defaultFetcher) {
  async function request(url: string, signal: AbortSignal | undefined, accept: string, cache?: RequestCache): Promise<Response> {
    let response: Response;
    try {
      response = await fetcher(url, {
        credentials: "include",
        redirect: "error",
        headers: { Accept: accept },
        ...(cache ? { cache } : {}),
        ...(signal ? { signal } : {}),
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      throw new NetworkError(url);
    }
    if (!response.ok) throw new HttpError(response.status, url);
    return response;
  }

  async function getJson<T>(url: string, signal?: AbortSignal, cache?: RequestCache): Promise<T> {
    const response = await request(url, signal, "application/json", cache);
    return (await response.json()) as T;
  }

  /**
   * Data that changes while the page is open: the browser asks Bitbucket again
   * and does not take its cached copy. Bitbucket sends the PR and its build
   * statuses with `Cache-Control: max-age=900`, so the default cache mode gave
   * the same data for 15 minutes (spec D60; build-status-refresh B2, BD23).
   * Requests by commit hash keep the cache: their data does not change.
   */
  const fresh = <T>(url: string, signal?: AbortSignal) => getJson<T>(url, signal, "no-cache");

  const repoPath = (fullName: string) => `${API_BASE}/repositories/${encodePath(fullName)}`;

  return {
    async pullRequest(pr: PrRef, signal?: AbortSignal): Promise<PrInfo> {
      const url = `${repoPath(`${pr.workspace}/${pr.repo}`)}/pullrequests/${pr.id}`;
      const raw = await fresh<RawPr>(url, signal);
      const source = { fullName: raw.source?.repository?.full_name, commit: raw.source?.commit?.hash };
      const destination = { fullName: raw.destination?.repository?.full_name, commit: raw.destination?.commit?.hash };
      if (!source.fullName || !source.commit || !destination.fullName || !destination.commit) {
        throw new Error("Pull request data has no source or destination commit");
      }
      return {
        source: { fullName: source.fullName, commit: source.commit },
        destination: { fullName: destination.fullName, commit: destination.commit },
      };
    },

    /** Three-dot diffstat (source against the merge base), all pages up to the cap. */
    async diffstat(
      destination: RepoRev,
      source: RepoRev,
      signal?: AbortSignal,
    ): Promise<{ entries: DiffstatEntry[]; truncated: boolean }> {
      const spec = `${encodeURIComponent(source.commit)}..${encodeURIComponent(destination.commit)}`;
      let url: string | undefined = `${repoPath(destination.fullName)}/diffstat/${spec}?topic=true`;
      const entries: DiffstatEntry[] = [];
      for (let page = 0; url && page < MAX_DIFFSTAT_PAGES; page++) {
        const raw: RawDiffstat = await getJson<RawDiffstat>(url, signal);
        for (const value of raw.values ?? []) entries.push(toEntry(value));
        url = raw.next ? toSameOrigin(raw.next) : undefined;
      }
      return { entries, truncated: url !== undefined };
    },

    async mergeBase(destination: RepoRev, source: RepoRev, signal?: AbortSignal): Promise<string> {
      const spec = `${encodeURIComponent(source.commit)}..${encodeURIComponent(destination.commit)}`;
      const raw = await getJson<{ hash?: string }>(`${repoPath(destination.fullName)}/merge-base/${spec}`, signal);
      if (!raw.hash) throw new Error("Merge base response has no hash");
      return raw.hash;
    },

    /** The build statuses of the PR, all pages up to MAX_STATUS_PAGES (spec B2). Statuses without a key or URL are left out. */
    async prStatuses(pr: PrRef, signal?: AbortSignal): Promise<BuildStatus[]> {
      let url: string | undefined = `${repoPath(`${pr.workspace}/${pr.repo}`)}/pullrequests/${pr.id}/statuses?pagelen=100`;
      const statuses: BuildStatus[] = [];
      for (let page = 0; url && page < MAX_STATUS_PAGES; page++) {
        const raw: RawStatuses = await fresh<RawStatuses>(url, signal);
        for (const s of raw.values ?? []) {
          if (!s.key || !s.url) continue;
          statuses.push({
            key: s.key,
            name: s.name || s.key,
            description: s.description ?? "",
            state: s.state ?? "",
            url: s.url,
            updatedOn: time(s.updated_on) ?? 0,
          });
        }
        url = raw.next ? toSameOrigin(raw.next) : undefined;
      }
      return statuses;
    },

    /** A Bitbucket Pipelines run by its build number (spec B2). */
    async pipeline(fullName: string, buildNumber: number, signal?: AbortSignal): Promise<RunInfo> {
      const raw = await fresh<RawRun>(`${repoPath(fullName)}/pipelines/${buildNumber}`, signal);
      const createdOn = time(raw.created_on);
      if (createdOn === null || !raw.state?.name) throw new Error("Pipeline data has no start time or state");
      return {
        fullName,
        buildNumber: raw.build_number ?? buildNumber,
        state: raw.state.name,
        result: raw.state.result?.name ?? null,
        stage: raw.state.stage?.name ?? null,
        createdOn,
        completedOn: time(raw.completed_on),
        selectorType: raw.target?.selector?.type ?? null,
        selectorPattern: raw.target?.selector?.pattern ?? null,
        destination: raw.target?.type === "pipeline_pullrequest_target" ? (raw.target.destination ?? null) : null,
      };
    },

    /** The UUID of the signed-in user, for example "{…}" (spec D51). Signed out, Bitbucket answers HTTP 401. */
    async currentUserUuid(signal?: AbortSignal): Promise<string> {
      const raw = await getJson<{ uuid?: string }>(`${API_BASE}/user`, signal);
      if (!raw.uuid) throw new Error("User data has no UUID");
      return raw.uuid;
    },

    /** The JSON value of a user preference of Bitbucket (spec D51). Without a saved value, Bitbucket answers HTTP 404. */
    async userPreference(uuid: string, key: string, signal?: AbortSignal): Promise<unknown> {
      return getJson<unknown>(`${INTERNAL_API_BASE}/user/preferences/${encodeURIComponent(uuid)}/${encodeURIComponent(key)}/`, signal);
    },

    /** Raw file text at a commit (spec R3). Throws TooLargeError above MAX_FILE_BYTES. */
    async fileText(fullName: string, commit: string, path: string, signal?: AbortSignal): Promise<string> {
      const url = `${repoPath(fullName)}/src/${encodeURIComponent(commit)}/${encodePath(path)}`;
      const response = await request(url, signal, "text/plain, */*");
      const declared = Number(response.headers.get("Content-Length") ?? "0");
      if (declared > MAX_FILE_BYTES) throw new TooLargeError(declared);
      const text = await response.text();
      const bytes = new TextEncoder().encode(text).length;
      if (bytes > MAX_FILE_BYTES) throw new TooLargeError(bytes);
      return text;
    },
  };
}
