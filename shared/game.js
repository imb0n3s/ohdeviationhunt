// game.js — the DeviationHunt rules: players, spawns, securing, shop, daily
const cfg = require("./config");
const db = require("./db");
const data = require("./data");
const packs = require("./packs");
// Collection Champions, shown after their name in chat and on every leaderboard (B 2026-12-31):
// ⭐ = every Once Human deviation, 🐾 = every Feralight creature, 👑 = the full collection (both). Only one shows.
let champQ = null;
const champMark = (once, species) => { const o = data.all().length, all = data.collection().length; return !o ? "" : once >= o && species >= all ? "👑" : once >= o ? "⭐" : all > o && species - once >= all - o ? "🐾" : ""; };
const champStar = (userId) => { try { champQ = champQ || require("./db").raw.prepare(`SELECT COUNT(DISTINCT deviation) n, COUNT(DISTINCT CASE WHEN instr(deviation,'-')=0 THEN deviation END) once FROM catches WHERE user_id=? AND ${packs.COUNTED_SQL()}`); const r = champQ.get(String(userId)), m = champMark(r.once, r.n); return m && ` ${m}`; } catch { return ""; } };
const traits = require("./traits");
const { TIERS, VARIANT, UNITS, ECONOMY, GLOVES, SOUP, GRENADES, GRENADE_PACK, unitKey, isChaos, isEpicVariant, variantRule } = require("./rarity");
// Binding Grenades helpers
const grenadeCount = (p, lvl) => Math.max(0, Number((p.grenades || {})[lvl]) || 0);
const grenadeTotal = (p) => GRENADES.reduce((n, g) => n + grenadeCount(p, g.level), 0);
const grenadeText = (p) => GRENADES.map((g) => `Lv.${g.level}×${grenadeCount(p, g.level)}`).join(" ");

const SC = "Starchrom";
const shopCatalog = require("./shop");
const fmt = (n) => Number(n).toLocaleString("en-US");

// ---------------- players ----------------

function loadPlayer(userId, login, display) {
  let p = db.q.getPlayer.get(userId);
  if (!p) {
    db.q.insertPlayer.run(userId, login, display, ECONOMY.starterStarchrom, JSON.stringify(ECONOMY.starterUnits), Date.now(), Date.now());
    p = db.q.getPlayer.get(userId);
    p.isNew = true;
  } else if (login && (p.login !== login || p.display !== display)) {
    db.q.touchPlayer.run(login, display, userId);
    p.login = login; p.display = display;
  }
  p.units = JSON.parse(p.units || "{}");
  try { p.grenades = JSON.parse(p.grenades || "{}"); } catch { p.grenades = {}; }
  try { p.gloves = JSON.parse(p.gloves || "[]"); } catch { p.gloves = []; }
  if (p.gloves.length > 1) { const top = GLOVES.filter((g) => p.gloves.includes(g.id)).sort((a, b) => b.bonus - a.bonus)[0]; p.gloves = top ? [top.id] : []; } // one pair only
  { const g = GLOVES.find((x) => p.gloves.includes(x.id)); if (!g) p.glove_left = -1; else if (!(p.glove_left > 0)) p.glove_left = g.catches; } // older pairs start with a full count
  // older saves had Advanced/Elite/Anomaly units: fold them into plain Securement Units
  for (const k of ["advanced", "elite", "anomaly"]) if (p.units[k]) { p.units.standard = (p.units.standard || 0) + p.units[k]; delete p.units[k]; }
  return p;
}

const HOUR = 3600 * 1000;
const pctTxt = (x) => `${+(x * 100).toFixed(2)}%`;
// Hourly free units run only while the stream the player did !daily in is still live.
// index.js tells us each live channel's current Twitch stream id.
let streamOf = () => null;
const dayKey = (ms) => new Date(ms).toLocaleDateString("en-CA", { timeZone: ECONOMY.dailyResetTz });
const hasCaught = (userId) => !!db.q.hasCaught.get(userId);
// New players (B 2026-12-28): which of their first ECONOMY.newPlayerSureDays Central days today is (1-based), else 0
function newPlayerDay(p, now = Date.now()) {
  const n = ECONOMY.newPlayerSureDays || 0;
  if (!n || !p.created_at) return 0;
  const d = Math.round((Date.parse(`${dayKey(now)}T12:00:00Z`) - Date.parse(`${dayKey(p.created_at)}T12:00:00Z`)) / 864e5) + 1;
  return d >= 1 && d <= n ? d : 0;
}
// did this player secure a deviation themselves today (Central)? from the throw log (traded-in specimens don't count)
const caughtToday = (userId, now = Date.now()) => db.raw.prepare(`SELECT at FROM throw_log WHERE user_id=? AND caught=1 AND at>=?`).all(userId, now - 26 * HOUR).some((r) => dayKey(r.at) === dayKey(now));
// the calendar day before a dayKey ("2026-12-22" -> "2026-12-21")
const dayBefore = (key) => { const d = new Date(`${key}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
const streakBonus = (n) => Math.min(ECONOMY.streak.max, ECONOMY.streak.perDay * Math.max(0, n - 1));
// where to play when your streamer is offline: the always-on 24/7 channel
// B 2026-12-28: never point viewers in a streamer's chat to the 24/7 stream ("most streamers won't like promo to another twitch stream")
const allDayLink = () => "";
// B 2026-12-28: where the 24/7 link was, point players to their own Securement Pods page instead (view / scrap / trade)
const podsLink = (login) => login ? `${require("./config").BASE_URL}/u/${String(login).toLowerCase()}` : "";
function dailyToday(userId) { const last = db.q.lastDaily.get(userId)?.at; return !!last && dayKey(last) === dayKey(Date.now()); }
function setStreamLookup(fn) { streamOf = fn; }
// Hourly perks belong to ONE live stream: the one where !hourly, the first !secure or !daily switched them on
// (B 2026-10-07). In another channel — or the next broadcast — the player types !hourly there to move them.
// switch hourly perks on for the stream in this channel (first one lands an hour later).
// true = just switched on here, false = already on here / channel not live
function startHourly(userId, login, display, bid) {
  const stream = bid ? streamOf(bid) : null;
  if (!stream) return false;
  const row = db.q.getPlayer.get(userId) || loadPlayer(userId, login, display);
  if (row.hourly_stream === stream) return false;
  const now = Date.now();
  // moving from another stream with a running timer: carry the timer over instead of restarting the hour,
  // so hopping between channels never costs the hourly unit (OldManSauce, B 2026-10-08). Still one stream at a time.
  const carry = row.hourly_stream && row.last_unit_at > now - HOUR && row.last_unit_at <= now;
  db.q.setHourlyOn.run(now, carry ? row.last_unit_at : now, stream, userId);
  return true;
}
// one-liner for the !secure reply (B 2026-10-21: throw replies kept short)
const HOURLY_ON_SHORT = (userId) => {
  const row = userId && db.q.getPlayer.get(userId);
  const mins = row ? Math.max(1, Math.ceil(((row.last_unit_at || Date.now()) + HOUR - Date.now()) / 60000)) : 60;
  return `⏰ Hourly perks on here (next in ${mins}m)`;
};
const HOURLY_ON_TEXT = (userId) => {
  const row = userId && db.q.getPlayer.get(userId);
  const mins = row ? Math.max(1, Math.ceil(((row.last_unit_at || Date.now()) + HOUR - Date.now()) / 60000)) : 60;
  return mins < 60
    ? `⏰ Your hourly perks moved to this stream — next free Securement Unit + ${ECONOMY.hourlyStarchrom} Starchrom in ${mins}m.`
    : `⏰ Hourly perks on for this stream: +${ECONOMY.hourlyUnits} free Securement Unit and +${ECONOMY.hourlyStarchrom} Starchrom every hour while you're here (first one in 60m). Going to another channel? Type !hourly there to turn them on in that stream.`;
};
// !hourlycheck (mods/streamer): everyone whose hourly timer is running in this channel right now,
// soonest next unit first. Returns one or more chat messages (Twitch caps a message at 500 characters).
function hourlyCheck(bid) {
  if (!bid || !streamOf(bid)) return ["⏰ Hourly timers only run while the stream is live."];
  const list = db.q.playersInChannel.all(bid).filter((r) => hourlyOn(r))
    .map((r) => ({ name: r.display, mins: Math.max(1, Math.ceil(((r.last_unit_at || Date.now()) + HOUR - Date.now()) / 60000)) }))
    .sort((a, b) => a.mins - b.mins || a.name.localeCompare(b.name));
  if (!list.length) return ["⏰ Nobody's hourly timer is running here right now. Viewers start it with !hourly, !secure or !daily."];
  const out = []; let cur = `⏰ Hourly timers running here (${list.length}): `, first = true;
  for (const x of list) {
    const item = `${x.name} (${x.mins}m)`;
    if (!first && (cur + " · " + item).length > 480) { out.push(cur); cur = "⏰ …" + item; continue; }
    cur += (first ? "" : " · ") + item; first = false;
  }
  out.push(cur);
  return out;
}
// !timercheck: when is MY next free hourly unit?
function timerCheck(userId, login, display) {
  const p = loadPlayer(userId, login, display);
  if (!hourlyOn(p)) return `@${display} your hourly timer isn't on in this stream — type !hourly here to start it (your first !secure or !daily here starts it too). It runs in one stream at a time.`;
  return `@${display} ⏰ your next free Securement Unit + ${ECONOMY.hourlyStarchrom} Starchrom arrives in ${nextUnitIn(p)} (hourly perks are on for this stream).`;
}
function hourly(userId, login, display, bid) {
  if (!bid || !streamOf(bid)) return `@${display} !hourly only works while the stream is live. If the stream just started, Twitch can take a minute or two to show it as live — try again shortly.`;
  if (startHourly(userId, login, display, bid)) return `@${display} ${HOURLY_ON_TEXT(userId)} Don't forget !daily for a free supply drop.`;
  const p = loadPlayer(userId, login, display);
  return `@${display} your hourly perks are already on for this stream — next free Securement Unit + ${ECONOMY.hourlyStarchrom} Starchrom in ${nextUnitIn(p)}. Going to another channel? Type !hourly there to turn them on in that stream.`;
}
let announce = () => {};
function setAnnouncer(fn) { announce = fn; }

// Shop purchases made in the Twitch panel or on the website (not Securement Units) get a shout-out
// in the chat the buyer is playing in right now — the channel of their last game command, only while it's live.
function announcePurchase(userId, item, qty = 1) {
  if (!item || item.id === "unit" || item.kind === "units") return false;
  const row = db.q.getPlayer.get(userId);
  const ch = row?.last_channel;
  if (!ch || !streamOf(ch) || !db.getChannel(ch)?.enabled) return false;
  const what = item.kind === "gloves" ? `${item.name} (+${Math.round((item.bonus || 0) * 100)}% capture on every throw)` : item.kind === "soup" ? `${qty > 1 ? `${qty} bowls of ` : "a bowl of "}${item.name} (+${item.bonus * 100}% capture for ${qty > 1 ? `${qty} hours` : "1 hour"})` : `${qty > 1 ? `${qty}× ` : ""}${item.name}`;
  announce(ch, `🛒 @${row.display} just bought ${what} from the Shop! ${item.kind === "gloves" ? "🧤" : item.kind === "soup" ? "🍲" : "🎉"}`);
  return true;
}
// Hourly free units run while the player (a) switched them on today (!daily, !hourly or !secure) and (b) is in a live
// stream: the channel of their latest game command, during that same broadcast. It's a single
// "current stream", so watching several streams never earns more; switching streams keeps the timer.
const hourlyOn = (p) => { const cur = streamOf(p.last_channel); return !!cur && p.active_stream === cur && p.hourly_stream === cur; };

// for the panel: is the hourly timer running, and when does the next free unit land?
function hourlyStatus(p) {
  if (!hourlyOn(p)) return { state: "needs_daily" }; // panel: "Type !daily in a live stream to start…" (still true)
  return { state: "running", at: (p.last_unit_at || Date.now()) + HOUR };
}

function nextUnitIn(p) {
  if (!hourlyOn(p)) return "once you type !hourly in the live stream you're watching";
  const ms = (p.last_unit_at || Date.now()) + HOUR - Date.now();
  return `${Math.max(1, Math.ceil(ms / 60000))}m`;
}

function savePlayer(p) {
  db.q.savePlayer.run({ user_id: p.user_id, starchrom: p.starchrom, units: JSON.stringify(p.units), last_daily: p.last_daily, attempts: p.attempts, last_unit_at: p.last_unit_at || Date.now(), gloves: JSON.stringify(p.gloves || []), extra_cap: p.extra_cap || 0, soup_until: p.soup_until || 0, glove_left: p.glove_left ?? -1, grenades: JSON.stringify(p.grenades || {}), daily_streak: p.daily_streak || 0 });
}

// "303 Starchrom | 21 deviations (12/61 unique)" — used where the full unit list is too noisy
function bagText(p) {
  const c = collectionSummary(p.user_id);
  return `${fmt(p.starchrom)} ${SC} | ${c.total} deviation${c.total === 1 ? "" : "s"} (${c.species}/${data.collection().length} unique) — see your deviations, ratings & traits: ${cfg.BASE_URL}/u/${p.login}`;
}

function unitsText(p) {
  const parts = [`${p.units.standard || 0} Securement Units`, `Binding Grenades ${grenadeText(p)}`];
  return `${fmt(p.starchrom)} ${SC} | ${parts.join(", ")}`;
}

// ---------------- spawns ----------------

function weightedPick(items, weightOf) {
  const total = items.reduce((s, x) => s + weightOf(x), 0);
  let r = Math.random() * total;
  for (const x of items) { r -= weightOf(x); if (r <= 0) return x; }
  return items[items.length - 1];
}

// Pick a deviation: first a rarity tier by weight, then a deviation in it, then maybe a variant
// Epic Legendary (B 2027-01-01: "Change Shatterveil to Epic Legendary. Those only show up once every 3 months" + "Also change Rebecca -
// Aberrant Progeny to same chance"): each Epic Legendary (a pack creature with rarity "epiclegendary", or an Epic Legendary variation,
// rarity.js VARIANT.epic) spawns ONCE across the whole game every ~3 months, on its own clock. Setting "epiclegend:next:<key>" = epoch
// ms when it is due (first time: a random moment in the next 90 days); from then each spawn on a channel that has it gets a 1-in-25
// chance, and the first hit claims it (db transaction, so two channels can't both get it) and moves its "next" 90 days on.
// Log: "epiclegend:last:<key>" = {bid, at}.
const EPIC_LEGEND = { tier: "epiclegendary", everyMs: 90 * 86400e3, chance: 1 / 25 };
const epicKey = (o) => (o.variant ? `${o.dev.id}:${o.variant.name}` : o.dev.id);
function epicLegendNext(key) {
  let n = parseInt(db.getSetting(`epiclegend:next:${key}`) || "", 10);
  if (!(n > 0)) { n = Date.now() + Math.floor(Math.random() * EPIC_LEGEND.everyMs); db.setSetting(`epiclegend:next:${key}`, String(n)); }
  return n;
}
function epicLegends(all) {
  const out = [];
  for (const dev of all) {
    if (dev.rarity === EPIC_LEGEND.tier) out.push({ dev, variant: null });
    for (const v of dev.variants || []) if (isEpicVariant(v)) out.push({ dev, variant: v });
  }
  return out;
}
function rollEpicLegend(bid, all) {
  for (const o of epicLegends(all)) {
    const key = epicKey(o);
    if (Date.now() < epicLegendNext(key) || Math.random() >= EPIC_LEGEND.chance) continue;
    const won = db.tx(() => {
      if (Date.now() < parseInt(db.getSetting(`epiclegend:next:${key}`) || "0", 10)) return false;
      db.setSetting(`epiclegend:next:${key}`, String(Date.now() + EPIC_LEGEND.everyMs));
      db.setSetting(`epiclegend:last:${key}`, JSON.stringify({ bid: String(bid), at: Date.now() }));
      return true;
    })();
    if (won) { console.log(`[epiclegend] ${key} spawns on ${bid}`); return o; }
  }
  return null;
}

function rollSpawn(bid) {
  const all = data.forChannel(bid);
  if (!all.length) return null;
  const epic = rollEpicLegend(bid, all);
  if (epic) return epic;
  // the Chaos variation is its own 1-in-375 roll across every spawn
  const chaosDevs = all.filter((d) => d.variants.some(isChaos));
  if (chaosDevs.length && Math.random() < VARIANT.chaos.chance) {
    const dev = chaosDevs[Math.floor(Math.random() * chaosDevs.length)];
    return { dev, variant: dev.variants.find(isChaos) };
  }
  const tiersPresent = Object.keys(TIERS).filter((t) => TIERS[t].weight > 0 && all.some((d) => d.rarity === t)); // never the Epic Legendary tier (its own roll above)
  const own = packs.forChannel(bid)?.weights || {}; // a creature pack can have its own tier odds (Feralight: Legendary 2%)
  const tier = weightedPick(tiersPresent, (t) => own[t] || TIERS[t].weight);
  const pool = all.filter((d) => d.rarity === tier);
  const dev = pool[Math.floor(Math.random() * pool.length)];
  let variant = null;
  const skins = dev.variants.filter((v) => v.kind === "skin");
  const vars = dev.variants.filter((v) => v.kind === "variation" && !isChaos(v) && !isEpicVariant(v)); // Chaos and Epic Legendary only come from their own rolls
  const r = Math.random();
  if (skins.length && r < VARIANT.skin.chance) variant = skins[Math.floor(Math.random() * skins.length)];
  else if (vars.length && r < VARIANT.skin.chance + VARIANT.variation.chance) variant = vars[Math.floor(Math.random() * vars.length)];
  return { dev, variant }; // the variant stays secret until the result is posted
}

// Owner "next spawn for everyone" (B 2026-10-24): setting nextspawn = {dev, variant, until, done:[bids]} —
// every channel's NEXT spawn (before `until`) is that deviation/variant, once per channel. Set on /admin/nextspawn.
const NEXT_KEY = "nextspawn";
function forcedNext() {
  try { const f = JSON.parse(db.getSetting(NEXT_KEY) || "null"); return f && f.until > Date.now() ? f : null; } catch { return null; }
}
function setForcedNext(devId, variantName, hours = 3) {
  if (!devId) { db.setSetting(NEXT_KEY, ""); return null; }
  const dev = data.get(devId);
  if (!dev) throw new Error("no such deviation");
  const v = variantName ? dev.variants.find((x) => x.name === variantName) : null;
  if (variantName && !v) throw new Error("no such variation/skin");
  const f = { dev: dev.id, variant: v ? v.name : null, until: Date.now() + hours * 3600 * 1000, done: [] };
  db.setSetting(NEXT_KEY, JSON.stringify(f));
  return f;
}
function takeForcedNext(bid) {
  if (packs.forChannel(bid)) return null; // the owner's pick is a Once Human deviation: not for a channel on another pack
  const f = forcedNext();
  if (!f || f.done.includes(String(bid))) return null;
  const dev = data.get(f.dev);
  if (!dev) return null;
  f.done.push(String(bid));
  db.setSetting(NEXT_KEY, JSON.stringify(f));
  return { dev, variant: f.variant ? dev.variants.find((x) => x.name === f.variant) || null : null };
}

// a random Legendary (variation/skin/Chaos), weighted like natural spawns — for imbon3s's "!spawn legendary"
function rollLegendarySpawn(bid) {
  const opts = [];
  for (const dev of data.forChannel(bid)) for (const v of dev.variants) {
    if (isEpicVariant(v)) continue; // Epic Legendary: only its own once-every-3-months roll, never in Takeovers or Legendary Hour
    const w = isChaos(v) ? VARIANT.chaos.chance : v.kind === "skin" ? VARIANT.skin.chance : VARIANT.variation.chance;
    opts.push({ dev, variant: v, w });
  }
  if (opts.length) return weightedPick(opts, (o) => o.w);
  // a creature pack without variations/skins (Feralight): its Legendary-tier creatures, so Takeovers and Legendary Hour still count there
  const top = packs.forChannel(bid)?.creatures.filter((d) => d.rarity === "legendary") || [];
  return top.length ? { dev: top[Math.floor(Math.random() * top.length)], variant: null } : null;
}

// Legendary Hour (B 2026-12-10): every spawn on ALL channels is a Legendary (variation/skin/Chaos)
// from 18:00 to 19:00 Central, every day through 2027-01-02. Setting "legendhour" = {from, to, until} overrides.
// Legendary Takeover (B 2026-12-19): one channel gets ONLY Legendary spawns until a time (setting "takeover:<bid>" = epoch ms).
// Spawn timer (B 2026-12-24): 24/7 channel fixed at 5 minutes; every other channel 7 by default, and the streamer can pick 5–15
// (1-minute steps) in the Streamer Hub (setting "spawnmin:<bid>"). Applies from the next spawn.
const SPAWN_MIN = 5, SPAWN_MAX = 15, SPAWN_DEFAULT = 7;
const spawnMinutes = (bid) => {
  if (String(bid) === String(db.getBotAccount()?.user_id || "")) return 5;
  const m = parseInt(db.getSetting(`spawnmin:${bid}`) || "", 10);
  return m >= SPAWN_MIN && m <= SPAWN_MAX ? m : SPAWN_DEFAULT;
};
const setSpawnMinutes = (bid, m) => { m = parseInt(m, 10); if (!(m >= SPAWN_MIN && m <= SPAWN_MAX)) return false; db.setSetting(`spawnmin:${bid}`, String(m)); return true; };
function takeoverUntil(bid) {
  // Christmas (B 2026-12-21): the whole of Dec 25 (Central) the 24/7 channel spawns ONLY Legendaries
  if (String(bid) === String(db.getBotAccount()?.user_id || "") && christmasDay()) return Date.now() + 60000;
  return Number(db.getSetting(`takeover:${bid}`) || 0);
}
function christmasDay(now = Date.now()) { return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date(now)) === "2026-12-25"; }
function startTakeover(bid, hours = 3) { const until = Date.now() + hours * 3600e3; db.setSetting(`takeover:${bid}`, String(until)); return until; }
const LEGEND_HOUR_DEFAULT = { from: 18, to: 19, until: "2027-01-02" };
function legendaryHourOn(now = Date.now()) {
  let c = LEGEND_HOUR_DEFAULT;
  try { const x = JSON.parse(db.getSetting("legendhour") || "null"); if (x) c = x; } catch {}
  if (!c || !c.until) return false;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(now)).map((p) => [p.type, p.value]));
  const day = `${parts.year}-${parts.month}-${parts.day}`, hour = Number(parts.hour);
  return day <= c.until && hour >= c.from && hour < c.to;
}

const variantLabel = (v) => (isEpicVariant(v) ? `💎 Epic Legendary Variation: ${v.name}` : isChaos(v) ? "🌀 Chaos Variation" : `✨ ${v.kind === "skin" ? "Skin" : "Variation"}: ${v.name}`);

// "P4·M2", with a star for a perfect 5/5
const ratingTag = (sp) => `${sp.power}/${sp.mood}${sp.power === 5 && sp.mood === 5 ? " ⭐" : ""}`;

// what players see: always the normal deviation — a variation/skin is only revealed in the result
// a variation/skin is named in chat from the start unless the channel turned on "!hunt surprise on"
// (then chat AND the OBS Source show the normal deviation until the result) — B 2026-10-05
const isRevealed = (bid, s) => !!s.variant && db.getSetting(`surprise:${bid}`) !== "on";
// B 2026-12-31: the Legendary pool (!donate) also opens for Legendary creatures from a pack (Feralight, e.g. Zenithram), not only Variations/Skins
const isEpicLegend = (s) => !!(s && s.dev && (s.dev.rarity === "epiclegendary" || isEpicVariant(s.variant)));
const packLegendary = (s) => !!(s.dev && s.dev.pack && (s.dev.rarity === "legendary" || isEpicLegend(s)));
const poolOpen = (bid, s) => isRevealed(bid, s) || packLegendary(s);
function spawnName(s, bid) { return bid !== undefined && isRevealed(bid, s) ? `${s.dev.name} (${variantLabel(s.variant)})` : s.dev.name; }
const logName = (s) => (s.variant ? `${s.dev.name} — ${s.variant.name}` : s.dev.name);

// the best gloves a player owns (null if none)
const unitCap = (p) => shopCatalog.unitCap(p);
const podsUsed = (p) => shopCatalog.podsUsed(p);
const unitRoom = (p) => Math.max(0, unitCap(p) - podsUsed(p));
// free units (hourly, !daily) stop at ECONOMY.freeUnitCap Pods; after that it's Starchrom only, up to the full cap (B 2026-10-10)
const freeRoom = (p) => Math.max(0, Math.min(unitRoom(p), ECONOMY.freeUnitCap - podsUsed(p)));

// Capture Soup: minutes left (0 = none active)
const soupLeftMin = (p, now = Date.now()) => Math.max(0, Math.ceil(((p.soup_until || 0) - now) / 60000));

function bestGlove(p) {
  let best = null;
  for (const g of GLOVES) if ((p.gloves || []).includes(g.id) && (!best || g.bonus > best.bonus)) best = g;
  return best;
}

function catchChance(s, unit, bonus = 0) {
  // variations and skins are always Legendary with their own flat capture rate
  const v = variantRule(s.variant);
  if (v) return Math.min(ECONOMY.maxCatchChance, v.catch + bonus);
  const c = TIERS[s.dev.rarity].catch * UNITS[unit].mult;
  return Math.min(ECONOMY.maxCatchChance, c + bonus);
}

function rewardFor(s) {
  const v = variantRule(s.variant);
  if (v) return TIERS[v.rarity].reward * v.rewardMult;
  return TIERS[s.dev.rarity].reward;
}

function spawnAnnouncement(s, bid) {
  // surprise mode on: never says if it's a variation/skin (the result reveals it); off: says so right away
  if (isEpicLegend(s) && (!s.variant || isRevealed(bid, s))) return `🚨💎 AN EPIC LEGENDARY ${s.variant ? `${s.dev.name} (${variantLabel(s.variant)})` : s.dev.name} has been spotted in chat! These only show up once every 3 months. Type !secure within ${cfg.SPAWN_WINDOW_SECONDS}s to catch it. 💰 To add to the ${fmt(ECONOMY.legendaryPoolGoal)} ${SC} pool for a 100% catch rate, donate up to ${fmt(ECONOMY.legendaryPoolMax)} ${SC} using !donate <amount>`;
  if (isRevealed(bid, s)) return `👀 A 🌟 LEGENDARY ${s.dev.name} (${variantLabel(s.variant)}) has been spotted in chat! Type !secure within ${cfg.SPAWN_WINDOW_SECONDS}s to catch it. 💰 To add to the ${fmt(ECONOMY.legendaryPoolGoal)} ${SC} pool for a 100% catch rate, donate up to ${fmt(ECONOMY.legendaryPoolMax)} ${SC} using !donate <amount>`;
  if (packLegendary(s)) return `👀 A 🌟 LEGENDARY ${s.dev.name} has been spotted in chat! Type !secure within ${cfg.SPAWN_WINDOW_SECONDS}s to catch it. 💰 To add to the ${fmt(ECONOMY.legendaryPoolGoal)} ${SC} pool for a 100% catch rate, donate up to ${fmt(ECONOMY.legendaryPoolMax)} ${SC} using !donate <amount>`;
  return `👀 A ${s.dev.name} has been spotted in chat! Type !secure within ${cfg.SPAWN_WINDOW_SECONDS}s to catch it.`;
}

const RESTORE_GRACE_S = 60; // after a restart, a loose deviation gets at least this long again

// Per-channel spawn state lives in memory; the result goes to SQLite when it resolves
class Spawns {
  constructor(send) {
    this.send = send;              // (broadcasterId, text) => Promise
    this.active = new Map();       // bid -> { dev, variant, endsAt, attempts: Map(userId -> {name, unit}) , timer }
    this.nextAt = new Map();       // bid -> ts of the next spawn
    this.nextFrom = new Map();     // bid -> when that wait started (the OBS progress bar fills from here to nextAt)
    this.lastChat = new Map();     // bid -> ts of the last viewer message
    this.live = new Set();         // bids currently live
    this.lastResult = new Map();   // bid -> who caught the last spawn (for the OBS source results card)
    this.closed = new Map();       // bid -> { at, name, told:Set } the moment the last spawn could no longer be captured
    this.overlaySeen = new Map();  // bid -> ts the channel's OBS Source last polled (it's on their stream)
  }

  // Twitch video runs a few seconds behind chat, so on channels showing the OBS Source the result
  // message waits until the "who caught it" card is on stream. No overlay = no delay.
  overlayOn(bid) { return Date.now() - (this.overlaySeen.get(bid) || 0) < 60000; }
  // mods can turn off the "spotted in chat" chat message (OBS Source only); results always post
  spawnChatOff(bid) { return db.getSetting(`spawnchat:${bid}`) === "off"; }
  chatDelayMs(bid) {
    if (!(Date.now() - (this.overlaySeen.get(bid) || 0) < 60000)) return 0;
    const v = db.getSetting(`chatdelay:${bid}`);
    const sec = v === null ? cfg.RESULT_CHAT_DELAY_SECONDS : Number(v);
    return Math.max(0, Math.min(30, sec || 0)) * 1000;
  }
  sendResult(bid, text) {
    const wait = this.chatDelayMs(bid);
    if (!wait) return this.send(bid, text);
    setTimeout(() => Promise.resolve(this.send(bid, text)).catch((e) => console.error("[resolve] delayed send", e.message)), wait);
  }

  // the bot's own channel (24/7 stream) keeps spawning with a quiet chat; any channel can opt in with setting alwayson:<bid>=on
  alwaysOn(bid) { return bid === db.getBotAccount()?.user_id || db.getSetting(`alwayson:${bid}`) === "on"; }

  noteChat(bid) { this.lastChat.set(bid, Date.now()); }

  // ---- persistence: a loose deviation survives restarts/redeploys ----
  persist(bid) {
    const s = this.active.get(bid);
    if (!s) return db.q.deleteActive.run(bid);
    db.q.saveActive.run(bid, JSON.stringify({ dev: s.dev.id, variant: s.variant ? { name: s.variant.name, kind: s.variant.kind, ...(s.variant.epic ? { epic: true } : {}) } : null, endsAt: s.endsAt, attempts: [...s.attempts], warned: [...s.warned], legendary: s.legendary || null, pool: s.pool ? [...s.pool] : [] }));
  }

  // called once at startup: bring back loose deviations and finish any that ran out while we were down
  restore() {
    for (const row of db.q.listActive.all()) {
      try {
        const d = JSON.parse(row.data);
        const dev = data.get(d.dev);
        if (!dev) { db.q.deleteActive.run(row.broadcaster_id); continue; }
        const variant = d.variant ? dev.variants.find((v) => v.name === d.variant.name) || d.variant : null;
        const s = { dev, variant, endsAt: d.endsAt, attempts: new Map(d.attempts), warned: new Set(d.warned), legendary: d.legendary || null, pool: new Map(d.pool || []) };
        const bid = row.broadcaster_id;
        // chat typed while the bot was restarting never arrived, so give everyone a fresh chance:
        // at least RESTORE_GRACE seconds from now, and tell the channel it's still loose
        const graceMs = RESTORE_GRACE_S * 1000;
        const extended = d.endsAt - Date.now() < graceMs;
        if (extended) s.endsAt = Date.now() + graceMs;
        const wait = Math.max(2000, s.endsAt - Date.now());
        if (extended || d.endsAt > Date.now()) setTimeout(() => {
          if (this.active.get(bid) !== s) return;
          const left = Math.max(1, Math.round((s.endsAt - Date.now()) / 1000));
          Promise.resolve(this.send(bid, `🔄 The bot just restarted — the ${spawnName(s, bid)} is still loose! If you typed !secure in the last minute, type it again. You have ${left}s.`)).catch(() => {});
        }, 5000);
        s.timer = setTimeout(() => this.resolve(bid).catch((e) => console.error("[resolve]", e)), wait);
        this.active.set(bid, s);
    this.persist(bid);
        console.log(`[spawn] restored ${bid}: ${logName(s)}, ${s.attempts.size} throws, resolving in ${Math.round(wait / 1000)}s`);
      } catch (e) {
        console.error("[spawn] restore failed:", e.message);
        db.q.deleteActive.run(row.broadcaster_id);
      }
    }
  }

  // Fixed spawn timer (B 2026-12-22): every 7 minutes on every channel, every 5 minutes on the 24/7 channel. Nobody can change it.
  intervalMs(bid) { return spawnMinutes(bid) * 60 * 1000; }

  scheduleNext(bid, fromNow) { this.nextFrom.set(bid, Date.now()); this.nextAt.set(bid, Date.now() + (fromNow ?? this.intervalMs(bid))); }

  setLive(bid, isLive) {
    const was = this.live.has(bid);
    if (isLive && !was) { this.live.add(bid); this.scheduleNext(bid, Math.min(this.intervalMs(bid), 3 * 60 * 1000)); }
    if (!isLive && was) { this.live.delete(bid); this.nextAt.delete(bid); }
  }

  // called every ~15s
  tick() {
    if (cfg.PAUSED) return;
    const now = Date.now();
    for (const ch of db.listEnabledChannels()) {
      const bid = ch.broadcaster_id;
      if (!ch.spawns_on || this.active.has(bid)) continue;
      if (!cfg.SPAWN_OFFLINE && !this.live.has(bid)) continue;
      if (!this.nextAt.has(bid)) this.scheduleNext(bid);
      if (now < this.nextAt.get(bid)) continue;
      // only spawn if people are actually chatting (not on always-on channels like the 24/7 stream)
      if (!this.alwaysOn(bid) && now - (this.lastChat.get(bid) || 0) > cfg.ACTIVITY_WINDOW_MIN * 60 * 1000) { this.scheduleNext(bid, 60 * 1000); continue; }
      this.spawn(bid).catch((e) => console.error(`[spawn] ${bid} failed:`, e.message));
    }
  }

  // pick: optional deviation (from !hunt spawn <name>) — spawns that one, no variant
  async spawn(bid, forced, pick = null) {
    if (cfg.PAUSED) return { error: "paused" };
    if (this.active.has(bid)) return { error: "already" };
    // pick: a deviation, or { dev, variant } from !hunt spawn <deviation> <variation/skin>
    // NEW STREAMER WELCOME (B 2026-12-24): a channel new to the game gets its first 3 hours live as a Legendary Takeover,
    // starting with its first spawn while live. Setting "welcome3h:<bid>" = "pending" (set on !join / website Add) -> "done".
    let welcomeMsg = null;
    try {
      if (!pick && this.live.has(bid) && db.getSetting(`welcome3h:${bid}`) === "pending") {
        db.setSetting(`welcome3h:${bid}`, "done:" + Date.now());
        const until = Math.max(Date.now(), takeoverUntil(bid)) + 3 * 3600e3;
        db.setSetting(`takeover:${bid}`, String(until));
        const ch = db.getChannel(bid), cfg = require("./config");
        welcomeMsg = `🎉 Thank you for having DeviationHunt in your stream, @${ch?.display_name || ch?.login || "streamer"}! As a welcome gift, the next 3 hours are a 🌟 LEGENDARY TAKEOVER: every deviation spotted in this chat is a Legendary! Join our Discord for updates or questions: ${cfg.DISCORD_URL}`;
        console.log(`[welcome] ${ch?.login} 3h Legendary Takeover started`);
      }
    } catch (e) { console.error("[welcome]", e.message); }
    const s = pick ? (pick.dev ? { dev: pick.dev, variant: pick.variant || null } : { dev: pick, variant: null }) : (takeForcedNext(bid) || ((legendaryHourOn() || takeoverUntil(bid) > Date.now()) && rollLegendarySpawn(bid)) || rollSpawn(bid));
    if (s) s.legendary = s.dev.noTraits ? null : traits.rollLegendary(s.dev.name, s.dev.category); // hidden 1-in-400 Legendary trait, never announced
    if (!s) { if (welcomeMsg) db.setSetting(`welcome3h:${bid}`, "pending"); return { error: "nodata" }; }
    s.attempts = new Map();
    s.warned = new Set();
    s.pool = new Map(); // Legendary pool: userId -> { display, amount }
    // With the OBS Source on stream it shows up on screen first and chat hears about it after the
    // chat delay (stream video lags chat). Behind the scenes the window is extended by that delay so
    // chat still gets the full SPAWN_WINDOW_SECONDS; the overlay and chat both just show the normal time.
    const delay = this.chatDelayMs(bid);
    s.windowMs = cfg.SPAWN_WINDOW_SECONDS * 1000 + delay;
    s.endsAt = Date.now() + s.windowMs;
    s.shownEndsAt = s.endsAt - delay; // the OBS Source counts down the normal window; the extra time is silent
    s.timer = setTimeout(() => this.resolve(bid).catch((e) => console.error("[resolve]", e)), s.windowMs);
    this.active.set(bid, s);
    this.persist(bid);
    this.scheduleNext(bid, Math.max(this.intervalMs(bid), s.windowMs + 5000)); // spawn to spawn = the fixed timer (B 2026-12-22)
    console.log(`[spawn] ${bid}: ${logName(s)} (${s.dev.rarity})${forced ? " [forced]" : ""}${delay ? ` [chat in ${delay / 1000}s]` : ""}`);
    // "!hunt spawnchat off": with the OBS Source on stream, the spawn is only shown on screen (results still post in chat)
    if (this.spawnChatOff(bid) && this.overlayOn(bid)) { /* quiet spawn: OBS only */ }
    else if (!delay) await this.send(bid, spawnAnnouncement(s, bid));
    else setTimeout(() => { if (this.active.get(bid) === s && !(this.spawnChatOff(bid) && this.overlayOn(bid))) Promise.resolve(this.send(bid, spawnAnnouncement(s, bid))).catch((e) => console.error("[spawn] delayed send", e.message)); }, delay);
    if (welcomeMsg) Promise.resolve(this.send(bid, welcomeMsg)).catch((e) => console.error("[welcome] send", e.message));
    // referral reminder after the first spawn of a stream, every 5 streams (B 2026-12-23)
    try {
      const msg = this.live.has(bid) ? require("./referral").streamReminder(bid, this.streamInfo?.get(bid)?.startedAt) : null;
      if (msg) setTimeout(() => Promise.resolve(this.send(bid, msg)).catch((e) => console.error("[referral] reminder", e.message)), delay + 8000);
    } catch (e) { console.error("[referral] reminder", e.message); }
    return { spawn: s };
  }

  // ---- Legendary pool (B 2026-10-08) ----
  poolTotal(s) { let t = 0; for (const d of (s.pool || new Map()).values()) t += d.amount; return t; }
  poolFull(s) { return this.poolTotal(s) >= ECONOMY.legendaryPoolGoal; }
  // catch bonus for donors while the pool isn't full: +1.75% per donor
  poolBonus(s) { return (s.pool ? s.pool.size : 0) * ECONOMY.legendaryPoolPerDonor; }
  poolState(bid) {
    const s = this.active.get(bid);
    if (!s || !poolOpen(bid, s)) return null;
    return { total: this.poolTotal(s), goal: ECONOMY.legendaryPoolGoal, donors: (s.pool || new Map()).size, full: this.poolFull(s), bonus: this.poolBonus(s) };
  }
  // !donate <amount|max> while a Legendary is loose. Returns a reply (or null).
  donate(bid, userId, login, display, amountWord) {
    const s = this.active.get(bid);
    if (!s) return null;
    const warn = (msg) => { const k = `pool:${userId}:${msg.slice(0, 20)}`; if (s.warned.has(k)) return null; s.warned.add(k); return msg; };
    if (!poolOpen(bid, s)) return warn(`@${display} the Legendary pool only opens when a 🌟 Legendary is spotted.`);
    const goal = ECONOMY.legendaryPoolGoal, max = ECONOMY.legendaryPoolMax;
    const total = this.poolTotal(s);
    if (total >= goal) return warn(`@${display} the pool is already full! Donors who throw !secure catch the ${spawnName(s, bid)} for sure.`);
    const mine = s.pool.get(userId)?.amount || 0;
    const allowance = Math.min(max - mine, goal - total);
    if (allowance <= 0) return warn(`@${display} you've already put the most you can (${fmt(max)} ${SC}) into this pool. Make sure you !secure!`);
    const w = String(amountWord || "").toLowerCase().replace(/,/g, "");
    let amount = w === "max" || w === "all" ? allowance : parseInt(w, 10);
    if (!(amount > 0)) return `@${display} usage: !donate <amount> (1-${fmt(max)}) or !donate max. The pool is at ${fmt(total)} / ${fmt(goal)} ${SC}.`;
    amount = Math.min(amount, allowance);
    const p = loadPlayer(userId, login, display);
    if (p.starchrom < amount) {
      if (p.starchrom <= 0) return warn(`@${display} you don't have any ${SC} to donate.`);
      amount = Math.min(amount, p.starchrom);
    }
    p.starchrom -= amount;
    savePlayer(p);
    s.pool.set(userId, { display, amount: mine + amount });
    this.persist(bid);
    const now = total + amount;
    if (now >= goal) {
      const names = [...s.pool.values()].map((d) => d.display);
      const shown = names.length > 12 ? `${names.slice(0, 12).join(", ")} +${names.length - 12} more` : names.join(", ");
      Promise.resolve(this.send(bid, `🎯💰 LEGENDARY POOL FILLED! ${fmt(goal)} ${SC} — every donor who throws !secure WILL secure the ${spawnName(s, bid)}! Donors: ${shown}`)).catch(() => {});
      return `@${display} 💰 you put in ${fmt(amount)} ${SC} and filled the pool!${s.attempts.has(userId) ? " You've already thrown, so it's yours." : " Now type !secure to claim it!"}`;
    }
    return `@${display} 💰 +${fmt(amount)} ${SC} to the Legendary pool: ${fmt(now)} / ${fmt(goal)}. ${s.pool.size} donor${s.pool.size === 1 ? "" : "s"} = +${pctTxt(this.poolBonus(s))} catch chance for every donor until it fills.${s.attempts.has(userId) ? "" : " Don't forget to !secure!"}`;
  }

  // A viewer types !secure [unit]. Returns a reply string, or null to stay quiet.
  attempt(bid, userId, login, display, unitWord) {
    const s = this.active.get(bid);
    if (!s) {
      // just closed: tell a late thrower once (no Starchrom taken); otherwise stay silent so chat isn't spammed
      const c = this.closed.get(bid);
      if (c && Date.now() - c.at < 30000 && !c.told.has(userId)) { c.told.add(userId); return `@${display} too late — the ${c.name} can no longer be captured. Nothing was spent. Wait for the next one!`; }
      return null;
    }
    // tell each viewer about a problem at most once per spawn
    const warn = (msg) => { if (s.warned.has(userId)) return null; s.warned.add(userId); return msg; };
    if (s.attempts.has(userId)) return warn(`@${display} you already threw at this ${spawnName(s, bid)} — one throw per deviation. Wait and see if you secured it!`);
    const unit = "standard";
    const p = loadPlayer(userId, login, display);
    if (p.starchrom < ECONOMY.throwCost) {
      return warn(`@${display} a throw costs ${ECONOMY.throwCost} ${SC} and you have ${fmt(p.starchrom)}. ${dailyReady(userId) ? "Claim !daily for +" + ECONOMY.daily.starchrom + " " + SC + "." : "Catching deviations earns more."}`);
    }
    // Binding Grenade: your LOWEST level first (B 2026-10-19; was the best one), or the level you ask for with !secure 1 / 3 / 5
    const want = parseInt(String(unitWord || "").replace(/\D/g, ""), 10);
    const gren = GRENADES.some((g) => g.level === want)
      ? (grenadeCount(p, want) > 0 ? GRENADES.find((g) => g.level === want) : null)
      : GRENADES.find((g) => grenadeCount(p, g.level) > 0) || null;
    if (!gren) {
      return warn(GRENADES.some((g) => g.level === want) && grenadeTotal(p) > 0
        ? `@${display} you have no Lv.${want} Binding Grenades (you have ${grenadeText(p)}). Type !secure to throw your lowest one.`
        : `@${display} you're out of Binding Grenades — every throw needs one. !buy grenade (${GRENADE_PACK} for ${fmt(GRENADES[0].packPrice)} ${SC}), or wait for your free hourly one.`);
    }
    if (!(p.units.standard > 0)) {
      return warn(`@${display} you have no empty Securement Unit to house a deviation. ${hourlyOn(p) ? `Your next free one arrives in ${nextUnitIn(p)}` : dailyReady(userId) ? "Claim !daily for 1 now (plus 1 free every hour in this stream)" : `Your !daily resets at midnight Central (in ${untilReset()})`}, or !buy <amount> for ${fmt(UNITS.standard.price)} ${SC} each (you have ${fmt(p.starchrom)}).`);
    }
    const firstThrow = !(p.attempts > 0);
    // first catch is guaranteed (B 2026-12-22): only at a normal deviation, only until you've secured anything at all
    const streamerSure = String(userId) === String(bid); // B 2026-12-24: the broadcaster catches 100% in their OWN chat, Legendaries + Chaos included
    // B 2026-12-28: first 5 Central days = the first catch of each day is guaranteed (Legendaries too; not while another
    // guaranteed throw of theirs is still waiting at a spawn in another chat)
    const npDay = newPlayerDay(p);
    const daySure = !streamerSure && npDay > 0 && !caughtToday(userId)
      && ![...this.active.values()].some((o) => o !== s && o.attempts && o.attempts.get(userId)?.daySure);
    const sure = streamerSure || (!!ECONOMY.firstCatchSure && !s.variant && !hasCaught(userId)) || daySure;
    p.starchrom -= ECONOMY.throwCost;
    db.addSpent(ECONOMY.throwCost);
    p.units[unit] -= 1; // held for this spawn: kept if you catch it (the deviation lives in it), returned if it breaks free
    p.grenades[gren.level] = grenadeCount(p, gren.level) - 1; // the Binding Grenade is used up, caught or not
    p.attempts += 1;
    savePlayer(p);
    const glove = bestGlove(p);
    const soupMin = soupLeftMin(p);
    const streamerB = 0; // replaced by the 100% streamer catch (B 2026-12-24)
    s.attempts.set(userId, { login, display, unit, isNew: p.isNew, glove: glove ? glove.id : null, grenade: gren.level, bonus: (glove ? glove.bonus : 0) + (soupMin ? SOUP.bonus : 0) + gren.bonus + streamerB, sure, daySure, at: Date.now() });
    this.persist(bid);
    const left = p.units[unit];
    // short on purpose (B 2026-10-21): what was thrown, grenades + Securement Pods left, active perks
    const throwTxt = `🎯 Lv.${gren.level} grenade thrown${gren.bonus ? ` (+${+(gren.bonus * 100).toFixed(1)}%)` : ""} · 💣 ${grenadeCount(p, gren.level)} Lv.${gren.level} left · 📦 ${left} Pod${left === 1 ? "" : "s"} left${glove ? ` · 🧤 +${Math.round(glove.bonus * 100)}% (${p.glove_left})` : ""}${soupMin ? ` · 🍲 +${SOUP.bonus * 100}% (${soupMin}m)` : ""}${streamerSure ? " · 🎙️ streamer: 100% catch" : ""}${daySure && !firstThrow && !p.isNew ? ` · 🎁 new player: today's first catch is guaranteed (day ${npDay} of ${ECONOMY.newPlayerSureDays})` : ""}`;
    // first throw ever (B 2026-12-22): one clear next step instead of the item list
    if (firstThrow || p.isNew) {
      const link = allDayLink(bid);
      const nd = ECONOMY.newPlayerSureDays || 0;
      const offer = streamerSure ? "" : sure
        ? `This catch is guaranteed${nd ? `, and for your first ${nd} days your first catch each day is guaranteed too` : ""}. `
        : nd && npDay ? `For your first ${nd} days, your first catch each day is guaranteed. ` : "";
      return `@${display} welcome, Meta! ${offer}Play every day: your first throw each day is your !daily check-in, with a growing streak bonus. View, scrap or trade your deviations: ${podsLink(login)} ${throwTxt}`;
    }
    return `@${display}${champStar(userId)} ${throwTxt}`;
  }

  async resolve(bid) {
    const s = this.active.get(bid);
    if (!s) return;
    this.active.delete(bid);
    db.q.deleteActive.run(bid);
    clearTimeout(s.timer);
    const name = spawnName(s, bid);
    // the window is over: say so in chat right away (90s after chat saw the spawn), then the result follows
    this.closed.set(bid, { at: Date.now(), name, told: new Set() });
    const timeUp = `⏱️ Time's up! The ${name} can no longer be captured.`;
    // B 2026-12-23: 107 of 178 recent players never typed !daily — remind on every time's-up post
    const dailyNudge = `🎁 Don't forget your free !daily: +${ECONOMY.daily.starchrom} Starchrom and a Securement Unit every day, plus a streak bonus!`;
    if (this.chatDelayMs(bid)) Promise.resolve(this.send(bid, `${timeUp} Results coming up... ${dailyNudge}`)).catch((e) => console.error("[resolve] time's up", e.message));
    const prefix = this.chatDelayMs(bid) ? "" : `${timeUp} ${dailyNudge} `;
    // Legendary pool: filled -> it's spent (donors who threw catch for sure, below); not filled -> still spent (no refunds, B 2026-10-08)
    let poolNote = "";
    if (s.pool && s.pool.size) {
      const total = this.poolTotal(s);
      db.addSpent(total);
      if (!this.poolFull(s)) poolNote = ` 💰 The Legendary pool didn't fill (${fmt(total)} / ${fmt(ECONOMY.legendaryPoolGoal)}).`;
    }
    if (!s.attempts.size) {
      db.logSpawn(bid, s.dev.id, s.variant?.name, 0, 0);
      db.bumpChannel(bid, 0);
      this.recordResult(bid, s, [], [], 0);
      return this.sendResult(bid, `${prefix}💨 ${name} slipped away. Nobody tried to secure it...${poolNote}`);
    }
    const caught = [], escaped = [], firsts = [], winners = [], legendWins = [], wornOut = [];
    let legendReward = 0;
    const poolFull = s.pool && s.pool.size && this.poolFull(s);
    const reward = rewardFor(s);
    db.tx(() => {
      for (const [userId, a] of s.attempts) {
        const p = loadPlayer(userId, a.login, a.display);
        const donor = s.pool && s.pool.has(userId);
        const hit = !!((poolFull && donor) || a.sure || Math.random() < catchChance(s, a.unit, (a.bonus || 0) + (donor ? this.poolBonus(s) : 0)));
        if (hit) {
          const v = s.variant; // secret until now: the spawn looked like the normal deviation
          const variant = v?.name || "";
          const vr = variantRule(v);
          const got = vr ? TIERS[vr.rarity].reward * vr.rewardMult : reward;
          const had = db.q.getCatch.get(userId, s.dev.id, variant);
          db.q.addCatch.run(userId, s.dev.id, variant, v?.kind || "base", Date.now(), bid);
          const sp = traits.rollSpecimen(s.dev.name, variant, s.dev.variants.map((x) => x.name), s.dev.category, s.legendary);
          if (s.dev.noTraits) Object.assign(sp, { t1: null, t1_level: null, t2: null, t3: null }); // this pack has ratings only
          if (isEpicLegend(s)) { sp.power = 4 + (Math.random() < 0.5 ? 1 : 0); sp.mood = 4 + (Math.random() < 0.5 ? 1 : 0); } // B 2027-01-01: an Epic Legendary is always 4/4 or better
          else if (s.variant || packLegendary(s)) { if (sp.power < 3) sp.power = 3 + Math.floor(Math.random() * 3); if (sp.mood < 3) sp.mood = 3 + Math.floor(Math.random() * 3); } // B 2027-01-02: a Legendary (Variation, Skin, Chaos, pack Legendary) is always 3/3 or better
          db.q.addSpecimen.run({ user_id: userId, deviation: s.dev.id, variant, ...sp, caught_at: Date.now(), channel: bid });
          p.starchrom += got + (had ? 0 : ECONOMY.newSpeciesBonus);
          if (!had) firsts.push(a.display);
          if (v) { legendWins.push(a.display); legendReward = got; }
          caught.push(`@${a.display}${champStar(userId)}`); // no rating in chat (B 2026-10-24): !stats / !traits shows it, the OBS card too
          winners.push({ name: a.display, rating: ratingTag(sp) });
          // gloves wear out: a successful catch made wearing them uses one up
          if (a.glove && p.gloves.includes(a.glove) && p.glove_left > 0 && --p.glove_left === 0) {
            wornOut.push(`@${a.display}'s ${GLOVES.find((g) => g.id === a.glove).name}`);
            p.gloves = []; p.glove_left = -1;
          }
        } else {
          p.units[a.unit] = (p.units[a.unit] || 0) + 1; // it broke free, so the unit it was going into is still empty
          escaped.push(a.display);
        }
        savePlayer(p);
        db.q.logThrow.run(a.at || Date.now(), userId, bid, hit ? 1 : 0); // B 2026-12-28: per-player throw log for the reports
      }
    })();
    db.logSpawn(bid, s.dev.id, s.variant?.name, s.attempts.size, caught.length);
    db.bumpChannel(bid, caught.length);
    this.recordResult(bid, s, winners, escaped, reward);

    const list = (arr, max = 12) => arr.length > max ? `${arr.slice(0, max).join(", ")} +${arr.length - max} more` : arr.join(", ");
    let msg;
    if (caught.length) {
      // banner: one ⭐ for a normal catch; if anyone's turned out to be a variation/skin/Chaos, the 🌟🌟🌟🌟🌟 LEGENDARY banner
      const legend = legendWins.length > 0 || isEpicLegend(s);
      const stars = isEpicLegend(s) ? "💎".repeat(5) : legend ? "🌟".repeat(5) : "⭐";
      const pay = `+${legendWins.length ? legendReward : reward} ${SC} each`;
      msg = `${stars} ${isEpicLegend(s) ? "EPIC LEGENDARY " : legend ? "LEGENDARY " : ""}SECURED! ${stars} ${name}${s.variant && !isRevealed(bid, s) ? ` — it was a ${variantLabel(s.variant)}${isEpicLegend(s) ? "" : " (Legendary)"}!` : ""} — ${list(caught, 7)}! 🔒 ${pay}.`;
      if (firsts.length) msg += ` 📖 New entry for ${list(firsts, 8)} (+${ECONOMY.newSpeciesBonus}).`;
      if (escaped.length) msg += ` It broke free from ${list(escaped, 6)}.`;
    } else {
      msg = `💥 ${name} got away from ${list(escaped, 8)}!${s.variant && !isRevealed(bid, s) ? ` It was a ${variantLabel(s.variant)}${isEpicLegend(s) ? "" : " (Legendary)"}!` : ""} Better luck next time.`;
    }
    msg += poolNote;
    if (wornOut.length) msg += ` 🧤 ${list(wornOut, 6)} wore out — !buy a new pair.`;
    msg += caught.length ? ` | !stats to see what you got` : ` | !pods to see your collection`;
    return this.sendResult(bid, prefix + msg);
  }

  recordResult(bid, s, winners, escaped, reward) {
    const tier = s.dev.rarity;
    const legend = !!s.variant || isEpicLegend(s);
    this.lastResult.set(bid, {
      id: `${s.dev.id}:${s.endsAt}:done`, at: Date.now(),
      name: s.dev.name, img: (s.variant && s.variant.img) || s.dev.img, // revealed now
      tier: isEpicLegend(s) ? "epiclegendary" : s.variant ? "legendary" : tier, tierLabel: TIERS[isEpicLegend(s) ? "epiclegendary" : s.variant ? "legendary" : tier].label,
      variant: s.variant ? variantLabel(s.variant) : null,
      stars: legend ? 5 : 1, legend,
      winners, escaped, reward, tried: s.attempts.size,
    });
  }

  status(bid) {
    const s = this.active.get(bid);
    return s ? { name: spawnName(s, bid), secondsLeft: Math.max(0, Math.round((s.endsAt - Date.now()) / 1000)), attempts: s.attempts.size } : null;
  }
}

// ---------------- other commands ----------------

// !daily: once per day (resets at midnight Central), and only during a live stream. It also
// points the player's hourly free units at that stream — they only ever run in one stream.
function untilReset(now = Date.now()) {
  const t = new Date(now).toLocaleTimeString("en-GB", { timeZone: ECONOMY.dailyResetTz, hour12: false }).split(":").map(Number);
  const mins = Math.max(1, Math.ceil((24 * 3600 - (t[0] % 24) * 3600 - t[1] * 60 - t[2]) / 60));
  return `${Math.floor(mins / 60) ? `${Math.floor(mins / 60)}h ` : ""}${mins % 60}m`;
}
const dailyReady = (userId) => !dailyToday(userId);

// auto (B 2026-12-23): a player's first !secure of the day claims !daily for them; returns a short line (or null)
function daily(userId, login, display, bid, auto = false) {
  const stream = bid ? streamOf(bid) : null;
  if (!stream && auto) return null;
  if (!stream) { const link = allDayLink(bid); return `@${display} !daily only works while the stream is live. If the stream just started, Twitch can take a minute or two to show it as live — try !daily again shortly.${podsLink(login) ? ` Your Securement Pods: ${podsLink(login)}` : ""}`; }
  const p = loadPlayer(userId, login, display);
  if (!dailyReady(userId)) {
    if (auto) return null;
    const n = db.q.countDaily.get(userId).n;
    return `@${display} you already claimed today's !daily (#${fmt(n)}) — next one in ${untilReset()}.`;
  }
  // streak (B 2026-12-22): yesterday's claim (Central) continues it, anything older starts over at day 1
  const prev = db.q.lastDaily.get(userId)?.at;
  const streak = prev && dayKey(prev) === dayBefore(dayKey(Date.now())) ? Math.max(1, p.daily_streak || 0) + 1 : 1;
  const sBonus = streakBonus(streak);
  p.daily_streak = streak;
  p.last_daily = Date.now();
  p.starchrom += ECONOMY.daily.starchrom + sBonus;
  const got = [];
  for (const [k, n0] of Object.entries(ECONOMY.daily.units)) { const n = Math.min(n0, freeRoom(p)); if (!n) { got.push(`no unit (over ${ECONOMY.freeUnitCap} Pods)`); continue; } p.units[k] = (p.units[k] || 0) + n; got.push(`${n} ${UNITS[k].label}${n === 1 ? "" : "s"}`); }
  // bonus prizes (B 2026-11-07), each its own roll
  const bonus = [];
  if (Math.random() < (ECONOMY.daily.soupChance || 0)) {
    p.soup_until = Math.max(Date.now(), p.soup_until || 0) + SOUP.durationMs;
    bonus.push(`🍲 a bowl of Capture Soup (+${SOUP.bonus * 100}% for 1 hour)`);
  }
  if (Math.random() < (ECONOMY.daily.grenade3Chance || 0)) {
    p.grenades = p.grenades || {};
    p.grenades["3"] = (p.grenades["3"] || 0) + 1;
    bonus.push("💣 a Lv.3 Binding Grenade");
  }
  if (streak % 7 === 0 && ECONOMY.streak.every7Grenade3) {
    p.grenades = p.grenades || {};
    p.grenades["3"] = (p.grenades["3"] || 0) + ECONOMY.streak.every7Grenade3;
    bonus.push(`💣 ${ECONOMY.streak.every7Grenade3} Lv.3 Binding Grenade for ${streak} days in a row`);
  }
  db.tx(() => {
    savePlayer(p);
    // one row per Central day, not per stream (B 2026-12-22): a stream that runs past midnight (the 24/7 one) used to hit the
    // (user_id, stream_id) key, so the new day's claim wasn't recorded and !daily stayed claimable all that day
    db.q.addDaily.run(userId, `${stream}#${dayKey(Date.now())}`, bid, Date.now());
    db.q.setDailyStream.run(bid, stream, userId);
  })();
  startHourly(userId, login, display, bid); // !daily also turns hourly perks on for this stream (keeps a clock already running here)
  const checkins = db.q.countDaily.get(userId).n;
  // kept to one line (B 2026-10-24: "1 or 2 sentences max")
  const streakTxt = streak > 1 ? ` · 🔥 Day ${streak} streak: +${fmt(sBonus)} ${SC}` : "";
  const next = streakBonus(streak + 1);
  if (auto) return `✅ Today's !daily check-in: +${ECONOMY.daily.starchrom} ${SC}, ${got.join(", ")}${streak > 1 ? ` · 🔥 Day ${streak} streak +${fmt(sBonus)}` : ""}${bonus.length ? ` · 🎉 ${bonus.join(" + ")}` : ""} · ⏰ Hourly perks on · play tomorrow for +${fmt(next)} streak bonus`;
  return `@${display} ✅ Check-in #${fmt(checkins)}: +${ECONOMY.daily.starchrom} ${SC} and ${got.join(", ")}${streakTxt}${bonus.length ? ` · 🎉 BONUS: ${bonus.join(" + ")}` : ""} · ⏰ Hourly perks on here · 💰 ${fmt(p.starchrom)} ${SC} · Come back tomorrow for +${fmt(next)} streak bonus`;
}

function shop() {
  const items = shopCatalog.ITEMS.filter((i) => i.kind !== "grenades").map((i) => `${i.name}${i.bonus ? ` (+${+(i.bonus * 100).toFixed(1)}%${i.kind === "soup" ? " 1h" : i.kind === "gloves" ? `, ${GLOVES.find((g) => g.id === i.glove).catches} catches` : ""})` : ""}: ${fmt(i.price)}`).join(" · ");
  const gren = `Binding Grenades ×${GRENADE_PACK}: ${GRENADES.map((g) => `Lv.${g.level} ${fmt(g.packPrice)}`).join(" / ")}`;
  return `🛒 ${items} · ${gren} (${SC}) — !buy <amount> for units, !buy soup, !buy rustic/bbq/savior, !buy grenade / grenade3 / grenade5. Every throw needs a Binding Grenade + an empty Securement Unit.`;
}

// !buy 3  /  !buy unit 3  /  !buy savior — defaults to Securement Units
function buy(userId, login, display, args) {
  const qtyWord = args.find((a) => /^\d+$/.test(a || ""));
  const itemWord = args.filter((a) => !/^\d+$/.test(a || "")).join(" ");
  const item = itemWord ? shopCatalog.find(itemWord) : shopCatalog.ITEMS[0];
  if (!item) return `@${display} the shop doesn't sell "${itemWord}". Type !shop to see what's for sale.`;
  const qty = Math.max(1, Math.min(item.maxQty, parseInt(qtyWord || "1", 10) || 1));
  const p = loadPlayer(userId, login, display);
  const r = shopCatalog.purchase(p, item.id, qty);
  if (!r.ok && r.error === "owned") return `@${display} you already own ${item.name}.`;
  if (!r.ok && r.error === "full") return `@${display} your Securement Pods are full (${r.cap}/${r.cap} — caught deviations and empty units both count). Scrap extras in the Securement Pods panel under the stream to free some up.`;
  if (!r.ok && r.error === "too_many") return `@${display} you have ${r.cap} Securement Pods (caught deviations + empty units), so you can buy up to ${r.room} more Securement Units right now.`;
  if (!r.ok && r.error === "outclassed") return `@${display} you already wear ${r.better.name} (+${Math.round(r.better.bonus * 100)}%), which beat ${item.name}. You wear one pair at a time.`;
  const label = item.kind === "grenades" ? `${qty * GRENADE_PACK} Lv.${item.level} Binding Grenades` : item.kind === "gloves" ? item.name : item.kind === "soup" ? `${qty} bowl${qty > 1 ? "s" : ""} of ${item.name}` : `${qty} ${item.name}${qty > 1 ? "s" : ""}`;
  if (!r.ok) return `@${display} ${label} ${qty > 1 || item.kind === "gloves" ? "cost" : "costs"} ${fmt(item.price * qty)} ${SC} but you have ${fmt(p.starchrom)}. Earn more by securing deviations and !daily, or scrap extras in the Securement Pods panel.`;
  savePlayer(p);
  if (item.kind === "gloves") {
    const old = r.replaced ? ` They replace your ${r.replaced.name}.` : "";
    return `@${display} 🧤 bought ${item.name} for ${fmt(r.cost)} ${SC}! +${Math.round(item.bonus * 100)}% catch chance on every throw for your next ${GLOVES.find((g) => g.id === item.glove).catches} successful catches.${old} You have ${fmt(p.starchrom)} ${SC} left.`;
  }
  if (item.kind === "grenades") return `@${display} 💣 bought ${label} for ${fmt(r.cost)} ${SC}! You now have Binding Grenades ${grenadeText(p)}. Use a level with !secure ${item.level} (plain !secure throws your lowest level first). ${fmt(p.starchrom)} ${SC} left.`;
  if (item.kind === "soup") return `@${display} 🍲 bought ${label} for ${fmt(r.cost)} ${SC}! +${SOUP.bonus * 100}% catch chance on every throw for the next ${soupLeftMin(p)} minutes (stacks with gloves). You have ${fmt(p.starchrom)} ${SC} left.`;
  return `@${display} bought ${label} for ${fmt(r.cost)} ${SC} — you now have ${p.units.standard || 0} Securement Units (${podsUsed(p)}/${unitCap(p)} Securement Pods used). ${bagText(p)}`;
}

// The specimen a deviation's card features: your best-rated skin if you have one, else your best-rated
// variation, else your best-rated specimen — so the card's picture, name and traits all match.
// Best first: skin > variation > normal, then Legendary traits (e.g. Upper Hand, Power Rewind 2),
// then Skill+Activity, then Skill, then how many trait slots are filled
const legendaryTraitCount = (sp) => (sp.t1 && (traits.LEGENDARY_KEYS.has(sp.t1) || (sp.t1 === "power_rewind" && sp.t1_level >= 2)) ? 1 : 0) + (sp.t2 && traits.LEGENDARY_KEYS.has(sp.t2) ? 1 : 0);
const traitCount = (sp) => (sp.t1 ? 1 : 0) + (sp.t2 ? 1 : 0) + (sp.t3 ? 1 : 0);
function specimenOrder(specs, dev) {
  const rank = { skin: 2, variation: 1, base: 0 };
  const kindOf = (sp) => (sp.variant ? (dev?.variants.find((v) => v.name === sp.variant)?.kind || "variation") : "base");
  return specs.slice().sort((a, b) => rank[kindOf(b)] - rank[kindOf(a)] || legendaryTraitCount(b) - legendaryTraitCount(a)
    || (b.power + b.mood) - (a.power + a.mood) || b.power - a.power || traitCount(b) - traitCount(a) || b.id - a.id);
}
function featuredSpecimen(specs, dev) {
  return specs.length ? specimenOrder(specs, dev)[0] : null;
}

// A variant always carries its own trait (from the wiki's Deviation Trait Page). When the wiki adds one
// later (e.g. Infrasonic Illusion), give it to every specimen of that variant already caught — without
// replacing a Legendary trait. Safe to run any time; returns how many specimens changed.
function backfillVariantTraits() {
  let n = 0;
  db.tx(() => {
    // a NORMAL specimen carrying a variant's own trait is that variant (B 2026-10-21: Rebecca with "Aberrant" = Aberrant Progeny)
    for (const sp of db.raw.prepare(`SELECT id, deviation, t1, t2 FROM specimens WHERE variant='' AND (t1 IS NOT NULL OR t2 IS NOT NULL)`).all()) {
      const dev = data.get(sp.deviation);
      if (!dev || !dev.variants.length) continue;
      const names = dev.variants.map((v) => v.name);
      const v = traits.lockedVariant(dev.name, sp.t1, names, dev.category) || traits.lockedVariant(dev.name, sp.t2, names, dev.category);
      if (v) { db.raw.prepare(`UPDATE specimens SET variant=? WHERE id=?`).run(v, sp.id); n++; }
    }
    for (const sp of db.q.variantSpecimens.all()) {
      const dev = data.get(sp.deviation);
      if (!dev) continue;
      const own = traits.variantTraits(dev.name, sp.variant, dev.variants.map((v) => v.name), dev.category);
      const next = { id: sp.id, t1: sp.t1, t1_level: sp.t1_level, t2: sp.t2 };
      if (own[1] && sp.t1 !== own[1] && !traits.LEGENDARY_KEYS.has(sp.t1) && !(sp.t1 === "power_rewind" && sp.t1_level === 2)) { next.t1 = own[1]; next.t1_level = null; }
      if (own[2] && sp.t2 !== own[2] && !traits.LEGENDARY_KEYS.has(sp.t2)) next.t2 = own[2];
      if (next.t1 !== sp.t1 || next.t2 !== sp.t2) { db.q.setVariantTraits.run(next); n++; }
    }
  })();
  return n;
}

// Specimens rolled before the no-repeat rule could have the same trait in slot 3 as in slot 1/2 (crafting
// Eureka Moment is listed for slots 2 and 3): give them a different slot 3 trait (B 2026-10-08).
function fixDuplicateTraits() {
  let n = 0;
  db.tx(() => {
    for (const sp of db.q.slot3Specimens.all()) {
      const dev = data.get(sp.deviation);
      if (!dev) continue;
      const taken = new Set([traits.nameOf(1, sp.t1, dev.category), traits.nameOf(2, sp.t2, dev.category)].filter(Boolean));
      if (!taken.has(traits.nameOf(3, sp.t3, dev.category))) continue;
      const pool = traits.allowed(dev.name, dev.category).slot3.filter((t) => !taken.has(t.name));
      db.q.setT3.run(pool.length ? pool[Math.floor(Math.random() * pool.length)].key : null, sp.id);
      n++;
    }
  })();
  return n;
}

// Destroy one specimen for Starchrom. Only allowed while you own more than one of that deviation,
// so a deviation never leaves your Securement Pods this way.
function destroySpecimen(userId, specimenId) {
  const sp = db.q.getSpecimen.get(Number(specimenId), userId);
  if (!sp) return { ok: false, error: "not_found" };
  if (db.q.countDeviation.get(userId, sp.deviation).n <= 1) return { ok: false, error: "last_one" };
  const row = db.q.getPlayer.get(userId);
  let p, gotUnits = 0;
  db.tx(() => {
    p = loadPlayer(userId, row.login, row.display);
    // the catch still counts as caught (leaderboards, !todaysleader): keep a record of it
    db.raw.prepare(`INSERT INTO scrapped (user_id, deviation, variant, channel, caught_at, scrapped_at) VALUES (?, ?, ?, ?, ?, ?)`).run(userId, sp.deviation, sp.variant, sp.channel, sp.caught_at, Date.now());
    db.q.deleteSpecimen.run(sp.id);
    db.q.decCatch.run(userId, sp.deviation, sp.variant);
    db.q.dropEmptyCatch.run(userId, sp.deviation, sp.variant);
    p.starchrom += ECONOMY.destroyValue;
    gotUnits = Math.min(ECONOMY.destroyUnits, unitRoom(p));
    p.units.standard = (p.units.standard || 0) + gotUnits;
    savePlayer(p);
  })();
  return { ok: true, gained: ECONOMY.destroyValue, units: gotUnits, deviation: sp.deviation, p };
}

// ---------------- hourly free units ----------------
// Once a minute: players with today's !daily who are in a live stream get 1 free Securement
// Unit per hour, and the bot says so in the channel they're in. One message per
// channel, split if it gets long. Nobody else gets hourly units.
function unitNotices(now = Date.now()) {
  if (cfg.PAUSED) return [];
  const byChannel = new Map();
  // self-heal: played in a live stream in the last 15 min but the stream wasn't recorded (e.g. typed right
  // as it went live) -> count them as in that stream
  for (const row of db.q.missingStream.all(now - 15 * 60e3)) {
    const cur = streamOf(row.last_channel);
    if (cur && row.active_stream !== cur) db.q.setActiveStream.run(cur, row.user_id);
  }
  for (const row of db.q.dueHourly.all(now - HOUR)) {
    const ch = row.last_channel;
    if (!ch || !hourlyOn(row) || !db.getChannel(ch)?.enabled) continue;
    const p = loadPlayer(row.user_id, row.login, row.display);
    // away for a while (not in any live stream)? start a fresh hour instead of paying for the gap
    if (now - p.last_unit_at > 2 * HOUR) { p.last_unit_at = now; savePlayer(p); continue; }
    p.last_unit_at += HOUR;
    const got = Math.min(ECONOMY.hourlyUnits, freeRoom(p)); // past the free limit (75 Pods): Starchrom only
    p.units.standard = (p.units.standard || 0) + got;
    p.grenades[1] = grenadeCount(p, 1) + ECONOMY.hourlyGrenades; // + a Lv.1 Binding Grenade every hour (B 2026-10-10)
    p.starchrom += ECONOMY.hourlyStarchrom;
    savePlayer(p);
    if (!byChannel.has(ch)) byChannel.set(ch, []);
    byChannel.get(ch).push({ name: `@${p.display}`, got, units: p.units.standard || 0, gren: grenadeCount(p, 1), starchrom: p.starchrom });
  }
  // kept short (B 2026-10-22): just what they got
  // one player:  "🎁 @luna acquired an hourly Securement Unit, a Binding Grenade and 25 Starchrom!"
  // several at once: "🎁 Hourly gift (+1 Securement Unit, +1 Binding Grenade, +25 Starchrom): @luna, @bob (no unit) 🎁"
  const sc = `${ECONOMY.hourlyStarchrom} ${SC}`;
  const one = (x) => x.got
    ? `🎁 ${x.name} acquired ${x.got === 1 ? "an hourly Securement Unit" : `${x.got} hourly Securement Units`}, a Binding Grenade and ${sc}!`
    : `🎁 ${x.name} acquired an hourly Binding Grenade and ${sc}!`;
  const short = (x) => `${x.name}${x.got ? "" : " (no unit)"}`;
  const head = `🎁 Hourly gift (+${ECONOMY.hourlyUnits} Securement Unit, +1 Binding Grenade, +${sc}): `;
  const out = [];
  for (const [ch, list] of byChannel) {
    if (list.length === 1) { out.push([ch, one(list[0])]); continue; }
    let batch = [];
    const flush = () => { out.push([ch, batch.length === 1 ? one(batch[0]) : head + batch.map(short).join(", ") + " 🎁"]); batch = []; };
    for (const x of list) {
      if (batch.length && (head + [...batch, x].map(short).join(", ") + " 🎁").length > 450) flush();
      batch.push(x);
    }
    if (batch.length) flush();
  }
  return out; // [[channelId, message], ...]
}

function inventory(userId, login, display) {
  const p = loadPlayer(userId, login, display);
  return `@${display} ${unitsText(p)} · next free unit: ${nextUnitIn(p)}`;
}

// !starchrom — just your balance
function starchromText(userId, login, display) {
  const p = loadPlayer(userId, login, display);
  return `@${display} 💠 you have ${fmt(p.starchrom)} ${SC}. Throws cost ${ECONOMY.throwCost} each — !shop to spend it, !daily for +${ECONOMY.daily.starchrom}.`;
}

function collectionSummary(userId) {
  const rows = db.q.listCatches.all(userId);
  const main = rows.filter((r) => !packs.isPackId(r.deviation) || !packs.get(r.deviation)?.removed); // full collection = Once Human + creature packs; total = everything
  const species = new Set(main.map((r) => r.deviation));
  const variants = main.filter((r) => r.variant).length;
  const skins = main.filter((r) => r.variant && r.kind === "skin").length;
  const variations = variants - skins;
  const total = rows.reduce((s, r) => s + r.count, 0);
  return { rows, species: species.size, variants, variations, skins, total };
}

function dex(userId, login, display, baseUrl) {
  loadPlayer(userId, login, display);
  const c = collectionSummary(userId);
  const all = data.collection();
  const totalOf = (kind) => all.reduce((s, d) => s + d.variants.filter((v) => v.kind === kind).length, 0);
  if (!c.total) return `@${display} your Securement Pods are empty — wait for a deviation to show up and type !secure! Collection page: ${baseUrl}/u/${login}`;
  return `@${display} 📖 Securement Pods: ${c.species}/${all.length} deviations, ${c.variations}/${totalOf("variation")} variations, ${c.skins}/${totalOf("skin")} skins, ${c.total} secured in total. ${baseUrl}/u/${login}`;
}


function info(query, baseUrl, bid) {
  const d = data.find(query, packs.forChannel(bid));
  if (!d) return null;
  const tier = TIERS[d.rarity].label;
  const drops = d.drops.filter((x) => !/:\s*(N\/A|None|TBD)\s*$/i.test(x)).join("; ");
  const extra = d.variants.length ? ` ${d.variants.length} variants/skins to collect.` : "";
  const fn = d.fn ? ` ${d.fn.replace(/\.$/, "")}.` : "";
  return `${d.name}${fn}${drops ? ` Drops: ${drops}.` : ""}${extra}${d.pack ? "" : ` ${cfg.WIKI_BASE}/Deviation_Main_Page`}`;
}

// !traits [deviation] — your best specimen of that deviation, or your latest catch
function specimenText(userId, login, display, query, baseUrl, bid) {
  loadPlayer(userId, login, display);
  let sp, dev;
  if (query) {
    dev = data.find(query, packs.forChannel(bid));
    if (!dev) return `@${display} no deviation matches "${query}".`;
    sp = featuredSpecimen(db.q.specimensOf.all(userId, dev.id), dev); // same one the card features
    if (!sp) return `@${display} you haven't secured a ${dev.name} yet.`;
  } else {
    sp = db.q.latestSpecimen.get(userId);
    if (!sp) return `@${display} you haven't secured anything yet — type !secure when a deviation shows up! Your Securement Pods: ${baseUrl || require("./config").BASE_URL}/u/${String(login).toLowerCase()}`; // site link (B 2026-12-25)
    dev = data.get(sp.deviation);
  }
  const count = db.q.specimensOf.all(userId, sp.deviation).length;
  const nm = `${dev?.name || sp.deviation}${sp.variant ? ` — ${sp.variant}` : ""}`;
  const label = query ? `best ${nm}${count > 1 ? ` (of ${count})` : ""}` : `latest: ${nm}`;
  return `@${display} ${label} · ${ratingTag(sp)}${dev?.noTraits ? "" : ` · ${traits.shortTraits(sp, dev?.category)}`} ${baseUrl}/u/${login}`;
}

// !todaysleader: who has secured the most deviations in this channel during the current broadcast (B 2026-10-09)
function todaysLeader(bid, startedAt, display) {
  if (!startedAt) return `@${display} the stream isn't live right now — !todaysleader shows who has secured the most deviations during the current stream.`;
  const rows = db.raw.prepare(`SELECT p.display, COUNT(*) AS n FROM (SELECT user_id, channel, caught_at FROM specimens UNION ALL SELECT user_id, channel, caught_at FROM scrapped) s
    JOIN players p ON p.user_id=s.user_id
    WHERE s.channel=? AND s.caught_at>=? GROUP BY s.user_id ORDER BY n DESC, MIN(s.caught_at) ASC LIMIT 5`).all(bid, startedAt);
  if (!rows.length) return `@${display} nobody has secured a deviation this stream yet — be the first with !secure!`;
  const medal = ["🥇", "🥈", "🥉", "4.", "5."];
  return `🏆 Today's leader: @${rows[0].display} with ${rows[0].n} deviation${rows[0].n === 1 ? "" : "s"} secured this stream! ${rows.map((r, i) => `${medal[i]} ${r.display} (${r.n})`).join(" · ")}`;
}

// !streamtop [month|all] (mods/broadcaster, B 2026-10-14): who has secured the most deviations in THIS channel this
// calendar month (Central time) and of all time. Counts specimens + scrapped, like every other "caught" total.
function centralMonthStart(now = Date.now()) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" });
  const pt = Object.fromEntries(f.formatToParts(new Date(now)).map((x) => [x.type, +x.value]));
  const offset = Date.UTC(pt.year, pt.month - 1, pt.day, pt.hour, pt.minute, pt.second) - Math.floor(now / 1000) * 1000; // Central minus UTC
  return { start: Date.UTC(pt.year, pt.month - 1, 1) - offset, name: new Date(Date.UTC(pt.year, pt.month - 1, 15)).toLocaleString("en-US", { month: "long", timeZone: "UTC" }) };
}
function streamTopRows(bid, since, limit = 5) {
  return db.raw.prepare(`SELECT p.display, COUNT(*) AS n FROM (SELECT user_id, channel, caught_at FROM specimens UNION ALL SELECT user_id, channel, caught_at FROM scrapped) s
    JOIN players p ON p.user_id=s.user_id
    WHERE s.channel=? AND s.caught_at>=? GROUP BY s.user_id ORDER BY n DESC, MIN(s.caught_at) ASC LIMIT ?`).all(bid, since, limit);
}
function streamTop(bid, which = "") {
  const medal = ["🥇", "🥈", "🥉", "4.", "5."];
  const list = (rows) => rows.length ? rows.map((r, i) => `${medal[i]} ${r.display} (${r.n})`).join(" · ") : "nobody yet";
  const m = centralMonthStart();
  const w = String(which || "").toLowerCase();
  const month = `📅 ${m.name}: ${list(streamTopRows(bid, m.start))}`;
  const all = `🏆 All time: ${list(streamTopRows(bid, 0))}`;
  if (/^(month|m|monthly)$/.test(w)) return `Top catchers in this stream — ${month}`;
  if (/^(all|alltime|a|ever)$/.test(w)) return `Top catchers in this stream — ${all}`;
  return `Top catchers in this stream — ${month} | ${all}`;
}

function top(baseUrl) {
  const rows = db.leaderboard(5);
  if (!rows.length) return "No one has secured a deviation yet. Be the first!";
  return `🏆 Top Metas: ${rows.map((r, i) => `${i + 1}. ${r.display} ${r.species} dev${r.variants ? ` +${r.variants}✨` : ""}`).join(" · ")} — ${baseUrl}/top`;
}

// One-time make-good for everyone: units used to be spent on every throw. Now a unit only houses a
// caught deviation, so give back one unit per past miss (throws - catches), minus any already refunded.
function refundAllMisses(key, alreadyRefunded = {}) {
  if (db.q.getSetting.get(key)) return null;
  const out = [];
  db.tx(() => {
    for (const row of db.q.allPlayers.all()) {
      const p = loadPlayer(row.user_id);
      const owed = Math.max(0, p.attempts - db.q.countCatchesFor.get(row.user_id).n - (alreadyRefunded[p.login] || 0));
      if (!owed) continue;
      p.units.standard = (p.units.standard || 0) + owed;
      savePlayer(p);
      out.push(`${p.login}+${owed}`);
    }
    db.q.setSetting.run(key, out.join(" ") || "none");
  })();
  return out;
}

// The bot and the website are two programs sharing one database: everything that reads a player and saves them back
// holds the write lock for the whole step, so neither can overwrite what the other just did.
const locked = (fn) => function (...a) { return db.atomic(() => fn.apply(this, a)); };
startHourly = locked(startHourly); daily = locked(daily); buy = locked(buy); destroySpecimen = locked(destroySpecimen);
unitNotices = locked(unitNotices); setForcedNext = locked(setForcedNext); takeForcedNext = locked(takeForcedNext);
for (const m of ["attempt", "donate"]) Spawns.prototype[m] = locked(Spawns.prototype[m]);

module.exports = { champMark, champStar, SPAWN_MIN, SPAWN_MAX, SPAWN_DEFAULT, setSpawnMinutes, dailyReady, spawnMinutes, legendaryHourOn, takeoverUntil, christmasDay, startTakeover, forcedNext, setForcedNext, HOURLY_ON_SHORT, streamTop, centralMonthStart, grenadeCount, grenadeText, grenadeTotal, freeRoom, todaysLeader, fixDuplicateTraits, rollLegendarySpawn, timerCheck, hourlyCheck, hourly, startHourly, HOURLY_ON_TEXT, specimenOrder, featuredSpecimen, backfillVariantTraits, soupLeftMin, announcePurchase, setAnnouncer, starchromText, unitCap, unitRoom, podsUsed, bestGlove, refundAllMisses, hourlyStatus, setStreamLookup, unitNotices, destroySpecimen, savePlayer, nextUnitIn, specimenText, ratingTag, Spawns, daily, shop, buy, inventory, dex, info, top, collectionSummary, loadPlayer, rollSpawn, catchChance, rewardFor, unitsText };
