// A phone in an online room, as the Cloudflare build's browser code behaves
// (src/lib/room-socket.ts): HTTP to create, check and join a room, then one
// WebSocket that says whose seat it is in its first message and carries the
// moves. Used by the Worker checks, the load replay and the post-deploy check.

/** What all phones sent, counted on the phone side. */
export const sent = { http: 0, sockets: 0, messages: 0, pings: 0, pongs: 0 };

export async function http(base, method, urlPath, body) {
  sent.http++;
  const res = await fetch(base + urlPath, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    redirect: "manual",
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    // not JSON
  }
  return { status: res.status, json, headers: res.headers };
}

export class Phone {
  constructor(base, name) {
    this.base = base;
    this.name = name;
    this.seat = null;
    this.code = null;
    this.ws = null;
    this.state = null;
    this.events = [];
    this.waiters = [];
    this.closed = null; // { code, reason } once the socket has closed
  }

  async join(code) {
    const { status, json } = await http(this.base, "POST", `/api/rooms/${code}/join`, { name: this.name });
    if (status !== 200) throw new Error(`${this.name} could not join ${code}: ${status} ${JSON.stringify(json)}`);
    this.code = code;
    this.seat = json;
    return json;
  }

  /** Opens the room's socket and resolves with the first room state (or a refusal). */
  connect(code = this.code, seat = this.seat) {
    sent.sockets++;
    this.closed = null;
    const ws = new WebSocket(`${this.base.replace(/^http/, "ws")}/api/rooms/${code}/ws`);
    this.ws = ws;
    ws.addEventListener("open", () => this.send({ type: "hello", ...seat }));
    ws.addEventListener("message", (msg) => {
      if (msg.data === "pong") {
        sent.pongs++;
        return;
      }
      const event = JSON.parse(msg.data);
      this.events.push(event);
      if (event.type === "state") this.state = event.state;
      for (const w of [...this.waiters]) {
        if (!w.pred(event)) continue;
        this.waiters.splice(this.waiters.indexOf(w), 1);
        w.resolve(event);
      }
    });
    ws.addEventListener("close", (e) => (this.closed = { code: e.code, reason: e.reason }));
    return this.next((e) => e.type === "state" || e.type === "refused");
  }

  /** The next event that matches, or an error after `ms`. */
  next(pred, ms = 10_000) {
    return new Promise((resolve, reject) => {
      const w = { pred, resolve };
      this.waiters.push(w);
      setTimeout(() => {
        const i = this.waiters.indexOf(w);
        if (i < 0) return;
        this.waiters.splice(i, 1);
        reject(new Error(`${this.name}: nothing arrived in ${ms} ms`));
      }, ms);
    });
  }

  /** The next room state that matches. */
  nextState(pred, ms) {
    return this.next((e) => e.type === "state" && pred(e.state), ms).then((e) => e.state);
  }

  /** The room state once it matches: now, if the last one already does. */
  stateWhen(pred, ms) {
    return this.state && pred(this.state) ? Promise.resolve(this.state) : this.nextState(pred, ms);
  }

  send(message) {
    sent.messages++;
    this.ws.send(JSON.stringify(message));
  }

  ping() {
    sent.pings++;
    this.ws.send("ping");
  }

  /** Closes the socket and waits until it has closed. */
  async close() {
    if (!this.ws || this.closed) return;
    const done = new Promise((resolve) => this.ws.addEventListener("close", resolve, { once: true }));
    this.ws.close(1000);
    await done;
  }
}
