// db.js — SQLite: joined channels, the bot account, and the game (players, units, collections)
const fs = require("fs");
const TOP_STREAMS_HIDE = (process.env.TOP_STREAMS_HIDE || "ohdeviationhunt").toLowerCase().split(/[\s,]+/).filter(Boolean);
const path = require("path");
const Database = require("better-sqlite3");
const cfg = require("./config");

fs.mkdirSync(cfg.DATA_DIR, { recursive: true });
// Two programs use this file at once (bot/ and website/). Every read-change-write must therefore run inside tx()/atomic():
// they take the write lock BEFORE reading, so a chat throw and a website purchase can never overwrite each other.
const db = new Database(path.join(cfg.DATA_DIR, "deviation-hunt.sqlite"), { timeout: 10000 });
db.pragma("journal_mode = WAL");

db.exec(`
CREATE TABLE IF NOT EXISTS channels (
  broadcaster_id TEXT PRIMARY KEY,
  login          TEXT NOT NULL,
  display_name   TEXT NOT NULL,
  joined_at      INTEGER NOT NULL,
  joined_via     TEXT NOT NULL,
  enabled        INTEGER NOT NULL DEFAULT 1,
  spawns_on      INTEGER NOT NULL DEFAULT 1,
  interval_min   INTEGER,
  spawns         INTEGER NOT NULL DEFAULT 0,
  catches        INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS bot_account (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  user_id       TEXT NOT NULL,
  login         TEXT NOT NULL,
  access_token  TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  expires_at    INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

-- players are global (by Twitch user id), like PCG: your collection follows you to every channel
CREATE TABLE IF NOT EXISTS players (
  user_id     TEXT PRIMARY KEY,
  login       TEXT NOT NULL,
  display     TEXT NOT NULL,
  starchrom   INTEGER NOT NULL DEFAULT 0,
  units       TEXT NOT NULL DEFAULT '{}',   -- JSON { standard: n, advanced: n, ... }
  last_daily  INTEGER NOT NULL DEFAULT 0,
  attempts    INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS players_login ON players(login);

-- one row per (player, deviation, variant). variant '' = base form
-- creatures B took out of a pack: still owned by whoever caught one, but not part of the full collection (filled by packs.js on start)
CREATE TABLE IF NOT EXISTS pack_out (deviation TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS catches (
  user_id      TEXT NOT NULL,
  deviation    TEXT NOT NULL,
  variant      TEXT NOT NULL DEFAULT '',
  kind         TEXT NOT NULL DEFAULT 'base',  -- base | variation | skin
  count        INTEGER NOT NULL DEFAULT 1,
  first_at     INTEGER NOT NULL,
  first_channel TEXT,
  PRIMARY KEY (user_id, deviation, variant)
);

-- every secured deviation is its own specimen with Deviant Power / Mood ratings (1-5)
-- and three traits that follow the wiki's Deviation Trait Page
CREATE TABLE IF NOT EXISTS specimens (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT NOT NULL,
  deviation   TEXT NOT NULL,
  variant     TEXT NOT NULL DEFAULT '',
  power       INTEGER NOT NULL,
  mood        INTEGER NOT NULL,
  t1          TEXT, t1_level INTEGER,
  t2          TEXT,
  t3          TEXT,
  caught_at   INTEGER NOT NULL,
  channel     TEXT
);
CREATE INDEX IF NOT EXISTS specimens_user ON specimens(user_id, deviation, variant);

-- deviations currently loose in chat, so a restart/redeploy doesn't lose them
CREATE TABLE IF NOT EXISTS active_spawns (
  broadcaster_id TEXT PRIMARY KEY,
  data           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS spawn_log (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  ts             INTEGER NOT NULL,
  broadcaster_id TEXT NOT NULL,
  deviation      TEXT NOT NULL,
  variant        TEXT NOT NULL DEFAULT '',
  attempts       INTEGER NOT NULL DEFAULT 0,
  caught         INTEGER NOT NULL DEFAULT 0
);
`);

// migrations for columns added after launch
try { db.exec(`ALTER TABLE channels ADD COLUMN removed_at INTEGER`); } catch {}
try { db.exec(`ALTER TABLE channels ADD COLUMN removed_how TEXT`); } catch {}
try { db.exec(`ALTER TABLE channels ADD COLUMN readded_at INTEGER`); } catch {} // when a removed channel added the game back (B 2026-12-22, daily channel check)
try { db.exec(`ALTER TABLE players ADD COLUMN last_unit_at INTEGER NOT NULL DEFAULT 0`); } catch {}
// existing players start their hourly-unit clock now (no back-pay for the past)
db.prepare(`UPDATE players SET last_unit_at=? WHERE last_unit_at=0`).run(Date.now());
// where and when each player last played (for the free-unit chat notices)
try { db.exec(`ALTER TABLE players ADD COLUMN last_channel TEXT`); } catch {}
try { db.exec(`ALTER TABLE players ADD COLUMN last_active_at INTEGER NOT NULL DEFAULT 0`); } catch {}
// the channel + stream (Twitch stream id) where the player last claimed !daily: hourly free
// units only run while that same stream is live
try { db.exec(`ALTER TABLE players ADD COLUMN daily_channel TEXT`); } catch {}
try { db.exec(`ALTER TABLE players ADD COLUMN daily_stream TEXT`); } catch {}
try { db.exec(`ALTER TABLE players ADD COLUMN active_stream TEXT`); } catch {}
try { db.exec(`ALTER TABLE players ADD COLUMN gloves TEXT NOT NULL DEFAULT '[]'`); } catch {}
try { db.exec(`ALTER TABLE players ADD COLUMN extra_cap INTEGER NOT NULL DEFAULT 0`); } catch {}
try { db.exec(`ALTER TABLE players ADD COLUMN soup_until INTEGER NOT NULL DEFAULT 0`); } catch {}
// successful catches left on the gloves you wear (-1 = not set yet: pairs bought before gloves wore out get a full count)
try { db.exec(`ALTER TABLE players ADD COLUMN glove_left INTEGER NOT NULL DEFAULT -1`); } catch {}
// Binding Grenades by level, JSON {"1":n,"3":n,"5":n}. Everyone (existing players too) starts with 15 Level 1 (B 2026-10-10)
try { db.exec(`ALTER TABLE players ADD COLUMN grenades TEXT NOT NULL DEFAULT '{"1":15}'`); } catch {}
// when the player last switched on hourly perks with !hourly or !secure (B 2026-10-07: !daily isn't required any more)
try { db.exec(`ALTER TABLE players ADD COLUMN hourly_on_at INTEGER NOT NULL DEFAULT 0`); } catch {}
// B 2026-10-07: hourly perks belong to ONE stream — the one where !hourly / !secure / !daily switched them on.
// Another channel (or the next broadcast) needs !hourly again.
try { db.exec(`ALTER TABLE players ADD COLUMN hourly_stream TEXT`); } catch {}
// !daily streak (B 2026-12-22): days in a row with a !daily claim, Central calendar days
try { db.exec(`ALTER TABLE players ADD COLUMN daily_streak INTEGER NOT NULL DEFAULT 0`); } catch {}
// B 2026-10-05: surprise mode is OFF by default for every channel (OBS shows variations/skins as they appear);
// reset any channel that had it on once, then streamers/mods can turn it back on with !hunt surprise on
if (!db.prepare(`SELECT 1 FROM settings WHERE key='migr:surprise_off'`).get()) {
  const n = db.prepare(`DELETE FROM settings WHERE key LIKE 'surprise:%'`).run().changes;
  db.prepare(`INSERT INTO settings (key, value) VALUES ('migr:surprise_off', ?)`).run(String(n));
  if (n) console.log(`[db] surprise mode reset to off on ${n} channel(s)`);
}
// !daily claims (one per player per day, Central time; tied to the stream it was claimed in)
// every Bits purchase, keyed by Twitch's transaction id so a receipt can never be credited twice
db.exec(`CREATE TABLE IF NOT EXISTS bits_tx (transaction_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, sku TEXT NOT NULL, bits INTEGER NOT NULL, starchrom INTEGER NOT NULL, channel TEXT, at INTEGER NOT NULL)`);
// every scrapped specimen: scrapping frees a Pod but the catch still counts towards "caught" totals (B 2026-10-09)
db.exec(`CREATE TABLE IF NOT EXISTS scrapped (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, deviation TEXT NOT NULL, variant TEXT NOT NULL DEFAULT '', channel TEXT, caught_at INTEGER NOT NULL, scrapped_at INTEGER NOT NULL)`);
db.exec(`CREATE INDEX IF NOT EXISTS scrapped_user ON scrapped(user_id)`);
// every shop / Bits purchase, for the 24/7 stream's BREAKING NEWS ticker (B 2026-10-09)
db.exec(`CREATE TABLE IF NOT EXISTS purchase_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, user_id TEXT NOT NULL, display TEXT NOT NULL, channel TEXT, what TEXT NOT NULL)`);
db.exec(`CREATE TABLE IF NOT EXISTS daily_claims (user_id TEXT NOT NULL, stream_id TEXT NOT NULL, channel TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, stream_id))`);
// every !secure throw (B 2026-12-28: weekly active player = 5+ throws a week), logged when the spawn resolves; caught 1/0. Activity report "throws".
db.exec(`CREATE TABLE IF NOT EXISTS throw_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, user_id TEXT NOT NULL, channel TEXT NOT NULL, caught INTEGER NOT NULL DEFAULT 0)`);
db.exec(`CREATE INDEX IF NOT EXISTS throw_log_at ON throw_log(at)`);
if (!db.prepare(`SELECT 1 FROM settings WHERE key='migr:hourly_stream'`).get()) {
  // keep timers that were already running: they stay on in the stream the player is in right now
  const since = Date.now() - 20 * 3600e3;
  const n = db.prepare(`UPDATE players SET hourly_stream=active_stream WHERE hourly_stream IS NULL AND active_stream IS NOT NULL
    AND (hourly_on_at>=? OR user_id IN (SELECT user_id FROM daily_claims WHERE at>=?))`).run(since, since).changes;
  db.prepare(`INSERT INTO settings (key, value) VALUES ('migr:hourly_stream', ?)`).run(String(n));
}

const q = {
  addBitsTx: db.prepare(`INSERT OR IGNORE INTO bits_tx (transaction_id, user_id, sku, bits, starchrom, channel, at) VALUES (?, ?, ?, ?, ?, ?, ?)`),
  upsertChannel: db.prepare(`INSERT INTO channels (broadcaster_id, login, display_name, joined_at, joined_via, enabled)
    VALUES (@broadcaster_id, @login, @display_name, @joined_at, @joined_via, 1)
    ON CONFLICT(broadcaster_id) DO UPDATE SET login=excluded.login, display_name=excluded.display_name,
      readded_at=CASE WHEN channels.enabled=0 THEN excluded.joined_at ELSE channels.readded_at END, enabled=1`),
  disableChannel: db.prepare(`UPDATE channels SET enabled=0, removed_at=?, removed_how=? WHERE broadcaster_id=? AND enabled=1`),
  listRemoved: db.prepare(`SELECT * FROM channels WHERE enabled=0 ORDER BY COALESCE(removed_at, 0) DESC, joined_at DESC`),
  getChannel: db.prepare(`SELECT * FROM channels WHERE broadcaster_id=?`),
  getChannelByLogin: db.prepare(`SELECT * FROM channels WHERE login=?`),
  listEnabled: db.prepare(`SELECT * FROM channels WHERE enabled=1 ORDER BY joined_at`),
  countEnabled: db.prepare(`SELECT COUNT(*) AS n FROM channels WHERE enabled=1`),
  setInterval: db.prepare(`UPDATE channels SET interval_min=? WHERE broadcaster_id=?`),
  setSpawnsOn: db.prepare(`UPDATE channels SET spawns_on=? WHERE broadcaster_id=?`),
  bumpChannel: db.prepare(`UPDATE channels SET spawns=spawns+1, catches=catches+? WHERE broadcaster_id=?`),

  getBot: db.prepare(`SELECT * FROM bot_account WHERE id=1`),
  saveBot: db.prepare(`INSERT INTO bot_account (id, user_id, login, access_token, refresh_token, expires_at)
    VALUES (1, @user_id, @login, @access_token, @refresh_token, @expires_at)
    ON CONFLICT(id) DO UPDATE SET user_id=excluded.user_id, login=excluded.login, access_token=excluded.access_token,
      refresh_token=excluded.refresh_token, expires_at=excluded.expires_at`),
  getSetting: db.prepare(`SELECT value FROM settings WHERE key=?`),
  setSetting: db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`),

  addSpent: db.prepare(`INSERT INTO settings (key, value) VALUES ('stat:starchrom_spent', ?) ON CONFLICT(key) DO UPDATE SET value=CAST(CAST(value AS INTEGER)+? AS TEXT)`),
  getPlayer: db.prepare(`SELECT * FROM players WHERE user_id=?`),
  allPlayers: db.prepare(`SELECT user_id FROM players`),
  playerLogins: db.prepare(`SELECT login, created_at FROM players ORDER BY created_at`),
  getPlayerByLogin: db.prepare(`SELECT * FROM players WHERE login=?`),
  insertPlayer: db.prepare(`INSERT OR IGNORE INTO players (user_id, login, display, starchrom, units, created_at, last_unit_at) VALUES (?, ?, ?, ?, ?, ?, ?)`),
  touchPlayer: db.prepare(`UPDATE players SET login=?, display=? WHERE user_id=?`),
  // the stream a player is in = where they last used a game command (and that stream's id)
  touchActive: db.prepare(`UPDATE players SET last_channel=?, last_active_at=?, active_stream=? WHERE user_id=?`),
  lastDaily: db.prepare(`SELECT MAX(at) AS at FROM daily_claims WHERE user_id=?`),
  countDaily: db.prepare(`SELECT COUNT(*) AS n FROM daily_claims WHERE user_id=?`),
  addDaily: db.prepare(`INSERT OR IGNORE INTO daily_claims (user_id, stream_id, channel, at) VALUES (?, ?, ?, ?)`),
  setDailyStream: db.prepare(`UPDATE players SET daily_channel=?, daily_stream=? WHERE user_id=?`),
  // players whose next hourly free unit is due (eligibility is checked in game.js)
  missingStream: db.prepare(`SELECT user_id, last_channel, active_stream FROM players WHERE last_channel IS NOT NULL AND last_active_at>=?`),
  setActiveStream: db.prepare(`UPDATE players SET active_stream=? WHERE user_id=?`),
  setHourlyOn: db.prepare(`UPDATE players SET hourly_on_at=?, last_unit_at=?, hourly_stream=? WHERE user_id=?`),
  playersInChannel: db.prepare(`SELECT * FROM players WHERE last_channel=? AND active_stream IS NOT NULL`),
  dueHourly: db.prepare(`SELECT * FROM players WHERE active_stream IS NOT NULL AND last_unit_at<=?`),
  savePlayer: db.prepare(`UPDATE players SET starchrom=@starchrom, units=@units, last_daily=@last_daily, attempts=@attempts, last_unit_at=@last_unit_at, gloves=@gloves, extra_cap=@extra_cap, soup_until=@soup_until, glove_left=@glove_left, grenades=@grenades, daily_streak=@daily_streak WHERE user_id=@user_id`),
  hasCaught: db.prepare(`SELECT 1 AS y FROM catches WHERE user_id=? LIMIT 1`),
  countPlayers: db.prepare(`SELECT COUNT(*) AS n FROM players`),

  addCatch: db.prepare(`INSERT INTO catches (user_id, deviation, variant, kind, count, first_at, first_channel) VALUES (?, ?, ?, ?, 1, ?, ?)
    ON CONFLICT(user_id, deviation, variant) DO UPDATE SET count=count+1`),
  getCatch: db.prepare(`SELECT * FROM catches WHERE user_id=? AND deviation=? AND variant=?`),
  listCatches: db.prepare(`SELECT * FROM catches WHERE user_id=? ORDER BY deviation, variant`),
  dupes: db.prepare(`SELECT * FROM catches WHERE user_id=? AND count>1`),
  trimDupe: db.prepare(`UPDATE catches SET count=1 WHERE user_id=? AND deviation=? AND variant=?`),
  totalCatches: db.prepare(`SELECT COALESCE((SELECT SUM(count) FROM catches),0) + (SELECT COUNT(*) FROM scrapped) AS n`),
  totalAttempts: db.prepare(`SELECT COALESCE(SUM(attempts),0) AS n FROM players`),
  leaderboard: db.prepare(`SELECT p.user_id, p.display, p.login,
      COUNT(DISTINCT CASE WHEN c.deviation NOT IN (SELECT deviation FROM pack_out) THEN c.deviation END) AS species,
      COUNT(DISTINCT CASE WHEN instr(c.deviation,'-')=0 THEN c.deviation END) AS once, -- Once Human only; species = full collection: Once Human + creature packs (B 2026-12-31)
      COALESCE(SUM(CASE WHEN c.variant<>'' AND c.deviation NOT IN (SELECT deviation FROM pack_out) THEN 1 ELSE 0 END),0) AS variants,
      COALESCE(SUM(c.count),0) + (SELECT COUNT(*) FROM scrapped s WHERE s.user_id=p.user_id) AS total,
      (p.user_id IN (SELECT broadcaster_id FROM channels WHERE enabled=1)) AS streamer
    FROM players p LEFT JOIN catches c ON c.user_id=p.user_id
    WHERE (@who = 'all' OR (p.user_id IN (SELECT broadcaster_id FROM channels WHERE enabled=1)) = (@who = 'streamers'))
    GROUP BY p.user_id HAVING species > 0 ORDER BY species DESC, variants DESC, total DESC, LOWER(p.display) ASC LIMIT @n`),
  // most deviations secured in total (every catch counts, duplicates too)
  mostCaught: db.prepare(`SELECT p.display, COALESCE((SELECT SUM(count) FROM catches c WHERE c.user_id=p.user_id),0) + (SELECT COUNT(*) FROM scrapped s WHERE s.user_id=p.user_id) AS total
    FROM players p WHERE total>0 ORDER BY total DESC, LOWER(p.display) ASC LIMIT ?`),

  topStreams: db.prepare(`SELECT login, display_name, catches, spawns FROM channels WHERE enabled=1 AND catches>0 ORDER BY catches DESC, spawns DESC LIMIT ?`),
  variantSpecimens: db.prepare(`SELECT id, deviation, variant, t1, t1_level, t2 FROM specimens WHERE variant<>''`),
  slot3Specimens: db.prepare(`SELECT id, deviation, t1, t2, t3 FROM specimens WHERE t3 IS NOT NULL`),
  setT3: db.prepare(`UPDATE specimens SET t3=? WHERE id=?`),
  setVariantTraits: db.prepare(`UPDATE specimens SET t1=@t1, t1_level=@t1_level, t2=@t2 WHERE id=@id`),
  addSpecimen: db.prepare(`INSERT INTO specimens (user_id, deviation, variant, power, mood, t1, t1_level, t2, t3, caught_at, channel)
    VALUES (@user_id, @deviation, @variant, @power, @mood, @t1, @t1_level, @t2, @t3, @caught_at, @channel)`),
  // best = highest Power+Mood, then Power, then newest
  specimensOf: db.prepare(`SELECT * FROM specimens WHERE user_id=? AND deviation=? ORDER BY (power+mood) DESC, power DESC, id DESC`),
  userSpecimens: db.prepare(`SELECT * FROM specimens WHERE user_id=? ORDER BY deviation, variant, (power+mood) DESC, power DESC, id DESC`),
  latestSpecimen: db.prepare(`SELECT * FROM specimens WHERE user_id=? ORDER BY id DESC LIMIT 1`),
  deleteSpecimen: db.prepare(`DELETE FROM specimens WHERE id=?`),
  getSpecimen: db.prepare(`SELECT * FROM specimens WHERE id=? AND user_id=?`),
  countCatchesFor: db.prepare(`SELECT COALESCE(SUM(count),0) AS n FROM catches WHERE user_id=?`),
  countDeviation: db.prepare(`SELECT COALESCE(SUM(count),0) AS n FROM catches WHERE user_id=? AND deviation=?`),
  decCatch: db.prepare(`UPDATE catches SET count=count-1 WHERE user_id=? AND deviation=? AND variant=?`),
  dropEmptyCatch: db.prepare(`DELETE FROM catches WHERE user_id=? AND deviation=? AND variant=? AND count<=0`),
  saveActive: db.prepare(`INSERT INTO active_spawns (broadcaster_id, data) VALUES (?, ?) ON CONFLICT(broadcaster_id) DO UPDATE SET data=excluded.data`),
  deleteActive: db.prepare(`DELETE FROM active_spawns WHERE broadcaster_id=?`),
  listActive: db.prepare(`SELECT * FROM active_spawns`),
  logSpawn: db.prepare(`INSERT INTO spawn_log (ts, broadcaster_id, deviation, variant, attempts, caught) VALUES (?, ?, ?, ?, ?, ?)`),
  totalSpawns: db.prepare(`SELECT COUNT(*) AS n FROM spawn_log`),
  logThrow: db.prepare(`INSERT INTO throw_log (at, user_id, channel, caught) VALUES (?, ?, ?, ?)`),
};

module.exports = {
  raw: db,
  tx: (fn) => { const t = db.transaction(fn); return (...a) => t.immediate(...a); },
  atomic: (fn) => db.transaction(fn).immediate(), // run fn now, holding the write lock; returns what fn returns
  // channels
  addChannel: (c) => q.upsertChannel.run({ joined_at: Date.now(), ...c }),
  removeChannel: (id, how = null) => q.disableChannel.run(Date.now(), how, id),
  listRemovedChannels: () => q.listRemoved.all(),
  getChannel: (id) => q.getChannel.get(id),
  getChannelByLogin: (login) => q.getChannelByLogin.get(String(login).toLowerCase()),
  listEnabledChannels: () => q.listEnabled.all(),
  countChannels: () => q.countEnabled.get().n,
  setSpawnInterval: (id, m) => q.setInterval.run(m, id),
  setSpawnsOn: (id, on) => q.setSpawnsOn.run(on ? 1 : 0, id),
  bumpChannel: (id, caught) => q.bumpChannel.run(caught, id),
  // bot
  getBotAccount: () => q.getBot.get(),
  saveBotAccount: (b) => q.saveBot.run(b),
  getSetting: (k) => q.getSetting.get(k)?.value ?? null,
  setSetting: (k, v) => q.setSetting.run(k, v),
  // players
  q,
  countPlayers: () => q.countPlayers.get().n,
  totalCatches: () => q.totalCatches.get().n,
  totalAttempts: () => q.totalAttempts.get().n, // every !secure throw
  totalSpawns: () => q.totalSpawns.get().n,
  // running total of all Starchrom players have spent (throws + shop), kept in settings
  starchromSpent: () => Number(q.getSetting.get("stat:starchrom_spent")?.value || 0),
  logPurchase: (userId, display, channel, what) => db.prepare(`INSERT INTO purchase_log (at, user_id, display, channel, what) VALUES (?, ?, ?, ?, ?)`).run(Date.now(), userId, display, channel || null, what),
  recentPurchases: (since, n = 6) => db.prepare(`SELECT l.id, l.at, l.display, l.what, c.display_name AS chan, c.login FROM purchase_log l LEFT JOIN channels c ON c.broadcaster_id=l.channel WHERE l.at>=? ORDER BY l.at DESC LIMIT ?`).all(since, n),
  addSpent: (n) => { if (n > 0) q.addSpent.run(String(n), n); },
  // who: "all" | "streamers" (channels running the game) | "viewers" (everyone else)
  leaderboard: (n = 10, who = "all") => q.leaderboard.all({ n, who }),
  mostCaught: (n = 5) => q.mostCaught.all(n),
  // streams where the most deviations have been secured (channels running the game)
  // the 24/7 OHDeviationHunt channel is left out of Top Streams (imbon3s is back on it: B 2026-10-09)
  topStreams: (n = 10) => q.topStreams.all(n + 5).filter((c) => !TOP_STREAMS_HIDE.includes(String(c.login).toLowerCase())).slice(0, n),
  logSpawn: (bid, dev, variant, attempts, caught) => q.logSpawn.run(Date.now(), bid, dev, variant || "", attempts, caught),
};
