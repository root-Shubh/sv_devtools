// Says so when an agent has shown nothing for a while, so the chat never just sits on "Working...".

/** Runs `work`, calling `onQuiet` once if it has not called `heard` within `ms`. */
export async function watchQuiet<T>(
  ms: number,
  onQuiet: () => void,
  work: (heard: () => void) => Promise<T>
): Promise<T> {
  const timer = ms > 0 ? setTimeout(onQuiet, ms) : undefined; // 0 turns the notice off
  const heard = () => clearTimeout(timer);
  try {
    return await work(heard);
  } finally {
    heard();
  }
}

export function quietMessage(agent: string, errors: string, seconds: number): string {
  const reported = errors ? `\n\nIt reported:\n${errors.slice(-600)}` : "";
  return `No response from ${agent} after ${seconds} seconds. It may not be able to reach its model. You can keep waiting, press Stop, or press Terminal to run it interactively. If it needs environment variables (a gateway or proxy), set devtool.ai.env. The command is logged under Output > Dev Chat.${reported}`;
}
