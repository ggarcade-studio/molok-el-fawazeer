// Serves the built Claude edition (claude/dist) with a stand-in for claude.ai's
// shared documents and live rooms, so it can be played and tested on this
// machine in several browsers at once.
//
//   node claude/build.mjs && node claude/dev/server.mjs [port]
//
// MOCK_LATENCY=150 delays every document change and room message by that many
// milliseconds, roughly what a real network adds.

import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(HERE, "..", "dist");
const PORT = Number(process.argv[2] ?? process.env.PORT ?? 3330);
const LATENCY = Number(process.env.MOCK_LATENCY ?? 0);
const TYPES = { ".html": "text/html; charset=utf-8", ".json": "application/json", ".js": "text/javascript" };

let db = {};
const clients = new Map(); // peer → SSE response
const rooms = new Map(); // room name → Map<peer, presence>

const later = (fn) => (LATENCY ? setTimeout(fn, LATENCY) : fn());
const send = (peer, msg) => clients.get(peer)?.write(`data: ${JSON.stringify(msg)}\n\n`);
const broadcast = (msg) => later(() => clients.forEach((_, peer) => send(peer, msg)));
const peersOf = (name) => [...(rooms.get(name) ?? new Map())].map(([peer, presence]) => ({ peer, presence }));
const tellRoom = (name, msg) => later(() => [...(rooms.get(name)?.keys() ?? [])].forEach((peer) => send(peer, msg)));

function leaveAll(peer) {
  for (const [name, members] of rooms) {
    if (!members.delete(peer)) continue;
    if (!members.size) rooms.delete(name);
    tellRoom(name, { t: "peers", room: name, peers: peersOf(name) });
  }
}

function merge(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === "object" && !Array.isArray(v) && a?.[k] && typeof a[k] === "object" && !Array.isArray(a[k]) ? merge(a[k], v) : v;
  return out;
}

const readJson = (req) =>
  new Promise((resolve) => {
    let text = "";
    req.on("data", (chunk) => (text += chunk));
    req.on("end", () => resolve(text ? JSON.parse(text) : {}));
  });

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const reply = (body, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
  };

  if (url.pathname === "/__mock/runtime.js") {
    res.writeHead(200, { "Content-Type": TYPES[".js"], "Cache-Control": "no-store" });
    return res.end(readFileSync(path.join(HERE, "runtime.js")));
  }
  if (url.pathname === "/__mock/state" || url.pathname === "/__mock/dump") return reply({ db });
  if (url.pathname === "/__mock/reset" && req.method === "POST") {
    db = {};
    return reply({ ok: true });
  }
  if (url.pathname === "/__mock/events") {
    const peer = url.searchParams.get("peer") ?? "";
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
    res.write(": hello\n\n");
    clients.set(peer, res);
    req.on("close", () => {
      clients.delete(peer);
      leaveAll(peer);
    });
    return;
  }
  if (url.pathname === "/__mock/db" && req.method === "POST") {
    const { op, path: docPath, data } = await readJson(req);
    if (op === "delete") delete db[docPath];
    else if (op === "set") db[docPath] = data;
    else db[docPath] = merge(db[docPath], data);
    broadcast({ t: "db", path: docPath, data: db[docPath] ?? null });
    return reply({ ok: true });
  }
  if (url.pathname === "/__mock/room" && req.method === "POST") {
    const { op, room, peer, presence, topic, data } = await readJson(req);
    if (op === "presence") {
      if (!rooms.has(room)) rooms.set(room, new Map());
      rooms.get(room).set(peer, presence ?? {});
      tellRoom(room, { t: "peers", room, peers: peersOf(room) });
    } else if (op === "emit") {
      if (rooms.get(room)?.has(peer)) tellRoom(room, { t: "ev", room, topic, data, from: peer });
    } else if (op === "leave") {
      rooms.get(room)?.delete(peer);
      tellRoom(room, { t: "peers", room, peers: peersOf(room) });
    }
    return reply({ ok: true });
  }

  // The page and the files published beside it. Any other path is the page (for /ar/room/ABCD-style links).
  const file = path.join(DIST, decodeURIComponent(url.pathname));
  if (file.startsWith(DIST) && existsSync(file) && statSync(file).isFile() && !file.endsWith("index.html")) {
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" });
    return res.end(readFileSync(file));
  }
  const html = readFileSync(path.join(DIST, "index.html"), "utf8").replace("<head>", '<head><script src="/__mock/runtime.js"></script>');
  res.writeHead(200, { "Content-Type": TYPES[".html"], "Cache-Control": "no-store" });
  res.end(html);
});

server.listen(PORT, () => console.log(`Claude edition on http://localhost:${PORT}${LATENCY ? ` (${LATENCY} ms latency)` : ""}`));
