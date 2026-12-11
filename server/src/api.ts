import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Store } from './db.ts';
import type { BusMessage, Orchestrator } from './orchestrator.ts';
import type { ModelTier } from './types.ts';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function isLocalOrigin(origin: string | undefined): boolean {
  if (!origin) return true; // same-origin requests from tools like curl
  try {
    const { hostname } = new URL(origin);
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
  } catch {
    return false;
  }
}

async function readJson(req: IncomingMessage): Promise<Record<string, any>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1_000_000) throw new HttpError(413, 'Corpo da requisição grande demais.');
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'JSON inválido.');
  }
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

const MODELS: ModelTier[] = ['opus', 'sonnet', 'haiku'];

export function createApi(orchestrator: Orchestrator, store: Store, opts: { webDist: string }) {
  type Handler = (params: string[], body: Record<string, any>) => Promise<unknown> | unknown;
  const routes: Array<{ method: string; pattern: RegExp; handler: Handler }> = [];
  const route = (method: string, pattern: RegExp, handler: Handler) => routes.push({ method, pattern, handler });

  route('GET', /^\/api\/state$/, () => orchestrator.state());
  route('GET', /^\/api\/projects\/([\w-]+)$/, ([id]) => {
    const detail = orchestrator.projectDetail(id);
    if (!detail) throw new HttpError(404, 'Projeto não encontrado.');
    return detail;
  });
  route('GET', /^\/api\/runs\/([\w-]+)\/events$/, ([id]) => store.listEvents(id));
  route('POST', /^\/api\/projects$/, (_, body) => orchestrator.createProject(body));
  route('POST', /^\/api\/projects\/([\w-]+)\/chat$/, ([id], body) => {
    void orchestrator.chat(id, String(body.text ?? '')).catch(() => undefined);
    return { ok: true };
  });
  route('POST', /^\/api\/projects\/([\w-]+)\/retry$/, ([id]) => {
    orchestrator.retry(id);
    return { ok: true };
  });
  route('PATCH', /^\/api\/projects\/([\w-]+)\/options$/, ([id], body) =>
    orchestrator.setProjectOptions(id, { repo: body.repo, languages: body.languages, crew: body.crew }),
  );
  route('PATCH', /^\/api\/projects\/([\w-]+)\/github$/, ([id], body) =>
    orchestrator.editPublishedRepo(id, { visibility: body.visibility, description: body.description, topics: body.topics, protectMain: body.protectMain }),
  );
  route('POST', /^\/api\/approvals\/([\w-]+)$/, ([id], body) => {
    if (body.decision !== 'approve' && body.decision !== 'reject') throw new HttpError(400, 'decision deve ser approve ou reject.');
    return orchestrator.decide(id, body.decision, body.note);
  });
  route('POST', /^\/api\/runs\/([\w-]+)\/stop$/, ([id]) => ({ ok: orchestrator.stopRun(id) }));
  route('POST', /^\/api\/agents\/([\w-]+)\/model$/, ([id], body) => {
    const model = body.model === null ? null : (String(body.model) as ModelTier);
    if (model !== null && !MODELS.includes(model)) throw new HttpError(400, 'Modelo inválido.');
    orchestrator.setModelOverride(id, model);
    return { ok: true };
  });
  route('PUT', /^\/api\/finance\/budgets$/, (_, body) => orchestrator.setBudgets(body));
  route('POST', /^\/api\/finance\/briefing$/, () => {
    void orchestrator.financeBriefing().catch(() => undefined);
    return { ok: true };
  });
  route('POST', /^\/api\/doctor$/, () => orchestrator.refreshDoctor());

  function serveStatic(pathname: string, res: ServerResponse) {
    if (!existsSync(opts.webDist)) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Interface não compilada. Use "npm run dev" e abra http://localhost:5173, ou rode "npm run build".');
      return;
    }
    const safe = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
    let file = join(opts.webDist, safe);
    if (!file.startsWith(opts.webDist + sep) && file !== opts.webDist) file = join(opts.webDist, 'index.html');
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(opts.webDist, 'index.html');
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    try {
      if (!url.pathname.startsWith('/api/')) return serveStatic(url.pathname, res);
      if (!isLocalOrigin(req.headers.origin)) throw new HttpError(403, 'Origem não permitida.');
      // Mutating calls need a custom header: browsers cannot send it cross-site without CORS, which we never grant.
      if (req.method !== 'GET' && req.headers['x-engage'] !== '1') throw new HttpError(403, 'Cabeçalho X-Engage ausente.');
      for (const r of routes) {
        const m = r.method === req.method ? r.pattern.exec(url.pathname) : null;
        if (!m) continue;
        const body = req.method === 'GET' ? {} : await readJson(req);
        return send(res, 200, await r.handler(m.slice(1), body));
      }
      throw new HttpError(404, 'Rota não encontrada.');
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 400;
      send(res, status, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    if (new URL(req.url ?? '/', 'http://localhost').pathname !== '/ws' || !isLocalOrigin(req.headers.origin)) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  const clients = new Set<WebSocket>();
  wss.on('connection', (ws) => {
    clients.add(ws);
    ws.on('close', () => clients.delete(ws));
  });
  orchestrator.bus.on('msg', (msg: BusMessage) => {
    const data = JSON.stringify(msg);
    for (const ws of clients) if (ws.readyState === ws.OPEN) ws.send(data);
  });

  return server;
}
