import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_BODY = 2 * 1024 * 1024;
const MUTATING = new Set(["store_knowledge", "update_knowledge", "delete_knowledge"]);

export type RpcMessage = { id?: number; method?: string; result?: any; error?: any };

export function parseJsonRpcLines(chunk: string, rest: string): { messages: RpcMessage[]; rest: string } {
  const data = rest + chunk;
  const lines = data.split("\n");
  const tail = lines.pop() ?? "";
  const messages: RpcMessage[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try { messages.push(JSON.parse(trimmed)); } catch { /* server banner lines */ }
  }
  return { messages, rest: tail };
}

function resolveBunx(): { cmd: string; prefix: string[] } {
  const override = process.env.CHAMBER_KNOWLEDGE_BIN;
  const homeBunx = join(homedir(), ".bun", "bin", "bunx");
  const homeBun = join(homedir(), ".bun", "bin", "bun");
  if (override) return { cmd: override, prefix: [] };
  if (existsSync(homeBunx)) return { cmd: homeBunx, prefix: [] };
  if (existsSync(homeBun)) return { cmd: homeBun, prefix: ["x"] };
  return { cmd: "bunx", prefix: [] };
}

export class McpClient {
  private proc: ChildProcess | undefined;
  private rest = "";
  private nextId = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private ready: Promise<void> | undefined;
  busy = 0;
  lastChangeAt: number | null = null;

  private ensure(): Promise<void> {
    if (!this.proc) {
      const { cmd, prefix } = resolveBunx();
      this.proc = spawn(cmd, [...prefix, "opencode-personal-knowledge"], { stdio: ["pipe", "pipe", "pipe"] });
      this.proc.stdout?.on("data", (d: Buffer) => {
        const { messages, rest } = parseJsonRpcLines(d.toString("utf8"), this.rest);
        this.rest = rest;
        for (const m of messages) {
          if (m.id !== undefined && this.pending.has(m.id)) {
            const h = this.pending.get(m.id)!;
            this.pending.delete(m.id);
            if (m.error) h.reject(new Error(String(m.error.message ?? JSON.stringify(m.error))));
            else h.resolve(m.result);
          }
        }
      });
      this.proc.on("exit", () => { this.proc = undefined; this.ready = undefined; });
      this.proc.stderr?.on("data", (d: Buffer) => process.stderr.write(`[pk] ${d}`));
    }
    if (!this.ready) {
      this.ready = (async () => {
        await this.request("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "chamber-knowledge", version: "0.1.0" } });
        this.notify("notifications/initialized", {});
      })();
    }
    return this.ready;
  }

  private request(method: string, params: unknown, timeoutMs = 180_000): Promise<any> {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`MCP ${method} timed out`)); }, timeoutMs);
      this.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      this.proc?.stdin?.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  private notify(method: string, params: unknown): void {
    this.proc?.stdin?.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<string> {
    const mutating = MUTATING.has(name);
    if (mutating) this.busy++;
    try {
      await this.ensure();
      const result = await this.request("tools/call", { name, arguments: args });
      const text = (result?.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
      if (result?.isError) throw new Error(text || `${name} failed`);
      if (mutating) this.lastChangeAt = Date.now();
      return text;
    } finally {
      if (mutating) this.busy = Math.max(0, this.busy - 1);
    }
  }
}

function dataDir(): string {
  return process.env.OPENCODE_PK_DATA_DIR || join(homedir(), ".local", "share", "opencode-personal-knowledge");
}
function rulesFile(): string { return join(dataDir(), "chamber-knowledge-rules.json"); }

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY) throw new Error("PAYLOAD_TOO_LARGE");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function createService(client = new McpClient()) {
  const server = createServer(async (req, res) => {
    const token = process.env.OPENCHAMBER_SERVICE_TOKEN ?? "";
    if (token && req.headers.authorization !== `Bearer ${token}`) return json(res, 401, { code: "UNAUTHORIZED" });
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const path = url.pathname;
    try {
      if (req.method === "GET" && path === "/health") return json(res, 200, { status: "ok" });
      if (req.method === "GET" && path === "/pk/status") {
        const text = await client.callTool("get_knowledge_stats", {}).catch(() => "");
        const total = Number(/Total Entries:\*\*\s*(\d+)/.exec(text)?.[1] ?? NaN);
        return json(res, 200, { busy: client.busy > 0, total: Number.isFinite(total) ? total : null, lastChangeAt: client.lastChangeAt });
      }
      if (req.method === "GET" && path === "/pk/stats") return json(res, 200, { text: await client.callTool("get_knowledge_stats", {}) });
      if (req.method === "GET" && path === "/pk/sessions") {
        const limit = Number(url.searchParams.get("limit") ?? 20);
        return json(res, 200, { text: await client.callTool("list_sessions", { limit }) });
      }
      if (req.method === "GET" && path === "/pk/rules") {
        try { return json(res, 200, JSON.parse(readFileSync(rulesFile(), "utf8"))); } catch { return json(res, 200, { categories: [] }); }
      }
      if (req.method === "POST" && path === "/pk/rules") {
        const body = JSON.parse(await readBody(req) || "{}");
        mkdirSync(dataDir(), { recursive: true });
        writeFileSync(rulesFile(), JSON.stringify(body, null, 2));
        return json(res, 200, { ok: true });
      }
      const entryMatch = /^\/pk\/entries\/(\d+)$/.exec(path);
      if (req.method === "GET" && path === "/pk/entries") {
        const limit = Number(url.searchParams.get("limit") ?? 20);
        const offset = Number(url.searchParams.get("offset") ?? 0);
        const tags = url.searchParams.get("tags")?.split(",").filter(Boolean);
        return json(res, 200, { text: await client.callTool("list_knowledge", { limit, offset, ...(tags?.length ? { tags } : {}) }) });
      }
      if (entryMatch && req.method === "GET") return json(res, 200, { text: await client.callTool("get_knowledge", { id: Number(entryMatch[1]) }) });
      if (entryMatch && req.method === "PATCH") {
        const body = JSON.parse(await readBody(req) || "{}");
        return json(res, 200, { text: await client.callTool("update_knowledge", { id: Number(entryMatch[1]), ...body }) });
      }
      if (entryMatch && req.method === "DELETE") return json(res, 200, { text: await client.callTool("delete_knowledge", { id: Number(entryMatch[1]) }) });
      if (req.method === "POST" && path === "/pk/entries") {
        const body = JSON.parse(await readBody(req) || "{}");
        return json(res, 200, { text: await client.callTool("store_knowledge", body) });
      }
      if (req.method === "POST" && path === "/pk/search") {
        const body = JSON.parse(await readBody(req) || "{}");
        const name = body.mode === "text" ? "search_knowledge_text" : "search_knowledge";
        return json(res, 200, { text: await client.callTool(name, { query: String(body.query ?? ""), limit: Number(body.limit ?? 5) }) });
      }
      return json(res, 404, { code: "NOT_FOUND", message: "Not found" });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return json(res, message === "PAYLOAD_TOO_LARGE" ? 413 : 502, { code: "PK_ERROR", message });
    }
  });
  return {
    server,
    start: (port: number) => new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => resolve());
    }),
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const entrypoint = process.argv[1];
if (entrypoint && fileURLToPath(import.meta.url) === entrypoint) {
  const port = Number(process.env.OPENCHAMBER_SERVICE_PORT);
  if (!Number.isInteger(port) || port < 1 || process.env.OPENCHAMBER_SERVICE_TOKEN === undefined) {
    throw new Error("OPENCHAMBER_SERVICE_PORT / OPENCHAMBER_SERVICE_TOKEN required");
  }
  createService().start(port).catch((e) => { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 1; });
}
