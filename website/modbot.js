// modbot.js — "Make the bot a mod" button (B 2026-12-27). After adding the game (or from the Streamer Hub) the streamer approves
// one extra Twitch permission; the site makes the bot a moderator in their channel, once, and forgets the login (nothing is
// stored). Optional: the page also has "copy /mod ... and open my chat".
// The token is dropped, NOT sent to Twitch's revoke address: the game keeps running on the streamer's channel:bot approval and
// a revocation removes the game from their channel (eventsub.js), so nothing here may ever revoke.
const cfg = require("../shared/config");
const db = require("../shared/db");
const twitch = require("../shared/twitch");

const SCOPES = [...twitch.STREAMER_SCOPES, "channel:manage:moderators"];
const okKey = (bid) => `modbot:ok:${bid}`;

// -> { ok } or { ok: false, why: "vip" | "banned" | "permission" | "twitch" }
async function makeMod(token, bid) {
  const bot = db.getBotAccount();
  const u = `https://api.twitch.tv/helix/moderation/moderators?broadcaster_id=${encodeURIComponent(bid)}&user_id=${encodeURIComponent(bot.user_id)}`;
  let res, text = "";
  try { res = await fetch(u, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Client-Id": cfg.TWITCH_CLIENT_ID }, signal: AbortSignal.timeout(20000) }); text = await res.text(); }
  catch (e) { console.warn("[modbot]", e.message); return { ok: false, why: "twitch" }; }
  if (res.ok || (res.status === 400 && /already a mod/i.test(text))) { db.setSetting(okKey(bid), String(Date.now())); return { ok: true }; }
  console.warn(`[modbot] ${bid}: ${res.status} ${text.slice(0, 200)}`);
  return { ok: false, why: res.status === 422 ? "vip" : res.status === 401 ? "permission" : /ban/i.test(text) ? "banned" : "twitch" };
}

// Should we offer the button? From the last nightly check; a channel that (re)joined after it counts as not modded yet.
function needsMod(bid) {
  const bot = db.getBotAccount(), ch = db.getChannel(bid);
  if (!bot || !ch?.enabled || String(bid) === String(bot.user_id)) return false;
  let last = null; try { last = JSON.parse(db.getSetting("modcheck:last") || "null"); } catch {}
  const ok = Number(db.getSetting(okKey(bid)) || 0), joined = Math.max(ch.joined_at || 0, ch.readded_at || 0);
  if (ok > Math.max(last?.at || 0, joined)) return false; // done here since the last check
  if (!last || joined > last.at) return true;
  return last.missing.some((c) => c.login === ch.login);
}

module.exports = ({ esc }) => {
  const botLogin = () => db.getBotAccount()?.login || "ohdeviationhunt";
  const WHY = {
    vip: () => `The bot is a VIP in your channel, and Twitch doesn't allow both. Type <code>/unvip ${esc(botLogin())}</code> in your chat, then try again.`,
    banned: () => `The bot is banned in your channel. Type <code>/unban ${esc(botLogin())}</code> in your chat, then try again.`,
    permission: () => "Twitch didn't give us the permission. Click the button again and choose <b>Authorize</b>.",
    cancelled: () => "You cancelled on Twitch, so nothing was changed. The game still works. You can also mod the bot yourself:",
    twitch: () => "Twitch didn't answer as expected. Try again, or mod the bot yourself:",
  };
  // copies the command and opens their own chat: paste, press Enter
  const manual = (login) => `<div class="modman"><p><b>Do it yourself in chat:</b></p><ol><li>Click <a class="btn secondary sm" style="margin:0" href="https://www.twitch.tv/popout/${encodeURIComponent(login)}/chat" target="_blank" rel="noopener" data-cmd="/mod ${esc(botLogin())}" onclick="var a=this;try{navigator.clipboard.writeText(a.dataset.cmd).then(function(){document.getElementById('modcopied').textContent='Copied! Now paste it in your chat.'},function(){document.getElementById('modcopied').textContent='Copy the command below first.'})}catch(e){document.getElementById('modcopied').textContent='Copy the command below first.'}">Copy command and open my chat</a> <span id="modcopied" role="status" class="muted"></span></li><li>Click the message box in your chat and paste (Ctrl+V, or Cmd+V on a Mac).</li><li>Press <b>Enter</b>.</li></ol><p>The command is <code>/mod ${esc(botLogin())}</code></p></div>`;
  const card = (login, from) => `<p style="margin:0 0 8px">Twitch slows down messages from bots that aren't mods, so spawns and results can go missing.</p>
<p style="margin:0 0 6px"><a class="btn" href="/mod-bot${from ? `?from=${from}` : ""}">🛡️ Make the bot a mod</a></p>
<p class="muted" style="margin:0 0 8px">Twitch will ask you to let us manage your mods. We use it once, only to mod <b>${esc(botLogin())}</b>, and don't save it.</p>
<details><summary style="cursor:pointer">I'd rather do it myself</summary>${manual(login)}</details>`;
  return { SCOPES, makeMod, needsMod, manual, card, why: (w) => (WHY[w] || WHY.twitch)() };
};
