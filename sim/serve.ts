
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";

import { ARCHIVE_DIR } from "./archive";
import type { LetterPostResult, LettersView } from "./mail";

export interface LiveSnapshot {
  readonly sentence: string;
  readonly time: string;
  readonly gameMinute: number;
  readonly speed: number;
  readonly today: string;
  readonly needs: Record<string, number>;
  readonly activity: { verb: string; target: string; startMinute: number } | null;
  readonly goingTo: string | null;
  readonly degraded: boolean;
  readonly pos: readonly [number, number];
  readonly tv?: { readonly morning?: { text: string; source: string }; readonly noon?: { text: string; source: string }; readonly evening?: { text: string; source: string } } | null;
  readonly dayClosed?: boolean;
}

export interface JournalEvent {
  readonly time: string;
  readonly sentence: string;
}

export type PostLetterResult = LetterPostResult;

export interface LiveHub {
  snapshot(): LiveSnapshot;
  history(): JournalEvent[];
  diary(): string;
  letters?: () => LettersView;
  postLetter?: (payload: unknown) => LetterPostResult;
  onJournal(listener: (event: JournalEvent) => void): () => void;
  emitJournal(event: JournalEvent): void;
  onState(listener: (snapshot: LiveSnapshot) => void): () => void;
  emitState(): void;
}

export function createHub(
  snapshot: () => LiveSnapshot,
  diary: () => string,
  history: () => JournalEvent[] = () => [],
  mail?: { readonly view: () => LettersView; readonly post: (payload: unknown) => PostLetterResult },
): LiveHub {
  const journalListeners = new Set<(event: JournalEvent) => void>();
  const stateListeners = new Set<(snapshot: LiveSnapshot) => void>();
  return {
    snapshot,
    history,
    diary,
    ...(mail ? { letters: mail.view, postLetter: mail.post } : {}),
    onJournal(listener) {
      journalListeners.add(listener);
      return () => journalListeners.delete(listener);
    },
    emitJournal(event) {
      for (const listener of journalListeners) listener(event);
    },
    onState(listener) {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    emitState() {
      const current = snapshot();
      for (const listener of stateListeners) listener(current);
    },
  };
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

export interface ServerOptions {
  readonly port: number;
  readonly hub: LiveHub;
  readonly distDir: string;
}

export function startLiveServer(options: ServerOptions): Promise<Server> {
  const { hub, distDir, port } = options;

  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);

    if (url.pathname === "/state") {
      respondJson(response, hub.snapshot());
      return;
    }
    if (url.pathname === "/journal") {
      respondJson(response, hub.history());
      return;
    }
    if (url.pathname === "/diary") {
      response.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
      response.end(hub.diary());
      return;
    }
    if (url.pathname === "/letters") {
      if (request.method === "POST") {
        void handlePostLetter(request, response, hub);
        return;
      }
      if (request.method === "GET" || request.method === "HEAD") {
        if (!hub.letters) {
          respondJson(response, { error: "no mailbox in this run" }, 404);
          return;
        }
        respondJson(response, hub.letters());
        return;
      }
      respondJson(response, { error: "method not allowed" }, 405);
      return;
    }
    if (url.pathname.startsWith("/archive/")) {
      const name = decodeURIComponent(url.pathname.slice("/archive/".length));
      if (!/^\d{4}-\d{2}-\d{2}\.json$|^index\.json$/.test(name)) {
        respondJson(response, { error: "bad archive path" }, 404);
        return;
      }
      const file = join(ARCHIVE_DIR, name);
      if (!existsSync(file)) {
        respondJson(response, { error: "no such archive" }, 404);
        return;
      }
      response.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      response.end(readFileSync(file));
      return;
    }
    if (url.pathname === "/stream") {
      response.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        connection: "keep-alive",
      });
      response.write(`event: state\ndata: ${JSON.stringify(hub.snapshot())}\n\n`);
      const offJournal = hub.onJournal((event) => {
        response.write(`event: journal\ndata: ${JSON.stringify(event)}\n\n`);
      });
      const offState = hub.onState((snapshot) => {
        response.write(`event: state\ndata: ${JSON.stringify(snapshot)}\n\n`);
      });
      const keepAlive = setInterval(() => response.write(": keep-alive\n\n"), 15000);
      request.on("close", () => {
        clearInterval(keepAlive);
        offJournal();
        offState();
      });
      return;
    }

    serveStatic(response, distDir, url.pathname);
  });

  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

function respondJson(response: ServerResponse, body: unknown, status = 200): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

const MAX_BODY_BYTES = 64 * 1024;

async function handlePostLetter(request: IncomingMessage, response: ServerResponse, hub: LiveHub): Promise<void> {
  if (!hub.postLetter) {
    respondJson(response, { error: "no mailbox in this run" }, 404);
    return;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) {
      respondJson(response, { error: "body too large" }, 413);
      request.destroy();
      return;
    }
    chunks.push(chunk as Buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  let payload: unknown;
  try {
    payload = raw.trim().length > 0 ? JSON.parse(raw) : null;
  } catch {
    respondJson(response, { error: "body must be JSON: {\"body\":\"...\",\"from\":\"Master\"}" }, 400);
    return;
  }
  const result = hub.postLetter(payload);
  if (!result.ok) {
    respondJson(response, { error: result.reason }, result.status);
    return;
  }
  respondJson(
    response,
    {
      letter: result.letter,
      nextDelivery: result.view.nextDelivery,
      at: result.view.now,
    },
    201,
  );
}

const STATIC_ALIASES: Record<string, string> = {
  "/letters/": "letters.html",
};

function serveStatic(response: ServerResponse, distDir: string, pathname: string): void {
  const alias = STATIC_ALIASES[pathname];
  const relative = alias ?? (pathname === "/" ? "index.html" : pathname.replace(/^\/+/, ""));
  const file = normalize(join(distDir, relative));
  const safe = file.startsWith(normalize(distDir));
  if (safe && existsSync(file) && statSync(file).isFile()) {
    response.writeHead(200, {
      "content-type": MIME[extname(file)] ?? "application/octet-stream",
      "cache-control": "no-store",
    });
    response.end(readFileSync(file));
    return;
  }
  const indexFile = join(distDir, "index.html");
  if (existsSync(indexFile)) {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    response.end(readFileSync(indexFile));
    return;
  }
  response.writeHead(404, { "content-type": "text/plain" });
  response.end("build the page first: pnpm build");
}
