// A small MCP server over HTTP on this machine only, guarded by a random token for each VS Code session.
import * as http from "http";
import { randomBytes, timingSafeEqual } from "crypto";
import { callTool, TOOLS, ToolDeps } from "./tools";

interface Rpc {
  id?: number | string;
  method?: string;
  params?: { protocolVersion?: string; name?: string; arguments?: Record<string, unknown> };
}

export async function handleRpc(msg: Rpc, deps: ToolDeps): Promise<object | undefined> {
  if (msg.id === undefined) return undefined; // notification
  const reply = (result: object) => ({ jsonrpc: "2.0", id: msg.id, result });
  switch (msg.method) {
    case "initialize":
      return reply({
        protocolVersion: msg.params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "devtool", version: "2.0.0" }
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({
        tools: TOOLS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: { readOnlyHint: t.readOnly }
        }))
      });
    case "tools/call":
      try {
        const text = await callTool(msg.params?.name ?? "", msg.params?.arguments ?? {}, deps);
        return reply({ content: [{ type: "text", text }] });
      } catch (err) {
        return reply({
          content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
          isError: true
        });
      }
    default:
      return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } };
  }
}

export interface Running {
  url: string;
  token: string;
  close(): void;
}

export function startServer(deps: ToolDeps): Promise<Running> {
  const token = randomBytes(32).toString("hex");
  const expected = Buffer.from(`Bearer ${token}`);
  const server = http.createServer((req, res) => {
    const given = Buffer.from(req.headers.authorization ?? "");
    // Browsers send Origin; agents do not. Refusing it blocks web pages from reaching the server.
    const allowed = !req.headers.origin && given.length === expected.length && timingSafeEqual(given, expected);
    if (!allowed) return void res.writeHead(401).end();
    if (req.method !== "POST" || req.url !== "/mcp") return void res.writeHead(405).end();
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (d: string) => {
      body += d;
      if (body.length > 1_000_000) req.destroy();
    });
    req.on("end", async () => {
      try {
        const out = await handleRpc(JSON.parse(body) as Rpc, deps);
        if (!out) return void res.writeHead(202).end();
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(out));
      } catch {
        res.writeHead(400).end();
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      resolve({ url: `http://127.0.0.1:${port}/mcp`, token, close: () => void server.close() });
    });
  });
}
