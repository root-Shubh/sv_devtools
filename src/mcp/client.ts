// How each CLI is told about the shared tools and any extra MCP servers from Settings.
import type { CliId, Mode } from "../ai/agents";
import { TOOLS } from "./tools";

export function mcpConfigJson(cli: CliId, url: string, token: string, extra: Record<string, object>): string {
  const devtool = {
    type: "http",
    url,
    headers: { Authorization: `Bearer ${token}` },
    ...(cli === "copilot" ? { tools: ["*"] } : {})
  };
  return JSON.stringify({ mcpServers: { ...extra, devtool } });
}

// Without prompts to approve, only the read-only tools are pre-allowed.
export function mcpArgs(cli: CliId, url: string, configFile: string, mode: Mode | "terminal"): string[] {
  const reads = mode === "read" || mode === "auto" ? TOOLS.filter((t) => t.readOnly).map((t) => t.name) : [];
  switch (cli) {
    case "claude":
      return [
        "--mcp-config",
        configFile,
        ...(reads.length ? ["--allowedTools", reads.map((n) => `mcp__devtool__${n}`).join(",")] : [])
      ];
    case "copilot":
      return [`--additional-mcp-config=@${configFile}`, ...reads.map((n) => `--allow-tool=devtool(${n})`)];
    case "codex":
      // Single quotes are TOML literal strings, which survive every shell's double quotes.
      return [
        "-c",
        `mcp_servers.devtool.url='${url}'`,
        "-c",
        "mcp_servers.devtool.bearer_token_env_var='DEVTOOL_MCP_TOKEN'"
      ];
  }
}
