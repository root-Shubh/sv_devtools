// Streaming chat against the Anthropic API or any OpenAI-compatible endpoint.
export type ApiProvider = "anthropic" | "openai";

export interface ApiRequest {
  provider: ApiProvider;
  baseUrl: string;
  model: string;
  apiKey: string;
  prompt: string;
}

export function buildRequest(r: ApiRequest): { url: string; headers: Record<string, string>; body: string } {
  const fallback = r.provider === "anthropic" ? "https://api.anthropic.com/v1" : "https://api.openai.com/v1";
  const base = (r.baseUrl.trim() || fallback).replace(/\/+$/, "");
  if (!/^https:\/\//i.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(base)) {
    throw new Error("The API base URL must use https (http is allowed for localhost only).");
  }
  const messages = [{ role: "user", content: r.prompt }];
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (r.provider === "anthropic") {
    headers["x-api-key"] = r.apiKey;
    headers["anthropic-version"] = "2023-06-01";
    return {
      url: `${base}/messages`,
      headers,
      body: JSON.stringify({ model: r.model, max_tokens: 8192, stream: true, messages })
    };
  }
  if (r.apiKey) headers.authorization = `Bearer ${r.apiKey}`;
  return { url: `${base}/chat/completions`, headers, body: JSON.stringify({ model: r.model, stream: true, messages }) };
}

// Returns the text carried by one server-sent-events line.
export function textFromSseLine(line: string): string {
  if (!line.startsWith("data:")) return "";
  const data = line.slice(5).trim();
  if (!data || data === "[DONE]") return "";
  let event: {
    type?: string;
    delta?: { text?: string };
    error?: { message?: string };
    choices?: { delta?: { content?: string } }[];
  };
  try {
    event = JSON.parse(data);
  } catch {
    return "";
  }
  if (event.error) throw new Error(event.error.message ?? "The API returned an error.");
  if (event.type === "content_block_delta") return event.delta?.text ?? "";
  return event.choices?.[0]?.delta?.content ?? "";
}

export async function streamApi(
  r: ApiRequest,
  onText: (t: string) => void,
  signal: AbortSignal,
  onRaw?: (part: "command" | "stdin" | "stdout" | "exit", text: string) => void
): Promise<void> {
  const { url, headers, body } = buildRequest(r);
  // The headers are left out: they carry the key.
  onRaw?.("command", `POST ${url}\n`);
  onRaw?.("stdin", body);
  // Redirects are refused so the key is never forwarded to another host.
  const response = await fetch(url, { method: "POST", headers, body, signal, redirect: "error" });
  onRaw?.("exit", `HTTP ${response.status}`);
  if (!response.ok || !response.body) {
    const text = await response.text();
    onRaw?.("stdout", text);
    throw new Error(`API request failed (${response.status}): ${text.slice(0, 300)}`);
  }
  const decoder = new TextDecoder();
  let pending = "";
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    const piece = decoder.decode(chunk, { stream: true });
    onRaw?.("stdout", piece);
    pending += piece;
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      const text = textFromSseLine(line.trimEnd());
      if (text) onText(text);
    }
  }
  const last = textFromSseLine(pending.trimEnd());
  if (last) onText(last);
}
