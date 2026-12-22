// Breaks one terminal error down into its parts: what kind it is, the message, where it happened, the call
// chain, and likely causes. Pure and offline: it only reads patterns, nothing is sent anywhere.
import { classify, Finding, Severity } from "./detect";

export interface Frame {
  text: string;
  fn?: string;
  file?: string;
  line?: number;
  col?: number;
  /** "app" is the person's own code, "library" is a dependency or the runtime. */
  kind: "app" | "library";
}

export interface Location {
  file: string;
  line: number;
  col?: number;
}

export interface ContextLine {
  text: string;
  severity?: Severity;
  focus: boolean;
}

export interface Analysis {
  severity: Severity;
  title: string;
  /** For example "TypeScript compiler" or "Node.js". */
  category: string;
  code?: string;
  message: string;
  location?: Location;
  /** From where the program started to where it failed. */
  frames: Frame[];
  context: ContextLine[];
  causes: string[];
  steps: string[];
  /** One character per slice of the output: "." clean, "w" warning, "e" error. */
  ticks: string;
  /** Where this line sits in the output, from 0 (start) to 1 (end). */
  position: number;
}

interface Rule {
  match: RegExp;
  category: string;
  code?: (m: RegExpExecArray) => string | undefined;
  title?: (m: RegExpExecArray) => string;
  causes: string[] | ((m: RegExpExecArray) => string[]);
  steps: string[] | ((m: RegExpExecArray) => string[]);
}

const TS_HINTS: Record<string, { causes: string[]; steps: string[] }> = {
  TS2307: {
    causes: [
      "The package is not installed, or it ships without types",
      "The import path or its casing is wrong",
      "tsconfig paths or moduleResolution do not match how the project is built"
    ],
    steps: [
      "Install it, and its @types package if it has one",
      "Check the path and the letter case of the file name",
      "Compare paths and moduleResolution in tsconfig.json"
    ]
  },
  TS2304: {
    causes: [
      "A missing import or declaration",
      "A typo in the name",
      "A library or @types package is not listed in tsconfig"
    ],
    steps: ["Import or declare the name", "Check the spelling", "Check lib and types in tsconfig.json"]
  },
  TS2339: {
    causes: [
      "The property is missing from the type",
      "The value has a wider type than you expect",
      "A typo in the property name"
    ],
    steps: [
      "Hover the value to see its type",
      "Narrow the type before using the property",
      "Add the property to the type or interface"
    ]
  },
  TS2345: {
    causes: [
      "The argument's type is not what the function declares",
      "A value that may be undefined is passed where it must exist"
    ],
    steps: ["Compare the argument type with the parameter type", "Convert or narrow the value before the call"]
  },
  TS7006: {
    causes: ["A parameter has no type and the compiler cannot infer one", "noImplicitAny is on"],
    steps: ["Give the parameter a type", "Type the callback or the function it is passed to"]
  }
};
TS_HINTS.TS2552 = TS_HINTS.TS2304;
TS_HINTS.TS2322 = TS_HINTS.TS2345;
TS_HINTS.TS7031 = TS_HINTS.TS7006;

const RULES: Rule[] = [
  {
    match: /\berror (TS\d{4})\b/i,
    category: "TypeScript compiler",
    code: (m) => m[1].toUpperCase(),
    causes: (m) =>
      TS_HINTS[m[1].toUpperCase()]?.causes ?? [
        "The code does not satisfy the type checker",
        "A type changed in a dependency or in another file"
      ],
    steps: (m) =>
      TS_HINTS[m[1].toUpperCase()]?.steps ?? [
        "Open the location and read the full message",
        "Run tsc --noEmit to list every error at once"
      ]
  },
  {
    match: /\berror\[(E\d{4})\]/,
    category: "Rust compiler",
    code: (m) => m[1],
    causes: ["The code breaks a Rust rule such as ownership, borrowing or a missing name"],
    steps: [
      "Read the note under the error: the compiler often shows the fix",
      "Run rustc --explain with the error code"
    ]
  },
  {
    match: /\berror (CS\d{4})\b/,
    category: "C# compiler",
    code: (m) => m[1],
    causes: ["The code does not compile", "A reference or using directive is missing"],
    steps: ["Open the location", "Search the code on learn.microsoft.com to read its explanation"]
  },
  {
    match: /Cannot find module '([^']+)'|MODULE_NOT_FOUND/,
    category: "Node.js",
    code: () => "MODULE_NOT_FOUND",
    title: (m) => (m[1] ? `Cannot find module '${m[1]}'` : "Cannot find a module"),
    causes: (m) =>
      m[1]?.startsWith(".") || m[1]?.startsWith("/")
        ? [
            "The file is not where the path says",
            "The project has not been built, so the output file is missing",
            "A wrong file extension or letter case"
          ]
        : [
            "The package is not installed",
            "node_modules is out of date after a branch change",
            "The package is a dev dependency and was skipped"
          ],
    steps: (m) =>
      m[1]?.startsWith(".") || m[1]?.startsWith("/")
        ? ["Check the path from the importing file", "Run the build, then run it again"]
        : ["Run npm install (or your package manager)", `Check that '${m[1] ?? "the package"}' is in package.json`]
  },
  {
    match: /\bEADDRINUSE\b/,
    category: "Node.js",
    code: () => "EADDRINUSE",
    title: (m) => `Port ${/:(\d{2,5})\b/.exec(m.input)?.[1] ?? ""} is already in use`.replace("Port  ", "A port "),
    causes: ["Another copy of the program is still running", "A different program uses the same port"],
    steps: (m) => {
      const port = /:(\d{2,5})\b/.exec(m.input)?.[1] ?? "PORT";
      return [
        `Find the process: lsof -i :${port} (macOS, Linux) or netstat -ano | findstr :${port} (Windows)`,
        "Stop it, or start this program on another port"
      ];
    }
  },
  {
    match: /\bENOENT\b|No such file or directory/i,
    category: "File system",
    code: (m) => (/ENOENT/.test(m.input) ? "ENOENT" : undefined),
    title: () => "A file or folder was not found",
    causes: [
      "The path is wrong or relative to a different folder",
      "The file has not been created or built yet",
      "A letter case difference on Linux or macOS"
    ],
    steps: ["Check the path in the message", "Check the folder the command ran in", "Create or build the file first"]
  },
  {
    match: /\b(EACCES|EPERM)\b|Permission denied/i,
    category: "Permissions",
    code: (m) => /EACCES|EPERM/.exec(m.input)?.[0],
    title: () => "Permission denied",
    causes: [
      "The file or folder belongs to another user",
      "A program is locking the file",
      "The script is not marked executable"
    ],
    steps: [
      "Check the owner and mode of the path",
      "Close the program that uses it",
      "For a script on macOS or Linux: chmod +x"
    ]
  },
  {
    match: /\bECONNREFUSED\b|Connection refused/i,
    category: "Network",
    code: () => "ECONNREFUSED",
    title: () => "Nothing is listening at that address",
    causes: ["The server or database is not running", "The host or port is wrong", "A container or tunnel is not up"],
    steps: ["Start the service, then try again", "Check the host and port in your configuration"]
  },
  {
    match: /\b(ENOTFOUND|EAI_AGAIN)\b|getaddrinfo|Could not resolve host/i,
    category: "Network",
    code: (m) => /ENOTFOUND|EAI_AGAIN/.exec(m.input)?.[0],
    title: () => "The host name could not be resolved",
    causes: ["A typo in the host name", "No internet connection, or a VPN or proxy is in the way"],
    steps: ["Check the host name", "Check your connection, VPN and proxy settings"]
  },
  {
    match: /\bETIMEDOUT\b|timed out|ESOCKETTIMEDOUT/i,
    category: "Network",
    code: () => "ETIMEDOUT",
    title: () => "The connection timed out",
    causes: ["A firewall or VPN blocks the address", "The server is slow or down"],
    steps: ["Try the address in a browser or with curl", "Check VPN, proxy and firewall settings"]
  },
  {
    match: /\bERESOLVE\b/,
    category: "npm",
    code: () => "ERESOLVE",
    title: () => "npm cannot resolve the dependency tree",
    causes: ["Two packages need versions of a dependency that cannot both be installed"],
    steps: [
      "Read which packages conflict in the full output",
      "Upgrade one of them, or retry with --legacy-peer-deps as a last resort"
    ]
  },
  {
    match: /\b(?:npm|yarn|pnpm) (?:ERR!|error)|\bELIFECYCLE\b/i,
    category: "Package manager",
    code: (m) => /ELIFECYCLE/.exec(m.input)?.[0],
    causes: ["A script in package.json exited with an error", "The real error is printed above this line"],
    steps: [
      "Scroll up to the first error: this line only reports that the script failed",
      "Run the script's command on its own"
    ]
  },
  {
    match: /ModuleNotFoundError: No module named '([^']+)'|ImportError: No module named/,
    category: "Python",
    code: () => "ModuleNotFoundError",
    title: (m) => (m[1] ? `No Python module named '${m[1]}'` : "A Python module is missing"),
    causes: ["The package is not installed in the Python this command uses", "The wrong virtual environment is active"],
    steps: (m) => [
      `Install it with the same Python: python -m pip install ${(m[1] ?? "package").split(".")[0]}`,
      "Check which environment is active"
    ]
  },
  {
    match: /\b(?:IndentationError|SyntaxError: (?:invalid syntax|unexpected EOF|unterminated))/,
    category: "Python",
    code: (m) => m[0].split(":")[0],
    causes: [
      "Mixed tabs and spaces, or a wrong indent",
      "A missing colon, bracket or quote on this line or the one before"
    ],
    steps: ["Look at the line above the marked one", "Make the editor show whitespace"]
  },
  {
    match: /\b(TypeError|ReferenceError|RangeError|SyntaxError|URIError): (.*)/,
    category: "JavaScript",
    code: (m) => m[1],
    causes: (m) => {
      const text = m[2];
      if (/Cannot read propert|undefined|null/.test(text)) {
        return [
          "A value is undefined or null where an object was expected",
          "Data has not loaded yet or has another shape",
          "A function returned nothing"
        ];
      }
      if (/is not a function/.test(text))
        return [
          "The name holds something other than a function",
          "A wrong import: default versus named",
          "A method that does not exist on this type"
        ];
      if (/is not defined/.test(text))
        return [
          "A missing import or declaration",
          "A typo in the name",
          "A browser-only name used in Node, or the reverse"
        ];
      return ["The code did something the language does not allow at runtime"];
    },
    steps: (m) =>
      /Cannot read propert|undefined|null/.test(m[2])
        ? [
            "Log the value just before the failing line",
            "Guard it or use optional chaining",
            "Find where the value is created"
          ]
        : ["Open the location and read the line", "Log the values used on that line"]
  },
  {
    match: /(?:^|\s)([\w.]+(?:Error|Exception))(?::| in thread|$)|Exception in thread/,
    category: "Runtime exception",
    code: (m) => m[1],
    causes: ["The program hit a case it does not handle", "Input or configuration is not what the code expects"],
    steps: ["Open the first line of your own code in the call chain", "Reproduce it with a smaller input"]
  },
  {
    match: /command not found|is not recognized as an internal or external command/i,
    category: "Shell",
    code: () => "command not found",
    title: (m) => {
      const name = /(\S+): command not found/.exec(m.input)?.[1] ?? /'([^']+)' is not recognized/.exec(m.input)?.[1];
      return name
        ? `The command '${name}' is not installed or not on the PATH`
        : "A command is not installed or not on the PATH";
    },
    causes: ["The program is not installed", "It is installed, but its folder is not on the PATH of this terminal"],
    steps: ["Install it", "Open a new terminal after installing so the PATH refreshes", "Run it with its full path"]
  },
  {
    match: /^\s*(?:fatal|error): .*(?:git|merge|push|pull|rebase|CONFLICT|refs)|^CONFLICT|^fatal: /i,
    category: "Git",
    causes: [
      "The branch is behind or has diverged",
      "A merge conflict is unresolved",
      "The repository or credentials are not set up"
    ],
    steps: [
      "Run git status to see where you are",
      "Resolve the conflicts, then continue",
      "Fetch and rebase before pushing"
    ]
  },
  {
    match: /\bDeprecat(?:ed|ion)|\w+Warning\b/i,
    category: "Warning",
    causes: ["A package or API you use is marked for removal", "A configuration option has been renamed"],
    steps: [
      "Find the caller (for Node: node --trace-deprecation)",
      "Upgrade or replace what is deprecated before it is removed"
    ]
  }
];

const GENERIC = {
  causes: [
    "The first error in the output is usually the cause; later ones often follow from it",
    "The command ran in the wrong folder or with the wrong input"
  ],
  steps: [
    "Open the location, if one is shown",
    "Read the lines around the error",
    "Fix the first error, then run again"
  ]
};

const LIBRARY =
  /node_modules|site-packages|dist-packages|^node:|\binternal\/|<frozen|^(?:java|javax|jdk|sun)\.|^(?:System|Microsoft)\.|\/usr\/lib\/|\/lib\/python|\\Python\d+\\Lib\\/;
const NODE_FRAME = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/;
const PY_FRAME = /^\s*File "(.+?)", line (\d+)(?:, in (.+))?$/;
const JAVA_FRAME = /^\s*at ([\w$.<>]+)\(([\w$]+\.[\w]+):(\d+)\)$/;
const DOTNET_FRAME = /^\s*at (.+?) in (.+?):line (\d+)$/;

function frameOf(line: string): Frame | undefined {
  let m = PY_FRAME.exec(line);
  if (m)
    return {
      text: line.trim(),
      fn: m[3],
      file: m[1],
      line: Number(m[2]),
      kind: LIBRARY.test(m[1]) ? "library" : "app"
    };
  m = NODE_FRAME.exec(line);
  if (m)
    return {
      text: line.trim(),
      fn: m[1],
      file: m[2],
      line: Number(m[3]),
      col: Number(m[4]),
      kind: LIBRARY.test(m[2]) ? "library" : "app"
    };
  m = JAVA_FRAME.exec(line);
  if (m)
    return {
      text: line.trim(),
      fn: m[1],
      file: m[2],
      line: Number(m[3]),
      kind: LIBRARY.test(m[1]) ? "library" : "app"
    };
  m = DOTNET_FRAME.exec(line);
  if (m)
    return {
      text: line.trim(),
      fn: m[1],
      file: m[2],
      line: Number(m[3]),
      kind: LIBRARY.test(m[1]) ? "library" : "app"
    };
  return undefined;
}

// Frames read from where the program started to where it failed, which is how Python prints them.
// Node and Java print the newest call first, below the message.
function gatherFrames(lines: string[], at: number): Frame[] {
  const before: Frame[] = [];
  for (let i = at - 1; i >= Math.max(0, at - 80); i--) {
    const f = PY_FRAME.test(lines[i]) ? frameOf(lines[i]) : undefined;
    if (f) before.unshift(f);
    else if (/^Traceback/.test(lines[i]) || !/^\s+\S/.test(lines[i])) break;
  }
  if (before.length) return before.slice(-30);
  const after: Frame[] = [];
  for (let i = at + 1; i < Math.min(lines.length, at + 80); i++) {
    const f = frameOf(lines[i]);
    if (f) after.push(f);
    else if (!lines[i].trim()) break;
    // Node can print more of the message before the frames ("Require stack:"), so lines are skipped until the
    // first frame. After that, the stack ends at the first line that is not indented.
    else if (after.length && !/^\s+\S/.test(lines[i])) break;
  }
  return after.slice(0, 30).reverse();
}

const looksLikeFile = (file: string) => /\.[A-Za-z][A-Za-z0-9]{0,5}$/.test(file) || /[\\/]/.test(file);
const LOC_PAREN = /^(?:\[[^\]]*\]\s*)?(.+?)\((\d+),(\d+)\):\s*/;
const LOC_COLON = /^(?:\[[^\]]*\]\s*)?((?:[A-Za-z]:)?[^\s:()'"]+?):(\d+)(?::(\d+))?(?:[:\s-]+)(?=\S)/;

function splitLocation(text: string): { location?: Location; rest: string } {
  const paren = LOC_PAREN.exec(text);
  if (paren && looksLikeFile(paren[1])) {
    return {
      location: { file: paren[1], line: Number(paren[2]), col: Number(paren[3]) },
      rest: text.slice(paren[0].length)
    };
  }
  const colon = LOC_COLON.exec(text);
  if (colon && looksLikeFile(colon[1])) {
    return {
      location: { file: colon[1], line: Number(colon[2]), col: colon[3] ? Number(colon[3]) : undefined },
      rest: text.slice(colon[0].length)
    };
  }
  return { rest: text };
}

// Rust prints the place on the next line: "  --> src/main.rs:2:5". ESLint prints the file above its rows.
function nearbyLocation(lines: string[], at: number): Location | undefined {
  const arrow = /^\s*--> (.+?):(\d+):(\d+)/.exec(lines[at + 1] ?? "");
  if (arrow) return { file: arrow[1], line: Number(arrow[2]), col: Number(arrow[3]) };
  const row = /^\s*(\d+):(\d+)\s+(?:error|warning)\s/.exec(lines[at] ?? "");
  if (row) {
    for (let i = at - 1; i >= Math.max(0, at - 200); i--) {
      if (lines[i] && !/^\s/.test(lines[i]) && looksLikeFile(lines[i].trim())) {
        return { file: lines[i].trim(), line: Number(row[1]), col: Number(row[2]) };
      }
    }
  }
  return undefined;
}

const PREFIX = /^(?:(?:fatal error|error|warning|fatal)(?:\[[A-Z]\d+\]|\s+[A-Z]{1,3}\d{3,5})?:?\s*)/i;

function shorten(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function ticksOf(lines: string[]): string {
  const bins = Math.max(1, Math.min(80, lines.length));
  const ticks = new Array<string>(bins).fill(".");
  lines.forEach((line, i) => {
    const bin = Math.min(bins - 1, Math.floor((i / Math.max(1, lines.length)) * bins));
    const severity = line.trim() ? classify(line.trim()) : undefined;
    if (severity === "error") ticks[bin] = "e";
    else if (severity === "warning" && ticks[bin] !== "e") ticks[bin] = "w";
  });
  return ticks.join("");
}

/** Analyses one finding in the output of a command. */
export function analyse(output: string, finding: Finding): Analysis {
  const lines = output.split("\n");
  let at =
    lines[finding.lineNo]?.trim().slice(0, 500) === finding.line
      ? finding.lineNo
      : lines.findIndex((l) => l.trim().slice(0, 500) === finding.line);
  if (at < 0) at = 0;
  // "Traceback (most recent call last):" opens the block. The exception is the first unindented line after it.
  if (/^Traceback \(most recent call last\)/.test(lines[at] ?? "")) {
    let end = at + 1;
    while (end < lines.length && (/^\s/.test(lines[end]) || !lines[end].trim())) end++;
    if (end < lines.length) at = end;
  }
  const line = (lines[at] ?? finding.line).trim().slice(0, 500);
  const { location: inline, rest } = splitLocation(line);
  const rule = RULES.find((r) => r.match.test(line));
  const match = rule
    ? (new RegExp(rule.match.source, rule.match.flags.replace("g", "")).exec(line) as RegExpExecArray)
    : undefined;
  const message = shorten(rest.replace(PREFIX, "").trim() || line, 300);
  const frames = gatherFrames(lines, at);
  const lastOwn = [...frames].reverse().find((f) => f.kind === "app" && f.file && f.line !== undefined);
  const location =
    inline ??
    nearbyLocation(lines, at) ??
    (lastOwn ? { file: lastOwn.file as string, line: lastOwn.line as number, col: lastOwn.col } : undefined);
  const from = Math.max(0, at - 5);
  const to = Math.min(lines.length, at + 9);
  const context: ContextLine[] = lines.slice(from, to).map((text, i) => ({
    text: shorten(text.replace(/\s+$/, ""), 200),
    severity: text.trim() ? classify(text.trim()) : undefined,
    focus: from + i === at
  }));
  const pick = <T>(value: T[] | ((m: RegExpExecArray) => T[]) | undefined, fallback: T[]): T[] =>
    typeof value === "function" ? (match ? value(match) : fallback) : (value ?? fallback);
  return {
    severity: finding.severity,
    title: shorten(rule?.title && match ? rule.title(match) : message, 140),
    category: rule?.category ?? "Terminal output",
    code: rule?.code && match ? rule.code(match) : undefined,
    message,
    location,
    frames,
    context,
    causes: pick(rule?.causes, GENERIC.causes),
    steps: pick(rule?.steps, GENERIC.steps),
    ticks: ticksOf(lines),
    position: lines.length > 1 ? at / (lines.length - 1) : 0
  };
}
