// link.js — the bot's side of the bot <-> website link. Listens on 127.0.0.1 only.
//   GET  /state      what's live, what's loose, spawn timers (the website keeps a copy, refreshed twice a second)
//   POST /call       { fn, args }: join / leave a channel, say something, spawn now, ...
//   GET  /ready      200 once the game is loaded (the launcher checks it after starting a new version)
const http = require("http");
const { PORT, KEY } = require("../shared/linkcfg");
const data = require("../shared/data");

const STARTED_AT = Date.now();
const entries = (m) => (m ? [...m] : []);

function state(pool) {
  const sp = pool.spawns;
  return {
    bot: { release: process.env.DH_RELEASE || null, startedAt: STARTED_AT },
    conduitId: pool.conduitId, session: !!pool.sessionId, attachedAt: pool.attachedAt || null, lastError: pool.lastError || null,
    liveStatus: pool.liveStatus || null, subs: [...pool.subs.keys()],
    spawns: sp ? {
      live: [...sp.live], streamIds: entries(sp.streamIds), streamInfo: entries(sp.streamInfo),
      nextAt: entries(sp.nextAt), nextFrom: entries(sp.nextFrom), lastChat: entries(sp.lastChat),
      lastResult: entries(sp.lastResult).filter(([, r]) => Date.now() - r.at < 120000),
      active: entries(sp.active).map(([bid, s]) => [bid, {
        dev: { id: s.dev.id, name: s.dev.name, img: s.dev.img },
        variant: s.variant ? { name: s.variant.name, kind: s.variant.kind, img: s.variant.img } : null,
        endsAt: s.endsAt, shownEndsAt: s.shownEndsAt || null, pool: sp.poolState(bid),
      }]),
    } : null,
  };
}

// everything the website may ask for
const calls = (pool) => ({
  join: (bid) => pool.join(bid),
  leave: (bid) => pool.leave(bid),
  joinAllFromDb: () => pool.joinAllFromDb(),
  refreshLive: () => pool.refreshLive(),
  send: (bid, text) => pool.send(bid, text),
  spawn: async (bid, devId, variantName) => {
    const dev = devId ? data.get(devId) : null, variant = dev && variantName ? dev.variants.find((v) => v.name === variantName) || null : null;
    if ((devId && !dev) || (variantName && !variant)) return { error: "that deviation isn't in the game" };
    pool.spawns.noteChat(bid);
    const r = await pool.spawns.spawn(bid, true, dev ? { dev, variant } : null);
    return r.error ? { error: r.error } : { ok: true };
  },
  // channels whose OBS Source is open right now (chat waits a few seconds for them)
  overlaySeen: (seen) => { for (const [bid, at] of seen) pool.spawns.overlaySeen.set(bid, Math.max(at, pool.spawns.overlaySeen.get(bid) || 0)); },
  modcheck: () => { require("../shared/modcheck").run(); },
  reloadData: () => data.refresh(),
});

function serveLink(pool) {
  let ready = false;
  const fns = calls(pool);
  const srv = http.createServer((req, res) => {
    const json = (code, body) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
    if (req.headers["x-dh-key"] !== KEY) return json(403, { error: "forbidden" });
    if (req.url === "/ready") return json(ready ? 200 : 503, { ready });
    if (req.url === "/state") return json(200, state(pool));
    if (req.url !== "/call" || req.method !== "POST") return json(404, { error: "not found" });
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", async () => {
      try {
        const { fn, args } = JSON.parse(body);
        if (!Object.hasOwn(fns, fn)) return json(404, { error: `unknown call ${fn}` });
        if (!ready) return json(503, { error: "The game bot is starting — try again in a few seconds.", starting: true });
        json(200, { result: (await fns[fn](...(args || []))) ?? null });
      } catch (e) { json(500, { error: e.message, status: e.status || null }); }
    });
  });
  srv.keepAliveTimeout = 30000;
  srv.on("error", (e) => { console.error("[link]", e.message); process.exit(1); });
  srv.listen(PORT, "127.0.0.1", () => console.log(`[link] waiting for the website on 127.0.0.1:${PORT}`));
  return { setReady: () => { ready = true; }, close: () => srv.close() };
}

module.exports = { serveLink, state };
