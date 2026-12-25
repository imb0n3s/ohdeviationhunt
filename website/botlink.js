// botlink.js — the website's side of the bot <-> website link. Gives the pages the same `pool` object they always had:
// a copy of the bot's live state (refreshed twice a second) plus calls the bot carries out. While the bot restarts, the
// website keeps showing the last copy and calls wait for the bot to come back.
const http = require("http");
const { PORT, KEY } = require("../shared/linkcfg");
const { Spawns } = require("../shared/game");

const stateAgent = new http.Agent({ keepAlive: true, maxSockets: 2 }); // calls use a fresh connection each, so none is ever lost on a stale one
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function request(method, path, body, timeout) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: PORT, method, path, agent: method === "GET" ? stateAgent : false, headers: { "x-dh-key": KEY, ...(body ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } : {}) } }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { text += c; });
      res.on("error", reject);
      res.on("end", () => { try { resolve({ status: res.statusCode, body: JSON.parse(text) }); } catch (e) { reject(e); } });
    });
    req.setTimeout(timeout, () => req.destroy(new Error("The game bot didn't answer in time.")));
    req.on("error", reject);
    req.end(body);
  });
}

// Only repeated when the bot certainly didn't get it (nothing listening, or still starting), so nothing ever happens twice.
async function call(fn, ...args) {
  const body = JSON.stringify({ fn, args }), until = Date.now() + 25000;
  for (;;) {
    let r;
    try { r = await request("POST", "/call", body, 120000); }
    catch (e) {
      if (e.code === "ECONNREFUSED" && Date.now() < until) { await wait(500); continue; }
      throw e.code === "ECONNREFUSED" ? new Error("The game bot is restarting — try again in a minute.") : e;
    }
    if (r.status === 200) return r.body.result;
    if (r.body.starting && Date.now() < until) { await wait(500); continue; }
    throw Object.assign(new Error(r.body.error || `bot link ${r.status}`), r.body.status ? { status: r.body.status } : {});
  }
}

class RemoteSpawns extends Spawns {
  constructor() { super(() => { throw new Error("the website never posts in chat itself"); }); this.streamIds = new Map(); this.streamInfo = new Map(); }
  load(s) {
    this.live = new Set(s.live);
    for (const k of ["streamIds", "streamInfo", "nextAt", "nextFrom", "lastChat", "lastResult", "active"]) this[k] = new Map(s[k]);
  }
  poolState(bid) { return this.active.get(bid)?.pool || null; }
  noteChat() {} // the bot does it as part of spawn
  spawn(bid, forced, pick) { return call("spawn", bid, pick?.dev?.id || null, pick?.variant?.name || null); }
  setLive() { throw new Error("bot only"); }
  tick() { throw new Error("bot only"); }
  restore() { throw new Error("bot only"); }
}

function connectBot() {
  const spawns = new RemoteSpawns();
  let subs = new Set(), info = { release: null, startedAt: null }, lastOk = 0;
  const pool = {
    spawns, conduitId: null, sessionId: false, attachedAt: null, lastError: null, liveStatus: null,
    get channelCount() { return subs.size; },
    isJoined: (bid) => subs.has(bid),
    connected: () => Date.now() - lastOk < 5000,
    botInfo: () => info,
    join: (bid) => call("join", bid),
    leave: (bid) => call("leave", bid),
    joinAllFromDb: () => call("joinAllFromDb"),
    refreshLive: () => call("refreshLive").catch((e) => console.error("[botlink] refreshLive:", e.message)),
    send: (bid, text) => call("send", bid, text).catch((e) => { console.error("[botlink] send:", e.message); return null; }),
    modcheck: () => call("modcheck").catch((e) => console.error("[botlink] modcheck:", e.message)),
    reloadData: () => call("reloadData"),
  };
  async function refresh() {
    const { status, body: s } = await request("GET", "/state", null, 5000);
    if (status !== 200) throw new Error(`state ${status}`);
    lastOk = Date.now(); info = s.bot;
    if (!s.spawns) return; // still starting: keep the last copy
    Object.assign(pool, { conduitId: s.conduitId, sessionId: s.session, attachedAt: s.attachedAt, lastError: s.lastError, liveStatus: s.liveStatus });
    subs = new Set(s.subs);
    spawns.load(s.spawns);
  }
  let sentAt = 0, down = false;
  async function loop() {
    try {
      await refresh();
      if (down) { down = false; console.log("[botlink] connected to the bot"); }
      const started = Date.now(), fresh = [...spawns.overlaySeen].filter(([, at]) => at > sentAt);
      if (fresh.length) { const r = await request("POST", "/call", JSON.stringify({ fn: "overlaySeen", args: [fresh] }), 5000); if (r.status === 200) sentAt = started - 1; }
    } catch (e) { if (!down) { down = true; console.warn("[botlink] bot not reachable (restarting?):", e.message); } }
    setTimeout(loop, 500).unref();
  }
  pool.start = async () => { await refresh().catch(() => {}); loop(); };
  return pool;
}

module.exports = { connectBot };
