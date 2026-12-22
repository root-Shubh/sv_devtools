import { promotionChain } from "./rules";

export interface ChainStep {
  from: string;
  to: string;
  /** Commits on `from` that `to` does not have yet, or null when unknown (branch missing, request failed). */
  ahead: number | null;
}

export interface ChainState {
  branches: string[];
  steps: ChainStep[];
  /** The first step that still has commits to promote: promote in order, one pull request per step. */
  next: ChainStep | null;
  inSync: boolean;
}

/** `ahead` maps "from>to" to the number of commits `from` is ahead of `to`. */
export function computePromotion(ahead: Record<string, number | null | undefined>): ChainState {
  const steps: ChainStep[] = [];
  const chain = promotionChain();
  for (let i = 0; i < chain.length - 1; i++) {
    const from = chain[i];
    const to = chain[i + 1];
    const raw = ahead[`${from}>${to}`];
    steps.push({ from, to, ahead: typeof raw === "number" && raw >= 0 ? Math.floor(raw) : null });
  }
  const next = steps.find((s) => s.ahead !== null && s.ahead > 0) ?? null;
  return {
    branches: [...chain],
    steps,
    next,
    inSync: steps.every((s) => s.ahead === 0)
  };
}
