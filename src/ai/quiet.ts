// Says so when an agent has shown nothing for a while, so the chat never just sits on "Working...".

export const QUIET_MS = 30_000;

/** Runs `work`, calling `onQuiet` once if it has not called `heard` within `ms`. */
export async function watchQuiet<T>(
  ms: number,
  onQuiet: () => void,
  work: (heard: () => void) => Promise<T>
): Promise<T> {
  const timer = setTimeout(onQuiet, ms);
  const heard = () => clearTimeout(timer);
  try {
    return await work(heard);
  } finally {
    heard();
  }
}

export function quietMessage(agent: string, errors: string): string {
  const seconds = QUIET_MS / 1000;
  const reported = errors ? `\n\nIt reported:\n${errors.slice(-600)}` : "";
  return `No response from ${agent} after ${seconds} seconds. It may not be able to reach its model. You can keep waiting, press Stop, or press Terminal to run it interactively. If it needs environment variables (a gateway or proxy), set devtool.ai.env. The command is logged under Output > Dev Chat.${reported}`;
}
