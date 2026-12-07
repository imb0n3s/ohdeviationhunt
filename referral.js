// referral.js — streamer referral program (B 2026-12-07).
// A streamer who already runs Deviation Hunt shares their link (<BASE_URL>/r/<login>) or tells a new streamer to type
// "!join <login>" in the bot's chat. When that NEW channel (never had the game before) reaches 100 deviations caught in
// its own chat, the referrer gets 1,500 Starchrom and 5 Legendary launches: each one sends a random Legendary (✨ Variation
// or Skin, rarely Chaos — same odds as imbon3s's !spawn legendary) into the referrer's own live chat, whenever they want (website /referrals or !legendary in chat).
const db = require("./db");
const data = require("./data");
const game = require("./game");
const { isChaos } = require("./rarity");

const GOAL = 100;           // deviations caught in the new channel
const REWARD_STARCHROM = 1500;
const REWARD_LAUNCHES = 5;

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
  takeLaunch: `UPDATE players SET legend_launches = legend_launches - 1 WHERE user_id=? AND legend_launches > 0`,
  giveBack: `UPDATE players SET legend_launches = legend_launches + 1 WHERE user_id=?`,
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
      try { db.logPurchase(row.user_id, row.display, row.last_channel, `🎁 earned a referral reward (${r.new_login} hit ${GOAL} catches): ${REWARD_STARCHROM.toLocaleString("en-US")} Starchrom + ${REWARD_LAUNCHES} Legendary launches`); } catch {}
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
  for (const d of data.all()) for (const v of d.variants || []) if (!isChaos(v)) pool.push({ dev: d, variant: v });
  return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
}

// spend one launch: a Legendary appears in the referrer's own live chat right away
async function launch(uid, spawns) {
  const ch = db.getChannel(uid);
  if (!ch || !ch.enabled) return { ok: false, error: "Your channel doesn't run Deviation Hunt." };
  if (!spawns.live.has(uid) && !spawns.alwaysOn?.(uid)) return { ok: false, error: "Go live first — Legendary launches only work while your stream is live." };
  if (spawns.active.has(uid)) return { ok: false, error: "A deviation is already loose in your chat — wait until it's caught or gone." };
  if (Q.takeLaunch.run(uid).changes !== 1) return { ok: false, error: "You don't have any Legendary launches left." };
  const pick = game.rollLegendarySpawn?.() || randomLegendary();
  const r = pick ? await spawns.spawn(uid, true, pick).catch((e) => ({ error: e.message })) : { error: "nodata" };
  if (!r || r.error) { Q.giveBack.run(uid); return { ok: false, error: r?.error === "already" ? "A deviation is already loose in your chat." : "Couldn't launch it right now — your launch was kept. Try again in a minute." }; }
  console.log(`[referral] ${ch.login} launched a Legendary: ${pick.dev.name} — ${pick.variant.name}`);
  return { ok: true, name: `${pick.dev.name} — ${pick.variant.name}`, left: launchesLeft(uid) };
}

const mine = (uid) => Q.mine.all(uid).map((r) => ({ ...r, caught: caughtIn(r.new_bid) }));
const all = () => Q.all.all().map((r) => ({ ...r, caught: caughtIn(r.new_bid) }));

// streamers who brought in the most new streamers (B 2026-12-07)
const leaderboard = (n = 25) => Q.board.all(n);

module.exports = { leaderboard, GOAL, REWARD_STARCHROM, REWARD_LAUNCHES, record, checkAll, launch, launchesLeft, mine, all, referrerByLogin };
