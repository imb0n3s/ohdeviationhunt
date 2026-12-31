// extension.js — backend for the Deviation Hunt Twitch panel extension.
//
// The panel sends the Twitch-signed extension JWT; we verify it with the extension
// secret (EXT_SECRET, base64, from the Twitch developer console) and look the viewer
// up by their Twitch user id. Collections are global, so the same bag shows on every
// channel that has the panel installed.
//
// Viewers must share their identity with the extension once (Twitch's rule) before we
// get their real user id; until then the panel shows a "Share" button.
const crypto = require("crypto");
const { BITS_PACKS } = require("../shared/rarity");
const bits = require("../shared/bits");
const cfg = require("../shared/config");
const db = require("../shared/db");
const data = require("../shared/data");
const traits = require("../shared/traits");
const game = require("../shared/game");
const shop = require("../shared/shop");
const express = require("express");

function b64urlDecode(s) { return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64"); }

// Minimal HS256 JWT verification (no dependencies)
function verifyExtJwt(token) {
  if (!cfg.EXT_SECRETS.length) throw Object.assign(new Error("extension secret not configured"), { status: 503 });
  const [h, p, sig] = String(token || "").split(".");
  if (!h || !p || !sig) throw Object.assign(new Error("bad token"), { status: 401 });
  let header;
  try { header = JSON.parse(b64urlDecode(h).toString()); } catch { throw Object.assign(new Error("bad token"), { status: 401 }); }
  if (header.alg !== "HS256") throw Object.assign(new Error("bad alg"), { status: 401 });
  const got = b64urlDecode(sig);
  const ok = cfg.EXT_SECRETS.some((secret) => {
    const expect = crypto.createHmac("sha256", Buffer.from(secret, "base64")).update(`${h}.${p}`).digest();
    return got.length === expect.length && crypto.timingSafeEqual(got, expect);
  });
  if (!ok) {
    let info = "";
    try { const pl = JSON.parse(b64urlDecode(p).toString()); info = ` (token role=${pl.role} channel=${pl.channel_id} exp_in=${Math.round(pl.exp - Date.now() / 1000)}s, header=${JSON.stringify(header)})`; } catch {}
    throw Object.assign(new Error("bad signature" + info), { status: 401 });
  }
  const payload = JSON.parse(b64urlDecode(p).toString());
  if (payload.exp && payload.exp * 1000 < Date.now()) throw Object.assign(new Error("expired"), { status: 401 });
  notePanel(payload);
  return payload; // { user_id?, opaque_user_id, channel_id, role, ... }
}

// Which channels have the panel (B 2026-12-25, for the attach rate in the reports): every verified panel token
// names the channel it was opened on. Saved at most once per 10 minutes per channel; reported in activity.json "panels".
try { db.raw.exec(`CREATE TABLE IF NOT EXISTS panel_channels (channel TEXT PRIMARY KEY, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL)`); } catch (e) { console.error("[ext] panel_channels table:", e.message); }
const panelSeen = new Map();
function notePanel(payload) {
  const c = payload && payload.role && payload.channel_id ? String(payload.channel_id) : "";
  if (!/^\d{1,20}$/.test(c)) return;
  const now = Date.now();
  if (now - (panelSeen.get(c) || 0) < 10 * 60e3) return;
  panelSeen.set(c, now);
  try { db.raw.prepare(`INSERT INTO panel_channels (channel, first_seen, last_seen) VALUES (?, ?, ?) ON CONFLICT(channel) DO UPDATE SET last_seen=excluded.last_seen`).run(c, now, now); }
  catch (e) { console.error("[ext] panel_channels:", e.message); }
}

// balances the panel shows
const playerInfo = (p) => ({ login: p.login, display: p.display, starchrom: p.starchrom, units: p.units.standard || 0, nextUnitIn: game.nextUnitIn(p), hourly: game.hourlyStatus(p), now: Date.now(), gloves: p.gloves || [], glove: game.bestGlove(p)?.id || null, gloveLeft: game.bestGlove(p) ? p.glove_left : 0, gloveMax: game.bestGlove(p)?.catches || 0, unitCap: game.unitCap(p), podsUsed: game.podsUsed(p), soupMin: game.soupLeftMin(p), grenades: p.grenades || {} });

const specView = (x, d) => ({
  id: x.id, variant: x.variant || null, skill: x.power, activity: x.mood, caughtAt: x.caught_at,
  traits: d.noTraits ? [] : [[1, x.t1, x.t1_level], [2, x.t2, null], [3, x.t3, null]].map(([slot, key, lvl]) => ({
    slot, name: traits.traitName(slot, key, lvl, x.variant, d.category), effect: traits.traitEffect(slot, key, lvl, x.variant, d.category),
  })),
});

function bagFor(userId) {
  const p = db.q.getPlayer.get(userId);
  const all = data.collection(); // Feralight too (B 2026-12-31)
  const specs = p ? db.q.userSpecimens.all(userId) : [];
  const best = new Map(), count = new Map(), owned = new Map();
  for (const sp of specs) {
    const cur = best.get(sp.deviation);
    if (!cur || sp.power + sp.mood > cur.power + cur.mood) best.set(sp.deviation, sp);
    count.set(sp.deviation, (count.get(sp.deviation) || 0) + 1);
    if (sp.variant) { if (!owned.has(sp.deviation)) owned.set(sp.deviation, new Set()); owned.get(sp.deviation).add(sp.variant); }
  }
  const catches = p ? db.q.listCatches.all(userId) : [];
  for (const c of catches) if (!count.has(c.deviation)) count.set(c.deviation, c.count); // catches from before specimens existed

  const deviations = all.map((d) => {
    const sp = game.featuredSpecimen(specs.filter((x) => x.deviation === d.id), d) || best.get(d.id);
    return {
      id: d.id, name: d.name, category: d.category, img: d.img,
      owned: count.has(d.id), count: count.get(d.id) || 0,
      variantsOwned: [...(owned.get(d.id) || [])], variantsTotal: d.variants.length,
      variants: d.variants.map((v) => ({ name: v.name, kind: v.kind, img: v.img, owned: !!owned.get(d.id)?.has(v.name) })),
      specimens: game.specimenOrder(specs.filter((x) => x.deviation === d.id), d).map((x) => specView(x, d)), // best first
      best: sp ? {
        variant: sp.variant || null, skill: sp.power, activity: sp.mood,
        traits: d.noTraits ? [] : [[1, sp.t1, sp.t1_level], [2, sp.t2, null], [3, sp.t3, null]].map(([slot, key, lvl]) => ({
          slot, name: traits.traitName(slot, key, lvl, sp.variant, d.category), effect: traits.traitEffect(slot, key, lvl, sp.variant, d.category),
        })),
      } : null,
    };
  });
  const summary = game.collectionSummary(userId);
  return {
    player: p ? playerInfo(game.loadPlayer(p.user_id, p.login, p.display)) : null,
    shop: shop.catalog(),
    bitsPacks: bits.allowedFor(p?.login) ? BITS_PACKS.map((x) => (x.icon ? { ...x, icon: shop.iconUrl(x.icon) } : x)) : [],
    destroyValue: require("../shared/rarity").ECONOMY.destroyValue,
    destroyUnits: require("../shared/rarity").ECONOMY.destroyUnits,
    stats: { unique: summary.species, total: summary.total, variants: summary.variants, all: all.length, allVariants: all.reduce((s, d) => s + d.variants.length, 0),
      variations: summary.variations, skins: summary.skins,
      allVariations: all.reduce((s, d) => s + d.variants.filter((v) => v.kind === "variation").length, 0),
      allSkins: all.reduce((s, d) => s + d.variants.filter((v) => v.kind === "skin").length, 0) },
    page: p ? `${cfg.BASE_URL}/u/${p.login}` : null,
    deviations,
  };
}

function auth(req) {
  const jwt = verifyExtJwt((req.headers.authorization || "").replace(/^Bearer\s+/i, ""));
  if (!jwt.user_id) throw Object.assign(new Error("share your Twitch identity with the panel first"), { status: 403, needsIdentity: true });
  if (require("../shared/blocklist").isBlocked(jwt.user_id)) throw Object.assign(new Error("blocked"), { status: 403 });
  return jwt;
}

function mount(app) {
  // length only (never the value) so a bad paste is easy to spot: Twitch extension secrets are
  // 44 base64 characters that decode to 32 bytes
  if (cfg.EXT_SECRETS.length) console.log(`[ext] ${cfg.EXT_SECRETS.length} secret(s) loaded: ${cfg.EXT_SECRETS.map((x) => `${x.length} chars/${Buffer.from(x, "base64").length} bytes`).join(", ")}`);
  else console.log("[ext] no EXT_SECRET set");
  // CORS: extension front ends are served from https://<client-id>.ext-twitch.tv
  app.use("/ext", (req, res, next) => {
    const origin = req.headers.origin || "";
    if (/^https:\/\/[a-z0-9]+\.ext-twitch\.tv$/.test(origin) || /^https?:\/\/localhost(:\d+)?$/.test(origin)) {
      res.set({ "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", Vary: "Origin" });
    }
    // The panel only gets addresses Twitch allows for it (the console's image / URL allowlists have the old address, not deviationhunt.com)
    if (cfg.BASE_URL === "https://deviationhunt.com") {
      const json = res.json.bind(res);
      res.json = (b) => json(JSON.parse(JSON.stringify(b ?? null).split(`"${cfg.BASE_URL}/`).join(`"https://deviationhunt.ohwikiguide.com/`)));
    }
    if (req.method === "OPTIONS") { console.log(`[ext] preflight origin=${origin || "-"}`); return res.sendStatus(204); }
    next();
  });

  // every chat command, for the panel's Commands tab (public — no sign-in needed)
  // Twitch review rule 4.5 (B 2026-10-26): the panel must be self-contained — no website addresses or "link" wording
  const panelText = (t) => String(t || "")
    .replace(/, plus a link to your collection page/, "")
    .replace(/^The leaderboard link\./, "Shows the top players.")
    .replace(/ Setup, the OBS Source and the spawn alert: see For Streamers \([^)]*\)\./, "")
    .replace(/Type it in the bot's chat \(twitch\.tv\/deviationhunt\) to add Deviation Hunt to your channel, or use Add to my channel on [^.]+\.[a-z.]+\./, "Type it in the deviationhunt chat to add Deviation Hunt to your channel.")
    .replace(/\s*\(?(https?:\/\/)?[a-z0-9.-]*(ohwikiguide|deviationhunt)\.com[^\s)]*\)?/gi, "")
    // Twitch rule 6.5 (2026-11-09): no "buy/purchase/spend" wording in the panel; command names in `backticks` stay as they are
    .split("`").map((part, i) => (i % 2 ? part : part.replace(/\bBuy\b/g, "Get").replace(/\bbuy\b/g, "get").replace(/\bBought\b/g, "Got").replace(/\bspend\b/gi, "use"))).join("`");
  app.get("/ext/commands", (req, res) => {
    res.set("Cache-Control", "public, max-age=300");
    res.json(require("./cmdlist").commandSections().map((s) => ({ ...s, note: s.note ? panelText(s.note) : s.note, rows: s.rows.map(([c, t]) => [c, panelText(t)]) })));
  });
  // the Bits Shop for viewers who haven't shared their Twitch identity yet (Twitch review 2026-10-26: "We could not see the Bits shop")
  app.get("/ext/bitsshop", (req, res) => {
    res.set("Cache-Control", "no-store");
    let login = null;
    try { const jwt = verifyExtJwt((req.headers.authorization || "").replace(/^Bearer\s+/i, "")); if (jwt.user_id) login = db.q.getPlayer.get(jwt.user_id)?.login; } catch {}
    res.json({ bitsPacks: bits.allowedFor(login) ? BITS_PACKS.map((x) => (x.icon ? { ...x, icon: shop.iconUrl(x.icon) } : x)) : [] });
  });

  app.get("/ext/bag", (req, res) => {
    try {
      const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
      const jwt = verifyExtJwt(token);
      console.log(`[ext] bag ok origin=${req.headers.origin || "-"} user=${jwt.user_id || "(no identity)"} channel=${jwt.channel_id || "-"}`);
      if (!jwt.user_id) return res.json({ needsIdentity: true, botLogin: db.getBotAccount()?.login || null });
      res.set("Cache-Control", "no-store");
      res.json(bagFor(jwt.user_id));
    } catch (e) {
      console.warn(`[ext] bag failed ${e.status || 500}: ${e.message} origin=${req.headers.origin || "-"} auth=${req.headers.authorization ? "yes" : "no"}`);
      res.status(e.status || 500).json({ error: e.message });
    }
  });

  // Buy from the shop with Starchrom. Body: { item: "unit", qty: 3 }
  app.post("/ext/shop/buy", express.json({ limit: "1kb" }), (req, res) => {
    try {
      const jwt = auth(req);
      const row = db.q.getPlayer.get(jwt.user_id);
      if (!row) return res.status(404).json({ error: "no_player", message: "Catch your first deviation in chat with !secure to start playing." });
      let result;
      db.tx(() => {
        const p = game.loadPlayer(row.user_id, row.login, row.display);
        result = shop.purchase(p, req.body?.item, req.body?.qty);
        if (result.ok) game.savePlayer(p);
        result.player = playerInfo(p);
      })();
      if (!result.ok) return res.status(400).json({ error: result.error, max: result.max, cost: result.cost, player: result.player });
      console.log(`[ext] ${row.login} bought ${result.qty}x ${result.item.id} for ${result.cost}`);
      try { game.announcePurchase(row.user_id, result.item, result.qty); } catch (e) { console.warn("[ext] announce failed:", e.message); }
      res.json({ ok: true, item: result.item.id, qty: result.qty, cost: result.cost, player: result.player });
    } catch (e) {
      if (e.needsIdentity) return res.status(403).json({ error: "needs_identity" });
      console.warn(`[ext] buy failed ${e.status || 500}: ${e.message}`);
      res.status(e.status || 500).json({ error: e.status ? e.message : "server_error" });
    }
  });

  // Bits purchase: the panel sends Twitch's signed transaction receipt after useBits() completes.
  app.post("/ext/bits/complete", express.json({ limit: "8kb" }), async (req, res) => {
    if (!bits.live() && !bits.review()) { // still off: only owners may test (Hosted Test purchases are free)
      let login = null;
      try { login = db.q.getPlayer.get(auth(req).user_id)?.login; } catch {}
      if (!bits.isOwnerLogin(login)) return res.status(403).json({ error: "bits_disabled" });
    }
    try {
      // the viewer's panel token proves the request comes from our panel; the Twitch-signed receipt names the buyer,
      // so buying works before "Show my Securement Pods" (sharing identity) too (Twitch review 2026-10-26)
      const ptok = verifyExtJwt((req.headers.authorization || "").replace(/^Bearer\s+/i, ""));
      const receipt = verifyExtJwt(req.body?.receipt);
      const d = receipt.data || {};
      if (receipt.topic !== "bits_transaction_receipt" || !d.transactionId || !d.userId) return res.status(400).json({ error: "bad_receipt" });
      if (ptok.user_id && String(d.userId) !== String(ptok.user_id)) return res.status(403).json({ error: "wrong_user" });
      if (require("../shared/blocklist").isBlocked(d.userId)) return res.status(403).json({ error: "blocked" });
      const jwt = { user_id: String(d.userId), channel_id: ptok.channel_id };
      const pack = BITS_PACKS.find((x) => x.sku === d.product?.sku);
      if (!pack || Number(d.product?.cost?.amount) !== pack.bits) return res.status(400).json({ error: "unknown_product" });
      let row = db.q.getPlayer.get(jwt.user_id);
      if (!row) { // first time: buying with Bits signs you up (B 2026-10-20 — reviewers had never played)
        try {
          const u = (await require("../shared/twitch").helix("GET", "/users", { as: "app", query: { id: jwt.user_id } })).data?.[0];
          if (u) { game.loadPlayer(u.id, u.login, u.display_name); row = db.q.getPlayer.get(jwt.user_id); }
        } catch (e) { console.warn("[ext] bits signup lookup failed:", e.message); }
      }
      if (!row) return res.status(404).json({ error: "no_player" });
      let credited = false, player, starchrom = pack.starchrom || 0, repaired = null;
      db.tx(() => {
        const p = game.loadPlayer(row.user_id, row.login, row.display);
        // Artisan's Touch: repair the worn gloves to full; no gloves on = the Bits' worth in Starchrom (5 per Bit)
        let g = pack.repair ? game.bestGlove(p) : null;
        if (g && (p.glove_left || 0) >= g.catches) g = null; // already like new: same as no gloves
        if (pack.repair && !g) starchrom = pack.bits * 5;
        credited = db.q.addBitsTx.run(d.transactionId, row.user_id, pack.sku, pack.bits, starchrom, jwt.channel_id || null, Date.now()).changes === 1;
        if (credited) {
          if (g) { p.glove_left = Math.max(p.glove_left || 0, g.catches); repaired = g.name; }
          p.starchrom += starchrom; p.extra_cap = (p.extra_cap || 0) + (pack.capacity || 0); game.savePlayer(p);
          db.logPurchase(row.user_id, row.display, jwt.channel_id || p.last_channel,
            pack.repair ? `Artisan's Touch ${repaired ? `(repaired ${repaired})` : `(nothing to repair: ${starchrom.toLocaleString("en-US")} Starchrom)`} with ${pack.bits} Bits`
            : pack.capacity ? `+${pack.capacity} Securement Pods with ${pack.bits} Bits` : `${pack.starchrom.toLocaleString("en-US")} Starchrom with ${pack.bits} Bits`);
        }
        player = playerInfo(p);
      })();
      console.log(`[ext] bits ${credited ? "credited" : "duplicate"}: ${row.login} ${pack.sku} (${pack.bits} bits) tx=${d.transactionId}`);
      res.json({ ok: true, credited, starchrom, capacity: pack.capacity || 0, repaired, artisan: !!pack.repair, player });
    } catch (e) {
      if (e.needsIdentity) return res.status(403).json({ error: "needs_identity" });
      console.warn(`[ext] bits failed ${e.status || 500}: ${e.message}`);
      res.status(e.status || 500).json({ error: e.status ? e.message : "server_error" });
    }
  });

  // Destroy one of your specimens for Starchrom (only while you own more than one of that deviation)
  app.post("/ext/specimen/destroy", express.json({ limit: "1kb" }), (req, res) => {
    try {
      const jwt = auth(req);
      if (!db.q.getPlayer.get(jwt.user_id)) return res.status(404).json({ error: "no_player" });
      const r = game.destroySpecimen(jwt.user_id, req.body?.id);
      if (!r.ok) return res.status(400).json({ error: r.error });
      console.log(`[ext] ${r.p.login} destroyed a ${r.deviation} for ${r.gained} + ${r.units} unit(s)`);
      res.json({ ok: true, gained: r.gained, units: r.units, bag: bagFor(jwt.user_id) });
    } catch (e) {
      if (e.needsIdentity) return res.status(403).json({ error: "needs_identity" });
      console.warn(`[ext] destroy failed ${e.status || 500}: ${e.message}`);
      res.status(e.status || 500).json({ error: e.status ? e.message : "server_error" });
    }
  });
}

module.exports = { playerInfo, mount, verifyExtJwt, bagFor };
