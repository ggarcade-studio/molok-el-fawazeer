// A stand-in for claude.ai's page runtime, for testing the Claude edition on
// this machine: window.claude.use("db") and use("room"), backed by
// claude/dev/server.mjs so several browsers share documents and rooms the way
// viewers of a published page do. Loaded before the page's own script.
//
// ?mock=nodb   no shared documents or rooms (a copy of the page opened elsewhere)
// ?mock=noroom shared documents but no live rooms

(function () {
  const realFetch = window.fetch.bind(window);
  const mode = new URLSearchParams(location.search).get("mock") || "";
  const peerId = "p" + Math.random().toString(36).slice(2, 10);
  let store = {};
  const docListeners = new Set();
  const rooms = new Map(); // name → { handlers: Map<topic, Set<fn>>, peerFns: Set<fn>, peers: [], my: {} }

  const post = (path, body) =>
    realFetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
  const fail = (code, message) => Object.assign(new Error(message), { code, message });
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const notify = () => setTimeout(() => docListeners.forEach((fn) => fn()), 0);
  const segments = (path) => path.split("/").filter(Boolean);

  const ready = (async () => {
    store = (await (await realFetch("/__mock/state")).json()).db;
    const events = new EventSource("/__mock/events?peer=" + peerId);
    events.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.t === "db") {
        if (msg.data === null) delete store[msg.path];
        else store[msg.path] = msg.data;
        notify();
      } else if (msg.t === "peers") {
        const room = rooms.get(msg.room);
        if (!room) return;
        room.peers = Object.freeze(msg.peers.map((p) => Object.freeze({ peer: p.peer, isMe: p.peer === peerId, sameTab: p.peer === peerId, by: null, kind: "viewer", guest: false, presence: Object.freeze(p.presence || {}), updatedAt: Date.now() })));
        room.peerFns.forEach((fn) => fn({ peers: room.peers }));
      } else if (msg.t === "ev") {
        const room = rooms.get(msg.room);
        const fns = room && room.handlers.get(msg.topic);
        if (fns) fns.forEach((fn) => fn({ topic: msg.topic, data: clone(msg.data), peer: msg.from, isMe: msg.from === peerId, sameTab: msg.from === peerId, by: null, kind: "viewer", guest: false }));
      }
    };
  })();

  const snap = (path) => ({
    id: segments(path).pop(),
    exists: store[path] !== undefined,
    data: () => clone(store[path]),
    metadata: { fromCache: false, hasPendingWrites: false },
  });

  function write(op, path, data) {
    if (data !== undefined) {
      if (!data || typeof data !== "object" || Array.isArray(data)) return Promise.reject(fail("invalid_argument", "a document is an object"));
      if (JSON.stringify(data).length > 256 * 1024) return Promise.reject(fail("invalid_argument", "a document over 256 KiB"));
    }
    if (op === "update" && store[path] === undefined) return Promise.reject(fail("invalid_argument", "update needs the document to exist"));
    // Applied here at once, as the real store shows your own writes immediately.
    if (op === "delete") delete store[path];
    else if (op === "set") store[path] = clone(data);
    else store[path] = merge(store[path], clone(data));
    notify();
    return post("/__mock/db", { op, path, data }).then(() => undefined);
  }
  function merge(a, b) {
    const out = { ...a };
    for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === "object" && !Array.isArray(v) && a[k] && typeof a[k] === "object" && !Array.isArray(a[k]) ? merge(a[k], v) : v;
    return out;
  }

  function doc(path) {
    if (segments(path).length % 2) throw new TypeError("not a document path: " + path);
    return {
      id: segments(path).pop(),
      path,
      get: async () => (await ready, snap(path)),
      set: (data) => write("set", path, data),
      update: (data) => write("update", path, data),
      delete: () => write("delete", path),
      collection: (sub) => collection(path + "/" + sub),
      onSnapshot(next) {
        let last = {}; // nothing yet: the first check always reports, even a missing document
        const check = () => {
          const now = JSON.stringify(store[path]) ?? "missing";
          if (now === last) return;
          last = now;
          next(snap(path));
        };
        void ready.then(() => {
          docListeners.add(check);
          check();
        });
        return () => docListeners.delete(check);
      },
    };
  }

  function collection(path) {
    if (!(segments(path).length % 2)) throw new TypeError("not a collection path: " + path);
    const depth = segments(path).length + 1;
    const docs = () =>
      Object.keys(store)
        .filter((k) => k.startsWith(path + "/") && segments(k).length === depth)
        .sort()
        .map(snap);
    const query = (list) => ({ docs: list, size: list.length, empty: !list.length, docChanges: () => [], metadata: { fromCache: false, hasPendingWrites: false } });
    return {
      path,
      doc: (id) => doc(path + "/" + id),
      get: async () => (await ready, query(docs())),
      onSnapshot(next) {
        let last;
        const check = () => {
          const list = docs();
          const now = JSON.stringify(list.map((d) => [d.id, d.data()]));
          if (now === last) return;
          last = now;
          next(query(list));
        };
        void ready.then(() => {
          docListeners.add(check);
          check();
        });
        return () => docListeners.delete(check);
      },
    };
  }

  const roomApi = {
    async join(name) {
      await ready;
      let room = rooms.get(name);
      if (!room) rooms.set(name, (room = { handlers: new Map(), peerFns: new Set(), peers: Object.freeze([]), my: {} }));
      await post("/__mock/room", { op: "presence", room: name, peer: peerId, presence: room.my });
      return {
        name,
        connected: () => true,
        emit(topic, data) {
          if (JSON.stringify(data ?? null).length > 4096) return Promise.reject(fail("invalid_argument", "over 4 KiB"));
          return post("/__mock/room", { op: "emit", room: name, peer: peerId, topic, data }).then(() => undefined);
        },
        on(topic, fn) {
          let set = room.handlers.get(topic);
          if (!set) room.handlers.set(topic, (set = new Set()));
          set.add(fn);
          return () => set.delete(fn);
        },
        presence(patch) {
          room.my = { ...room.my, ...patch };
          return post("/__mock/room", { op: "presence", room: name, peer: peerId, presence: room.my }).then(() => undefined);
        },
        peers: () => room.peers,
        onPeers(fn) {
          room.peerFns.add(fn);
          setTimeout(() => fn({ peers: room.peers }), 0);
          return () => room.peerFns.delete(fn);
        },
        async leave() {
          rooms.delete(name);
          await post("/__mock/room", { op: "leave", room: name, peer: peerId });
        },
      };
    },
  };

  window.claude = {
    use(name) {
      if (mode === "nodb") return new Promise((r) => setTimeout(() => r(null), 50));
      if (name === "db") return ready.then(() => ({ doc, collection }));
      if (name === "room") return mode === "noroom" ? Promise.resolve(null) : ready.then(() => roomApi);
      return Promise.resolve(null);
    },
  };
})();
