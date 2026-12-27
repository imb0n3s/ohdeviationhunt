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

// Is the bot a mod in this channel right now? true / false, or null when nobody can say (then the button isn't shown: never
// nag a streamer who already did it). Asks Twitch live with the app's own login (20s cache), then the public mod list, then
// last night's check. The website must not use the bot's login here: only the bot program refreshes that one.
let list = { at: 0, set: null, busy: null }, source = null;
async function fromTwitch(bot) {
  if (Date.now() - list.at < 20000) return list.set;
  list.busy ||= (async () => {
    let set = null;
    try {
      const mods = new Set(); let after = null;
      do {
        const r = await twitch.helix("GET", "/moderation/channels", { as: "app", query: { user_id: bot.user_id, first: 100, ...(after ? { after } : {}) } });
        for (const c of r.data || []) mods.add(String(c.broadcaster_id));
        after = r.pagination?.cursor || null;
      } while (after);
      set = mods;
    } catch (e) { console.warn("[modbot] live check:", e.message.slice(0, 200)); }
    list = { at: Date.now(), set, busy: null };
    return set;
  })();
  return Promise.race([list.busy, new Promise((r) => setTimeout(r, 4000, null))]); // a slow Twitch never holds up a page
}
async function fromPublicList(login, bot) {
  try {
    const r = await fetch(`https://api.ivr.fi/v2/twitch/modvip/${encodeURIComponent(login)}`, { signal: AbortSignal.timeout(3000) });
    const d = r.ok ? await r.json() : null;
    return Array.isArray(d?.mods) ? d.mods.some((m) => String(m.login).toLowerCase() === bot.login.toLowerCase()) : null;
  } catch { return null; }
}
async function isMod(bid) {
  const bot = db.getBotAccount(), ch = db.getChannel(bid);
  if (!bot || !ch) return null;
  if (String(bid) === String(bot.user_id) || Date.now() - Number(db.getSetting(okKey(bid)) || 0) < 60000) return true; // just done here
  const set = await fromTwitch(bot);
  if (set) { source = "twitch"; return set.has(String(bid)); }
  const pub = await fromPublicList(ch.login, bot);
  if (pub !== null) { source = "public list"; return pub; }
  source = "nightly";
  let last = null; try { last = JSON.parse(db.getSetting("modcheck:last") || "null"); } catch {}
  return !last || Math.max(ch.joined_at || 0, ch.readded_at || 0) > last.at ? null : !last.missing.some((c) => c.login === ch.login);
}
// offer the button: only to a streamer who has the game and whose channel is known not to have the bot as a mod
const needsMod = async (bid) => !!(bid && db.getChannel(bid)?.enabled && (await isMod(bid)) === false);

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
  // the button, and under it why it matters
  const card = (login, from) => `<p style="margin:0 0 8px"><a class="btn" href="/mod-bot${from ? `?from=${from}` : ""}">🛡️ Make the bot a mod</a></p>
<p style="margin:0 0 8px"><b>Why you need to:</b> Twitch slows down and can drop messages from bots that aren't mods. Without it, your viewers may not see deviations appear, or whether they caught them.</p>
<p class="muted" style="margin:0 0 8px">Twitch will ask you to let us manage your mods. We use it once, only to mod <b>${esc(botLogin())}</b>, and don't save it.</p>
<details><summary style="cursor:pointer">I'd rather do it myself</summary>${manual(login)}</details>`;
  return { SCOPES, makeMod, needsMod, isMod, source: () => source, manual, card, why: (w) => (WHY[w] || WHY.twitch)() };
};
