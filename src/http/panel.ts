import * as vscode from "vscode";
import { randomBytes, randomUUID } from "node:crypto";
import { CODEGEN_TARGETS, CodegenTarget, generateCode } from "./codegen";
import {
  addFolder,
  addRequest,
  buildVariables,
  countRequests,
  emptyStore,
  exportCollection,
  findItem,
  maskSecrets,
  parseStore,
  removeItem,
  secretKey,
  serializeStore,
  StoreData,
  validateCollection
} from "./collections";
import { parseCurl } from "./curl";
import { buildHttpPanelHtml } from "./panelHtml";
import { prepareRequest } from "./prepare";
import { pushHistory, toHistoryEntry } from "./redact";
import { buildResponseView, extensionFor } from "./response";
import { isLocalHost, isPlainHttp, checkTarget } from "./safety";
import { HttpResult, sendRequest, SendError } from "./send";
import {
  defaultTimeoutMs,
  emptyRequest,
  Environment,
  HistoryEntry,
  maxResponseBytes,
  METHODS,
  RequestSpec
} from "./types";
import { requestVariables, resolveRequest, VariableError } from "./variables";

// The API Client panel. All requests are made here, in the extension host. The webview has no network access.

const HISTORY_KEY = "devtool.http.history";
const STORE_KEY = "devtool.http.store";

let panel: vscode.WebviewPanel | undefined;
let ctx: vscode.ExtensionContext | undefined;
let fileVars: Record<string, string> = {};
let inflight: AbortController | undefined;
let last: { body: Buffer; contentType: string; text?: string } | undefined;

export interface OpenOptions {
  request?: RequestSpec;
  fileVars?: Record<string, string>;
  send?: boolean;
  message?: string;
}

const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration("devtool.http");
const allowMetadata = (): boolean => config().get<boolean>("allowMetadataAddresses", false);

// ---- Storage ----

function workspaceFile(): vscode.Uri | undefined {
  const folder = vscode.workspace.workspaceFolders?.[0];
  return folder ? vscode.Uri.joinPath(folder.uri, ".devtool", "http", "collections.json") : undefined;
}

async function loadStore(): Promise<StoreData> {
  if (!ctx) return emptyStore();
  if (config().get<string>("storage", "global") === "workspace") {
    const file = workspaceFile();
    if (file) {
      try {
        return parseStore(Buffer.from(await vscode.workspace.fs.readFile(file)).toString("utf8"));
      } catch {
        return emptyStore();
      }
    }
  }
  return parseStore(ctx.globalState.get<string>(STORE_KEY));
}

async function saveStore(data: StoreData): Promise<void> {
  if (!ctx) return;
  const { text, removed } = serializeStore(data);
  if (removed > 0) {
    void vscode.window.showInformationMessage(
      `Dev Tool: ${removed} literal credential${removed > 1 ? "s were" : " was"} not saved. Use a secret variable such as {{token}} instead.`
    );
  }
  const file = config().get<string>("storage", "global") === "workspace" ? workspaceFile() : undefined;
  if (file) {
    await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(file, ".."));
    await vscode.workspace.fs.writeFile(file, Buffer.from(text, "utf8"));
  } else {
    await ctx.globalState.update(STORE_KEY, text);
  }
}

const getHistory = (): HistoryEntry[] => (ctx?.globalState.get<HistoryEntry[]>(HISTORY_KEY) ?? []).slice(0, 50);

async function secretFlags(env: Environment[]): Promise<Record<string, boolean>> {
  const flags: Record<string, boolean> = {};
  if (!ctx) return flags;
  for (const e of env)
    for (const v of e.variables)
      if (v.secret && (await ctx.secrets.get(secretKey(e.name, v.key))) !== undefined)
        flags[`${e.name}\u0000${v.key}`] = true;
  return flags;
}

async function postStore(type: "init" | "store", extra: Record<string, unknown> = {}): Promise<void> {
  if (!panel) return;
  const store = await loadStore();
  await panel.webview.postMessage({
    type,
    items: store.items,
    environments: store.environments,
    activeEnv: store.activeEnv ?? "",
    history: getHistory(),
    secretFlags: await secretFlags(store.environments),
    ...extra
  });
}

// ---- Variables ----

async function variablesFor(envName: string, store: StoreData) {
  const env = store.environments.find((e) => e.name === envName);
  return buildVariables(env, async (k) => ctx?.secrets.get(k), fileVars);
}

interface Preview {
  url?: string;
  usesVariables: boolean;
  warnings: string[];
  error?: string;
}

async function preview(spec: RequestSpec, envName: string): Promise<Preview> {
  const store = await loadStore();
  const built = await variablesFor(envName, store);
  const names = requestVariables(spec);
  const usesVariables = names.length > 0;
  const masked: Record<string, string> = { ...built.vars };
  for (const n of built.secretNames) if (n in masked) masked[n] = "••••";
  try {
    const { request, used } = resolveRequest(spec, masked);
    const prepared = prepareRequest(request);
    const warnings: string[] = [];
    const usedSecret = used.some((n) => built.secretNames.has(n));
    if (usedSecret && isPlainHttp(prepared.url) && !isLocalHost(prepared.url))
      warnings.push("A secret variable is used with plain http. It would travel unencrypted.");
    if (!usesVariables && /^\s*$/.test(prepared.url)) return { usesVariables, warnings };
    const check = checkTarget(prepared.url, allowMetadata());
    if (!check.ok && prepared.url.trim() !== "")
      return { usesVariables, warnings, error: check.reason, url: prepared.url };
    return { url: prepared.url, usesVariables, warnings };
  } catch (e) {
    if (e instanceof VariableError) return { usesVariables, warnings: [], error: e.message };
    return { usesVariables, warnings: [] };
  }
}

// ---- Messages ----

type Msg = Record<string, unknown> & { type: string };
const asSpec = (v: unknown): RequestSpec => ({ ...emptyRequest(), ...(v as Partial<RequestSpec>) });

async function post(msg: Record<string, unknown>): Promise<void> {
  await panel?.webview.postMessage(msg);
}

async function doSend(id: number, spec: RequestSpec, envName: string): Promise<void> {
  const store = await loadStore();
  const built = await variablesFor(envName, store);
  let started = Date.now();
  const record = async (outcome: Parameters<typeof toHistoryEntry>[3]) => {
    if (!ctx) return;
    const entry = toHistoryEntry(randomUUID(), started, spec, outcome, envName || undefined);
    await ctx.globalState.update(HISTORY_KEY, pushHistory(getHistory(), entry));
    await postStore("store");
  };
  try {
    const { request, used } = resolveRequest(spec, built.vars);
    const prepared = prepareRequest(request);
    const check = checkTarget(prepared.url, allowMetadata());
    if (!check.ok) throw new SendError(check.reason ?? "Blocked", "blocked");
    const usedSecret = used.some((n) => built.secretNames.has(n));
    if (usedSecret && isPlainHttp(prepared.url) && !isLocalHost(prepared.url)) {
      const pick = await vscode.window.showWarningMessage(
        "This request sends a secret variable over plain http, so it is not encrypted.",
        { modal: true },
        "Send anyway"
      );
      if (pick !== "Send anyway") {
        await post({ type: "failed", id, code: "aborted", message: "Not sent: secret over plain http." });
        return;
      }
    }
    if (prepared.options.insecureTls) {
      // The user chose this explicitly in the request settings; make sure it is also visible in the result.
      await post({ type: "status", message: "TLS verification is off for this request." });
    }
    inflight?.abort();
    const controller = new AbortController();
    inflight = controller;
    started = Date.now();
    const result: HttpResult = await sendRequest(prepared, {
      signal: controller.signal,
      allowMetadata: allowMetadata(),
      maxBodyBytes: maxResponseBytes()
    });
    const view = buildResponseView(result);
    last = {
      body: result.body,
      contentType: view.contentType,
      text: view.body.kind === "json" || view.body.kind === "text" ? view.body.text : undefined
    };
    await post({ type: "response", id, view });
    await record({
      status: result.status,
      statusText: result.statusText,
      ms: Math.round(result.timings.total),
      bytes: result.body.length
    });
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e));
    const code = err instanceof SendError ? err.code : err instanceof VariableError ? "invalid" : "network";
    await post({ type: "failed", id, code, message: err.message });
    await record({ error: err.message });
  } finally {
    inflight = undefined;
  }
}

async function onMessage(msg: Msg): Promise<void> {
  if (!panel || !ctx) return;
  switch (msg.type) {
    case "ready":
      await postStore("init", { request: pending ?? emptyRequest(), send: pendingSend });
      pending = undefined;
      pendingSend = false;
      return;
    case "preview":
      await post({ type: "preview", ...(await preview(asSpec(msg.request), String(msg.env ?? ""))) });
      return;
    case "send":
      await doSend(Number(msg.id), asSpec(msg.request), String(msg.env ?? ""));
      return;
    case "cancel":
      inflight?.abort();
      return;
    case "setEnv": {
      const store = await loadStore();
      store.activeEnv = String(msg.env ?? "");
      await saveStore(store);
      return;
    }
    case "copy":
      await vscode.env.clipboard.writeText(String(msg.text ?? ""));
      return;
    case "copyBody":
      if (last?.text !== undefined) {
        await vscode.env.clipboard.writeText(last.text);
        await post({ type: "status", message: "Response body copied." });
      } else await post({ type: "status", message: "This response is not text. Use Save response.", error: true });
      return;
    case "copyAs": {
      const target = String(msg.target) as CodegenTarget;
      if (!CODEGEN_TARGETS.some((t) => t.id === target)) return;
      const spec = asSpec(msg.request);
      const store = await loadStore();
      const built = await variablesFor(String(msg.env ?? ""), store);
      let usedSecret = false;
      let resolved = spec;
      try {
        const r = resolveRequest(spec, built.vars);
        resolved = r.request;
        usedSecret = r.used.some((n) => built.secretNames.has(n));
      } catch {
        // Missing variables stay as {{name}} placeholders in the generated code.
      }
      await vscode.env.clipboard.writeText(generateCode(target, prepareRequest(resolved)));
      await post({
        type: "status",
        message: usedSecret
          ? "Copied. The code contains your resolved secret values: do not share it."
          : "Copied to clipboard."
      });
      return;
    }
    case "importCurlClipboard":
    case "importCurl": {
      const text = msg.type === "importCurl" ? String(msg.text ?? "") : await vscode.env.clipboard.readText();
      await loadCurl(text);
      return;
    }
    case "pickFile": {
      const pick = await vscode.window.showOpenDialog({ canSelectMany: false, openLabel: "Use file" });
      if (pick?.[0]) await post({ type: "pickedFile", target: String(msg.target), path: pick[0].fsPath });
      return;
    }
    case "save":
      await saveRequest(asSpec(msg.request));
      return;
    case "newFolder": {
      const name = await vscode.window.showInputBox({ prompt: "Folder name" });
      if (!name?.trim()) return;
      const store = await loadStore();
      store.items = addFolder(store.items, name.trim());
      await saveStore(store);
      await postStore("store");
      return;
    }
    case "deleteItem": {
      const store = await loadStore();
      const item = findItem(store.items, String(msg.id));
      if (!item) return;
      const ok = await vscode.window.showWarningMessage(`Delete "${item.name}"?`, { modal: true }, "Delete");
      if (ok !== "Delete") return;
      store.items = removeItem(store.items, item.id);
      await saveStore(store);
      await postStore("store");
      return;
    }
    case "openItem": {
      const item = findItem((await loadStore()).items, String(msg.id));
      if (item?.type === "request") {
        fileVars = {};
        await post({ type: "loadRequest", request: { ...item.request, name: item.name } });
      }
      return;
    }
    case "openHistory": {
      const entry = getHistory().find((h) => h.id === msg.id);
      if (entry) {
        fileVars = {};
        await post({
          type: "loadRequest",
          request: entry.request,
          message: "Loaded from history. Credentials are not kept in history."
        });
      }
      return;
    }
    case "clearHistory":
      await ctx.globalState.update(HISTORY_KEY, []);
      await postStore("store");
      return;
    case "saveEnvs":
      await saveEnvironments(msg);
      return;
    case "saveResponse": {
      if (!last) return;
      const uri = await vscode.window.showSaveDialog({
        saveLabel: "Save response",
        defaultUri: undefined,
        filters: { Response: [extensionFor(last.contentType)] }
      });
      if (!uri) return;
      await vscode.workspace.fs.writeFile(uri, last.body);
      await post({ type: "status", message: `Saved ${last.body.length} bytes.` });
      return;
    }
    case "openToolbox": {
      if (last?.text === undefined) return;
      (await import("../ui/workbench")).openWorkbench(ctx, "json-format", { input: last.text });
      return;
    }
    case "exportCollection": {
      const store = await loadStore();
      const uri = await vscode.window.showSaveDialog({
        saveLabel: "Export collection",
        filters: { JSON: ["json"] },
        defaultUri: undefined
      });
      if (!uri) return;
      await vscode.workspace.fs.writeFile(
        uri,
        Buffer.from(exportCollection("Dev Tool collection", store, true), "utf8")
      );
      await post({ type: "status", message: "Collection exported. Secret values are not included." });
      return;
    }
    case "importCollection":
      await importCollectionFile();
      return;
  }
}

let pending: RequestSpec | undefined;
let pendingSend = false;

async function loadCurl(text: string): Promise<void> {
  const { request, warnings } = parseCurl(text);
  if (!request.url) {
    await post({ type: "status", message: warnings[0] ?? "Could not read a cURL command.", error: true });
    return;
  }
  fileVars = {};
  await post({
    type: "loadRequest",
    request,
    message: warnings.length
      ? `Imported with notes: ${warnings.slice(0, 3).join("; ")}`
      : "Imported from cURL. Review it, then press Send."
  });
}

async function saveRequest(spec: RequestSpec): Promise<void> {
  const store = await loadStore();
  const name = await vscode.window.showInputBox({
    prompt: "Name for this request",
    value: spec.name || `${spec.method} ${spec.url}`.slice(0, 80)
  });
  if (!name?.trim()) return;
  const folders = flattenFolders(store.items);
  let folderId: string | undefined;
  if (folders.length) {
    const pick = await vscode.window.showQuickPick(
      [
        { label: "(top level)", id: undefined as string | undefined },
        ...folders.map((f) => ({ label: f.path, id: f.id as string | undefined }))
      ],
      { placeHolder: "Save into" }
    );
    if (!pick) return;
    folderId = pick.id;
  }
  store.items = addRequest(store.items, name.trim(), { ...spec, name: name.trim() }, folderId);
  await saveStore(store);
  await postStore("store");
  await post({ type: "status", message: `Saved "${name.trim()}".` });
}

function flattenFolders(items: StoreData["items"], prefix = ""): { id: string; path: string }[] {
  const out: { id: string; path: string }[] = [];
  for (const it of items) {
    if (it.type === "folder") {
      const p = prefix ? `${prefix} / ${it.name}` : it.name;
      out.push({ id: it.id, path: p }, ...flattenFolders(it.items, p));
    }
  }
  return out;
}

async function saveEnvironments(msg: Msg): Promise<void> {
  if (!ctx) return;
  const store = await loadStore();
  const next = (Array.isArray(msg.environments) ? msg.environments : []) as Environment[];
  // Remove stored secrets for variables that no longer exist.
  const keep = new Set(next.flatMap((e) => e.variables.filter((v) => v.secret).map((v) => secretKey(e.name, v.key))));
  for (const e of store.environments)
    for (const v of e.variables)
      if (v.secret && !keep.has(secretKey(e.name, v.key))) await ctx.secrets.delete(secretKey(e.name, v.key));
  const typed = (Array.isArray(msg.secrets) ? msg.secrets : []) as { env: string; key: string; value: string }[];
  for (const s of typed) await ctx.secrets.store(secretKey(s.env, s.key), s.value);
  store.environments = next;
  if (!next.some((e) => e.name === store.activeEnv)) store.activeEnv = next[0]?.name;
  await saveStore(store);
  await postStore("store");
}

async function importCollectionFile(): Promise<void> {
  const pick = await vscode.window.showOpenDialog({
    canSelectMany: false,
    filters: { JSON: ["json"] },
    openLabel: "Import"
  });
  if (!pick?.[0]) return;
  const stat = await vscode.workspace.fs.stat(pick[0]);
  if (stat.size > 5 * 1024 * 1024) {
    await post({ type: "status", message: "That file is larger than 5 MB.", error: true });
    return;
  }
  const text = Buffer.from(await vscode.workspace.fs.readFile(pick[0])).toString("utf8");
  const result = validateCollection(text);
  if (!result.ok) {
    await post({ type: "status", message: `Not imported: ${result.errors[0]}`, error: true });
    return;
  }
  const store = await loadStore();
  const c = result.value;
  store.items = [...store.items, { type: "folder", id: randomUUID(), name: c.name, items: c.items }];
  for (const e of c.environments) if (!store.environments.some((x) => x.name === e.name)) store.environments.push(e);
  await saveStore(store);
  await postStore("store");
  const note = result.warnings.length ? ` (${result.warnings.length} items skipped)` : "";
  await post({ type: "status", message: `Imported ${countRequests(c.items)} requests${note}.` });
}

// ---- Public API ----

export async function openApiClient(context: vscode.ExtensionContext, opts: OpenOptions = {}): Promise<void> {
  ctx = context;
  fileVars = opts.fileVars ?? {};
  pending = opts.request;
  pendingSend = !!opts.send;
  if (panel) {
    panel.reveal(vscode.ViewColumn.Beside, false);
    if (opts.request) {
      await post({ type: "loadRequest", request: opts.request, message: opts.message, send: opts.send });
      pending = undefined;
      pendingSend = false;
    }
    return;
  }
  panel = vscode.window.createWebviewPanel("devtool.apiClient", "API Client", vscode.ViewColumn.Beside, {
    enableScripts: true,
    retainContextWhenHidden: true,
    localResourceRoots: []
  });
  const nonce = randomBytes(16).toString("base64");
  panel.webview.html = buildHttpPanelHtml({
    nonce,
    cspSource: panel.webview.cspSource,
    data: {
      methods: [...METHODS],
      targets: CODEGEN_TARGETS,
      maxBytes: maxResponseBytes(),
      timeoutMs: defaultTimeoutMs()
    }
  });
  panel.webview.onDidReceiveMessage((m: Msg) => void onMessage(m), undefined, context.subscriptions);
  panel.onDidDispose(
    () => {
      inflight?.abort();
      panel = undefined;
      last = undefined;
      fileVars = {};
    },
    undefined,
    context.subscriptions
  );
}

export async function previewForConfirm(
  spec: RequestSpec,
  vars: Record<string, string>
): Promise<{ url: string; usesVariables: boolean } | { error: string }> {
  const store = await loadStore();
  const built = await variablesFor(store.activeEnv ?? "", store);
  const merged = { ...built.vars, ...vars };
  const masked = { ...merged };
  for (const n of built.secretNames) if (n in masked) masked[n] = "••••";
  try {
    const { request } = resolveRequest(spec, masked);
    const url = prepareRequest(request).url;
    return { url: maskSecrets(url, masked, built.secretNames), usesVariables: requestVariables(spec).length > 0 };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
