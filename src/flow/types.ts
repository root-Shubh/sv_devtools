import type { ChainState } from "./promotion";
import type { Provider, ProviderSetting } from "./provider";

export type CheckState = "success" | "failure" | "pending" | "neutral";

export interface TicketInfo {
  key: string;
  summary: string;
  status: string;
  statusCategory: "new" | "indeterminate" | "done" | "unknown";
  assignee: string | null;
  url: string;
}

export interface Transition {
  id: string;
  name: string;
  to: string;
}

export interface CheckInfo {
  name: string;
  state: CheckState;
}

export type PrState = "open" | "draft" | "merged" | "closed";
export type ReviewState = "approved" | "changes_requested" | "none";

export interface PrInfo {
  number: number;
  title: string;
  url: string;
  state: PrState;
  sha: string;
  /** GitHub's mergeable_state, lower case: clean, blocked, behind, dirty, unstable, draft, unknown... */
  mergeable: string;
  review: ReviewState;
  checks: CheckInfo[];
  checksOverall: CheckState | "none";
}

export interface RunInfo {
  name: string;
  conclusion: CheckState;
  url: string;
}

export interface FlowViewModel {
  /** The server being used, and whether the person chose it or it was read from origin. */
  provider: Provider;
  providerSetting: ProviderSetting;
  repo: { owner: string; name: string } | null;
  branch: string;
  protectedBranch: boolean;
  key: string | null;
  ticket: TicketInfo | null;
  pr: PrInfo | null;
  /** Commits ahead of and behind origin/develop, from local refs. */
  aheadBehind: { ahead: number; behind: number } | null;
  lastRun: RunInfo | null;
  chain: ChainState | null;
  /** Things the user can fix: missing tokens or settings. Shown as notes, never as errors. */
  notes: string[];
  errors: string[];
  updatedLabel: string;
}
