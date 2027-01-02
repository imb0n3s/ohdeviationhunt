// server.js — the website program: every page, the Twitch panel's server side, OBS sources, shop, trades and Fusion.
// Separate from the Twitch bot (bot/bot.js): it can be updated and restarted without the bot noticing.
// the 24/7 channel stays out of Top Streams under its new name too (shared/db.js reads this once, when it loads)
process.env.TOP_STREAMS_HIDE = `${process.env.TOP_STREAMS_HIDE || "ohdeviationhunt"},deviationhunt`;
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

  // Legendary Hour extended to the end of January (B 2027-01-01 "Extend Legendary Hour till the end of Jan"): written once into the
  // "legendhour" setting the bot reads on every spawn, so no bot restart is needed. Keeps the 6-7 PM Central hour.
  try {
    const db = require("../shared/db");
    db.tx(() => {
      if (db.getSetting("legendhour:seed") === "2027-01-31") return;
      let c = { from: 18, to: 19 };
      try { const x = JSON.parse(db.getSetting("legendhour") || "null"); if (x && x.from != null) c = { from: x.from, to: x.to }; } catch {}
      db.setSetting("legendhour", JSON.stringify({ ...c, until: "2027-01-31" }));
      db.setSetting("legendhour:seed", "2027-01-31");
      console.log("[legendhour] extended through 2027-01-31");
    })();
  } catch (e) { console.error("[legendhour]", e.message); }

  require("./wikisync").scheduleWikiSync(); // publish the player guide to ohwikiguide.com if it changed (needs WIKI_BOT_* env)

  // a newer version took over: finish the pages being sent, then stop
  process.on("SIGTERM", () => { srv.close(() => process.exit(0)); srv.closeIdleConnections(); setTimeout(() => process.exit(0), 10000).unref(); });
}

process.on("unhandledRejection", (e) => console.error("unhandledRejection:", e));
main().catch((e) => { console.error(e); process.exit(1); });
