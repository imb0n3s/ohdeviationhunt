// server.js — the website program: every page, the Twitch panel's server side, OBS sources, shop, trades and Fusion.
// Separate from the Twitch bot (bot/bot.js): it can be updated and restarted without the bot noticing.
// the 24/7 channel stays out of Top Streams under its new name too (shared/db.js reads this once, when it loads)
process.env.TOP_STREAMS_HIDE = `${process.env.TOP_STREAMS_HIDE || "ohdeviationhunt"},deviationhunt`;
// MOVED to deviationhunt.com (B 2026-12-30). Railway's BASE_URL still has the old address (changing it there redeploys everything, bot included),
// so the website sets the new one itself. The bot's chat links keep the old address until it restarts for something else; they forward.
if (process.env.BASE_URL?.replace(/\/$/, "") === "https://deviationhunt.ohwikiguide.com") process.env.BASE_URL = "https://deviationhunt.com";
const cfg = require("../shared/config");
const bits = require("../shared/bits"); // Bits on/off + glove prices, before anything reads them
const data = require("../shared/data");
const traits = require("../shared/traits");
const game = require("../shared/game");
const { connectBot } = require("./botlink");
const { createApp } = require("./web");

async function main() {
  const pool = connectBot();
  game.setAnnouncer((ch, text) => pool.send(ch, text)); // "just bought ..." shout-outs are posted by the bot
  game.setStreamLookup((ch) => (pool.spawns.live.has(ch) && pool.spawns.streamIds.get(ch)) || null);
  await Promise.all([data.start(), traits.refresh()]);
  setInterval(() => traits.refresh(), 6 * 3600e3).unref();
  setInterval(() => { try { bits.sync(); } catch {} }, 5000).unref();
  await pool.start();
  await Promise.race([require("./renamed").startNameSync(), new Promise((ok) => setTimeout(ok, 10000))]); // right bot name before the first page

  // answers /health only now, with everything loaded: the launcher sends visitors here after that
  const port = Number(process.env.DH_WEB_PORT || cfg.PORT), host = process.env.DH_WEB_PORT ? "127.0.0.1" : undefined;
  const srv = createApp(pool).listen(port, host, () => console.log(`[web] ${cfg.BOT_NAME} on ${cfg.BASE_URL} (port ${port})`));
  srv.keepAliveTimeout = 65000;
  srv.on("error", (e) => { console.error("[web]", e.message); process.exit(1); });

  require("./wikisync").scheduleWikiSync(); // publish the player guide to ohwikiguide.com if it changed (needs WIKI_BOT_* env)

  // a newer version took over: finish the pages being sent, then stop
  process.on("SIGTERM", () => { srv.close(() => process.exit(0)); srv.closeIdleConnections(); setTimeout(() => process.exit(0), 10000).unref(); });
}

process.on("unhandledRejection", (e) => console.error("unhandledRejection:", e));
main().catch((e) => { console.error(e); process.exit(1); });
