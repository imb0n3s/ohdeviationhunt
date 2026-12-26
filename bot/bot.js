// bot.js — the Twitch bot program: chat listener, live-status polling, the spawn loop and everything posted in chat.
// The website is a separate program (website/server.js). It reads the bot's live state and asks it to do chat things
// through bot/link.js (inside the server only, never reachable from the internet).
const cfg = require("../shared/config");
const db = require("../shared/db");
const bits = require("../shared/bits"); // Bits on/off from env or the owner switch; sets the glove prices before anything reads them
const twitch = require("../shared/twitch");
const data = require("../shared/data");
const { Conduit } = require("./eventsub");
const { makeHandler } = require("./commands");
const { Spawns } = require("../shared/game");
const { serveLink } = require("./link");

async function main() {
  const pool = new Conduit(null);
  const link = serveLink(pool); // the website connects here

  await data.start();
  // one-time (B 2026-10-24 19:15): every channel's next spawn = Extradimensional Cat — Luminous Night Cat
  // B 2026-12-19: "Next 3 hours drop legendaries only in jpretty_streaming stream" — once, 3h from this deploy
  try { if (!db.getSetting("takeover:seed:jpretty-1219")) { const ch = db.listEnabledChannels().find((c) => c.login.toLowerCase() === "jpretty_streaming"); if (ch) { require("../shared/game").startTakeover(ch.broadcaster_id, 3); console.log("[takeover] jpretty_streaming 3h"); } db.setSetting("takeover:seed:jpretty-1219", "1"); } } catch (e) { console.error("[takeover] seed", e.message); }
  try { if (db.getSetting("nextspawn:seed") !== "lnc-2026-10-24") { require("../shared/game").setForcedNext("extradimensionalcat", "Luminous Night Cat"); db.setSetting("nextspawn:seed", "lnc-2026-10-24"); } } catch (e) { console.error("[nextspawn] seed", e.message); }
  const traits = require("../shared/traits");
  await traits.refresh();
  const variantBackfill = () => { try { const n = require("../shared/game").backfillVariantTraits(); if (n) console.log(`[traits] gave ${n} variant specimen(s) their variant trait`); const d = require("../shared/game").fixDuplicateTraits(); if (d) console.log(`[traits] re-rolled slot 3 on ${d} specimen(s) that repeated a trait`); } catch (e) { console.error("[traits] backfill:", e.message); } };
  variantBackfill();
  setInterval(async () => { await traits.refresh(); variantBackfill(); }, 6 * 60 * 60 * 1000).unref();
  // the owner's Bits switch lives in the database and is flipped on the website: follow it here (glove prices)
  setInterval(() => { try { bits.sync(); } catch (e) { console.error("[bits] sync:", e.message); } }, 5000).unref();

  // Chat sends go out one at a time per channel. Where the bot isn't a mod, Twitch allows ~1 message a second and
  // answers 429 "sending messages too quickly" (B 2026-10-09: a !secure reply got lost in OldManSauce's chat right after
  // the spawn message). After a 429 that channel is paced at 1.1s between messages, and the message is retried.
  const sendQ = new Map(), slow = new Set(), lastSent = new Map();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  pool.send = (bid, text, replyTo) => {
    const job = (sendQ.get(bid) || Promise.resolve()).then(async () => {
      for (let tries = 0; tries < 4; tries++) {
        if (slow.has(bid)) { const gap = 1100 - (Date.now() - (lastSent.get(bid) || 0)); if (gap > 0) await wait(gap); }
        try { const d = await twitch.sendChat(bid, text, replyTo); lastSent.set(bid, Date.now()); return d; }
        catch (e) {
          lastSent.set(bid, Date.now());
          if (/429/.test(e.message) && tries < 3) { if (!slow.has(bid)) console.warn(`[chat] ${bid} is rate limited (bot not a mod there?) — pacing messages`); slow.add(bid); await wait(1500); continue; }
          console.error("[chat] send failed:", e.message); return null;
        }
      }
    });
    sendQ.set(bid, job.catch(() => {}));
    return job;
  };
  const spawns = new Spawns((bid, text) => pool.send(bid, text));
  pool.spawns = spawns;
  pool.onChat = makeHandler(pool, spawns);
  // streamer removed the game on Twitch's side -> off Where to Play + leaderboards immediately (B 2026-10-13)
  pool.onRemoved = (bid, why) => {
    const c = db.getChannel(bid);
    if (!c || !c.enabled) return;
    if (bid === db.getBotAccount()?.user_id) return console.error(`[channels] the bot's own channel lost its chat subscription (${why}) — kept; redo /setup as the bot account if chat is silent`);
    db.removeChannel(bid, `removed on Twitch (${why})`);
    try { spawns.setLive(bid, false); } catch {}
    console.log(`[channels] ${c.login} removed the game (${why}) — taken off Where to Play and the leaderboards`);
  };
  spawns.restore();

  // One-time repair (B 2026-10-29 "Why is the 24/7 down"): every channel, the 24/7 one included, was taken off at once
  // as "removed on Twitch" — our bot authorization was revoked, the streamers never left. Put them all back.
  if (!db.getSetting("restore:2026-10-29")) {
    const since = Date.parse("2026-10-29T05:00:00Z");
    const r = db.raw.prepare(`UPDATE channels SET enabled=1, removed_at=NULL, removed_how=NULL WHERE enabled=0 AND removed_at>=? AND removed_how LIKE 'removed on Twitch (%'`).run(since);
    db.setSetting("restore:2026-10-29", String(r.changes));
    console.log(`[channels] restored ${r.changes} channels wrongly removed on 2026-10-29`);
  }

  // The bot's own channel (OHDeviationHunt) is a game channel too, so its 24/7 stream (/live/<bot login>)
  // gets spawns. Set BOT_CHANNEL_GAME=0 to turn that off.
  const botAcct = db.getBotAccount();
  if (botAcct && process.env.BOT_CHANNEL_GAME !== "0" && !db.getChannel(botAcct.user_id)?.enabled) {
    db.addChannel({ broadcaster_id: botAcct.user_id, login: botAcct.login, display_name: botAcct.login === "ohdeviationhunt" ? "OHDeviationHunt" : botAcct.login, joined_via: "bot" });
    console.log(`[live] ${botAcct.login} added as a game channel (24/7 stream)`);
  }

  // Which joined channels are live right now? Helix /streams takes up to 100 ids per call.
  // returns the in-flight check if one is already running, so callers can wait for fresh status
  let polling = null, pollingSince = 0;
  pool.refreshLive = () => {
    if (polling && Date.now() - pollingSince < 60000) return polling; // a check stuck >60s is abandoned
    pollingSince = Date.now();
    if (!db.getBotAccount()) return Promise.resolve();
    polling = (async () => {
    try {
      const ids = db.listEnabledChannels().map((c) => c.broadcaster_id);
      const live = new Set(), streams = new Map(), info = new Map();
      for (let i = 0; i < ids.length; i += 100) {
        const u = ids.slice(i, i + 100);
        const qs = u.map((id) => `user_id=${id}`).join("&");
        const r = await twitch.helix("GET", `/streams?first=100&${qs}`, { as: "app" });
        for (const s of r.data || []) { live.add(s.user_id); streams.set(s.user_id, s.id); info.set(s.user_id, { title: s.title, game: s.game_name, viewers: s.viewer_count, startedAt: Date.parse(s.started_at) || null }); }
      }
      for (const id of ids) spawns.setLive(id, live.has(id));
      spawns.streamIds = streams;
      spawns.streamInfo = info;
      for (const id of [...spawns.live]) if (!ids.includes(id)) spawns.setLive(id, false);
      // go-live message: free Legendary Takeover hour progress + Streamer Hub link (B 2026-12-24)
      for (const id of live) {
        try {
          const m = require("../shared/referral").goLiveMessage(id, info.get(id)?.startedAt);
          if (!m) continue;
          pool.send(id, m);
          // mod reminder (B 2026-12-24): a 2nd message, every stream, only while the bot isn't a mod in that channel
          const mc = require("../shared/modcheck");
          mc.isBotMod(id).then((isMod) => {
            if (isMod !== false) return;
            const ch = db.getChannel(id), bot = db.getBotAccount();
            setTimeout(() => { try { pool.send(id, mc.MOD_REMINDER(ch?.display_name || ch?.login || "streamer", bot?.login || "OHDeviationHunt")); } catch {} }, 4000);
          }).catch(() => {});
        } catch (e) { console.error("[golive]", e.message); }
      }
      pool.liveStatus = { at: Date.now(), ok: true, live: live.size };
    } catch (e) { console.error("[live] poll failed:", e.message); pool.liveStatus = { at: Date.now(), ok: false, error: String(e.message).slice(0, 200) }; }
    finally { polling = null; }
    })();
    return polling;
  };


  link.setReady(); // game loaded: the launcher now knows this version works

  // blocked accounts (blocklist.js): wipe them from the game before joining channels, then make sure the bot isn't in their chat
  const blocklist = require("../shared/blocklist");
  try { blocklist.purge(); } catch (e) { console.error("[blocklist] purge failed:", e.message); }
  if (db.getBotAccount()) {
    await pool.joinAllFromDb().catch((e) => console.error("[eventsub] startup failed:", e.message));
    for (const id of blocklist.ids()) await pool.leave(id).catch(() => {});
  } else {
    console.log(`[setup] No bot account yet. Open ${cfg.BASE_URL}/setup?key=<ADMIN_KEY> and log in as the bot's Twitch account.`);
  }

  pool.refreshLive();
  setInterval(pool.refreshLive, cfg.LIVE_POLL_SECONDS * 1000).unref();
  setInterval(() => spawns.tick(), 15 * 1000).unref();
  setInterval(() => pool.recheck().catch((e) => console.error("[eventsub] recheck:", e.message)), 10 * 60 * 1000).unref();
  // Every night at 00:00 Central: check with Twitch who still has the bot, drop the rest from Where to Play (B 2026-10-18)
  const centralDay = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const centralHour = () => Number(new Date().toLocaleString("en-US", { timeZone: "America/Chicago", hour: "numeric", hourCycle: "h23" }));
  setInterval(async () => {
    if (centralHour() !== 0 || db.getSetting("audit:day") === centralDay()) return;
    db.setSetting("audit:day", centralDay());
    try { const r = await pool.audit(); if (r) db.setSetting("audit:last", JSON.stringify(r)); } catch (e) { console.error("[audit] failed:", e.message); }
  }, 60 * 1000).unref();
  // Every night at 00:00 Pacific: which channels have the bot as a mod? (B 2026-12-24; read by the 06:00 Central report)
  // gift card program (B 2026-12-26): every 10 min hand out payout slots to streamers who finished, and tell them in their own chat
  // (once, the next time they're live; gift_payouts.announced)
  setInterval(() => {
    try {
      const gc = require("../shared/giftcard");
      gc.settle();
      for (const p of gc.allPayouts().filter((x) => x.status === "earned" && !x.announced)) {
        if (!spawns.live.has(p.referrer_uid)) continue;
        db.raw.prepare(`UPDATE gift_payouts SET announced=1 WHERE referrer_uid=?`).run(p.referrer_uid);
        const ch = db.getChannel(p.referrer_uid);
        pool.send(p.referrer_uid, `🎉 @${ch?.display_name || ch?.login || "streamer"} you earned the ${gc.RULES.prize} from Deviation Hunt! Message Bones on Discord to pick your card: ${cfg.DISCORD_URL} · ${cfg.BASE_URL}/hub/giftcard`);
      }
    } catch (e) { console.error("[giftcard]", e.message); }
  }, 10 * 60 * 1000).unref();
  setInterval(() => require("../shared/modcheck").tick().catch((e) => console.error("[modcheck]", e.message)), 60 * 1000).unref();
  // hourly free Securement Units (+ chat notice) for people who did !daily in a live stream
  const { unitNotices, setStreamLookup, refundAllMisses, setAnnouncer } = require("../shared/game");
  setAnnouncer((ch, text) => pool.send(ch, text));
  try { const r = refundAllMisses("refund-misses:all-v1", { luna_raventhorn: 7 }); if (r) console.log("[refund] missed-throw units returned:", r.join(" ") || "none"); } catch (e) { console.error("[refund]", e.message); }
  setStreamLookup((ch) => (spawns.live.has(ch) && spawns.streamIds?.get(ch)) || null);
  // one-time make-good (B 2026-10-08): OldManSauce lost his hourly units to the stream-switch timer bug —
  // give him the missed hourly + one extra (2 Securement Units if his pods have room, +2 × hourly Starchrom)
  try {
    const key = "grant:oldmansauce:20261008";
    const row = !db.getSetting(key) && db.q.getPlayerByLogin.get("oldmansauce");
    if (row) {
      const game = require("../shared/game"), { ECONOMY } = require("../shared/rarity");
      const p = game.loadPlayer(row.user_id);
      const units = Math.min(2 * ECONOMY.hourlyUnits, game.unitRoom(p)), sc = 2 * ECONOMY.hourlyStarchrom;
      p.units.standard = (p.units.standard || 0) + units; p.starchrom += sc;
      game.savePlayer(p);
      db.setSetting(key, `units=${units} starchrom=${sc}`);
      console.log(`[grant] OldManSauce +${units} Securement Units +${sc} Starchrom`);
      setTimeout(() => {
        const ch = db.getBotAccount()?.user_id;
        if (ch) pool.send(ch, `🎁 @${p.display} here are 2 hourly rewards (+${units} Securement Unit${units === 1 ? "" : "s"} and +${sc} Starchrom) to make up for a timer bug that kept resetting your hourly clock — it's fixed now. Thanks for playing! 🎁`);
      }, 45000);
    }
  } catch (e) { console.error("[grant]", e.message); }
  // referral + 100-catch rewards: pay out every 5 minutes; tell the streamer in their own chat if they're live
  const ref = require("../shared/referral"), fmt = (n) => Number(n).toLocaleString("en-US");
  setInterval(() => {
    try {
      ref.checkAll((x) => {
        if (spawns.live.has(x.referrerUid)) pool.send(x.referrerUid, `🎁 @${x.referrer} your referral ${x.newLogin} just hit ${ref.GOAL} deviations caught! You earned ${fmt(ref.REWARD_STARCHROM)} Starchrom + ${ref.REWARD_LAUNCHES} Legendary Takeover hours — type !legendary 1 (up to !legendary ${ref.REWARD_LAUNCHES}) to start one.`);
      });
    } catch (e) { console.warn("[referral] check failed:", e.message); }
    try {
      ref.milestoneCheck((x) => {
        if (spawns.live.has(x.bid)) pool.send(x.bid, `🌟 ${fmt(x.total)} deviations caught in this chat! @${x.display} earned ${x.add === 1 ? "1 Legendary Takeover hour" : x.add + " Legendary Takeover hours"} (${x.left} saved) — type !legendary to make every deviation a Legendary for an hour.`);
      });
    } catch (e) { console.warn("[milestone] check failed:", e.message); }
  }, 5 * 60e3).unref();
  // Timed chat message on the 24/7 stream (B 2026-10-10): every 15 min while the bot's own channel is live.
  // Change the text without a code change: setting "timer:msg" (empty = off).
  const TIMER_DEFAULT = "💣 Every !secure uses a Binding Grenade, and you get 1 free every hour. Need more? Type !buy grenade, !buy grenade3 or !buy grenade5 (stronger ones catch better).";
  setInterval(() => {
    try {
      const ch = db.getBotAccount()?.user_id;
      const msg = db.getSetting("timer:msg") ?? TIMER_DEFAULT;
      if (ch && msg && spawns.live.has(ch)) pool.send(ch, msg);
    } catch (e) { console.error("[timer]", e.message); }
  }, 15 * 60 * 1000).unref();
  // Christmas Legendary Takeover announcement (B 2026-12-21): every 2 hours in the 24/7 chat while live, until Christmas ends (Central)
  const XMAS_END = Date.parse("2026-12-26T06:00:00Z");
  const xmasPost = () => {
    try {
      const ch = db.getBotAccount()?.user_id;
      if (!ch || !spawns.live.has(ch) || Date.now() >= XMAS_END) return;
      pool.send(ch, require("../shared/game").christmasDay()
        ? "🎄🌟 CHRISTMAS LEGENDARY TAKEOVER IS LIVE! 🌟🎄 All day today, EVERY deviation on this 24/7 stream is a Legendary (even Chaos), so !secure as many as you can before Christmas ends! 🎁"
        : "🎄🌟 CHRISTMAS LEGENDARY TAKEOVER! 🌟🎄 All day on Christmas (Dec 25), EVERY deviation on this 24/7 stream will be a Legendary (even Chaos), so stock up on grenades and don't miss it! 🎁");
    } catch (e) { console.error("[xmas]", e.message); }
  };
  if (Date.now() < XMAS_END) { setTimeout(xmasPost, 3 * 60 * 1000).unref(); setInterval(xmasPost, 2 * 3600 * 1000).unref(); }
  // Fusion reminder (B 2026-12-23): every 5 hours in the 24/7 chat while live. Last post kept in setting "fusionremind:last"
  // so a restart doesn't reset the 5 hours; setting "fusionremind:msg" overrides the text (empty = off).
  const FUSION_MSG = `🧬 Fusion is now live on the website! Fuse your deviations into something new: ${cfg.BASE_URL}/fusion`;
  setInterval(() => {
    try {
      const ch = db.getBotAccount()?.user_id, msg = db.getSetting("fusionremind:msg") ?? FUSION_MSG;
      if (!ch || !msg || !spawns.live.has(ch) || Date.now() - +(db.getSetting("fusionremind:last") || 0) < 5 * 3600 * 1000) return;
      db.setSetting("fusionremind:last", String(Date.now())); pool.send(ch, msg);
    } catch (e) { console.error("[fusionremind]", e.message); }
  }, 10 * 60 * 1000).unref();
  // Timed title banner on the 24/7 stream (B 2026-11-11): setting "title:banner" = {text, until}. While active the bot's
  // own Twitch title becomes "<text> | <normal title>"; afterwards the normal title (setting "title:base") comes back.
  // Needs the bot token to have channel:manage:broadcast (redo /setup as the bot once); until then it just logs and waits.
  if (!db.getSetting("title:seed:vetday2026")) {
    db.setSetting("title:banner", JSON.stringify({ text: "🇺🇸 Happy Veterans Day to all that Served", until: Date.parse("2026-11-19T02:58:00Z") }));
    db.setSetting("title:seed:vetday2026", "1");
  }
  // v2 (B 2026-11-12 "why is there a US before it?"): Windows shows the 🇺🇸 flag emoji as the letters "US" — no flag
  if (db.getSetting("title:seed:vetday2026d") !== "1") {
    db.setSetting("title:banner", JSON.stringify({ text: "Happy Veterans Day to all that Served", until: Date.parse("2026-11-19T02:58:00Z") }));
    db.setSetting("title:base", "[Trading now Live!] OHDeviation Hunt 24/7 brought to you by OHWIkiGuide.com");
    db.setSetting("title:seed:vetday2026d", "1");
  }
  if (db.getSetting("title:seed:fusion2026b") !== "1") {
    db.setSetting("title:set", "[Fusing now Live on website!] OHDeviation Hunt 24/7 brought to you by OHWikiGuide.com");
    db.setSetting("title:seed:fusion2026", "1");
    db.setSetting("title:seed:fusion2026b", "1");
  }
  let titleWarned = false;
  const titleTick = async () => {
    try {
      const bid = db.getBotAccount()?.user_id;
      if (!bid) return;
      const cur = (await twitch.helix("GET", "/channels", { query: { broadcaster_id: bid } }))?.data?.[0]?.title || "";
      let banner = null;
      try { banner = JSON.parse(db.getSetting("title:banner") || "null"); } catch {}
      const active = banner && banner.text && banner.until > Date.now();
      let base = db.getSetting("title:base");
      const prefix = banner?.text ? `${banner.text} | ` : null;
      // one-shot new normal title (setting "title:set"), e.g. B 2026-12-07 "Fusing now live on website"
      const forced = db.getSetting("title:set");
      if (forced) { base = forced; db.setSetting("title:base", base); db.setSetting("title:set", ""); }
      else if (!base) { base = prefix && cur.startsWith(prefix) ? cur.slice(prefix.length) : cur; db.setSetting("title:base", base); }
      // B changed the title himself: that's the new normal — only learned while NO banner is up (a banner title can be cut off at 140 chars)
      else if (!active && cur !== base && !(prefix && cur.startsWith(prefix))) { base = cur; db.setSetting("title:base", base); }
      const want = active ? `${prefix}${base}`.slice(0, 140) : base;
      if (banner && !active) db.setSetting("title:banner", "");
      if (want && want !== cur) {
        await twitch.helix("PATCH", "/channels", { query: { broadcaster_id: bid }, body: { title: want } });
        console.log(`[title] 24/7 title -> ${want}`);
      }
    } catch (e) {
      if (!titleWarned) console.warn(`[title] can't set the 24/7 title yet (${e.status || e.message}) — redo /setup as the bot to grant channel:manage:broadcast`);
      titleWarned = true;
    }
  };
  setTimeout(titleTick, 20000).unref?.();
  setInterval(titleTick, 10 * 60 * 1000).unref();

  // Support notice (B 2026-10-30) REMOVED by B 2026-12-21 ("remove this comment").
  setInterval(() => {
    try {
      for (const [ch, msg] of unitNotices()) pool.send(ch, msg);
    } catch (e) { console.error("[units] notice failed:", e.message); }
  }, 60 * 1000).unref();
}

process.on("unhandledRejection", (e) => console.error("unhandledRejection:", e));
main().catch((e) => { console.error(e); process.exit(1); });
