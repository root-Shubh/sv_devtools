// Finds error and warning lines in raw terminal output. Pure, so it can be tested without VS Code.
export type Severity = "error" | "warning";

export interface Finding {
  severity: Severity;
  line: string;
}

// OSC (including shell integration 633/133), CSI and two-byte escape sequences.
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-_]/g;

export function cleanOutput(raw: string): string {
  return (
    raw
      .replace(ANSI, "")
      .replace(/\r\n/g, "\n")
      // A bare carriage return redraws the line (progress bars): keep the last version.
      .replace(/[^\n]*\r(?!\n)/g, "")
      // eslint-disable-next-line no-control-regex
      .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "")
  );
}

const CLEAN = /\b(0|no)\s+(errors?|warnings?|failures?|failed)\b/gi;
const ERROR =
  /\b(error|errors|fatal|panic|exception|traceback|failed|failure|segmentation fault)\b|\bERR!|\w+(Error|Exception)\b|command not found|permission denied|\bTS\d{4}\b/i;
const WARNING = /\b(warn|warning|warnings|deprecated|deprecation)\b|\w+Warning\b/i;

export function classify(line: string): Severity | undefined {
  const text = line.replace(CLEAN, "");
  if (ERROR.test(text)) return "error";
  return WARNING.test(text) ? "warning" : undefined;
}

export function findIssues(output: string, limit = 50): Finding[] {
  const found: Finding[] = [];
  const seen = new Set<string>();
  for (const raw of output.split("\n")) {
    const line = raw.trim().slice(0, 500);
    const severity = line ? classify(line) : undefined;
    if (severity && !seen.has(line)) {
      seen.add(line);
      found.push({ severity, line });
    }
  }
  return found.slice(-limit);
}
