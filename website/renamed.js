// renamed.js — the bot's Twitch account can change its name (OHDeviationHunt -> DeviationHunt, B 2026-12-29). Twitch keeps the
// account id, so look the name up by id and save it: links, "/mod ..." texts, chat replies and Where to Play all read it from there.
// Runs when the website starts and every 10 min (the bot saves its own copy when it renews its login, so an old name could come back).
const db = require("../shared/db");
const twitch = require("../shared/twitch");

const OLD_LOGINS = ["ohdeviationhunt"]; // names the bot used before; /live/<old name> must keep working (the 24/7 stream has it open)

async function syncBotName() {
  const bot = db.getBotAccount();
  if (!bot) return null;
  const r = await twitch.helix("GET", "/users", { as: "app", query: { id: bot.user_id } });
  const u = (r?.data || []).find((x) => x.id === bot.user_id);
  if (!u?.login) return null;
  const ch = db.getChannel(bot.user_id);
  if (bot.login === u.login && (!ch || (ch.login === u.login && ch.display_name === u.display_name))) return null;
  db.raw.transaction(() => {
    db.raw.prepare(`UPDATE bot_account SET login=? WHERE user_id=?`).run(u.login, u.id);
    db.raw.prepare(`UPDATE channels SET login=?, display_name=? WHERE broadcaster_id=?`).run(u.login, u.display_name, u.id);
    db.raw.prepare(`UPDATE players SET login=?, display=? WHERE user_id=?`).run(u.login, u.display_name, u.id);
  })();
  console.log(`[renamed] bot account is now ${u.display_name} (was ${bot.login})`);
  return u.login;
}

function startNameSync() {
  const run = () => syncBotName().catch((e) => console.error("[renamed]", e.message));
  setInterval(run, 10 * 60e3).unref();
  return run();
}

// an old bot name -> the bot's channel, else the channel with that name
function channelByLogin(login) {
  const l = String(login || "").toLowerCase(), bot = db.getBotAccount();
  return db.getChannelByLogin(l) || (OLD_LOGINS.includes(l) && bot ? db.getChannel(bot.user_id) : undefined);
}

module.exports = { syncBotName, startNameSync, channelByLogin, OLD_LOGINS };
