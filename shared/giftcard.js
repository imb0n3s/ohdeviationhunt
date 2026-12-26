// giftcard.js — Streamer Gift Card Rewards (B 2026-12-26): a $25 USD gift card of the streamer's choice when ALL of these are true:
//   1. they referred 5 new streamers (existing referrals count; each referral counts once — referrals.new_bid is unique)
//   2. 5 of those referred streamers reached 100 total captures in their own channel (captures they already have count)
//   3. they brought in 10 NEW PLAYERS through their own stream: an account that had never caught anything, made its FIRST catch in
//      the streamer's channel, then had 5+ catches on 2+ different (Central) days within 10 days of that first catch — catches in any
//      channel count, the 24/7 stream included. Only players whose first catch is on/after PLAYERS_FROM count (B 2026-12-26: "start over from now").
//   4. a 30-day check: all 5 counted streamers still have the game, 30 days after each added it (existing referrals: from when they
//      added it — channels.readded_at if they came back, else joined_at).
//   Limited to the first N payouts (setting giftcard:cap, default 10; the owner page can only raise it). No self-referrals or alts:
//   the owner page shows each new player's Twitch account age and can exclude a player or a referred channel.
// Used by the website (Streamer Hub tab + owner page) and the bot (!ccreferral, the "you earned it" chat message).
const db = require("./db");
const ref = require("./referral");

const RULES = { streamers: 5, streamerGoal: 100, players: 10, playerCatches: 5, playerDays: 2, windowDays: 10, holdDays: 30, prize: "$25 USD gift card of your choice", cap: 10 };
const DAY = 864e5;
// B 2026-12-26 08:57 CT: the 10 new players start over from now — only players whose FIRST catch is on/after this count
const PLAYERS_FROM = Date.parse("2026-12-26T14:57:00Z");

db.raw.exec(`CREATE TABLE IF NOT EXISTS gift_payouts (referrer_uid TEXT PRIMARY KEY, slot INTEGER NOT NULL, status TEXT NOT NULL,
  earned_at INTEGER NOT NULL, sent_at INTEGER, card TEXT, note TEXT, announced INTEGER NOT NULL DEFAULT 0)`);

const cap = () => Math.max(RULES.cap, parseInt(db.getSetting("giftcard:cap") || "", 10) || RULES.cap);
function raiseCap(n) { n = parseInt(n, 10); if (!(n > cap())) return false; db.setSetting("giftcard:cap", String(n)); return true; } // never lowered
const readEx = () => { try { const e = JSON.parse(db.getSetting("giftcard:excluded") || "{}"); return { players: e.players || [], channels: e.channels || [] }; } catch { return { players: [], channels: [] }; } };
function setExcluded(kind, id, on) {
  return db.tx(() => {
    const e = readEx(), list = new Set(e[kind] || []);
    on ? list.add(String(id)) : list.delete(String(id));
    e[kind] = [...list]; db.setSetting("giftcard:excluded", JSON.stringify(e)); cache = null;
  })();
}
const ctDay = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
const addedAt = (bid, fallback) => { const c = db.getChannel(bid); return (c && (c.readded_at || c.joined_at)) || fallback || 0; };

// every catch with the player who made it (traded-in specimens belong to the catcher, not the receiver; fusion results have no channel)
let cache = null;
function playersByChannel() {
  if (cache && Date.now() - cache.at < 60e3) return cache.map;
  const traded = new Set();
  try {
    for (const t of db.raw.prepare(`SELECT from_user, to_user, give, get FROM trades WHERE status='accepted'`).all()) {
      for (const id of JSON.parse(t.give || "[]")) traded.add(`${t.to_user}:${id}`);
      for (const id of JSON.parse(t.get || "[]")) traded.add(`${t.from_user}:${id}`);
    }
  } catch {}
  const rows = db.raw.prepare(`SELECT id, user_id u, caught_at t, channel c FROM specimens WHERE channel IS NOT NULL AND channel<>''
    UNION ALL SELECT NULL, user_id, caught_at, channel FROM scrapped WHERE channel IS NOT NULL AND channel<>'' ORDER BY 3`).all();
  const byUser = new Map();
  for (const r of rows) {
    if (r.id != null && traded.has(`${r.u}:${r.id}`)) continue;
    let a = byUser.get(r.u); if (!a) byUser.set(r.u, (a = [])); a.push(r);
  }
  const ex = new Set(readEx().players), bot = String(db.getBotAccount()?.user_id || ""), map = new Map();
  for (const [u, ev] of byUser) {
    const first = ev[0], ch = String(first.c);
    if (u === ch || u === bot) continue;                        // the streamer themself / the bot
    if (first.t < PLAYERS_FROM) continue;                      // played before the new-player count started
    const end = first.t + RULES.windowDays * DAY, inWin = ev.filter((e) => e.t <= end);
    const days = new Set(inWin.map((e) => ctDay(e.t))).size, n = inWin.length;
    const p = { user_id: u, firstAt: first.t, catches: n, days, qualified: n >= RULES.playerCatches && days >= RULES.playerDays, open: Date.now() <= end, endsAt: end, excluded: ex.has(u) };
    let l = map.get(ch); if (!l) map.set(ch, (l = [])); l.push(p);
  }
  cache = { at: Date.now(), map };
  return map;
}

// one streamer's progress
function status(uid) {
  uid = String(uid);
  const exCh = new Set(readEx().channels);
  const referred = ref.mine(uid).map((r) => ({ ...r, addedAt: addedAt(r.new_bid, r.at), excluded: exCh.has(String(r.new_bid)) }));
  const counted = referred.filter((r) => !r.excluded);
  const at100 = counted.filter((r) => r.caught >= RULES.streamerGoal);
  const chosen = at100.filter((r) => r.enabled).sort((a, b) => a.addedAt - b.addedAt).slice(0, RULES.streamers);
  const checkAt = chosen.length === RULES.streamers ? Math.max(...chosen.map((r) => r.addedAt)) + RULES.holdDays * DAY : null;
  const players = (playersByChannel().get(uid) || []).sort((a, b) => b.firstAt - a.firstAt);
  const newPlayers = players.filter((p) => p.qualified && !p.excluded), pending = players.filter((p) => !p.qualified && p.open && !p.excluded);
  const steps = { streamers: Math.min(counted.length, RULES.streamers), at100: Math.min(chosen.length, RULES.streamers), players: Math.min(newPlayers.length, RULES.players) };
  const allButWait = counted.length >= RULES.streamers && chosen.length === RULES.streamers && newPlayers.length >= RULES.players;
  const complete = allButWait && Date.now() >= checkAt;
  const payout = db.raw.prepare(`SELECT * FROM gift_payouts WHERE referrer_uid=?`).get(uid) || null;
  let state = payout ? payout.status : complete ? "complete" : allButWait ? "waiting" : "progress";
  return { uid, referred, counted, at100, chosen, checkAt, players, newPlayers, pending, steps, allButWait, complete, payout, state };
}

// assign payout slots to everyone who has finished, first come first served, up to the cap (runs on every page view / bot tick)
function settle() {
  const uids = new Set(db.raw.prepare(`SELECT DISTINCT referrer_uid FROM referrals`).all().map((r) => String(r.referrer_uid)));
  const out = [];
  for (const uid of uids) {
    const s = status(uid);
    if (s.payout || !s.complete) continue;
    const r = db.tx(() => {
      if (db.raw.prepare(`SELECT 1 FROM gift_payouts WHERE referrer_uid=?`).get(uid)) return null;
      const used = db.raw.prepare(`SELECT COUNT(*) n, COALESCE(MAX(slot),0) m FROM gift_payouts WHERE status<>'rejected'`).get();
      if (used.n >= cap()) return null;
      db.raw.prepare(`INSERT INTO gift_payouts (referrer_uid, slot, status, earned_at) VALUES (?, ?, 'earned', ?)`).run(uid, used.m + 1, Date.now());
      return uid;
    })();
    if (r) out.push(r);
  }
  return out;
}

const slotsUsed = () => db.raw.prepare(`SELECT COUNT(*) n FROM gift_payouts WHERE status<>'rejected'`).get().n;
const slotsLeft = () => Math.max(0, cap() - slotsUsed());
function setPayout(uid, fields) {
  const p = db.raw.prepare(`SELECT * FROM gift_payouts WHERE referrer_uid=?`).get(String(uid)); if (!p) return false;
  const n = { ...p, ...fields };
  db.raw.prepare(`UPDATE gift_payouts SET status=?, sent_at=?, card=?, note=? WHERE referrer_uid=?`).run(n.status, n.sent_at || null, n.card || null, n.note || null, String(uid));
  return true;
}
const allPayouts = () => db.raw.prepare(`SELECT * FROM gift_payouts ORDER BY slot`).all();
// everyone with any progress: has referrals or brought in a new player
function everyone() {
  const ids = new Set(db.raw.prepare(`SELECT DISTINCT referrer_uid FROM referrals`).all().map((r) => String(r.referrer_uid)));
  const bot = String(db.getBotAccount()?.user_id || "");
  for (const [ch, l] of playersByChannel()) if (ch !== bot && l.some((p) => p.qualified)) ids.add(ch);
  return [...ids].map(status);
}

// one-line chat summary for !ccreferral (streamer in their own chat)
function chatLine(uid, name, baseUrl) {
  const s = status(uid);
  if (s.state === "earned") return `🎉 @${name} you earned the ${RULES.prize}! Message Bones on Discord to pick your card. ${baseUrl}/hub/giftcard`;
  if (s.state === "sent") return `✅ @${name} your ${RULES.prize} was sent. Thank you! ${baseUrl}/hub/giftcard`;
  const base = `💵 @${name} $25 gift card progress: ${s.steps.streamers}/${RULES.streamers} streamers referred · ${s.steps.at100}/${RULES.streamers} at ${RULES.streamerGoal} catches · ${s.steps.players}/${RULES.players} new players from your stream`;
  const tail = s.state === "waiting" ? ` · 30-day check on ${new Date(s.checkAt).toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric" })}` : "";
  return `${base}${tail}. ${baseUrl}/hub/giftcard`; // no "payouts left" in chat (B 2026-12-26)
}

module.exports = { PLAYERS_FROM, RULES, cap, raiseCap, status, settle, everyone, slotsUsed, slotsLeft, setPayout, allPayouts, setExcluded, readEx, chatLine, playersByChannel };
