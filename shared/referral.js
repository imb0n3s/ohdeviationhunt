// referral.js — streamer referral program (B 2026-12-07).
// A streamer who already runs DeviationHunt shares their link (<BASE_URL>/r/<login>) or tells a new streamer to type
// "!join <login>" in the bot's chat. When that NEW channel (never had the game before) reaches 100 deviations caught in
// its own chat, the referrer gets 1,500 Starchrom and 5 Legendary Takeover HOURS (B 2026-12-21; were 5 single launches): while a
// takeover runs, every deviation in the referrer's own chat is a Legendary. Spend them all at once or 1 hour at a time
// (website /referrals or "!legendary <hours>" in chat). Stored in players.legend_launches (now = hours).
const db = require("./db");
const game = require("./game");

const GOAL = 100;           // deviations caught in the new channel
const REWARD_STARCHROM = 1500;
const REWARD_LAUNCHES = 5; // Legendary Takeover hours

db.raw.exec(`CREATE TABLE IF NOT EXISTS referrals (new_bid TEXT PRIMARY KEY, new_login TEXT NOT NULL, referrer_uid TEXT NOT NULL,
  referrer_login TEXT NOT NULL, via TEXT NOT NULL, at INTEGER NOT NULL, qualified_at INTEGER)`);
try { db.raw.exec(`ALTER TABLE players ADD COLUMN legend_launches INTEGER NOT NULL DEFAULT 0`); } catch {}
const Q = Object.fromEntries(Object.entries({
  add: `INSERT OR IGNORE INTO referrals (new_bid, new_login, referrer_uid, referrer_login, via, at) VALUES (?, ?, ?, ?, ?, ?)`,
  open: `SELECT * FROM referrals WHERE qualified_at IS NULL`,
  qualify: `UPDATE referrals SET qualified_at=? WHERE new_bid=? AND qualified_at IS NULL`,
  mine: `SELECT r.*, c.enabled, c.display_name FROM referrals r LEFT JOIN channels c ON c.broadcaster_id=r.new_bid WHERE r.referrer_uid=? ORDER BY r.at DESC`,
  all: `SELECT r.*, c.enabled, c.display_name FROM referrals r LEFT JOIN channels c ON c.broadcaster_id=r.new_bid ORDER BY r.at DESC`,
  caught: `SELECT (SELECT COUNT(*) FROM specimens WHERE channel=?) + (SELECT COUNT(*) FROM scrapped WHERE channel=?) AS n`,
  addLaunches: `UPDATE players SET legend_launches = legend_launches + ? WHERE user_id=?`,
  takeHours: `UPDATE players SET legend_launches = legend_launches - ? WHERE user_id=? AND legend_launches >= ?`,
    launches: `SELECT legend_launches FROM players WHERE user_id=?`,
  board: `SELECT r.referrer_uid, COALESCE(p.display, r.referrer_login) AS display, r.referrer_login AS login, COUNT(*) AS joined,
    SUM(CASE WHEN r.qualified_at IS NOT NULL THEN 1 ELSE 0 END) AS qualified, MIN(r.at) AS first_at
    FROM referrals r LEFT JOIN players p ON p.user_id=r.referrer_uid GROUP BY r.referrer_uid ORDER BY joined DESC, qualified DESC, first_at ASC LIMIT ?`,
}).map(([k, sql]) => [k, db.raw.prepare(sql)]));

const caughtIn = (bid) => Q.caught.get(bid, bid).n;
const launchesLeft = (uid) => Q.launches.get(uid)?.legend_launches || 0;

// a streamer who runs the game (their channel is enabled) and has a player row
function referrerByLogin(login) {
  const p = db.q.getPlayerByLogin.get(String(login || "").toLowerCase().replace(/^@/, ""));
  if (!p) return null;
  const ch = db.getChannel(p.user_id);
  return ch && ch.enabled ? p : null;
}

// called when a channel adds the game; only counts for a channel that never had it (wasNew) and never for yourself
function record(newBid, newLogin, refLogin, via, wasNew) {
  if (!wasNew || !refLogin) return null;
  const ref = referrerByLogin(refLogin);
  if (!ref || ref.user_id === newBid) return null;
  const ok = Q.add.run(newBid, newLogin, ref.user_id, ref.login, via, Date.now()).changes === 1;
  if (ok) console.log(`[referral] ${newLogin} joined, referred by ${ref.login} (${via})`);
  return ok ? ref.login : null;
}

// every few minutes: new channels that reached 100 caught pay out their referrer
function checkAll(notify) {
  const paid = [];
  for (const r of Q.open.all()) {
    if (caughtIn(r.new_bid) < GOAL) continue;
    db.tx(() => {
      if (Q.qualify.run(Date.now(), r.new_bid).changes !== 1) return;
      const row = db.q.getPlayer.get(r.referrer_uid);
      if (!row) return;
      const p = game.loadPlayer(row.user_id, row.login, row.display);
      p.starchrom += REWARD_STARCHROM;
      game.savePlayer(p);
      Q.addLaunches.run(REWARD_LAUNCHES, row.user_id);
      try { db.logPurchase(row.user_id, row.display, row.last_channel, `🎁 earned a referral reward (${r.new_login} hit ${GOAL} catches): ${REWARD_STARCHROM.toLocaleString("en-US")} Starchrom + ${REWARD_LAUNCHES} Legendary Takeover hours`); } catch {}
      paid.push({ referrer: row.login, referrerUid: row.user_id, newLogin: r.new_login });
    })();
  }
  for (const x of paid) {
    console.log(`[referral] ${x.referrer} rewarded for ${x.newLogin}`);
    try { notify?.(x); } catch {}
  }
  return paid;
}

// a random ✨ Variation or Skin (never Chaos)
function randomLegendary() {
  const pool = [];
  for (const d of data.all()) for (const v of d.variants || []) if (!isChaos(v) && !require("./rarity").isEpicVariant(v)) pool.push({ dev: d, variant: v });
  return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
}

// spend Legendary Takeover hours (1..what's left) on your own live channel: every spawn there is a Legendary until it ends.
// A takeover already running is extended.
function launch(uid, spawns, hours = 1) {
  const ch = db.getChannel(uid);
  if (!ch || !ch.enabled) return { ok: false, error: "Your channel doesn't run DeviationHunt." };
  if (!spawns.live.has(uid) && !spawns.alwaysOn?.(uid)) return { ok: false, error: "Go live first — Legendary Takeover hours only start while your stream is live." };
  const h = Math.floor(Number(hours));
  const left = launchesLeft(uid);
  if (!left) return { ok: false, error: "You don't have any Legendary Takeover hours left." };
  if (!(h >= 1 && h <= left)) return { ok: false, error: `Pick 1 to ${left} hour${left === 1 ? "" : "s"}.` };
  if (Q.takeHours.run(h, uid, h).changes !== 1) return { ok: false, error: "You don't have that many hours left." };
  const until = Math.max(Date.now(), game.takeoverUntil(uid)) + h * 3600e3;
  db.setSetting(`takeover:${uid}`, String(until));
  console.log(`[referral] ${ch.login} started a ${h}h Legendary Takeover`);
  return { ok: true, hours: h, until, left: launchesLeft(uid), endsAt: new Date(until).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" }) + " CT" };
}

const mine = (uid) => Q.mine.all(uid).map((r) => ({ ...r, caught: caughtIn(r.new_bid) }));
const all = () => Q.all.all().map((r) => ({ ...r, caught: caughtIn(r.new_bid) }));

// streamers who brought in the most new streamers (B 2026-12-07)
const leaderboard = (n = 25) => Q.board.all(n);

// Referral reminder in the streamer's own chat (B 2026-12-23): right after the first spawn of a stream, once every 5 streams
// (streams 1, 6, 11, … counted from this feature's launch). Setting refremind:<bid> = {last: stream startedAt, n: streams counted}.
const REMIND_EVERY = 5;
function streamReminder(bid, startedAt) {
  const bot = db.getBotAccount();
  if (!startedAt || (bot && String(bot.user_id) === String(bid))) return null;
  const ch = db.getChannel(bid);
  if (!ch?.enabled) return null;
  const k = `refremind:${bid}`;
  let st = {};
  try { st = JSON.parse(db.getSetting(k) || "{}") || {}; } catch {}
  if (st.last === startedAt) return null; // this stream was already counted
  const n = (Number(st.n) || 0) + 1;
  db.setSetting(k, JSON.stringify({ last: startedAt, n }));
  if ((n - 1) % REMIND_EVERY !== 0) return null;
  const base = require("./config").BASE_URL;
  return `@${ch.display_name} Know a streamer who'd like DeviationHunt? Send them your link: ${base}/r/${ch.login}. ` +
    `When they add the game and reach ${GOAL} catches, you get ${REWARD_STARCHROM.toLocaleString("en-US")} Starchrom + ${REWARD_LAUNCHES} Legendary Takeover hours. ` +
    `They can also type !join ${ch.login} in twitch.tv/${bot?.login || "ohdeviationhunt"}'s chat.`;
}


// STREAMER MILESTONES (B 2026-12-24): every 100 deviations caught in a streamer's own chat (counted from 2026-12-24, or from when
// the channel joined) = +1 Legendary Takeover hour for that streamer (same hours as the referral reward; !legendary spends them).
// Setting "milestone:<bid>" = {base, paid}: base = catches when counting started, paid = hours already given.
const MILESTONE = 100;
function milestoneCheck(notify) {
  const botId = db.getBotAccount?.()?.user_id;
  const out = [];
  for (const ch of db.listEnabledChannels()) {
    const bid = ch.broadcaster_id;
    if (!bid || String(bid) === String(botId)) continue;
    const n = caughtIn(bid);
    let st = null; try { st = JSON.parse(db.getSetting(`milestone:${bid}`) || "null"); } catch {}
    if (!st || typeof st.base !== "number") { db.setSetting(`milestone:${bid}`, JSON.stringify({ base: n, paid: 0 })); continue; }
    const earned = Math.floor((n - st.base) / MILESTONE), add = earned - (st.paid || 0);
    if (add <= 0) continue;
    db.tx(() => {
      game.savePlayer(game.loadPlayer(bid, ch.login, ch.display_name || ch.login)); // make sure the streamer has a player row
      Q.addLaunches.run(add, bid);
      db.setSetting(`milestone:${bid}`, JSON.stringify({ base: st.base, paid: earned }));
    })();
    out.push({ bid, login: ch.login, display: ch.display_name || ch.login, add, total: st.base + earned * MILESTONE, left: launchesLeft(bid) });
  }
  for (const x of out) { console.log(`[milestone] ${x.login} +${x.add}h (${x.total} caught)`); try { notify?.(x); } catch {} }
  return out;
}

// progress toward the next milestone hour: { done, goal }
function milestoneProgress(bid) {
  let st = null; try { st = JSON.parse(db.getSetting(`milestone:${bid}`) || "null"); } catch {}
  if (!st || typeof st.base !== "number") return { done: 0, goal: MILESTONE };
  return { done: Math.max(0, caughtIn(bid) - st.base - (st.paid || 0) * MILESTONE), goal: MILESTONE };
}
// GO-LIVE MESSAGE (B 2026-12-24): when a streamer's broadcast starts, the bot tells them in their own chat how many more
// deviations until their next free Legendary Takeover hour + a link to their Streamer Hub. Once per broadcast (setting
// golive:<bid> = startedAt); only for streams that started in the last 30 min, so a deploy/restart mid-stream doesn't post it.
// Not on the 24/7 channel, not when spawns are off.
// deviations caught in a channel's previous broadcast (B 2026-12-24). prevStart = the last broadcast's start if we saw it;
// otherwise the last "session" before this one = catches before `before`, going back until a gap of more than 2 hours.
function lastStreamCaught(bid, before, prevStart) {
  const times = db.raw.prepare(`SELECT caught_at t FROM specimens WHERE channel=? AND caught_at<? UNION ALL
    SELECT caught_at t FROM scrapped WHERE channel=? AND caught_at<? ORDER BY t DESC LIMIT 5000`).all(bid, before, bid, before).map((r) => r.t);
  if (prevStart && prevStart < before) return times.filter((t) => t >= prevStart).length;
  let n = 0, last = null;
  for (const t of times) { if (last !== null && last - t > 2 * 3600e3) break; n++; last = t; }
  return n;
}

// GO-LIVE MESSAGE (B 2026-12-24, shortened + last-stream count): posted in the streamer's chat when their broadcast starts.
function goLiveMessage(bid, startedAt) {
  const bot = db.getBotAccount();
  if (!startedAt || (bot && String(bot.user_id) === String(bid))) return null;
  const ch = db.getChannel(bid);
  if (!ch?.enabled || !ch.spawns_on) return null;
  const k = `golive:${bid}`, prev = Number(db.getSetting(k) || 0);
  if (String(prev) === String(startedAt)) return null;
  db.setSetting(k, String(startedAt));
  if (Date.now() - startedAt > 30 * 60 * 1000) return null;
  const { done, goal } = milestoneProgress(bid), more = Math.max(1, goal - done), have = launchesLeft(bid);
  let last = 0; try { last = lastStreamCaught(bid, startedAt, prev); } catch {}
  const fmt = (n) => Number(n).toLocaleString("en-US");
  return `🌟 Welcome back, @${ch.display_name || ch.login}! ` +
    (last ? `Your chat caught ${fmt(last)} deviation${last === 1 ? "" : "s"} last stream. Can you beat it today? ${more} more caught in total (across all your streams) for a free Legendary hour.`
          : `Let's see how many your chat can catch today!`) +
    (have ? ` · ${have} hour${have === 1 ? "" : "s"} ready: !legendary` : "") +
    ` ${require("./config").BASE_URL}/hub`;
}

{ const f = launch; launch = (...a) => db.atomic(() => f(...a)); } // check + spend hours in one step
module.exports = { lastStreamCaught, goLiveMessage, milestoneProgress, milestoneCheck, MILESTONE, streamReminder, leaderboard, GOAL, REWARD_STARCHROM, REWARD_LAUNCHES, record, checkAll, launch, launchesLeft, mine, all, referrerByLogin };
