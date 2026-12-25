// modcheck.js — nightly mod check (B 2026-12-24): at 00:00 Pacific, ask Twitch which channels the bot is a moderator in and
// list every channel running the game where it ISN'T (Twitch drops/slows a non-mod bot's messages).
// Needs the bot scope user:read:moderated_channels (redo /setup as the bot once after 2026-12-24).
const db = require("./db");
const twitch = require("./twitch");

const RETRY_MS = 30 * 60 * 1000;
const pacificDay = (t = Date.now()) => new Date(t).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
const read = (k) => { try { return JSON.parse(db.getSetting(k) || "null"); } catch { return null; } };

async function run() {
  const bot = db.getBotAccount();
  if (!bot) return null;
  try {
    const mods = new Set();
    let cursor = null;
    do {
      const r = await twitch.helix("GET", "/moderation/channels", { query: { user_id: bot.user_id, first: 100, ...(cursor ? { after: cursor } : {}) } });
      for (const c of r.data || []) mods.add(c.broadcaster_id);
      cursor = r.pagination?.cursor || null;
    } while (cursor);
    const channels = db.listEnabledChannels().filter((c) => c.broadcaster_id !== bot.user_id); // our own channel needs no mod
    const lastSpawn = db.raw.prepare(`SELECT MAX(ts) t FROM spawn_log WHERE broadcaster_id=?`);
    const missing = channels.filter((c) => !mods.has(c.broadcaster_id))
      .map((c) => ({ login: c.login, display_name: c.display_name, joined_at: c.joined_at, last_spawn_at: lastSpawn.get(c.broadcaster_id).t || null }))
      .sort((a, b) => (b.last_spawn_at || 0) - (a.last_spawn_at || 0));
    const res = { at: Date.now(), checked: channels.length, modded: channels.length - missing.length, missing };
    db.setSetting("modcheck:last", JSON.stringify(res));
    db.setSetting("modcheck:error", "");
    console.log(`[modcheck] bot is a mod in ${res.modded}/${res.checked} channels${missing.length ? `; not in ${missing.map((c) => c.login).join(", ")}` : ""}`);
    return res;
  } catch (e) {
    // never guess: keep the last good result and record why this one failed
    const needsSetup = e.status === 401;
    db.setSetting("modcheck:error", JSON.stringify({ at: Date.now(), needsSetup, msg: needsSetup ? "Twitch permission missing: redo /setup as the bot account" : String(e.message).slice(0, 200) }));
    console.error("[modcheck] failed:", e.message);
    return null;
  }
}

// Called every minute: due once per Pacific day, so it runs at 00:00 Pacific (or as soon as the server is back up).
let lastTry = 0;
async function tick(now = Date.now()) {
  if (pacificDay(read("modcheck:last")?.at || 0) === pacificDay(now) || now - lastTry < RETRY_MS) return null;
  lastTry = now;
  return run();
}

// Only channels that STILL have the game when the report is read (B 2026-12-24): one that removed it since the check drops off.
function report() {
  const last = read("modcheck:last");
  if (last) {
    const on = new Set(db.listEnabledChannels().map((c) => c.login));
    const gone = last.missing.filter((c) => !on.has(c.login)).length;
    last.missing = last.missing.filter((c) => on.has(c.login));
    last.checked -= gone;
  }
  return { now: Date.now(), last, error: read("modcheck:error") };
}

// Is the bot a mod in this channel right now? (B 2026-12-24, for the go-live mod reminder.) Fresh Twitch check, cached 5 min.
// Returns true / false, or null when it can't tell (then no reminder is sent: never guess).
let modCache = { at: 0, set: null };
async function isBotMod(bid) {
  const bot = db.getBotAccount();
  if (!bot) return null;
  if (String(bid) === String(bot.user_id)) return true;
  if (!modCache.set || Date.now() - modCache.at > 5 * 60 * 1000) {
    try {
      const mods = new Set(); let cursor = null;
      do {
        const r = await twitch.helix("GET", "/moderation/channels", { query: { user_id: bot.user_id, first: 100, ...(cursor ? { after: cursor } : {}) } });
        for (const c of r.data || []) mods.add(String(c.broadcaster_id));
        cursor = r.pagination?.cursor || null;
      } while (cursor);
      modCache = { at: Date.now(), set: mods };
    } catch (e) { console.error("[modcheck] live check failed:", e.message); return null; }
  }
  return modCache.set.has(String(bid));
}

const MOD_REMINDER = (name, botLogin) => `🛡️ @${name} reminder: the game bot isn't a mod in your chat yet. To add it, type /mod ${botLogin} in your chat. Why: Twitch slows down and can drop messages from bots that aren't mods, so spawns and catch results may not show up for your viewers. Modding the bot fixes that.`;

module.exports = { run, tick, report, isBotMod, MOD_REMINDER };
