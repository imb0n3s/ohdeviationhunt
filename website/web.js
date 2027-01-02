// web.js — public site: landing + "Add to my channel", collection pages, leaderboard,
// This file is part of the website program only: changing it never restarts the Twitch bot (see launcher.js).
// OAuth callback, /setup for the bot account, /admin, /health
const express = require("express");
const shop = require("../shared/shop");
const tradeMod = require("./trade");
const crypto = require("crypto");
const cfg = require("../shared/config");
const db = require("../shared/db");
const twitch = require("../shared/twitch");
require("../shared/region"); // adds channels.region (streamer region, B 2026-12-12)
const data = require("../shared/data");
const game = require("../shared/game");
const traits = require("../shared/traits");
const { TIERS, UNITS, VARIANT, ECONOMY, GLOVES, GRENADES, rarityOf } = require("../shared/rarity");

// ---------- signed OAuth state ----------
function sign(d) {
  const body = Buffer.from(JSON.stringify(d)).toString("base64url");
  return `${body}.${crypto.createHmac("sha256", cfg.SESSION_SECRET).update(body).digest("base64url")}`;
}
function verify(state) {
  const [body, mac] = String(state || "").split(".");
  if (!body || !mac) return null;
  const expect = crypto.createHmac("sha256", cfg.SESSION_SECRET).update(body).digest("base64url");
  if (mac.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expect))) return null;
  const d = JSON.parse(Buffer.from(body, "base64url").toString());
  return Date.now() - d.ts > 10 * 60 * 1000 ? null : d;
}
// signed-in viewer (Twitch login, no permissions) — only used to let players shop from their own page
const SESSION_DAYS = 30;
const sessionCookie = (v, maxAge) => `dh_user=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${cfg.BASE_URL.startsWith("https") ? "; Secure" : ""}`;
function viewerOf(req) {
  const [body, mac] = String(getCookie(req, "dh_user") || "").split(".");
  if (!body || !mac) return null;
  const expect = crypto.createHmac("sha256", cfg.SESSION_SECRET).update(body).digest("base64url");
  if (mac.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expect))) return null;
  try { const d = JSON.parse(Buffer.from(body, "base64url").toString()); return d.purpose === "session" && d.exp > Date.now() ? d : null; } catch { return null; }
}
const getCookie = (req, name) => (req.headers.cookie || "").split(";").map((c) => c.trim().split("=")).find(([k]) => k === name)?.[1];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => Number(n).toLocaleString("en-US");

const SITE_HOSTS = ["deviationhunt.com", "deviationhunt.ohwikiguide.com"]; // every address the site is served on
const ticker = require("./ticker"); // latest catches, top of every page (B 2026-12-31)
function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title === cfg.BOT_NAME ? "DeviationHunt — catch Once Human and Feralight deviations in Twitch chat" : `${title} · DeviationHunt`)}</title>
<meta name="description" content="DeviationHunt: catch Once Human and Feralight deviations in Twitch chat with !secure. Collect every deviation, find Legendary variations and skins, climb the leaderboard, and add the free game to your own stream.">
<meta property="og:title" content="DeviationHunt — catch Once Human and Feralight deviations in Twitch chat"><meta property="og:type" content="website">
<meta property="og:description" content="A free Twitch chat game: deviations appear while the stream is live, type !secure to catch them and build your collection."><meta property="og:site_name" content="DeviationHunt">
<style>
:root{--bg:#0d1319;--card:#1f2a35;--line:#2a3a4a;--accent:#0ea5e9;--text:#e6edf3;--muted:#9fb0c0;--twitch:#9146ff}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:980px;margin:0 auto;padding:40px 16px}
h1{font-size:2.1rem;margin:0 0 .3em;line-height:1.15}h2{font-size:1.2rem;margin:2em 0 .6em;color:var(--accent)}
p{color:var(--muted)}.card{background:var(--card);border-radius:12px;padding:18px 22px;margin:14px 0}
.btn{display:inline-block;padding:13px 24px;border-radius:10px;font-weight:600;text-decoration:none;color:#fff;background:var(--twitch);margin:4px 6px 4px 0}
.btn.secondary{background:transparent;border:1px solid var(--muted);color:var(--text)}.btn:hover{filter:brightness(1.1)}
code,kbd{background:#0b1016;padding:2px 7px;border-radius:5px;color:#c9e7ff;font-size:.93em}
.shop2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px;align-items:start}.shop2>.card{margin:0}@media(max-width:860px){.shop2{grid-template-columns:minmax(0,1fr)}}
.pks{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px;margin:0 0 10px}.pk{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;min-height:92px;padding:10px 6px;border:0;border-radius:10px;background:linear-gradient(135deg,#9146ff,#772ce8);color:#fff;font:inherit;text-align:center;cursor:pointer}.pk:hover:enabled{filter:brightness(1.12)}.pk:disabled{cursor:default}.pk b{font-size:1.25rem;line-height:1.2}.pk span{font-weight:700;font-size:.85rem;line-height:1.2}.pk i{font-style:normal;font-weight:700;margin-top:3px}.pk em{font-style:normal;font-size:.72rem;font-weight:800;background:#fff;color:#5b21b6;border-radius:999px;padding:1px 8px;margin-top:4px}
.srow{display:flex;flex-wrap:wrap;gap:6px}.srow em{font-style:normal;opacity:.85}.srow em::before{content:"· "}.cart{margin-top:12px;padding:12px 14px;background:var(--bg);border:1px solid var(--line);border-radius:10px}.cl{display:flex;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid var(--line)}.cl span:first-child{flex:1;min-width:0;color:var(--text)}.cl .cm{min-width:62px;text-align:right;color:var(--text)}.cl button{width:32px;height:32px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--text);font-weight:800;cursor:pointer}.cl b{min-width:20px;text-align:center}.cl button:disabled{opacity:.4}.ctot{display:flex;justify-content:space-between;padding:10px 0;font-size:1.1rem;color:var(--text)}#cartp{width:100%;padding:12px;border:0;border-radius:10px;background:#22c55e;color:#04121c;font:inherit;font-weight:800;cursor:pointer}#cartp:disabled{background:var(--card);color:var(--muted);cursor:default}#cartn{margin:8px 0 0}#cartn:empty{display:none}
.shopbox{scroll-margin-top:16px}.shophead{display:flex;flex-wrap:wrap;gap:6px 16px;align-items:baseline;margin-bottom:10px}.shophead b{font-size:1.15rem;color:var(--text)}.shophead span{color:var(--text)}
.muted{color:var(--muted);font-size:.9em}.btn.sm{padding:7px 14px;font-size:.9rem;margin:0 4px}
.shopgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px}
.si{display:flex;gap:12px;background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:10px}.si img{width:64px;height:64px;object-fit:cover;border-radius:8px;flex:none}
.si.glove{border-color:var(--gc);box-shadow:inset 3px 0 0 var(--gc)}.si.glove .sn{color:var(--gc)}.sb{flex:1;min-width:0}.sn{font-weight:700;color:var(--text)}.sd{color:var(--muted);font-size:.85rem;margin:2px 0 8px}
.rar{font-size:.65rem;font-weight:800;text-transform:uppercase;padding:1px 6px;border-radius:99px;background:var(--gc);color:#0d1319;vertical-align:middle}
.si form{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.si input[type=number]{width:64px;padding:7px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--text)}
.si button{padding:8px 14px;border-radius:8px;border:0;background:var(--accent);color:#fff;font-weight:700;cursor:pointer}.si button:disabled{background:var(--card);color:var(--muted);cursor:default}.si button.owned{background:transparent;border:1px solid var(--gc);color:var(--gc)}
.note{padding:8px 12px;border-radius:8px;margin-bottom:10px;font-weight:600}.note.ok{background:#14532d;color:#bbf7d0}.note.err{background:#7f1d1d;color:#fecaca}
.cmds{width:100%;border-collapse:collapse}.cmds td{padding:10px 8px;border-bottom:1px solid var(--line);vertical-align:top;color:var(--muted)}.cmds tr:last-child td{border-bottom:0}.cmds td:first-child{white-space:nowrap;width:1%;padding-right:18px}.cmds kbd{white-space:nowrap}
@media(max-width:600px){.cmds td{display:block;border:0;padding:4px 0}.cmds tr{display:block;padding:8px 0;border-bottom:1px solid var(--line)}}
.stats{display:flex;gap:12px;flex-wrap:wrap}.stat{flex:1 1 130px;min-width:min-content;background:var(--card);border-radius:12px;padding:14px;text-align:center;color:var(--muted)}
.stat b{display:block;white-space:nowrap;font-size:1.9rem;color:var(--accent)}
.chat{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.88em;color:#dfe8f0;overflow-wrap:anywhere;background:#0e0e10;border-radius:8px;padding:.6em .8em}.obsprev{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:12px 0}@media(max-width:800px){.obsprev{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(min-width:801px){.obsprev.five{grid-template-columns:repeat(5,minmax(0,1fr))}.five figcaption b{font-size:.9rem}}
.obsprev figure{margin:0;text-align:center}.obsprev figcaption{font-size:.85rem;color:var(--muted);margin-top:6px;font-weight:600}
.obsprev figcaption b,.ovc b{color:var(--text);font-size:1rem}.obsprev figcaption small,.ovc small{display:block;font-weight:400;font-size:.8rem;line-height:1.35;margin:2px 0 4px}.ovc{text-align:center;font-size:.85rem;font-weight:600;color:var(--muted);margin-top:8px}
.ovl{display:flex;flex-direction:column}.ovl figcaption{flex:1;display:flex;flex-direction:column;align-items:center}.ovl figcaption a{margin-top:auto}
.obsframe{position:relative;aspect-ratio:1/1;border-radius:10px;overflow:hidden;background:radial-gradient(circle at 30% 20%,#2b3a4a,#0b1016 70%),#0b1016;box-shadow:inset 0 0 0 1px var(--line)}
.obsframe iframe{position:absolute;top:0;left:0;width:600px;height:600px;border:0;transform-origin:0 0;background:transparent}
.howto{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px}.howto h3{margin:.2em 0 .4em;font-size:1rem;color:var(--text)}.howto ol{margin:0;padding-left:1.2em;color:var(--muted)}.howto li{margin:.3em 0}
.chat .cl{padding:.18em 0;line-height:1.45}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}
.xtra{margin-top:8px;text-align:left;font-size:.78rem}.xtra summary{cursor:pointer;color:#f87171;font-weight:700;text-align:center;padding:4px;border:1px solid #7f1d1d;border-radius:8px}
.xtra.view summary{color:var(--accent);border-color:var(--line)}.xt span[title]{cursor:help;border-bottom:1px dotted var(--muted)}
.cpy{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;justify-content:space-between;padding:10px 12px;margin:6px 0;border:1px solid var(--line);border-radius:10px;background:#0b1016}
.cpl{display:flex;flex-direction:column;min-width:170px}.cpl span{color:var(--muted);font-size:.8rem}
.cpr{display:flex;gap:8px;align-items:center;flex:1 1 100%;min-width:0}.cpr code{flex:1;min-width:0;white-space:normal;word-break:break-all;font-size:.9rem;padding:6px 8px}
.cpb{flex:none;cursor:pointer;border:1px solid var(--accent);background:transparent;color:var(--accent);border-radius:8px;padding:5px 12px;font-weight:700}.cpb:hover{background:var(--accent);color:#fff}.cpb.ok{border-color:#22c55e;color:#22c55e}
.cpg{margin:18px 0}.cpg>div:first-child span,.cpg summary span{color:var(--muted);font-size:.85rem}.cpg summary{cursor:pointer}
.cpn{margin:4px 0 8px}.cpn.ok{color:#86efac}
.xh{margin:6px 0;font-size:.72rem}.xs{background:#0b1016;border-radius:8px;padding:6px 8px;margin:6px 0}.xs.best{box-shadow:0 0 0 1px var(--accent)}
.xr b{color:#fde68a}.bt{background:var(--accent);color:#04121c;border-radius:99px;padding:0 6px;font-size:.65rem;font-weight:800;margin-left:4px}
.xv{color:#fde68a;font-size:.7rem}.xt{font-size:.72rem;margin:2px 0 6px}.xt .tr li{padding:1px 0}
.xb{width:100%;background:transparent;color:#f87171;border:1px solid #7f1d1d;border-radius:6px;padding:3px;font-weight:700;cursor:pointer}.xb:hover{background:#3b0d0d}
.snote{margin-top:8px;font-size:.78rem;font-weight:700;padding:5px;border-radius:8px}.snote.ok{background:#052e1a;color:#86efac}.snote.err{background:#3b0d0d;color:#fca5a5}
.dev{background:var(--card);border-radius:12px;padding:10px;text-align:center;border:2px solid transparent;position:relative}
.dev img{width:100%;aspect-ratio:1;object-fit:contain;display:block}
.dev .n{font-weight:600;font-size:.92rem;margin-top:6px}.dev .t{font-size:.78rem;font-weight:600;letter-spacing:.03em;text-transform:uppercase}
.dev .c{position:absolute;top:8px;right:10px;font-size:.8rem;background:#0b1016;border-radius:99px;padding:1px 8px}
.fz{font-size:.72rem;color:#86efac;text-align:center;margin-bottom:4px}span.fz{font-size:.72rem}.fz.none{color:#fca5a5}
.sp{margin-top:8px;text-align:left;font-size:.78rem}.pm{display:flex;justify-content:center;gap:10px;font-weight:600;color:#fde68a;margin-bottom:4px}
.chans{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px;margin:12px 0}
.chan{display:flex;align-items:center;gap:12px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 12px;text-decoration:none;color:var(--text)}
.chan:hover{border-color:var(--accent)}.chan.live{border-color:#ef4444;box-shadow:0 0 0 1px rgba(239,68,68,.35)}
.chan img{width:44px;height:44px;border-radius:50%;flex:none;background:var(--line)}.chan.live img{box-shadow:0 0 0 2px #ef4444}
.ci{min-width:0}.cn{font-weight:700}.cs{color:var(--muted);font-size:.85rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cw{font-size:.8rem;font-weight:700;line-height:1.35;color:var(--muted)}.chan.live .cw .oh{color:#7dd3fc}.chan.live .cw .fl{color:#86efac}
.lv{background:#ef4444;color:#fff;font-size:.65rem;font-weight:800;border-radius:4px;padding:1px 5px;vertical-align:middle;margin-left:4px}
.vw{color:#fca5a5;font-size:.75rem;font-weight:700;vertical-align:middle;margin-left:4px;white-space:nowrap}
h2 .sub{font-size:.8rem;color:var(--muted);font-weight:600;margin-left:6px}
.tr{list-style:none;margin:0;padding:0}.tr li{padding:2px 0;border-top:1px solid var(--line);color:var(--text);cursor:help}.tr li b{display:inline-block;width:16px;color:var(--accent)}.tr li.empty{color:var(--muted);font-style:italic;cursor:default}
.bv{font-size:.7rem;color:var(--muted);text-align:center;margin-top:2px}
.dev.missing img{filter:brightness(0) opacity(.35)}.dev.missing .n{color:var(--muted)}
.vars{display:flex;flex-wrap:wrap;gap:4px;justify-content:center;margin-top:6px}
.vars span{font-size:.7rem;padding:1px 6px;border-radius:99px;background:#0b1016;color:var(--muted);opacity:.7}
.vars span.have{opacity:1;font-weight:600;color:#fde68a;background:#3b2f0b;box-shadow:0 0 0 1px #fbbf24}
.vars span.have.skin{color:#f5d0fe;background:#4a1d4f;box-shadow:0 0 0 1px #e879f9}
.dev.shiny{border-color:#fbbf24;box-shadow:0 0 14px rgba(251,191,36,.35)}
.dev.shiny.skin{border-color:#e879f9;box-shadow:0 0 14px rgba(232,121,249,.4)}
.dev .vb{position:absolute;top:8px;left:10px;font-size:.75rem;font-weight:700;background:#3b2f0b;color:#fde68a;border-radius:99px;padding:1px 8px}
.dev .vb.sk{left:auto;right:10px;top:34px;background:#4a1d4f;color:#f5d0fe}
.vk{font-size:.68rem;font-weight:700;margin-top:6px;color:#fbbf24;text-transform:uppercase;letter-spacing:.04em}.vk.skin{color:#f0abfc}
.dev .vn{font-size:.75rem;font-weight:700;color:#fde68a;margin-top:2px}.dev.skin .vn{color:#f5d0fe}
table{width:100%;border-collapse:collapse}td,th{padding:8px 6px;border-bottom:1px solid var(--line);text-align:left}th{color:var(--muted);font-weight:600}
.tbar{position:relative;height:28px;background:#0b1016;border:1px solid #1f2a36;border-radius:99px;overflow:hidden;margin:10px 0}.tbar i{position:absolute;left:0;top:0;bottom:0;background:linear-gradient(90deg,#0ea5e9,#38bdf8);opacity:.55}.tbar span{position:relative;display:block;line-height:28px;text-align:center;font-size:.9em;color:#e6edf3;font-weight:600}.tbar.off span{color:var(--muted);font-weight:400}.bar{height:8px;background:#0b1016;border-radius:99px;overflow:hidden;margin:8px 0}.bar i{display:block;height:100%;background:var(--accent)}
form.find{display:flex;gap:8px;margin:8px 0}form.find input{flex:1;min-width:0;padding:11px 12px;border-radius:9px;border:1px solid var(--line);background:#0b1016;color:var(--text);font-size:1rem}
form.find button{padding:0 18px;border-radius:9px;border:0;background:var(--accent);color:#fff;font-weight:600}
footer{margin-top:48px;color:var(--muted);font-size:.9em}footer a{color:var(--muted)}a{color:var(--accent)}
nav{display:flex;gap:18px;margin-bottom:24px;flex-wrap:wrap}nav a.me{color:var(--accent);font-weight:700}nav a{color:var(--muted);text-decoration:none;font-weight:600}nav a:hover{color:var(--text)}
nav a.hubnew,nav a.hubnew:hover{background:#dc2626;color:#fff;border-radius:8px;padding:2px 10px;margin:-2px 0;box-shadow:0 0 12px rgba(239,68,68,.75)}
.tradebar{margin:.2em 0 1em}.tbtn{display:inline-block;padding:9px 16px;border-radius:10px;background:#0ea5e9;color:#04121c;font-weight:800;text-decoration:none}.tbtn.ghost{background:transparent;color:var(--accent);border:1px solid var(--accent)}
${ticker.CSS}</style></head><body>${ticker.HTML}<main><nav><a href="/">${esc(cfg.BOT_NAME)}</a><a href="/channels">Where to Play</a><a href="/streamers">For Streamers</a><a href="/hub">Streamer Hub</a><a href="/commands">Commands</a><a href="/dex">All Deviations</a><a href="/top">Leaderboard</a><a href="/trade">Trades</a><a href="/fusion">Fusion</a><a href="/shop">Shop</a><a href="/me" class="me">My Securement Pods</a><a href="${esc(cfg.WIKI_BASE)}">OHWikiGuide</a><a href="https://discord.gg/FZtkXeGeUA" target="_blank" rel="noopener">Discord</a></nav>${body}
<footer>Deviation data from <a href="${esc(cfg.WIKI_BASE)}/Deviation_Main_Page">ohwikiguide.com</a> · <a href="${esc(cfg.TERMS_URL)}">Terms</a> · <a href="${esc(cfg.PRIVACY_URL)}">Privacy</a>${cfg.DISCORD_URL ? ` · <a href="${esc(cfg.DISCORD_URL)}">Discord</a>` : ""} · Fan-made, not affiliated with Starry Studio / NetEase.</footer></main>${ticker.JS}</body></html>`;
}
const simple = (title, heading, text, extra = "") => page(title, `<h1>${esc(heading)}</h1><p>${text}</p>${extra}<p><a href="/">&larr; Back</a></p>`);
const CAT_LABEL = { combat: "Combat", crafting: "Crafting", territory: "Territory" };
// one heading + grid per deviation type
const sections = (all, card) => Object.keys(CAT_LABEL).map((c) => {
  const list = all.filter((d) => (d.category || "combat") === c);
  return list.length ? `<h2>${CAT_LABEL[c]} <span style="color:var(--muted);font-weight:400">(${list.length})</span></h2><div class="grid">${list.map(card).join("")}</div>` : "";
}).join("");
// Example chat on the homepage — built from the live balance numbers so it never goes stale.
function chatExamples(botName) {
  const W = cfg.SPAWN_WINDOW_SECONDS, T = ECONOMY.throwCost;
  const colors = { viewer42: "#ff7f50", metabones: "#1e90ff", nightowl: "#9acd32" };
  const line = (who, text) => `<div class="cl"><b style="color:${who === botName ? "#a970ff" : colors[who] || "#dfe8f0"}">${esc(who)}</b>: ${esc(text)}</div>`;
  const bot = (t) => line(botName, t);
  const thr = (who, dev, left, pods, glove) => bot(`@${who} 🎯 Threw at the ${dev} (−${T} Starchrom, Left: ${fmt(left)}). You'll have ${pods} Securement Pod${pods === 1 ? "" : "s"} left if you capture it.${glove ? ` 🧤 ${glove.name} +${Math.round(glove.bonus * 100)}%` : ""}`);
  const spawn = (dev, v) => bot(`👀 A ${dev} has been spotted in chat!${v ? ` ✨ LEGENDARY ${v.toUpperCase()}!` : ""} Type !secure within ${W}s to catch it.`);
  const rew = (r) => TIERS[r].reward;
  const glove = GLOVES.find((g) => g.id === "bbq");
  const ex = (title, note, lines) => `<div class="card"><h3 style="margin:0 0 .3em">${title}</h3><p class="muted" style="margin:0 0 .6em">${note}</p><div class="chat">${lines.join("")}</div></div>`;
  return [
    ex("Someone Secures It", `Everyone who types <kbd>!secure</kbd> gets their own roll. Each person who catches it gets their own specimen, shown as Skill/Activity rating.`, [
      spawn("Grumpy Bulb"),
      line("viewer42", "!secure"), thr("viewer42", "Grumpy Bulb", 480, 7),
      line("metabones", "!secure"), thr("metabones", "Grumpy Bulb", 2310, 23, glove),
      line("nightowl", "!secure"), thr("nightowl", "Grumpy Bulb", 95, 2),
      bot(`⭐ SECURED! ⭐ Grumpy Bulb — @metabones, @viewer42! 🔒 +${rew(rarityOf("Grumpy Bulb"))} Starchrom each. 📖 New entry for viewer42 (+${ECONOMY.newSpeciesBonus}). It broke free from nightowl. | !stats to see what you got`),
    ]),
    ex("Nobody Catches It", `If every throw misses, it gets away. You only lose the ${T} Starchrom for the throw — your Securement Pod stays empty for next time.`, [
      spawn("Lonewolf Whisper"),
      line("viewer42", "!secure"), thr("viewer42", "Lonewolf Whisper", 470, 7),
      line("nightowl", "!secure"), thr("nightowl", "Lonewolf Whisper", 85, 2),
      bot(`💥 Lonewolf Whisper got away from viewer42, nightowl! Better luck next time. | !pods to see your collection`),
    ]),
    ex("A Variation or Skin Appears", `Chat (and the streamer's OBS Source) names a Variation or Skin as soon as it appears. They're always Legendary — harder to catch, worth ${rew("legendary")} Starchrom.`, [
      bot(`👀 A 🌟 LEGENDARY Grumpy Bulb (✨ Variation: Violet Robe) has been spotted in chat! Type !secure within ${W}s to catch it.`),
      line("viewer42", "!secure"), thr("viewer42", "Grumpy Bulb (✨ Variation: Violet Robe)", 470, 6),
      bot(`🌟🌟🌟🌟🌟 LEGENDARY SECURED! 🌟🌟🌟🌟🌟 Grumpy Bulb (✨ Variation: Violet Robe) — @viewer42! 🔒 +${rew("legendary")} Starchrom each. 📖 New entry for viewer42 (+${ECONOMY.newSpeciesBonus}). | !stats to see what you got`),
    ]),
    ex("Surprise Mode: It Was a Variation or Skin", `If the streamer turned on surprise mode (<kbd>!hunt surprise on</kbd>), chat and the OBS Source show the normal deviation, and only the result tells you it was secretly a Variation or Skin.`, [
      spawn("Lonewolf Whisper"),
      line("metabones", "!secure"), thr("metabones", "Lonewolf Whisper", 2300, 23, glove),
      bot(`🌟🌟🌟🌟🌟 LEGENDARY SECURED! 🌟🌟🌟🌟🌟 Lonewolf Whisper — it was a ✨ Variation: Lunar Oracle (Legendary)! — @metabones! 🔒 +${rew("legendary")} Starchrom each. 📖 New entry for metabones (+${ECONOMY.newSpeciesBonus}). | !stats to see what you got`),
    ]),
  ].join("\n");
}

const tierTag = (r) => `<div class="t" style="color:${TIERS[r].color}">${TIERS[r].label}</div>`;


// ---------- channels running the game (public list) ----------
const avatars = new Map(); // broadcaster id -> profile image url
let avatarsAt = 0;
async function refreshAvatars() {
  if (Date.now() - avatarsAt < 6 * 3600e3 && db.listEnabledChannels().every((c) => avatars.has(c.broadcaster_id))) return;
  avatarsAt = Date.now();
  try {
    const twitch = require("../shared/twitch");
    const ids = db.listEnabledChannels().map((c) => c.broadcaster_id);
    for (let i = 0; i < ids.length; i += 100) {
      const r = await twitch.helix("GET", `/users?${ids.slice(i, i + 100).map((id) => `id=${id}`).join("&")}`, { as: "app" });
      for (const u of r.data || []) avatars.set(u.id, u.profile_image_url);
    }
  } catch (e) { console.error("[web] avatars:", e.message); }
}

const FEATURED = String(process.env.FEATURED_CHANNEL || "imbon3s").toLowerCase();
// what spawns on a channel at this moment (B 2027-01-01): its Hub choice, or the clock on the 24/7 channel. Spawns off = nothing.
function spawnsHere(c) {
  if (!c.spawns_on) return "";
  const packs = require("../shared/packs"), pack = packs.forChannel(c.broadcaster_id);
  const main = `<span class="oh">${esc(packs.MAIN_NAME)}</span>`, other = (names) => `<span class="fl">🐾 ${esc(names)}</span>`;
  return `<div class="cw">${!pack ? main : pack.id === packs.ALL ? `${main} + ${other(packs.all().filter((p) => p.creatures.length).map((p) => p.name).join(" + "))}` : other(pack.name)}</div>`;
}
function channelList(pool, { limit } = {}) {
  const bot = db.getBotAccount();
  const live = pool?.spawns?.live || new Set(), info = pool?.spawns?.streamInfo || new Map();
  const list = db.listEnabledChannels()
    // spawns switched off (!hunt off) = listed, but never shown as LIVE (B 2026-12-22)
    .map((c) => ({ ...c, isBot: c.broadcaster_id === bot?.user_id, isLive: !!c.spawns_on && live.has(c.broadcaster_id), info: info.get(c.broadcaster_id) }))
    // the 24/7 DeviationHunt channel is always first (B 2026-10-07), then the home channel (FEATURED_CHANNEL, default imbon3s) while it's live
    .sort((a, b) => (b.isBot - a.isBot) || ((b.isLive && b.login === FEATURED) - (a.isLive && a.login === FEATURED)) || (b.isLive - a.isLive) || ((b.isLive ? b.info?.viewers || 0 : 0) - (a.isLive ? a.info?.viewers || 0 : 0)) || b.catches - a.catches || a.display_name.localeCompare(b.display_name));
  const shown = limit ? list.slice(0, limit) : list;
  if (!list.length) return { html: `<p>No channels yet — be the first to add it!</p>`, total: 0, live: 0 };
  const html = `<div class="chans">${shown.map((c) => `<a class="chan${c.isLive ? " live" : ""}" href="https://twitch.tv/${esc(c.login)}" target="_blank" rel="noopener">
<img src="${esc(avatars.get(c.broadcaster_id) || "")}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
<div class="ci"><div class="cn">${esc(c.display_name)}${c.isLive ? ` <span class="lv">LIVE</span>${c.info && c.info.viewers != null ? ` <span class="vw" title="watching now">👁 ${fmt(c.info.viewers)}</span>` : ""}` : ""}${c.isBot ? ` <span class="lv" style="background:#0e7490">24/7</span>` : ""}</div>
${spawnsHere(c)}<div class="cs">${fmt(c.catches)} Deviation${c.catches === 1 ? "" : "s"} Secured here</div></div></a>`).join("")}</div>`;
  return { html, total: list.length, live: list.filter((c) => c.isLive).length };
}

function channelsPage(pool) {
  const c = channelList(pool);
  return page("Channels", `<h1>Where to Play</h1>
<p>Streamer? <a href="/auth/twitch?action=add">Add ${esc(cfg.BOT_NAME)} to your channel</a>.</p>
<p>Every Twitch channel running ${esc(cfg.BOT_NAME)} — ${c.total} channel${c.total === 1 ? "" : "s"}, ${c.live} live right now. Deviations only show up while a channel is live. Your Securement Pods are the same on all of them.</p>
<p>Under each name: the deviations spawning there, <b>Once Human</b>, <b>🐾 Feralight</b> or both. For a channel that isn't live, it's what will spawn when it goes live.</p>
${c.html}
<p style="margin-top:24px">Streamer? <a href="/auth/twitch?action=add">Add ${esc(cfg.BOT_NAME)} to your channel</a>.</p>`);
}

// full OBS links with a Copy button (B 2026-10-10). Signed in as a streamer running the game = your real links;
// otherwise the full link with YOURCODE in it (type !hunt obs in your chat to get your code).
function obsLinksHtml(viewer) {
  const ch = viewer && db.getChannel(viewer.uid);
  const base = ch && ch.enabled ? require("../shared/obslink").linkFor(ch.broadcaster_id) : `${cfg.BASE_URL}/obs-source/YOURCODE`;
  const row = (label, url, note) => `<div class="cpy"><div class="cpl"><b>${label}</b>${note ? `<span>${note}</span>` : ""}</div><div class="cpr"><code>${esc(url)}</code><button type="button" class="cpb" data-url="${esc(url)}">📋 Copy</button></div></div>`;
  // every version with and without sound, so nobody has to put link options together (B 2026-12-30)
  const group = (id, title, note, rows) => `<div class="cpg" id="${id}" style="scroll-margin-top:60px"><div><b>${title}</b> <span>${note}</span></div>${rows}</div>`;
  const sounds = (url, sep) => row("🔊 With sound", url, "full volume") + row("🔉 Quieter", `${url}${sep}volume=40`, "40% volume") + row("🔇 No sound", `${url}${sep}sound=0`);
  const who = ch && ch.enabled
    ? `<p class="cpn ok">✅ These are <b>your</b> links, ${esc(ch.display_name)} — copy and paste them straight into OBS.</p>`
    : `<p class="cpn">Replace <b>YOURCODE</b> with your channel's code: type <kbd>!hunt obs</kbd> in your chat and the bot replies with your link. Or <a href="/login?next=%2Fstreamers">sign in with Twitch</a> on this page to see your own links ready to copy.</p>`;
  return `<div id="obs-links">${who}
${group("ov-deviation", "Deviation only", "hidden until a deviation appears · 600 × 600", sounds(base, "?"))}
${group("ov-countdown", "Countdown", "ring counting down between spawns · 600 × 600", sounds(base + "?countdown=1", "&"))}
${group("ov-pill", "Timer pill", "between spawns only the &quot;Type !secure&quot; pill shows, filling up until the next deviation; the deviation appears above it · 600 × 600", sounds(base + "?pill=1", "&"))}
${group("ov-bar", "Progress bar", "see-through bar that fills until the next deviation · 600 × 50", row("🔇 Never plays sound", base + "/bar"))}
${group("ov-shop", "Shop overlay", "for your break scene · same for everyone · 800 × 450", row("🔇 Never plays sound", cfg.BASE_URL + "/obs-shop", "see-through background") + row("🔇 Never plays sound", cfg.BASE_URL + "/obs-shop?bg=1", "dark box behind it"))}
<details class="cpg"><summary><b>🧪 Test links</b> <span>to position the source and set your volume. Swap your real link back in when you're done.</span></summary>
${row("Hear the normal alert", base + "?demo=base", "shows a sample deviation")}
${row("Hear the Legendary alert", base + "?demo=variation", "shows a sample Variation")}
${row("See the countdown", base + "?demo=countdown", "no sound")}
${row("See the timer pill", base + "?demo=pill", "no sound")}
${row("See who caught it", base + "?demo=result", "no sound")}
</details>
</div>
<script>document.addEventListener("click",function(e){var b=e.target.closest(".cpb");if(!b)return;var u=b.getAttribute("data-url");
function done(){var t=b.textContent;b.textContent="✅ Copied!";b.classList.add("ok");setTimeout(function(){b.textContent=t;b.classList.remove("ok");},1500);}
if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(u).then(done,function(){fb();});}else fb();
function fb(){var ta=document.createElement("textarea");ta.value=u;document.body.appendChild(ta);ta.select();try{document.execCommand("copy");done();}catch(x){}ta.remove();}});</script>`;
}

// "Make the bot a mod", under the Add button: only for a signed-in streamer whose channel doesn't have the bot as a mod (B 2026-12-27)
const modbot = require("./modbot")({ esc });
const modUnderAdd = async (viewer) => (viewer && await modbot.needsMod(viewer.uid) ? `<div style="border-top:1px solid var(--line);margin-top:16px;padding-top:14px"><p style="margin:0 0 8px"><b>One more step for ${esc(viewer.login)}: the bot isn't a mod in your chat yet.</b></p>${modbot.card(viewer.login)}</div>` : "");

function streamersPage(viewer, modPart = "") {
  const bot = db.getBotAccount();
  const botName = bot?.login || "the bot";
  return page("For Streamers", `
<h1>For Streamers</h1>
<p>Everything you need to run ${esc(cfg.BOT_NAME)} on your channel: setup, the OBS Source, and every streamer &amp; mod command. Commands work for the broadcaster and moderators (including Lead Moderators) in your own chat.</p>
<div class="card">
  <a class="btn" href="/auth/twitch?action=add">Add ${esc(cfg.BOT_NAME)} to my channel</a><a class="btn secondary" href="/auth/twitch?action=remove">Remove it</a>
<p style="margin-bottom:0">You log in with Twitch once; the bot only gets permission to read and post in your chat.${bot ? ` Prefer chat? Type <kbd>!join</kbd> in <a href="https://twitch.tv/${esc(bot.login)}">twitch.tv/${esc(bot.login)}</a> (<kbd>!leave</kbd> there removes it).` : ""}</p>
${modPart}</div>
<div class="card"><b>🐾 New: choose what spawns in your chat.</b> Keep the Once Human deviations, or switch your channel to <b>Feralight</b>, ${require("../shared/packs").all()[0]?.creatures.length || "our"} original creatures made for ${esc(cfg.BOT_NAME)} (<a href="/dex#feralight">see them all</a>). Same commands, same Starchrom, same Pods. Switch any time in the <a href="/hub">Streamer Hub</a>.</div>
<div class="card"><b>🎁 Refer a streamer, earn Legendaries.</b> Already running ${esc(cfg.BOT_NAME)}? Bring in a new streamer with your referral link: when their channel reaches 100 deviations caught you get <b>1,500 Starchrom</b> and <b>5 Legendary Takeover hours</b>: every deviation in your chat is a Legendary, all 5 hours at once or one hour at a time. <a href="/hub">Get your link</a></div>
<div class="card"><b>💵 Earn a $25 gift card of your choice.</b> Refer 5 new streamers who each reach 100 captures in their own chat, and bring 10 new players into the game through your stream. Only the first 10 payouts across all streamers. Track your progress in the <a href="/hub/giftcard">Streamer Hub</a> or type <kbd>!ccreferral</kbd> in your chat.</div>
<div class="card"><b>🎙️ Streamer perks: 100% catch + free Legendary hours.</b> When you throw <kbd>!secure</kbd> in your own chat you <b>always catch it</b>, Legendaries and Chaos included. And every <b>100 deviations caught</b> in your chat earns you <b>1 Legendary Takeover hour</b>: type <kbd>!legendary</kbd> while live and every deviation in your chat is a Legendary for an hour. <b>New to DeviationHunt?</b> Your first 3 hours live with it are a Legendary Takeover, as our thank-you.</div>

<h2 id="setup">Setup in 5 Steps</h2>
<div class="card"><ol style="margin:0;padding-left:20px;line-height:1.7">
<li><b>Add the bot</b> with the button above (or <kbd>!join</kbd> in the bot's chat).</li>
<li><b>Make it a mod:</b> <a href="/mod-bot">click here to mod the bot</a>, or type <kbd>/mod ${esc(botName)}</kbd> in your chat, so its messages aren't rate-limited.</li>
<li><b>Add the OBS Source</b> (optional, recommended): type <kbd>!hunt obs</kbd> in your chat, add a <b>Browser</b> source in OBS with that link at <b>600 × 600</b>, and tick <b>Control audio via OBS</b> so your viewers hear the spawn alert (you won't, unless you turn on monitoring). Details <a href="#obs">below</a>.</li>
<li><b>Add the Securement Pods panel:</b> <a href="${esc(cfg.PANEL_URL)}" target="_blank" rel="noopener">install the panel extension</a> on Twitch and activate it as a panel under your stream. Viewers see their collection, scrap deviations and unlock items with Bits right there, and you earn a share of every Bit used in your channel (Affiliates and Partners).
<div style="margin:10px 0 4px"><img src="/panel/panel-bits.png" alt="The Securement Pods panel's Bits tab: Artisan's Touch and Starchrom packs" width="318" style="max-width:100%;height:auto;border-radius:10px;border:1px solid #233;display:block"><small style="color:var(--muted,#9aa)">What your viewers see in the panel's <b>Bits</b> tab.</small></div></li>
<li><b>Go live.</b> Deviations appear every 7 minutes while you're live (change it to anything from 5 to 15 minutes in the <a href="/hub">Streamer Hub</a>) and someone has chatted in the last ${cfg.ACTIVITY_WINDOW_MIN} minutes. Test it any time with <kbd>!hunt spawn</kbd>.</li>
</ol>
<p style="margin-bottom:0">Tell your viewers to type <kbd>!hourly</kbd> (free Securement Unit + Starchrom every hour in your stream), <kbd>!daily</kbd> once a day, and <kbd>!secure</kbd> when a deviation shows up. Their Securement Pods follow them to every channel. Full viewer list: <a href="/commands">Commands</a>.</p>
</div>

<h2 id="obs">OBS Source</h2>
<div class="card"><p style="margin-top:0">Show the deviation on your stream while it can be caught: its picture, name, Variation or Skin (unless you turn on surprise mode, below — it hides it in chat too), and a countdown. It appears when one is spotted and disappears when it's secured or gets away.</p>
<h3 style="margin:18px 0 6px">Pick your overlay</h3>
<p style="margin-top:0">There are five. The name is under each one; tap <b>Get the link</b> for that overlay.</p>
<div class="obsprev">${[
    ["/obs-preview?kind=base", "Deviation only", "Hidden until a deviation shows up, then hides again", "ov-deviation"],
    ["/obs-preview?kind=countdown", "Countdown", "A ring counts down to the next deviation", "ov-countdown"],
    ["/obs-preview?kind=pill", "Timer pill", "Just a pill that fills up until the next deviation", "ov-pill", "NEW"],
    ["/obs-shop?bg=1", "Shop overlay", "Items and prices for your break scene", "ov-shop"],
  ].map(([src, name, what, id, tag]) => `<figure class="ovl"><div class="obsframe"><iframe src="${src}" title="${name} overlay preview" loading="lazy" scrolling="no"></iframe></div><figcaption><div><b>${name}</b>${tag ? ` <span class="lv" style="background:#16a34a">${tag}</span>` : ""}</div><small>${what}</small><a href="#${id}">Get the link ↓</a></figcaption></figure>`).join("")}</div>
<div style="margin:10px 0 14px;padding:14px;border-radius:12px;background:linear-gradient(135deg,#2c3e2d,#1d2b38);max-width:640px">
<iframe src="/obs-source/demo/bar" title="Progress bar demo" loading="lazy" scrolling="no" style="display:block;width:100%;height:50px;border:0;background:transparent" allowtransparency="true"></iframe>
<div class="ovc"><b>Progress bar</b><small>A see-through bar that fills up until the next deviation, then turns gold (sped-up live demo)</small><a href="#ov-bar">Get the link ↓</a></div></div>
<h3 style="margin:18px 0 6px">When a deviation shows up</h3>
<p style="margin-top:0"><b>Deviation only</b>, <b>Countdown</b> and <b>Timer pill</b> all show it on stream while it can be caught, then who secured it for 12 seconds (gold for Legendary catches). On the Timer pill, the time left to catch it is in the pill.</p>
<div class="obsprev five">${[["base", "A spawn", "Deviation only, Countdown"], ["pillspawn", "A spawn", "Timer pill"], ["variation", "A Legendary spawn", "Variation or Skin"], ["result", "Who caught it", "all three"], ["resultlegend", "Caught a Legendary", "all three"]].map(([k, l, on]) => `<figure><div class="obsframe"><iframe src="/obs-preview?kind=${k}" title="OBS Source preview: ${l}, ${on}" loading="lazy" scrolling="no"></iframe></div><figcaption><b>${l}</b><small>${on}</small></figcaption></figure>`).join("")}</div>
<script>(function(){function fit(){document.querySelectorAll(".obsframe").forEach(function(f){var i=f.querySelector("iframe");i.style.transform="scale("+(f.clientWidth/600)+")";});}fit();addEventListener("resize",fit);})();</script>
<p>Type <kbd>!hunt obs</kbd> in your chat (broadcaster or mods) and the bot replies with your channel's link. In OBS add a <b>Browser</b> source with that link, size <b>600 × 600</b>. Every link is below, with and without sound. To see it while you position it, use one of the <b>Test links</b>.</p>
<p><b>⏱️ Your OBS links</b> — add each one as a <b>Browser</b> source (pick the version you like, then with or without sound; you can mix them in different scenes):</p>
${obsLinksHtml(viewer)}
<ul style="margin-top:6px;line-height:1.7">
<li><b>Deviation only</b> stays <b>hidden until a deviation appears</b>, shows just the deviation while it can be caught (and who caught it), then hides again. No countdown to the next one.</li>
<li><b>Countdown</b>: between spawns a ring counts down to the next deviation.</li>
<li><b>Timer pill</b>: between spawns only the "Type !secure" pill shows, filling up until the next deviation. The deviation appears above it, and the pill turns gold and counts down the time left to catch it.</li>
<li><b>Progress bar</b>: a simple <b>see-through bar</b> that starts empty and fills up as the next deviation gets closer (with the time left) — it's <b>one bar</b>: when a deviation appears, that same bar turns gold and says <b>"Deviation spotted! !secure"</b> until it's gone, then empties and fills up again.</li>
</ul>

<p>More about the <b>Countdown</b> overlay: between spawns it shows a ring counting down to the next deviation (or "Zzz — say hi in chat" when chat has been quiet), then the deviation, then who caught it, then back to the countdown.</p>
<p><b>🔊 Spawn alert:</b> when a deviation appears, the OBS Source plays a scanner ping and a voice says <i>"A Deviation has been located."</i> Variations and Skins get a golden sparkle and <i>"A Legendary Deviation has been located."</i> (with surprise mode on, every spawn gets the normal alert so nothing is given away). In the Browser source's properties tick <b>Control audio via OBS</b>: the alert then goes to your <b>stream only</b> — your viewers hear it, you don't (OBS doesn't play it to your speakers unless you turn on monitoring) — and it gets its own volume slider in your Audio Mixer. <b>Want it quieter or silent?</b> Copy the <b>🔉 Quieter</b> or <b>🔇 No sound</b> link above. For another volume, change the 40 in the Quieter link to any number from 0 to 100. The <b>Test links</b> play each alert so you can set the level.</p>
<h3 style="margin:18px 0 6px">Your OBS Source options</h3>
<p style="margin-top:0">Type these in your chat (broadcaster or mods). They only change your channel.</p>
<table class="cmds"><tr><th>Command</th><th>What it does</th></tr>
<tr><td><kbd>!hunt surprise on</kbd></td><td><b>Surprise mode.</b> Chat and your OBS Source show every deviation as the normal one, so nobody knows it's a Variation or Skin until the result. <b>Off by default:</b> chat names a Variation or Skin and the OBS Source shows it (picture and name) as soon as it appears. <kbd>!hunt surprise off</kbd> to switch back.</td></tr>
<tr><td><kbd>!hunt spawnchat off</kbd></td><td><b>OBS only.</b> No chat message when a deviation appears — it only shows on your OBS Source. Who caught it (or that it got away) still posts in chat. If your OBS Source isn't open, chat still announces spawns so the game keeps working. <kbd>!hunt spawnchat on</kbd> to turn chat messages back on.</td></tr>
<tr><td><kbd>!hunt chatdelay 14</kbd></td><td>Seconds chat waits before posting a new deviation and the result, so your stream (which runs a few seconds behind chat) shows it first. 0–30, default ${cfg.RESULT_CHAT_DELAY_SECONDS}. Only while your OBS Source is open.</td></tr>
</table>
<h3 id="shop-overlay" style="margin:22px 0 6px">🛒 Shop Overlay (for your break scene)</h3>
<p style="margin-top:0">A second OBS source that shows the <b>DeviationHunt Shop</b>: every item with its price and <kbd>!buy</kbd> command, how much Starchrom everyone has spent so far, and the latest purchase. Perfect for a <b>Be Right Back / break scene</b> so viewers spend their Starchrom while you're away. It's the same link for every channel and updates by itself.</p>
<ol style="margin:0 0 10px;padding-left:22px;line-height:1.7">
<li>In OBS, open your break scene and add a <b>Browser</b> source.</li>
<li>URL: <code>${esc(cfg.BASE_URL)}/obs-shop</code> — width <b>800</b>, height <b>450</b> (any size works; it scales to fit).</li>
<li>The background is transparent so it sits on top of your scene. Want a dark box behind it? Use <code>${esc(cfg.BASE_URL)}/obs-shop?bg=1</code>.</li>
</ol>
<iframe src="/obs-shop?bg=1" title="Shop overlay preview" loading="lazy" scrolling="no" style="display:block;width:100%;max-width:560px;aspect-ratio:16/9;border:1px solid var(--line);border-radius:12px;background:#05080a"></iframe>
<p style="margin-bottom:0"><a href="/obs-shop?bg=1" target="_blank" rel="noopener">Open the Shop overlay in a new tab →</a></p>
</div>

<h2 id="commands">Streamer &amp; Mod Commands</h2>
<div class="card">
<table class="cmds"><tr><th>Command</th><th>What it does</th></tr>
<tr><td><kbd>!hunt spawn</kbd></td><td>Release a random deviation right now.</td></tr>
<tr><td><kbd>!hourlycheck</kbd></td><td>Lists everyone whose hourly timer is running in this channel right now, with minutes until their next free Securement Unit.</td></tr>
<tr><td><kbd>!streamtop</kbd></td><td>Top 5 catchers in your channel this month and of all time. <kbd>!streamtop month</kbd> or <kbd>!streamtop all</kbd> for just one.</td></tr>
<tr><td><kbd>!todaysleader</kbd></td><td>Who has secured the most deviations in this stream so far (top 5).</td></tr>
<tr><td><kbd>!hunt off</kbd> / <kbd>!hunt on</kbd></td><td>Pause or resume spawns (commands keep working).</td></tr>
<tr><td><kbd>!hunt status</kbd></td><td>Live status, spawn timer and what's loose right now.</td></tr>
<tr><td><kbd>!hunt obs</kbd></td><td>Get your OBS Source link (see <a href="#obs">OBS Source</a>).</td></tr>
<tr><td><kbd>!hunt surprise on/off</kbd></td><td>Hide Variations/Skins in chat and on your OBS Source until the result (off by default).</td></tr>
<tr><td><kbd>!hunt spawnchat on/off</kbd></td><td>Off = new deviations only show on your OBS Source; results always post in chat.</td></tr>
<tr><td><kbd>!hunt chatdelay &lt;seconds&gt;</kbd></td><td>How long chat waits so your OBS Source shows things first (default ${cfg.RESULT_CHAT_DELAY_SECONDS}).</td></tr>
<tr><td><kbd>!hunt leave</kbd></td><td>Remove the bot from your channel. Everyone keeps their collections.</td></tr>
<tr><td><kbd>!hunt help</kbd></td><td>Lists these commands in chat.</td></tr>
</table>
<p>Deviations only appear while your stream is live and someone has chatted in the last ${cfg.ACTIVITY_WINDOW_MIN} minutes.</p>
</div>
<h2>Good to Know</h2>
<div class="card">
<p style="margin-top:0"><b>Lead Moderators and mods</b> can use every command above in your chat.</p>
<p><b>Turn the spawn sound off:</b> copy the <b>🔇 No sound</b> link from <a href="#obs-links">your OBS links</a> into the Browser source (Properties → URL), or mute the source in your OBS Audio Mixer. Quieter instead: the <b>🔉 Quieter</b> link, or lower its slider in the Audio Mixer.</p>
<p><b>Streaming together (Shared Chat)?</b> If only your channel runs ${esc(cfg.BOT_NAME)}, viewers in your partner's chat can play in your game, and the bot's messages show in both chats. If both channels run it, each game only counts what's typed in its own chat, so one <kbd>!secure</kbd> is one throw, in the channel where it was typed.</p>
<p><b>Leaving:</b> <kbd>!hunt leave</kbd> in your chat (or Remove it above). Everyone keeps their Securement Pods.</p>
<p style="margin-bottom:0">Questions? Ask in our <a href="https://discord.gg/FZtkXeGeUA" target="_blank" rel="noopener">Discord</a> or on <a href="${esc(cfg.WIKI_BASE)}/Deviation_Hunt">the wiki page</a>.</p>
</div>`);
}

function landing(pool, home = {}, modPart = "") {
  const bot = db.getBotAccount();
  const botName = bot?.login || "the bot";
  return page(cfg.BOT_NAME, `
<h1>${esc(cfg.BOT_NAME)} — catch Once Human and Feralight deviations in Twitch chat</h1>
<p>While you're live, deviations show up in your chat. Viewers throw with <kbd>!secure</kbd> (10 Starchrom a throw) and house what they catch in Securement Units, earn Starchrom, and fill Securement Pods that follow them to every channel running the game. There are ${data.collection().length} to collect in two sets, and each streamer picks which one appears in their chat: <a href="/dex">${data.all().length} <b>Once Human</b> deviations</a> with their variations and skins, straight from <a href="${esc(cfg.WIKI_BASE)}/Deviation_Main_Page">the OHWikiGuide Deviation page</a>, and <a href="/dex#feralight">${data.collection().length - data.all().length} <b>Feralight</b> creatures</a>, originals made for ${esc(cfg.BOT_NAME)}.</p>
<div class="card">
  <a class="btn" href="/auth/twitch?action=add">Add ${esc(cfg.BOT_NAME)} to my channel</a><a class="btn secondary" href="/auth/twitch?action=remove">Remove it</a>
  <p style="margin-bottom:0">You log in with Twitch once; the bot only gets permission to read and post in your chat.${bot ? ` Prefer chat? Type <kbd>!join</kbd> in <a href="https://twitch.tv/${esc(bot.login)}">twitch.tv/${esc(bot.login)}</a>.` : ""} Then <kbd>/mod ${esc(botName)}</kbd> so it isn't rate-limited.</p>
${modPart}</div>
<div class="stats"><div class="stat"><b>${fmt(db.listEnabledChannels().length)}</b>Channels</div><div class="stat"><b>${fmt(db.countPlayers())}</b>Metas</div><div class="stat"><b>${fmt(db.totalCatches())}</b>Deviations Secured</div><div class="stat"><b>${fmt(db.totalAttempts())}</b>Deviations Attempted</div><div class="stat"><b>${data.collection().length}</b>Deviations</div><div class="stat"><b>${fmt(db.starchromSpent())}</b>Starchrom spent</div></div>
${home.youtube && /^[\w-]{11}$/.test(home.youtube) ? `<div class="homevid" style="margin:22px 0 6px">${home.title ? `<h2 style="margin-top:0">${esc(home.title)}</h2>` : ""}<div style="position:relative;width:100%;padding-top:56.25%;border-radius:12px;overflow:hidden;background:#000"><iframe src="https://www.youtube-nocookie.com/embed/${home.youtube}?rel=0" title="${esc(home.title || "DeviationHunt video")}" style="position:absolute;inset:0;width:100%;height:100%;border:0" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe></div></div>` : ""}

${(() => { const c = channelList(pool, { limit: 12 }); return `<h2>Where to Play <span class="sub">${c.live} live · ${c.total} channel${c.total === 1 ? "" : "s"}</span></h2>
<p>Every Twitch channel with ${esc(cfg.BOT_NAME)}. Deviations only show up while a channel is live — your Securement Pods are the same on all of them.</p>
${c.html}${c.total > 12 ? `<p><a href="/channels">See all ${c.total} channels →</a></p>` : ""}`; })()}



<h2>What It Looks Like</h2>
${chatExamples(botName)}

<h2>Trading</h2>
<div class="card"><p style="margin-top:0">Swap deviations with other players on this website: sign in with Twitch, open someone's Securement Pods page and click <b>Trade with …</b>, or go to <b>Trades</b> in the menu. Offer up to 5 of yours for up to 5 of theirs; they accept or decline. A traded deviation keeps its ratings, traits and Variation or Skin, and every trade is saved in your Trade Log.</p>
<a class="btn" href="/trade">Trades →</a></div>

<h2>For Streamers</h2>
<div class="card"><p style="margin-top:0">Want DeviationHunt in your own chat? Setup, the OBS Source (with the spawn alert), every streamer &amp; mod command and all the settings are on one page.</p>
<a class="btn" href="/streamers">For Streamers →</a></div>
<h2>How Catching Works</h2>
<div class="card"><table><tr><th>Rarity</th><th>Spawn weight</th><th>Capture rate</th><th>Reward</th></tr>
${Object.values(TIERS).filter((t) => t.weight > 0).map((t) => `<tr><td style="color:${t.color};font-weight:600">${t.label}</td><td>${t.weight}%</td><td>${Math.round(t.catch * 100)}%</td><td>${t.reward} Starchrom</td></tr>`).join("")}
${["variation", "skin", "chaos"].map((k) => `<tr><td style="color:${TIERS.legendary.color};font-weight:600">${VARIANT[k].label} (Legendary)</td><td>1 in ${Math.round(1 / VARIANT[k].chance)}</td><td>${+(VARIANT[k].catch * 100).toFixed(1)}%</td><td>${TIERS[VARIANT[k].rarity].reward * VARIANT[k].rewardMult} Starchrom</td></tr>`).join("")}
<tr><td style="color:${TIERS.epiclegendary.color};font-weight:600">Epic Legendary (Rebecca's Aberrant Progeny, Shatterveil)</td><td>once every 3 months</td><td>${+(TIERS.epiclegendary.catch * 100).toFixed(1)}%</td><td>${TIERS.epiclegendary.reward} Starchrom</td></tr></table>
<p>Chat and the streamer's OBS Source name a Variation or Skin as soon as it appears. If the streamer turns on surprise mode (<kbd>!hunt surprise on</kbd>), both show the normal deviation and only the result reveals it was a Variation or Skin. They keep their own (lower) capture rate. Every Variation and Skin is <b>Legendary</b> and pays ${TIERS.legendary.reward} Starchrom, no matter the rarity of the deviation it belongs to. The <b>Chaos</b> variation (Mini Wonder, Mr. Wish, Snowsprite, Zeno-Purifier) is the rarest thing in the game: 1 in ${Math.round(1 / VARIANT.chaos.chance)} of all spawns, with a ${+(VARIANT.chaos.catch * 100).toFixed(1)}% capture rate.</p>
<p>Everyone starts with ${ECONOMY.starterUnits.standard} Securement Units and ${ECONOMY.starterGrenades} Lv.1 <b>Binding Grenades</b>. Every <kbd>!secure</kbd> throw costs ${ECONOMY.throwCost} Starchrom <b>and 1 Binding Grenade</b> (you need a grenade and an empty Securement Unit to throw; plain <kbd>!secure</kbd> throws your lowest level first, <kbd>!secure 3</kbd> / <kbd>!secure 5</kbd> picks a stronger one: Lv.3 +2.5%, Lv.5 +5% catch chance; +1 Lv.1 grenade every hour; packs of 5 in the Shop), and a Securement Unit is only used when you catch something — that's where the deviation lives. Get more units: <kbd>!daily</kbd> gives ${ECONOMY.daily.units.standard}, and <kbd>!hourly</kbd> (or your first <kbd>!secure</kbd> or <kbd>!daily</kbd> in a stream) turns on ${ECONOMY.hourlyUnits} free (plus ${ECONOMY.hourlyStarchrom} Starchrom) every hour for that stream, or buy more for ${fmt(UNITS.standard.price)} Starchrom each. About 1 in ${Math.round(1 / VARIANT.variation.chance)} spawns is a <b>Variation</b> and 1 in ${Math.round(1 / VARIANT.skin.chance)} a <b>Skin</b> — chat names it as soon as it appears (unless the streamer turned on surprise mode, then you only find out in the result). Both are always <b>Legendary</b>: Variations have a ${Math.round(VARIANT.variation.catch * 100)}% capture rate, Skins ${Math.round(VARIANT.skin.catch * 100)}%, and both pay ${TIERS.legendary.reward} Starchrom. Every deviation you secure is its own specimen with <b>Skill Rating 1–5</b> and <b>Activity Rating 1–5</b> (5 is rare; a perfect 5/5 gets a ⭐) and three traits rolled by the rules on the wiki's <a href="${esc(cfg.WIKI_BASE)}/Deviation_Trait_Page">Deviation Trait Page</a>: Slot 1 is a Global trait or that deviation's own trait, Slot 2 is a combat, crafting or territory trait matching the deviation's type (deviation-specific ones only on their own deviation, and variant-specific ones like Grumpy Bulb's Violet Robe only on that variant), Slot 3 is a fused trait. Scrap extras in the Twitch panel — you pick which one goes. First time you secure something: +${ECONOMY.newSpeciesBonus} bonus. A throw that misses costs only the ${ECONOMY.throwCost} Starchrom.</p></div>`);
}

function collectionPage(p, viewer, msg) {
  const c = game.collectionSummary(p.user_id);
  const have = new Map(); // dev -> { count, variants:Set }
  for (const r of c.rows) {
    const h = have.get(r.deviation) || { count: 0, variants: new Set() };
    h.count += r.count;
    if (r.variant) h.variants.add(r.variant);
    have.set(r.deviation, h);
  }
  const best = new Map(); // dev -> best specimen (query is already ordered best-first)
  const specCount = new Map();
  const specsOf = new Map(); // dev -> every specimen
  const owner = !!viewer && viewer.uid === p.user_id;
  for (const sp of db.q.userSpecimens.all(p.user_id)) {
    if (!specsOf.has(sp.deviation)) specsOf.set(sp.deviation, []);
    specsOf.get(sp.deviation).push(sp);
    const cur = best.get(sp.deviation);
    if (!cur || sp.power + sp.mood > cur.power + cur.mood) best.set(sp.deviation, sp);
    specCount.set(sp.deviation, (specCount.get(sp.deviation) || 0) + 1);
  }
  const all = data.all();
  const totalOf = (kind) => all.reduce((s, d) => s + d.variants.filter((v) => v.kind === kind).length, 0);
  const live = game.loadPlayer(p.user_id, p.login, p.display);
  const units = live.units;
  const cardFor = (d) => {
    const h = have.get(d.id);
    const chips = (kind, label) => { const list = d.variants.filter((v) => v.kind === kind); if (!list.length) return "";
      const n = list.filter((v) => h?.variants.has(v.name)).length;
      return `<div class="vk ${kind}">${label} ${n}/${list.length}</div><div class="vars">${list.map((v) => { const got = h?.variants.has(v.name); return `<span class="${got ? `have ${v.kind}` : ""}" title="${label.slice(0, -1)}${got ? " — secured!" : ""}">${got ? "✨ " : ""}${esc(v.name)}</span>`; }).join("")}</div>`; };
    const vars = chips("variation", "Variations") + chips("skin", "Skins");
    // caught variations/skins: highlight the card and show the rarest one (skins first)
    const gotVars = h ? d.variants.filter((v) => h.variants.has(v.name)).sort((a, b) => (a.kind === "skin" ? -1 : 0) - (b.kind === "skin" ? -1 : 0)) : [];
    // featured specimen: best skin, else best variation, else best — picture, name and traits all come from it
    const feat = game.featuredSpecimen(specsOf.get(d.id) || [], d);
    const top = (feat && feat.variant && d.variants.find((v) => v.name === feat.variant)) || gotVars[0];
    const shiny = top ? ` shiny${top.kind === "skin" ? " skin" : ""}` : "";
    const sp = feat || best.get(d.id);
    // trait slots 1-3 as a list (used for the main card and every extra specimen)
    const slots = (x) => d.noTraits ? "" : `<ul class="tr">${[[1, x.t1, x.t1_level], [2, x.t2], [3, x.t3]].map(([slot, key, lvl]) => (key ? `<li title="${esc(traits.traitEffect(slot, key, lvl, x.variant, d.category))}"><b>${slot}</b>${esc(traits.traitName(slot, key, lvl, x.variant, d.category))}</li>` : `<li class="empty"><b>${slot}</b>Empty slot</li>`)).join("")}</ul>`;
    const spHtml = sp ? `<div class="sp"><div class="pm"><span title="Skill Rating (Deviant Power)">Skill ${sp.power}/5</span><span title="Activity Rating (Mood)">Activity ${sp.mood}/5</span></div>${d.pack ? "" : `<div class="fz${(sp.fuse_left ?? 1) ? "" : " none"}">🧬 ${sp.fuse_left ?? 1} fusion${(sp.fuse_left ?? 1) === 1 ? "" : "s"} left</div>`}
${slots(sp)}${sp.variant ? `<div class="bv">best: ${esc(sp.variant)}</div>` : ""}</div>` : "";
    // signed-in owner: scrap any extra specimen (you always keep at least one)
    const mine = game.specimenOrder(specsOf.get(d.id) || [], d);
    const note = msg && msg.dev === d.id ? `<div class="snote ${msg.ok ? "ok" : "err"}">${esc(msg.text)}</div>` : "";
    const reward = `${fmt(ECONOMY.destroyValue)} Starchrom + ${ECONOMY.destroyUnits} Securement Unit`;
    // everyone else (B 2026-10-08): when there's more than one, click to see every specimen with its ratings and traits
    const viewHtml = !owner && h && mine.length > 1 ? `<details class="xtra view"><summary>View all ${mine.length}</summary>${mine.map((x, i) => `<div class="xs${i === 0 ? " best" : ""}"><div class="xr">Skill <b>${x.power}/5</b> · Activity <b>${x.mood}/5</b>${x.power === 5 && x.mood === 5 ? " ⭐" : ""}${i === 0 ? ' <span class="bt">Best</span>' : ""} ${d.pack ? "" : `<span class="fz${(x.fuse_left ?? 1) ? "" : " none"}">🧬 ${x.fuse_left ?? 1} left</span>`}</div>${x.variant ? `<div class="xv">✨ ${esc(x.variant)}</div>` : ""}<div class="xt">${slots(x)}</div></div>`).join("")}</details>` : "";
    const scrapHtml = owner && h && h.count > 1 && mine.length ? `<details class="xtra"${note ? " open" : ""}><summary>Scrap extras (${mine.length})</summary><p class="xh">Scrap one for <b>${reward}</b>. You always keep at least one.</p>${mine.map((x, i) => `<div class="xs${i === 0 ? " best" : ""}"><div class="xr">Skill <b>${x.power}/5</b> · Activity <b>${x.mood}/5</b>${x.power === 5 && x.mood === 5 ? " ⭐" : ""}${i === 0 ? ' <span class="bt">Best</span>' : ""} ${d.pack ? "" : `<span class="fz${(x.fuse_left ?? 1) ? "" : " none"}">🧬 ${x.fuse_left ?? 1} left</span>`}</div>${x.variant ? `<div class="xv">✨ ${esc(x.variant)}</div>` : ""}<div class="xt">${slots(x)}</div><form method="post" action="/u/${esc(p.login)}/scrap" onsubmit="return confirm('Scrap this ${esc(d.name).replace(/'/g, "")} (${x.power}/${x.mood}) for ${reward}?')"><input type="hidden" name="id" value="${x.id}"><button class="xb">Scrap</button></form></div>`).join("")}</details>` : "";
    return `<div class="dev ${h ? "" : "missing"}${shiny}" id="d-${esc(d.id)}">${h ? `<span class="c">×${h.count}</span>` : ""}${gotVars.filter((v) => v.kind === "variation").length ? `<span class="vb" title="Variations secured">✨ ${gotVars.filter((v) => v.kind === "variation").length}</span>` : ""}${gotVars.filter((v) => v.kind === "skin").length ? `<span class="vb sk" title="Skins secured">✨ ${gotVars.filter((v) => v.kind === "skin").length}</span>` : ""}<img loading="lazy" src="${esc((top && top.img) || d.img || "")}" alt="${esc(d.name)}"><div class="n">${h ? esc(d.name) : "???"}</div>${top ? `<div class="vn">✨ ${top.kind === "skin" ? "Skin" : "Variation"}: ${esc(top.name)}</div>` : ""}${tierTag(d.rarity)}${d.variants.length ? `<div class="t" style="color:${TIERS.legendary.color};font-size:.8em">variations &amp; skins: Legendary</div>` : ""}${spHtml}${h ? vars : ""}${note}${scrapHtml}${viewHtml}</div>`;
  };
  const cards = sections(all, cardFor);
  // creature packs: part of the full collection (B 2026-12-31), missing ones greyed out; a creature B took out only shows for who has it
  // one tab each, with how many this player has (B 2026-12-31: less scrolling)
  const tabs = [{ key: "oncehuman", name: "Once Human", n: `${all.filter((d) => have.has(d.id)).length}/${all.length}`, html: cards },
    ...require("../shared/packs").all().map((k) => { const list = k.creatures.slice().sort((a, b) => a.no - b.no), old = k.removed.filter((d) => have.has(d.id));
      return { key: k.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), name: k.name, n: `${list.filter((d) => have.has(d.id)).length}/${list.length}`, html: `<div class="grid" style="margin-top:16px">${[...list, ...old].map(cardFor).join("")}</div>` }; })];
  return page(`${p.display}'s Securement Pods`, `
<h1>${esc(p.display)}'s Securement Pods</h1>${msg && msg.scrap && !msg.dev ? `<div class="snote err">${esc(msg.text)}</div>` : ""}
${owner ? `<p class="tradebar"><a class="tbtn" href="/trade">🤝 Trades${tradeMod.pendingCount(p.user_id) ? ` · <b>${tradeMod.pendingCount(p.user_id)} offer${tradeMod.pendingCount(p.user_id) === 1 ? "" : "s"} waiting</b>` : ""}</a> <a class="tbtn ghost" id="shop" href="/shop">🛒 Shop</a></p>`
  : viewer ? `<p class="tradebar"><a class="tbtn" href="/trade/new?with=${encodeURIComponent(p.login)}">🤝 Trade with ${esc(p.display)}</a></p>`
  : `<p class="tradebar"><a class="tbtn ghost" href="/login?next=${encodeURIComponent(`/u/${p.login}`)}">🤝 Sign in with Twitch to trade with ${esc(p.display)}</a></p>`}
<div class="stats"><div class="stat"><b>${c.species}/${data.collection().length}</b>deviations</div><div class="stat"><b>${c.variations}/${totalOf("variation")}</b>variations</div><div class="stat"><b style="color:#f0abfc">${c.skins}/${totalOf("skin")}</b>skins</div><div class="stat"><b>${game.podsUsed(live)}/${game.unitCap(live)}</b>Securement Pods<br>${fmt(Object.values(live.units || {}).reduce((a, n) => a + (n || 0), 0))} Empty Securement Pods</div><div class="stat"><b>${fmt(game.grenadeTotal(live))}</b>Binding Grenades<br>${GRENADES.map((g) => `<span style="color:${g.color}">Lv.${g.level}</span> ×${fmt(game.grenadeCount(live, g.level))}`).join("<br>")}</div><div class="stat"><b>${fmt(p.starchrom)}</b>Starchrom</div></div>
${!owner ? "" : (() => { // hourly reward timer (only on your own page) (B 2026-10-11: the bar is a timer, labelled so it isn't mistaken for a scroll bar)
  const hs = game.hourlyStatus(live);
  if (hs.state !== "running") return `<div class="tbar off"><span>⏱ Hourly reward timer: off — type <kbd>!hourly</kbd> in the live stream you're watching to start it</span></div>`;
  return `<div class="tbar" data-at="${hs.at}" data-len="${3600000}"><i style="width:${Math.max(0, Math.min(100, 100 - ((hs.at - Date.now()) / 36000)))}%"></i><span>⏱ Next hourly reward in <b class="tleft">${game.nextUnitIn(live)}</b></span></div>
<script>(function(){const t=document.querySelector(".tbar[data-at]");if(!t)return;const at=+t.dataset.at,len=+t.dataset.len,i=t.querySelector("i"),l=t.querySelector(".tleft");
function f(){const ms=at-Date.now();if(ms<=0){l.textContent="any moment now";i.style.width="100%";return;}const m=Math.floor(ms/60000),s=Math.floor(ms/1000)%60;l.textContent=m+"m "+String(s).padStart(2,"0")+"s";i.style.width=(100-ms/len*100).toFixed(2)+"%";}
f();setInterval(f,1000);})();</script>`;
})()}
${owner ? `<p class="snote ok" style="text-align:left">♻️ Have duplicates? Click the red <b>Scrap extras</b> button at the bottom of any card marked ×2 or more to scrap the copies you don't want (${fmt(ECONOMY.destroyValue)} Starchrom + ${ECONOMY.destroyUnits} Securement Unit each). <a href="#scrap">How scrapping works</a></p>` : ""}<p>Each card shows your top specimen — your best skin, else your best variation, else your best one: its Skill Rating and Activity Rating (1–5) and its traits (0–3) (hover a trait for what it does).</p>
<p>Empty Securement Units: <b>${units.standard || 0}</b> · 💣 Binding Grenades: <b>${esc(game.grenadeText(live))}</b> · Securement Pods used: <b>${game.podsUsed(live)}/${game.unitCap(live)}</b> (caught + empty)${(() => { const g = game.bestGlove(live); return g ? ` · 🧤 <b style="color:${g.color}">${esc(g.name)}</b> (+${Math.round(g.bonus * 100)}% catch, ${live.glove_left} catch${live.glove_left === 1 ? "" : "es"} left)` : ""; })()} · next free unit: ${game.nextUnitIn(live)} (1 every hour while you're in a live stream, after today's <kbd>!daily</kbd>)</p>
${dexTabs(tabs)}
${owner ? scrapHelp() : ""}`);
}

// How to scrap — lives on the Securement Pods pages (moved off the homepage, B 2026-10-12)
const scrapHelp = () => `<h2 id="scrap">How to Scrap Extra Deviations</h2>
<div class="card">
<p style="margin-top:0">Caught the same deviation more than once? Keep the best one and scrap the rest. Each scrap gives you <b>${fmt(ECONOMY.destroyValue)} Starchrom + ${ECONOMY.destroyUnits} Securement Unit</b> and frees up a Securement Pod. You always keep at least one of every deviation, so you can't scrap your last one. Variations and skins can be scrapped too, but only if you pick them.</p>
<div class="howto"><div><h3>On This Website</h3><ol>
<li>Open <a href="/me">My Securement Pods</a> (top of the page) and <b>Sign in with Twitch</b>. The Scrap buttons only show on your own page while you're signed in.</li>
<li>Find the deviation you have extras of (the <b>×2</b>, <b>×3</b>… in the corner).</li>
<li>Click the red <b>Scrap extras</b> button at the bottom of that card (clicking the picture doesn't do anything).</li>
<li>Every copy you own is listed with its Skill/Activity rating, variation or skin, and traits; your best one is marked <b>Best</b> (a skin beats a variation, a variation beats a normal one, then a Legendary trait such as Upper Hand, then the higher rating, then more traits).</li>
<li>Click <b>Scrap</b> on the one you don't want and confirm.</li></ol></div>
<div><h3>In the Twitch Panel</h3><ol>
<li>Under the stream, open the <b>Securement Pods</b> panel and click <b>Show my Securement Pods</b> (first time only).</li>
<li>Click the deviation you have extras of.</li>
<li>Every copy you own is listed with its ratings and traits.</li>
<li>Click <b>Scrap for ${fmt(ECONOMY.destroyValue)} Starchrom + ${ECONOMY.destroyUnits} Securement Unit</b> on the one you don't want, then <b>Scrap</b> to confirm.</li></ol></div></div>
<p>There's no chat command for scrapping — <kbd>!scrap</kbd> just tells you where to go.</p>
</div>
`;

// ---------- shop on your own collection page ----------
const IMG_BASE = "https://raw.githubusercontent.com/imb0n3s/ohdeviationhunt/main/ext/";
const SHOP_MSG = {
  not_enough: "Not enough Starchrom for that.", owned: "You already own those gloves.", outclassed: "You already wear better gloves.",
  stripe_paid: "Thanks! What you bought is being added to your account. Refresh in a few seconds if you don't see it yet.", stripe_cancel: "Payment cancelled — nothing was charged.", stripe_cart: "Something in your cart couldn't be read. Try adding it again.", stripe_err: "Couldn't start the card payment. Try again in a minute.", artisan_none: "You don't have an Artisan's Touch to use.", bad_qty: "Pick an amount between 1 and 100.", full: "Your Securement Pods are full.", too_many: "That would go over your Securement Pod limit.", unknown_item: "That item isn't sold here.", signin: "Sign in with Twitch to shop.",
};
// Paid with real money (card through Stripe) — its own box next to the Starchrom shop, so money items never mix with
// Starchrom items (B 2026-11-25). Website only, never in the Twitch panel. Items = stripe.js PRODUCTS; they go in a cart kept in the
// player's browser and are paid together (B 2026-12-30). live = null: signed out, prices only.
const usd = (cents) => `$${(cents / 100).toFixed(2)}`;
function paidBox(p, live) {
  const stripe = require("./stripe");
  if (!stripe.enabled()) return "";
  const P = stripe.PRODUCTS, on = !!live;
  const tiles = Object.entries(P).filter(([, x]) => x.starchrom || x.capacity).map(([id, x]) => `<button type="button" class="pk" data-add="${id}"${on ? "" : " disabled"}><b>${x.starchrom ? fmt(x.starchrom) : `+${x.capacity}`}</b><span>${x.starchrom ? "Starchrom" : "Securement Pod space"}</span><i>${usd(x.cents)}</i><em data-in="${id}" hidden></em></button>`).join("");
  const have = on ? stripe.artisanLeft(p.user_id) : 0, g = on && game.bestGlove(live), worn = g && (live.glove_left || 0) < g.catches;
  const use = have ? `<form method="post" action="/u/${esc(p.login)}/artisan/use" style="display:inline"><button>Use one${worn ? ` (repair ${esc(g.name)})` : ` (+${fmt(stripe.ARTISAN_STARCHROM)} Starchrom)`}</button></form>` : "";
  const artisan = `<div class="si glove" style="--gc:#f59e0b"><img src="${IMG_BASE}artisan.png" alt=""><div class="sb"><div class="sn">Artisan's Touch ×3 <span class="rar">${usd(P.artisan3.cents)}</span></div><div class="sd">Each one repairs your worn gloves to their full number of catches. Not wearing gloves, or they're like new? That one gives ${fmt(stripe.ARTISAN_STARCHROM)} Starchrom instead${on ? ` · <b>you have ${have}</b>` : ""}</div>${on ? `<div class="srow"><button type="button" data-add="artisan3">Add to cart <em data-in="artisan3" hidden></em></button>${use}</div>` : ""}</div></div>`;
  return `<div class="card shopbox" id="store"><div class="shophead"><b>💳 Store</b><span>Pay by card through Stripe${stripe.taxOn ? " · sales tax added where it applies" : ""}</span></div>
<p class="sd">Starchrom packs, or permanent space for more Securement Pods.${on ? " Click to add to your cart, then pay for everything together." : ""}</p><div class="pks">${tiles}</div>${artisan}
${on ? `<form method="post" action="/shop/checkout" class="cart" id="cart"><b>🛒 Your cart</b><div id="cartl"></div><input type="hidden" name="cart"><div class="ctot"><span>Total</span><b id="cartt">$0.00</b></div><button id="cartp" disabled>Pay with card</button><p class="sd" id="cartn"></p></form>
<script>(function(){
var P=${JSON.stringify(Object.fromEntries(Object.entries(P).map(([id, x]) => [id, [x.name, x.cents]])))},MIN=${stripe.MIN_CENTS},MAX=${stripe.MAX_QTY},K="dh_cart_"+${JSON.stringify(String(p.user_id))},c={},$=function(i){return document.getElementById(i)};
try{c=JSON.parse(localStorage.getItem(K))||{}}catch(e){}
if(/[?&]shop=stripe_paid/.test(location.search)){c={};history.replaceState(null,"",location.pathname);save();}
Object.keys(c).forEach(function(i){if(!P[i]||!(c[i]>=1&&c[i]<=MAX))delete c[i];});
function save(){try{localStorage.setItem(K,JSON.stringify(c))}catch(e){}}
function money(n){return "$"+(n/100).toFixed(2)}
function draw(){var L=$("cartl"),t=0,ids=Object.keys(P).filter(function(i){return c[i]});L.textContent="";
ids.forEach(function(i){t+=P[i][1]*c[i];var r=document.createElement("div");r.className="cl";var n=document.createElement("span");n.textContent=P[i][0];r.appendChild(n);
[["\u2212",-1,"One less"],[c[i],0],["+",1,"One more"]].forEach(function(b){var x=document.createElement(b[1]?"button":"b");x.textContent=b[0];if(b[1]){x.type="button";x.setAttribute("aria-label",b[2]+": "+P[i][0]);x.onclick=function(){add(i,b[1])};if(b[1]>0&&c[i]>=MAX)x.disabled=true;}r.appendChild(x);});
var m=document.createElement("span");m.className="cm";m.textContent=money(P[i][1]*c[i]);r.appendChild(m);L.appendChild(r);});
$("cartt").textContent=money(t);$("cartp").disabled=t<MIN;$("cartp").textContent=t?"Pay "+money(t)+" with card":"Pay with card";
$("cartn").textContent=!ids.length?"Your cart is empty.":t<MIN?"Card payments start at "+money(MIN)+". Add "+money(MIN-t)+" more to pay.":"";
document.querySelectorAll("[data-in]").forEach(function(e){var n=c[e.getAttribute("data-in")];e.hidden=!n;e.textContent=n?n+" in cart":"";});
$("cart").elements.cart.value=JSON.stringify(ids.map(function(i){return{id:i,qty:c[i]}}));}
function add(i,n){c[i]=Math.min(MAX,(c[i]||0)+n);if(c[i]<1)delete c[i];save();draw();}
document.querySelectorAll("[data-add]").forEach(function(b){b.onclick=function(){add(b.getAttribute("data-add"),1)}});
$("cart").onsubmit=function(){setTimeout(function(){$("cartp").disabled=true;$("cartp").textContent="Opening Stripe\u2026"},0)};
addEventListener("pageshow",function(e){if(e.persisted)draw()});draw();})();</script>` : ""}</div>`;
}
// Starchrom shop and card Store side by side (one under the other on a phone)
const sideBySide = (left, store) => (store ? `<style>main{max-width:1240px}</style><div class="shop2">${left}${store}</div>` : left);

// the Shop has its own page, /shop (B 2026-12-30: off the Securement Pods page). Signed out, or signed in but never played:
// what's sold and the prices, nothing to buy with yet.
function shopPage(viewer, p, msg) {
  const intro = `<h1>🛒 Shop</h1><p>Spend the Starchrom you earn in chat${require("./stripe").enabled() ? ", or pay by card in the Store" : ""}. What you buy works on every channel running ${esc(cfg.BOT_NAME)}.</p>`;
  if (p) { const live = game.loadPlayer(p.user_id, p.login, p.display); return page("Shop", `${intro}${webShop(p, live, viewer, msg)}
<p>💣 Binding Grenades: <b>${esc(game.grenadeText(live))}</b> · Securement Pods used: <b>${game.podsUsed(live)}/${game.unitCap(live)}</b> (caught + empty)${(() => { const g = game.bestGlove(live); return g ? ` · 🧤 <b style="color:${g.color}">${esc(g.name)}</b> (+${Math.round(g.bonus * 100)}% catch, ${live.glove_left} catch${live.glove_left === 1 ? "" : "es"} left)` : ""; })()}</p>
<p><a href="/me">← My Securement Pods</a></p>`); }
  const note = msg ? `<div class="note ${msg.ok ? "ok" : "err"}">${esc(msg.text)}</div>` : "";
  const items = shop.ITEMS.map((it) => `<div class="si${it.color ? ` glove" style="--gc:${esc(it.color)}` : ""}"><img src="${IMG_BASE}${esc(it.icon)}" alt=""><div class="sb"><div class="sn">${esc(it.name)}${it.kind === "gloves" ? ` <span class="rar">${esc(it.rarity)}</span>` : ""}</div><div class="sd">${it.kind === "gloves" ? `+${Math.round(it.bonus * 100)}% catch chance on every throw · lasts ${GLOVES.find((g) => g.id === it.glove).catches} successful catches` : esc(it.desc)} · <b>${fmt(it.price)} Starchrom</b></div></div></div>`).join("");
  return page("Shop", `${intro}<div class="card">${note}${viewer
    ? `You're signed in as <b>${esc(viewer.login)}</b>, but you haven't played yet. Type <kbd>!secure</kbd> in any channel running ${esc(cfg.BOT_NAME)} the next time a deviation is spotted (<a href="/channels">where to play</a>), then come back to shop. · <a href="/logout?next=/shop">sign out</a>`
    : `<a class="btn sm" href="/login?next=/shop">Sign in with Twitch</a> to see your Starchrom and buy. <span class="muted">(Only confirms who you are — no permissions.)</span>`}</div>
${sideBySide(`<div class="card shopbox"><div class="shophead"><b>🛒 Starchrom Shop</b></div><div class="shopgrid">${items}</div></div>`, paidBox(null, null))}`);
}

function webShop(p, live, viewer, msg) {
  const note = msg ? `<div class="note ${msg.ok ? "ok" : "err"}">${esc(msg.text)}</div>` : "";
  const best = game.bestGlove(live);
  const form = (it, inner) => `<form method="post" action="/u/${esc(p.login)}/buy"><input type="hidden" name="item" value="${esc(it.id)}">${inner}</form>`;
  const items = shop.ITEMS.map((it) => {
    if (it.kind === "gloves") {
      const owned = (live.gloves || []).includes(it.glove), outclassed = !owned && best && best.bonus > it.bonus;
      const btn = owned ? `<button disabled class="owned">✓ Owned${best && best.id === it.glove ? ` · ${live.glove_left} catch${live.glove_left === 1 ? "" : "es"} left` : ""}</button>`
        : outclassed ? `<button disabled class="owned">You wear better gloves</button>`
        : `<button ${live.starchrom < it.price ? "disabled" : ""}>${live.starchrom < it.price ? `Need ${fmt(it.price - live.starchrom)} more` : `Buy for ${fmt(it.price)}`}</button>`;
      return `<div class="si glove" style="--gc:${esc(it.color)}"><img src="${IMG_BASE}${esc(it.icon)}" alt=""><div class="sb"><div class="sn">${esc(it.name)} <span class="rar">${esc(it.rarity)}</span></div><div class="sd">+${Math.round(it.bonus * 100)}% catch chance on every throw · ${fmt(it.price)} Starchrom · lasts ${GLOVES.find((g) => g.id === it.glove).catches} successful catches · one pair at a time (a better pair replaces yours, no refund)</div>${form(it, btn)}</div></div>`;
    }
    if (it.kind === "grenades") {
      const have = game.grenadeCount(live, it.level), maxq = Math.max(0, Math.min(it.maxQty, Math.floor(live.starchrom / it.price)));
      return `<div class="si glove" style="--gc:${esc(it.color)}"><img src="${IMG_BASE}${esc(it.icon)}" alt=""><div class="sb"><div class="sn">${esc(it.name)}</div><div class="sd">${esc(it.desc)} · ${fmt(it.price)} Starchrom per pack · <b>you have ${have}</b></div>${form(it, `<input type="number" name="qty" min="1" max="${it.maxQty}" value="1"><button ${live.starchrom < it.price ? "disabled" : ""}>${live.starchrom < it.price ? `Need ${fmt(it.price - live.starchrom)} more` : "Buy packs"}</button> <span class="muted">you can buy ${maxq}</span>`)}</div></div>`;
    }
    if (it.kind === "soup") {
      const left = game.soupLeftMin(live);
      const btn = `<button ${live.starchrom < it.price ? "disabled" : ""}>${live.starchrom < it.price ? `Need ${fmt(it.price - live.starchrom)} more` : `${left ? "Add 1 hour" : "Buy"} for ${fmt(it.price)}`}</button>`;
      return `<div class="si glove" style="--gc:${esc(it.color)}"><img src="${IMG_BASE}${esc(it.icon)}" alt=""><div class="sb"><div class="sn">${esc(it.name)}</div><div class="sd">${esc(it.desc)} · ${fmt(it.price)} Starchrom${left ? ` · <b style="color:#fdba74">🍲 active, ${left} min left</b>` : ""}</div>${form(it, btn)}</div></div>`;
    }
    const room = game.unitRoom(live), max = Math.max(0, Math.min(it.maxQty, room, Math.floor(live.starchrom / it.price)));
    if (!room) return `<div class="si"><img src="${IMG_BASE}${esc(it.icon)}" alt=""><div class="sb"><div class="sn">${esc(it.name)}</div><div class="sd">${esc(it.desc)} · ${fmt(it.price)} Starchrom each</div><button disabled>Securement Pods full (${game.podsUsed(live)}/${game.unitCap(live)})</button></div></div>`;
    return `<div class="si"><img src="${IMG_BASE}${esc(it.icon)}" alt=""><div class="sb"><div class="sn">${esc(it.name)}</div><div class="sd">${esc(it.desc)} · ${fmt(it.price)} Starchrom each</div>${form(it, `<input type="number" name="qty" min="1" max="${Math.min(it.maxQty, room)}" value="1"><button ${live.starchrom < it.price ? "disabled" : ""}>${live.starchrom < it.price ? `Need ${fmt(it.price - live.starchrom)} more` : "Buy"}</button> <span class="muted">you can buy ${max} (${game.podsUsed(live)}/${game.unitCap(live)} pods used)</span>`)}</div></div>`;
  }).join("");
  return `${note}` + sideBySide(`<div class="card shopbox"><div class="shophead"><b>🛒 Starchrom Shop</b><span><b>${fmt(live.starchrom)}</b> Starchrom · ${live.units.standard || 0} Securement Units</span><span class="muted">Signed in as ${esc(viewer.login)} · <a href="/logout?next=/shop">sign out</a></span></div><div class="shopgrid">${items}</div></div>`, paidBox(p, live));
}

function commandsPage() {
  const kbd = (t) => esc(t).replace(/`([^`]+)`/g, "<kbd>$1</kbd>");
  const table = (rows) => `<div class="card"><table class="cmds">${rows.map(([c, d]) => `<tr><td><kbd>${esc(c)}</kbd></td><td>${kbd(d)}</td></tr>`).join("")}</table></div>`;
  const secs = require("./cmdlist").commandSections();
  return page("Commands", `<h1>Commands</h1>
<p>Type these in the chat of any channel running ${esc(cfg.BOT_NAME)} (<a href="/channels">where to play</a>). Your Securement Pods are the same on every channel.</p>
${secs.map((s) => `<h2>${esc(s.title)}</h2>${s.note ? `<p>${esc(s.note)}</p>` : ""}${table(s.rows)}${s.id === "viewer" ? `<p>You can also shop and see every specimen in the <b>Securement Pods</b> panel under the stream, or here on the website: <a href="/shop">Shop</a> and <a href="/me">My Securement Pods</a>.</p>` : ""}`).join("\n")}`);
}

function dexPage() {
  const all = data.all();
  const cards = sections(all, (d) => `<div class="dev"><img loading="lazy" src="${esc(d.img || "")}" alt="${esc(d.name)}"><div class="n">${esc(d.name)}</div>${tierTag(d.rarity)}<div class="vars">${d.variants.length ? `<span>${[["variation", "variation"], ["skin", "skin"]].map(([k, l]) => { const n = d.variants.filter((v) => v.kind === k).length; return n ? `${n} ${l}${n > 1 ? "s" : ""}` : ""; }).filter(Boolean).join(" · ")} · <b style="color:${TIERS.legendary.color}">Legendary</b></span>` : ""}</div></div>`);
  // two tabs on one page (B 2026-12-31): Once Human first, each creature pack (Feralight) next to it, opened by /dex#feralight.
  // /feralight forwards there. The hidden tab's pictures are lazy, so they only load once it's opened.
  const list = require("../shared/packs").all().map((k) => ({ key: k.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), name: k.name, n: k.creatures.length, html: packCards(k) }));
  const tabs = [{ key: "oncehuman", name: "Once Human", n: all.length, html: `<p>These ${all.length} Once Human deviations come from the <a href="${esc(cfg.WIKI_BASE)}/Deviation_Main_Page">wiki</a>.</p>${cards}` }, ...list];
  return page("All Deviations", `<h1>All Deviations</h1>${tabs.length > 1 ? `<p>The full collection is ${data.collection().length} deviations: ${tabs.map((t) => `${t.n} ${esc(t.name)}`).join(" + ")}.</p>` : ""}
${dexTabs(tabs)}`);
}

// Once Human | Feralight tabs, shared by All Deviations and the Securement Pods pages (B 2026-12-31). tabs = [{key, name, n, html}];
// #<key> in the address opens a tab, and so does a link to a card inside it (after scrapping: #d-<id>); any other #link leaves the tab alone.
function dexTabs(tabs) {
  if (tabs.length < 2) return tabs[0].html;
  return `<style>.dtabs{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0 6px;scroll-margin-top:12px}.dtabs a{padding:11px 20px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--text);font-weight:700;text-decoration:none}.dtabs a small{color:var(--muted);font-weight:600;margin-left:4px}.dtabs a[aria-selected=true]{background:var(--accent);border-color:var(--accent);color:#fff}.dtabs a[aria-selected=true] small{color:#fff}</style>
<div class="dtabs" role="tablist">${tabs.map((t, n) => `<a role="tab" id="tab-${t.key}" href="#${t.key}" aria-controls="dex-${t.key}" aria-selected="${!n}">${esc(t.name)} <small>${t.n}</small></a>`).join("")}</div>
${tabs.map((t, n) => `<div class="dpane" id="dex-${t.key}" role="tabpanel" aria-labelledby="tab-${t.key}"${n ? " hidden" : ""}>${t.html}</div>`).join("\n")}
<script>(function(){var T=[].slice.call(document.querySelectorAll(".dtabs a")),pane=function(a){return document.getElementById(a.getAttribute("aria-controls"))};
function show(){var k="";try{k=decodeURIComponent(location.hash.slice(1))}catch(e){}var el=k&&document.getElementById(k),on=T.filter(function(a){return a.hash==="#"+k.toLowerCase()||(el&&pane(a).contains(el))})[0];
if(!on){if(k)return;on=T[0];}T.forEach(function(a){var y=a===on;a.setAttribute("aria-selected",y);pane(a).hidden=!y;});if(el&&pane(on).contains(el))el.scrollIntoView({block:"center"});}
T.forEach(function(a){a.addEventListener("click",function(e){if(e.ctrlKey||e.metaKey||e.shiftKey)return;e.preventDefault();history.pushState(null,"",a.hash);show();});});
addEventListener("hashchange",show);addEventListener("popstate",show);show();})();</script>`;
}

// one creature pack in the dex layout, with each creature's number (public since B 2026-12-31 "Make it public")
function packCards(k) {
  const all = k.creatures.slice().sort((a, b) => a.no - b.no || a.name.localeCompare(b.name));
  const n = (r) => all.filter((d) => d.rarity === r).length;
  return `<p>Original creatures made for ${esc(cfg.BOT_NAME)}. They appear on channels that play ${esc(k.name)}: any streamer can switch to them in the <a href="/hub">Streamer Hub</a>.</p><p>${Object.keys(TIERS).filter((r) => n(r)).map((r) => `<span style="color:${TIERS[r].color}">${n(r)} ${TIERS[r].label}</span>`).join(" · ")}${n("epiclegendary") ? ` <small class="muted">(an Epic Legendary shows up only once every 3 months)</small>` : ""}</p><div class="grid">${all.map((d) => `<div class="dev"><img loading="lazy" src="${esc(d.img || "")}" alt="${esc(d.name)}"><div class="n">${esc(d.name)}</div>${tierTag(d.rarity)}<div class="vars"><span>#${String(d.no).padStart(3, "0")}${d.element ? ` · ${esc(d.element)}` : ""}</span></div></div>`).join("")}</div>`;
}

function topPage() {
  // top streams = channels where the most deviations have been secured; everyone (streamers included) is in the top 100
  const streams = db.topStreams(10);
  const streamTable = streams.length
    ? `<div class="card"><table><tr><th>#</th><th>Stream</th><th>Deviations secured*</th><th>Spawns</th></tr>${streams.map((c, i) => `<tr><td>${i + 1}</td><td><a href="https://twitch.tv/${esc(c.login)}" target="_blank" rel="noopener">${esc(c.display_name)}</a></td><td>${fmt(c.catches)}</td><td>${fmt(c.spawns)}</td></tr>`).join("")}</table></div><p class="muted" style="font-size:.85em;margin-top:6px">* Everyone in chat throws at the same deviation, and more than one viewer can secure it — each viewer who catches it counts once. That's why a stream with a busy chat can have more deviations secured than spawns.</p>`
    : `<p>No deviations secured yet.</p>`;
  // ranked by deviations caught in total, duplicates included (B 2026-10-08), then species collected.
  // Streamers (channels running the game) have their own tab, Top Streamers; the Top 100 is viewers only (B 2026-10-12)
  const nOnce = data.all().length, nDev = data.collection().length, nVar = data.all().reduce((n, d) => n + d.variants.length, 0);
  const mark = (r) => { const c = require("./champ"), m = c.mark(r.once, r.species); return m && ` <span title="Collection Champion: ${c.NAMES[m]}">${m}</span>`; };
  const ranked = (who) => db.leaderboard(100000, who).sort((a, b) => b.total - a.total || b.species - a.species || b.variants - a.variants).slice(0, 100);
  const table = (rows, label) => rows.length
    // one line per player, one number per column, "out of" in the header; fixed widths so both tables line up (B 2026-12-31)
    ? `<div class="card"><table class="lb"><colgroup><col class="c0"><col><col class="c1"><col class="c2"><col class="c2"><col class="c2"><col class="c2 all"></colgroup><tr><th>#</th><th>${label}</th><th>Caught</th><th>Once Human<small>of ${nOnce}</small></th><th>Feralight<small>of ${nDev - nOnce}</small></th><th>Variants<small>of ${nVar}</small></th><th class="all">Total<small>of ${nDev}</small></th></tr>${rows.map((r, i) => `<tr><td>${i + 1}</td><td><div class="who"><a href="/u/${esc(r.login)}" title="${esc(r.display)}">${esc(r.display)}</a>${mark(r)}</div></td><td><b>${fmt(r.total)}</b></td><td>${r.once}</td><td>${r.species - r.once}</td><td>${r.variants}</td><td class="all">${r.species}</td></tr>`).join("")}</table></div>`
    : `<p>No one here yet.</p>`;
  // Top 100 (viewers only) with Top Streamers right next to it (B 2026-10-12)
  return page("Leaderboard", `<h1>Leaderboard</h1>
<style>main{max-width:1240px}.lbpair{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);column-gap:18px;align-items:start;grid-template-areas:"h1 h2" "p1 p2" "t1 t2"}.lbpair h2,.lbpair p{margin-bottom:10px}.lbpair .card{padding:8px 14px}
.lb{table-layout:fixed;font-variant-numeric:tabular-nums}.lb .c0{width:32px}.lb .c1{width:54px}.lb .c2{width:58px}.lb th{padding:8px 3px;font-size:.76rem;line-height:1.2;vertical-align:bottom}.lb td{padding:0 3px}.lb th small{display:block;font-weight:400;font-size:.72rem;margin-top:2px}.lb td{height:44px;padding:0 3px;white-space:nowrap}.lb tr>*:nth-child(n+3){text-align:right}.lb tr:last-child td{border-bottom:0}
.lb .who{display:flex;align-items:center;gap:6px;min-width:0}.lb .who a{overflow:hidden;text-overflow:ellipsis}.lb .who span{flex:none}
@media(max-width:1020px){.lbpair{grid-template-columns:minmax(0,1fr);grid-template-areas:"h1" "p1" "t1" "h2" "p2" "t2"}}
@media(max-width:560px){main .card{padding:8px 8px}.card table:not(.lb) :is(th,td){font-size:.82rem;padding:8px 3px}.lb .all{display:none}.lb .c0{width:26px}.lb .c1{width:46px}.lb .c2{width:50px}.lb th{font-size:.66rem;padding:8px 3px}.lb th small{font-size:.62rem}.lb td{font-size:.84rem;padding:0 3px}}</style>
<h2>🎥 Top Streams</h2><p><b>${fmt(db.listEnabledChannels().length)} streams</b> run DeviationHunt. The streams where viewers have secured the most deviations.</p>${streamTable}
${referrerBoard(25)}
<div class="card"><b>Collection Champions</b><br>⭐ = has every Once Human deviation (${nOnce})<br>🐾 = has every <a href="/dex#feralight">Feralight</a> creature (${nDev - nOnce})<br>👑 = has both, the full collection (${nDev})</div>
<div class="lbpair"><h2 style="grid-area:h1">🏆 Metas — Top 100</h2><p style="grid-area:p1"><b>${fmt(db.countPlayers())} Metas</b> in total. Ranked by how many deviations each Meta has caught (duplicates count).</p><div style="grid-area:t1">${table(ranked("viewers"), "Meta")}</div>
<h2 style="grid-area:h2">⭐ Top Streamers</h2><p style="grid-area:p2">Ranked by how many deviations each Streamer has caught (duplicates count).</p><div style="grid-area:t2">${table(ranked("streamers"), "Streamer")}</div></div>`);
}


// ---------------- trading (one-to-one, on the website) ----------------
const TRADE_CSS = `<style>
.tcols{display:grid;grid-template-columns:1fr 1fr;gap:16px}@media(max-width:760px){.tcols{grid-template-columns:1fr}}
.tcol h3{margin:.2em 0 .5em}.tcol .hint{color:var(--muted);font-size:.85rem;margin:-.3em 0 .6em}
.tlist{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;max-height:560px;overflow:auto;padding:2px}
.tpick{position:relative;display:block;background:var(--card);border:2px solid var(--line);border-radius:10px;padding:8px;cursor:pointer;text-align:center;font-size:.8rem}
.tpick input{position:absolute;top:8px;left:8px;width:18px;height:18px;accent-color:#0ea5e9}
.tpick:has(input:checked){border-color:#0ea5e9;background:#0c2a3a}
.tpick img{width:64px;height:64px;object-fit:contain}.tpick .n{font-weight:700;color:var(--text)}.tpick .v{color:#fde68a;font-weight:700}.tpick .r{color:#fde68a}.tpick .tr{color:var(--muted);font-size:.72rem;margin-top:2px}
.tfilter{width:100%;padding:8px 10px;border-radius:8px;border:1px solid var(--line);background:#0e0e10;color:var(--text);margin-bottom:8px}
.tsend{margin-top:14px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}.tsend button{padding:12px 22px;border:0;border-radius:10px;background:#0ea5e9;color:#04121c;font-weight:900;font-size:1rem;cursor:pointer}.tsend button:disabled{opacity:.45;cursor:default}
.toffer{border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin-bottom:12px;background:var(--card)}
.toffer .th{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;font-weight:700}.toffer .st{font-size:.78rem;padding:2px 8px;border-radius:999px;background:#334155;color:#e2e8f0}
.toffer .st.pending{background:#0ea5e9;color:#04121c}.toffer .st.accepted{background:#22c55e;color:#04121c}.toffer .st.reversed{background:#f59e0b;color:#1c1204}
.tswap{display:grid;grid-template-columns:1fr auto 1fr;gap:10px;align-items:center;margin:10px 0}.tswap .arrow{font-size:1.4rem;color:var(--muted)}
.tchips{display:flex;flex-wrap:wrap;gap:6px}.tchip{display:flex;align-items:center;gap:6px;background:#0e0e10;border:1px solid var(--line);border-radius:8px;padding:4px 8px;font-size:.8rem}.tchip img{width:28px;height:28px;object-fit:contain}.tchip .v{color:#fde68a}.tchip.gone{opacity:.45;text-decoration:line-through}
.tbtns{display:flex;gap:8px;flex-wrap:wrap}.tbtns form{margin:0}.tbtns button{padding:8px 16px;border-radius:8px;border:0;font-weight:800;cursor:pointer}.tbtns .ok{background:#22c55e;color:#04121c}.tbtns .no{background:#7f1d1d;color:#fecaca}
.tstart{display:flex;gap:8px;max-width:420px}.tstart input{flex:1;padding:10px;border-radius:8px;border:1px solid var(--line);background:#0e0e10;color:var(--text)}.tstart button{padding:10px 16px;border:0;border-radius:8px;background:#0ea5e9;color:#04121c;font-weight:800}
</style>`;

function specLabel(sp) {
  const d = data.get(sp.deviation);
  const v = sp.variant ? d?.variants.find((x) => x.name === sp.variant) : null;
  return { name: d?.name || sp.deviation, img: (v && v.img) || d?.img || "", variant: sp.variant || "", kind: v?.kind || "", cat: d?.category || "combat",
    rating: `${sp.power}/${sp.mood}${sp.power === 5 && sp.mood === 5 ? " ⭐" : ""}`,
    traits: [[1, sp.t1, sp.t1_level], [2, sp.t2], [3, sp.t3]].map(([slot, key, lvl]) => (key ? traits.traitName(slot, key, lvl, sp.variant, d?.category) : null)).filter(Boolean).join(" · ") };
}
function pickList(specs, field) {
  const ordered = specs.slice().sort((a, b) => (data.get(a.deviation)?.name || "").localeCompare(data.get(b.deviation)?.name || "") || (b.power + b.mood) - (a.power + a.mood));
  return ordered.map((sp) => { const L = specLabel(sp); return `<label class="tpick" data-q="${esc((L.name + " " + L.variant).toLowerCase())}"><input type="checkbox" name="${field}" value="${sp.id}"><img loading="lazy" src="${esc(L.img)}" alt=""><div class="n">${esc(L.name)}</div>${L.variant ? `<div class="v">✨ ${esc(L.variant)}</div>` : ""}<div class="r">${esc(L.rating)} Skill/Activity</div>${L.traits ? `<div class="tr">${esc(L.traits)}</div>` : ""}</label>`; }).join("") || `<p class="hint">Nothing to trade yet.</p>`;
}
function chips(list) {
  return `<div class="tchips">${list.map(({ sp, snap }) => {
    const x = sp || snap;
    if (!x) return `<span class="tchip gone">no longer available</span>`;
    const L = specLabel(x);
    return `<span class="tchip${sp ? "" : " gone"}"${sp ? "" : ` title="Since scrapped or traded on"`}><img src="${esc(L.img)}" alt=""><span><b>${esc(L.name)}</b>${L.variant ? ` <span class="v">✨ ${esc(L.variant)}</span>` : ""} · ${esc(L.rating)}${L.traits ? `<br><span class="hint">${esc(L.traits)}</span>` : ""}</span></span>`;
  }).join("")}</div>`;
}
const tradeWhen = (ms) => new Date(ms).toLocaleString("en-US", { timeZone: "America/Chicago", year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " CT";
const TRADE_LABEL = { accepted: "Traded", declined: "Declined", cancelled: "Cancelled", failed: "Couldn't Happen", expired: "Expired", reversed: "Reversed" };
// one trade card. mode "mine" = from the viewer's side (buttons for open offers); "admin" = both names + Reverse
function tradeCard(t, mode) {
  const head = mode === "admin"
    ? `<span>#${t.id} · <a href="/u/${esc(t.from.login)}">${esc(t.from.display)}</a> ⇄ <a href="/u/${esc(t.to.login)}">${esc(t.to.display)}</a></span>`
    : `<span>#${t.id} · ${t.incoming ? "From" : "To"} <a href="/u/${esc((t.incoming ? t.from : t.to).login)}">${esc((t.incoming ? t.from : t.to).display)}</a></span>`;
  const label = t.state === "pending" ? (mode === "admin" ? "Open" : t.incoming ? "Waiting For You" : "Waiting For Them") : TRADE_LABEL[t.state] || t.state;
  const [lA, lB, A, B] = mode === "admin" ? [`${t.from.display} gave`, `${t.to.display} gave`, t.give, t.get]
    : t.incoming ? ["You give", "You get", t.get, t.give] : ["You give", "You get", t.give, t.get];
  const other = t.incoming ? t.from : t.to;
  let btns = "";
  if (mode === "admin" && t.state === "accepted") btns = `<div class="tbtns"><form method="post" action="/trade/${t.id}/reverse" onsubmit="var r=prompt('Reverse trade #${t.id}? Everything goes back to who had it before.\nReason (optional, shown to both players):','');if(r===null)return false;this.reason.value=r;return true"><input type="hidden" name="reason"><button class="no">↩️ Reverse Trade</button></form></div>`;
  else if (mode === "mine" && t.state === "pending") btns = t.incoming
    ? `<div class="tbtns"><form method="post" action="/trade/${t.id}/accept" onsubmit="return confirm('Accept this trade with ${esc(other.display).replace(/'/g, "")}?')"><button class="ok">✅ Accept</button></form><form method="post" action="/trade/${t.id}/decline"><button class="no">Decline</button></form></div>`
    : `<div class="tbtns"><form method="post" action="/trade/${t.id}/cancel"><button class="no">Cancel Offer</button></form></div>`;
  const notes = [`Sent ${tradeWhen(t.created_at)}`];
  if (t.state !== "pending" && t.updated_at !== t.created_at && t.state !== "reversed") notes.push(`${TRADE_LABEL[t.state] || t.state} ${tradeWhen(t.updated_at)}`);
  if (t.state === "failed" && t.note) notes.push(esc(tradeMod.ERR[t.note] || t.note));
  if (t.state === "reversed") notes.push(`Reversed by the game owner ${tradeWhen(t.reversed_at || t.updated_at)}${t.note ? ` — ${esc(t.note)}` : ""}`);
  return `<div class="toffer"><div class="th">${head}<span class="st ${t.state}">${esc(label)}</span></div>
<div class="tswap"><div><div class="hint">${esc(lA)}</div>${chips(A)}</div><div class="arrow">⇄</div><div><div class="hint">${esc(lB)}</div>${chips(B)}</div></div>
<div class="hint">${notes.join(" · ")}</div>${btns}</div>`;
}
const isOwner = (viewer) => !!viewer && cfg.OWNER_LOGINS.includes(String(viewer.login || "").toLowerCase());

function tradeHomePage(viewer, msg) {
  const me = db.q.getPlayer.get(viewer.uid);
  const list = me ? tradeMod.listFor(viewer.uid) : [];
  const open = list.filter((t) => t.state === "pending"), past = list.filter((t) => t.state !== "pending").slice(0, 15);
  return page("Trades", `${TRADE_CSS}<h1>🤝 Trades</h1>
${msg ? `<div class="snote ${msg.ok ? "ok" : "err"}">${esc(msg.text)}</div>` : ""}
<p>Trade deviations one-to-one with another Meta. Pick up to ${tradeMod.MAX_PER_SIDE} of yours and up to ${tradeMod.MAX_PER_SIDE} of theirs and send an offer; they accept or decline here. A traded deviation keeps its Skill/Activity Rating, traits and Variation or Skin. Offers expire after 3 days. If something went wrong with a trade, ask in the <a href="${esc(cfg.DISCORD_URL)}" target="_blank" rel="noopener">Discord</a> with the trade number (#) from your Trade Log.</p>
${me ? `<form class="tstart" method="get" action="/trade/new"><input name="with" placeholder="Twitch name of the player" required><button>Start a Trade</button></form>` : `<p class="snote err">You need to play first — type <kbd>!secure</kbd> in chat when a deviation shows up.</p>`}
<p class="tradebar"><a class="tbtn ghost" href="/trade/log">📜 Trade Log</a>${isOwner(viewer) ? ` <a class="tbtn ghost" href="/trade/admin">🛠️ All Trades (Owner)</a>` : ""}</p>
<h2>Open Offers</h2>${open.length ? open.map((t) => tradeCard(t, "mine")).join("") : "<p>No open offers.</p>"}
${past.length ? `<h2>Recent Trades</h2>${past.map((t) => tradeCard(t, "mine")).join("")}<p><a href="/trade/log">See every trade in your Trade Log →</a></p>` : ""}
<p><a href="/me">← My Securement Pods</a> · <a href="/logout">sign out</a></p>`);
}

function tradeLogPage(viewer) {
  const list = db.q.getPlayer.get(viewer.uid) ? tradeMod.logFor(viewer.uid) : [];
  const done = list.filter((t) => t.state === "accepted" || t.state === "reversed").length;
  return page("Trade Log", `${TRADE_CSS}<h1>📜 Trade Log</h1>
<p>Every trade you've sent or received, newest first — ${list.length} in total, ${done} completed. Each card shows the deviations exactly as they were traded (Skill/Activity Rating, traits, Variation or Skin); a faded one has since been scrapped or traded on. If something went wrong, give the trade number (#) in the <a href="${esc(cfg.DISCORD_URL)}" target="_blank" rel="noopener">Discord</a>.</p>
${list.length ? list.map((t) => tradeCard(t, "mine")).join("") : "<p>No trades yet.</p>"}
<p><a href="/trade">← Trades</a></p>`);
}

function tradeAdminPage(viewer, msg, q) {
  const list = tradeMod.listAll({ login: q || "" });
  return page("All Trades", `${TRADE_CSS}<h1>🛠️ All Trades</h1>
${msg ? `<div class="snote ${msg.ok ? "ok" : "err"}">${esc(msg.text)}</div>` : ""}
<p>Owner only (${esc(viewer.display || viewer.login)}). Every trade on the site, newest first. <b>Reverse Trade</b> puts every deviation back with who had it before — it only works while all of them are still with the player who received them (not scrapped or traded on). Both players see it as Reversed in their Trade Log, with your reason.</p>
<form class="tstart" method="get" action="/trade/admin"><input name="player" placeholder="Filter by Twitch name" value="${esc(q || "")}"><button>Filter</button></form>
${q ? `<p><a href="/trade/admin">Show all players</a></p>` : ""}
${list.length ? list.map((t) => tradeCard(t, "admin")).join("") : "<p>No trades found.</p>"}
<p><a href="/trade">← Trades</a></p>`);
}

function tradeNewPage(viewer, other, msg) {
  const tradable = (sp) => !require("../shared/packs").isPackId(sp.deviation); // creature packs: no trading yet
  const mine = db.q.userSpecimens.all(viewer.uid).filter(tradable), theirs = db.q.userSpecimens.all(other.user_id).filter(tradable);
  const N = tradeMod.MAX_PER_SIDE;
  return page(`Trade with ${other.display}`, `${TRADE_CSS}<h1>🤝 Trade with ${esc(other.display)}</h1>
${msg ? `<div class="snote err">${esc(msg.text)}</div>` : ""}
<p>Tick up to ${N} of yours to give and up to ${N} of theirs you want, then send the offer. ${esc(other.display)} sees it on their Trades page and can accept or decline. Nothing moves until they accept.</p>
<form method="post" action="/trade" id="tf"><input type="hidden" name="with" value="${esc(other.login)}">
<div class="tcols">
<div class="tcol"><h3>You give <span id="cg">0</span>/${N}</h3><input class="tfilter" placeholder="Filter your deviations…" data-for="lg"><div class="tlist" id="lg">${pickList(mine, "give")}</div></div>
<div class="tcol"><h3>You get from ${esc(other.display)} <span id="cw">0</span>/${N}</h3><input class="tfilter" placeholder="Filter their deviations…" data-for="lw"><div class="tlist" id="lw">${pickList(theirs, "get")}</div></div>
</div>
<div class="tsend"><button id="tsb" disabled>Send trade offer</button><span class="hint" id="th">Pick at least one on each side.</span></div>
</form>
<p><a href="/trade">← Trades</a> · <a href="/u/${esc(other.login)}">${esc(other.display)}'s Securement Pods</a></p>
<script>(function(){var N=${N},f=document.getElementById("tf"),b=document.getElementById("tsb");
function n(name){return f.querySelectorAll('input[name="'+name+'"]:checked').length}
function upd(e){var g=n("give"),w=n("get");if(e&&e.target.checked&&n(e.target.name)>N){e.target.checked=false;return upd()}
document.getElementById("cg").textContent=n("give");document.getElementById("cw").textContent=n("get");b.disabled=!(n("give")&&n("get"));}
f.addEventListener("change",upd);
document.querySelectorAll(".tfilter").forEach(function(i){i.addEventListener("input",function(){var q=i.value.toLowerCase();document.querySelectorAll("#"+i.dataset.for+" .tpick").forEach(function(c){c.style.display=c.dataset.q.indexOf(q)>=0?"":"none"})})});
f.addEventListener("submit",function(e){if(!confirm("Send this trade offer?"))e.preventDefault()});})();</script>`);
}

const STARTED_AT = Date.now();
function createApp(pool) {
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  // Old links on the Railway address (e.g. in past chat messages) forward to the real site.
  // The panel API (/ext), Twitch login (/auth) and /health keep answering on both addresses.
  app.use((req, res, next) => {
    const host = String(req.headers.host || "");
    if (host.endsWith(".up.railway.app") && !cfg.BASE_URL.includes(host) && req.method === "GET" && !/^\/(ext|panel|auth|health|setup|admin)\b/.test(req.path)) {
      return res.redirect(301, cfg.BASE_URL + req.originalUrl);
    }
    next();
  });
  // Two addresses, one main (B 2026-12-30: moved to deviationhunt.com). Every page on the other address forwards to the same page on
  // BASE_URL; not cached by browsers, so moving back stays possible. What programs load is answered on BOTH, never forwarded: the
  // Twitch panel (/ext, /panel), streamers' OBS links (/obs-…), the 24/7 stream (/live), Stripe's webhook, reports, /health, /auth/callback.
  // The Link header tells Google which copy is the main one.
  const mainHost = new URL(cfg.BASE_URL).host;
  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    if (/^\/(ext|panel|obs-source|obs-shop|obs-preview|live|stripe|report|health|api|auth\/callback|hub\/unread)(\/|$)/i.test(req.path)) return next();
    const host = String(req.headers.host || "").toLowerCase();
    const mainUrl = cfg.BASE_URL + "/" + req.originalUrl.replace(/^\/+/, "").replace(/[<>"\s]/g, encodeURIComponent);
    if (host !== mainHost && SITE_HOSTS.includes(host)) return res.set("Cache-Control", "no-store").redirect(301, mainUrl);
    if (!/^\/(auth|setup|admin)\b/.test(req.path)) res.set("Link", `<${mainUrl}>; rel="canonical"`);
    next();
  });
  require("./extension").mount(app);
  // Twitch panel files, served from here so the extension works in Local Test
  // (Asset Hosting → Testing Base URI = <BASE_URL>/panel/)
  app.use(require("./hubnews").navAlert(viewerOf)); // unread Hub news: "Streamer Hub" in the menu turns red on every page
  app.use("/panel", express.static(require("path").join(__dirname, "..", "ext"), { maxAge: 0, index: "panel.html" }));
  require("./overlay").mount(app, pool);
  require("./live").mount(app, pool);
  // homepage video (B 2026-11-12): docs/site/home.json {youtube, title}, read from GitHub raw (2-min cache) — change it with a docs-only push
  let homeCache = { at: 0, data: { youtube: "PrWgcnq3AEM", title: "" } };
  async function homeData() {
    if (Date.now() - homeCache.at < 120000) return homeCache.data;
    try {
      const r = await fetch("https://raw.githubusercontent.com/imb0n3s/ohdeviationhunt/main/docs/site/home.json", { signal: AbortSignal.timeout(3000) });
      homeCache = { at: Date.now(), data: r.ok ? await r.json() : homeCache.data };
    } catch { homeCache.at = Date.now(); }
    return homeCache.data;
  }
  app.get("/", async (req, res) => { await refreshAvatars(); const [home, mod] = await Promise.all([homeData(), modUnderAdd(viewerOf(req))]); res.set("Cache-Control", "no-store").send(landing(pool, home, mod)); });
  app.get("/channels", async (req, res) => { await refreshAvatars(); res.send(channelsPage(pool)); });
  app.get("/dex", (req, res) => res.send(dexPage()));
  app.get("/commands", (req, res) => res.send(commandsPage()));
  // search engines (B 2026-10-10: the site didn't show up on Google)
  app.get("/robots.txt", (req, res) => res.type("text/plain").send(`User-agent: *\nAllow: /\nDisallow: /auth/\nDisallow: /admin\nDisallow: /ext/\nDisallow: /obs-source/\nSitemap: ${cfg.BASE_URL}/sitemap.xml\n`));
  app.get("/sitemap.xml", (req, res) => {
    const pages = ["/", "/streamers", "/commands", "/dex", "/channels", "/top", "/shop", ...db.raw.prepare(`SELECT login FROM players p WHERE EXISTS (SELECT 1 FROM catches c WHERE c.user_id=p.user_id) ORDER BY login LIMIT 2000`).all().map((r) => `/u/${encodeURIComponent(r.login)}`)];
    res.type("application/xml").send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${pages.map((p) => `<url><loc>${esc(cfg.BASE_URL + p)}</loc></url>`).join("")}</urlset>`);
  });
  app.get("/streamers", async (req, res) => { const v = viewerOf(req); res.set("Cache-Control", "no-store").send(streamersPage(v, await modUnderAdd(v))); });
  app.get("/top", (req, res) => res.send(topPage()));
  app.get("/u", (req, res) => res.redirect(`/u/${encodeURIComponent(String(req.query.login || "").trim().replace(/^@/, "").toLowerCase())}`));
  ticker.mount(app);
  app.get("/shop", (req, res) => {
    const code = String(req.query.shop || "");
    let msg = null;
    if (code.startsWith("ok:")) { const [, id, n] = code.split(":"); const it = shop.find(id); if (it) msg = { ok: true, text: `Bought ${it.kind === "grenades" ? `${Number(n) * 5} Lv.${it.level} Binding Grenades` : it.kind === "gloves" ? it.name : it.kind === "soup" ? `Capture Soup — +${it.bonus * 100}% catch chance for the next hour` : `${n} ${it.name}${Number(n) > 1 ? "s" : ""}`}!` }; }
    else if (code.startsWith("artisan_ok:")) msg = { ok: true, text: `Artisan's Touch used — your ${code.slice(11)} are repaired to full catches!` };
    else if (code.startsWith("artisan_sc:")) msg = { ok: true, text: `Artisan's Touch used — nothing to repair, so you got ${fmt(Number(code.slice(11)) || 0)} Starchrom.` };
    else if (code === "stripe_paid" || code === "stripe_cancel") msg = { ok: code === "stripe_paid", text: SHOP_MSG[code] };
    else if (SHOP_MSG[code]) msg = { ok: false, text: SHOP_MSG[code] };
    const viewer = viewerOf(req);
    res.set("Cache-Control", "no-store").send(shopPage(viewer, viewer && db.q.getPlayer.get(viewer.uid), msg));
  });
  app.get("/u/:login", (req, res) => {
    const p = db.q.getPlayerByLogin.get(String(req.params.login).toLowerCase());
    if (!p) return res.status(404).send(simple("Not found", "No Securement Pods yet", `${esc(req.params.login)} hasn't secured anything yet. Catch one with <kbd>!secure</kbd> in any channel running ${esc(cfg.BOT_NAME)}.`));
    if (req.query.shop) return res.redirect(303, `/shop?shop=${encodeURIComponent(String(req.query.shop))}`); // old address of the Shop (e.g. a card payment started before the move)
    let msg = null;
    const sc = String(req.query.scrap || "");
    if (sc) {
      const [what, dev] = sc.split(":");
      if (what.startsWith("ok|")) { const [, g, u] = what.split("|"); msg = { ok: true, scrap: true, dev, text: `Scrapped — +${fmt(Number(g) || 0)} Starchrom${Number(u) ? ` and +${u} Securement Unit` : ""}.` }; }
      else msg = { ok: false, scrap: true, text: { signin: SHOP_MSG.signin, last_one: "You can't scrap your last one.", not_found: "That one was already scrapped." }[what] || "Couldn't scrap that one." };
    }
    res.set("Cache-Control", "no-store");
    res.send(collectionPage(p, viewerOf(req), msg));
  });

  // buy from your own collection page (signed-in owner only; same-site form posts only)
  app.post("/u/:login/buy", express.urlencoded({ extended: false, limit: "2kb" }), (req, res) => {
    const login = String(req.params.login).toLowerCase();
    const back = (code) => res.set("Cache-Control", "no-store").redirect(303, `/shop?shop=${encodeURIComponent(code)}&t=${Date.now().toString(36)}`);
    const origin = req.get("origin") || req.get("referer") || "";
    if (origin && !origin.startsWith(cfg.BASE_URL)) return res.status(403).send("forbidden");
    const viewer = viewerOf(req);
    const row = db.q.getPlayerByLogin.get(login);
    if (!row) return res.status(404).send("not found");
    if (!viewer || viewer.uid !== row.user_id) return back("signin");
    let r;
    db.tx(() => {
      const p = game.loadPlayer(row.user_id, row.login, row.display);
      r = shop.purchase(p, req.body.item, req.body.qty || 1);
      if (r.ok) game.savePlayer(p);
    })();
    if (!r.ok) return back(r.error);
    console.log(`[web] ${row.login} bought ${r.qty}x ${r.item.id} for ${r.cost}`);
    try { game.announcePurchase(row.user_id, r.item, r.qty); } catch (e) { console.warn("[web] announce failed:", e.message); }
    back(`ok:${r.item.id}:${r.qty}`);
  });

  // Stripe (website only, B 2026-11-25): Artisan's Touch ×3 checkout, using one, and Stripe's webhook
  app.post("/u/:login/artisan/:action(checkout|use)", express.urlencoded({ extended: false, limit: "1kb" }), async (req, res) => {
    const login = String(req.params.login).toLowerCase();
    const back = (code) => res.set("Cache-Control", "no-store").redirect(303, `/shop?shop=${encodeURIComponent(code)}&t=${Date.now().toString(36)}`);
    const origin = req.get("origin") || req.get("referer") || "";
    if (origin && !origin.startsWith(cfg.BASE_URL)) return res.status(403).send("forbidden");
    const viewer = viewerOf(req), row = db.q.getPlayerByLogin.get(login);
    if (!row) return res.status(404).send("not found");
    if (!viewer || viewer.uid !== row.user_id) return back("signin");
    const stripe = require("./stripe");
    if (!stripe.enabled()) return back("unknown_item");
    if (req.params.action === "use") {
      const r = stripe.useArtisan(row);
      if (!r.ok) return back(r.error);
      console.log(`[stripe] ${row.login} used Artisan's Touch: ${r.repaired || r.starchrom + " Starchrom"}`);
      return back(r.repaired ? `artisan_ok:${r.repaired}` : `artisan_sc:${r.starchrom}`);
    }
    try { res.redirect(303, await stripe.checkoutUrl([{ id: "artisan3", qty: 1 }], row, cfg.BASE_URL)); }
    catch (e) { console.warn(`[stripe] checkout failed for ${row.login}: ${e.message}`); back("stripe_err"); }
  });
  // everything in the Store cart in one payment (B 2026-12-30)
  app.post("/shop/checkout", express.urlencoded({ extended: false, limit: "4kb" }), async (req, res) => {
    const back = (code) => res.set("Cache-Control", "no-store").redirect(303, `/shop?shop=${code}&t=${Date.now().toString(36)}`);
    const origin = req.get("origin") || req.get("referer") || "";
    if (origin && !origin.startsWith(cfg.BASE_URL)) return res.status(403).send("forbidden");
    const viewer = viewerOf(req), row = viewer && db.q.getPlayer.get(viewer.uid), stripe = require("./stripe");
    if (!row) return back("signin");
    if (!stripe.enabled()) return back("unknown_item");
    const cart = stripe.readCart(req.body.cart);
    if (!cart || stripe.cartCents(cart) < stripe.MIN_CENTS) return back("stripe_cart");
    try { res.redirect(303, await stripe.checkoutUrl(cart, row, cfg.BASE_URL)); }
    catch (e) { console.warn(`[stripe] checkout failed for ${row.login}: ${e.message}`); back("stripe_err"); }
  });
  app.post("/stripe/webhook", express.raw({ type: "*/*", limit: "256kb" }), (req, res) => {
    const stripe = require("./stripe");
    const ev = stripe.verify(req.body.toString("utf8"), req.get("stripe-signature"));
    if (!ev) return res.status(400).send("bad signature");
    try { const r = stripe.handle(ev); console.log(`[stripe] ${ev.type} ${ev.data?.object?.id}:`, JSON.stringify(r)); }
    catch (e) { console.error("[stripe] webhook failed:", e.message); return res.status(500).send("retry"); }
    res.json({ received: true });
  });

  // scrap one of your own specimens from your collection page (signed-in owner only; same-site posts only)
  app.post("/u/:login/scrap", express.urlencoded({ extended: false, limit: "1kb" }), (req, res) => {
    const login = String(req.params.login).toLowerCase();
    const origin = req.get("origin") || req.get("referer") || "";
    if (origin && !origin.startsWith(cfg.BASE_URL)) return res.status(403).send("forbidden");
    const viewer = viewerOf(req);
    const row = db.q.getPlayerByLogin.get(login);
    if (!row) return res.status(404).send("not found");
    // a fresh URL every time (&t=), so no browser ever shows an older copy of the page after a scrap (B 2026-10-09: OldManSauce had to refresh)
    const back = (code, dev) => res.set("Cache-Control", "no-store").redirect(303, `/u/${encodeURIComponent(login)}?scrap=${encodeURIComponent(code)}${dev ? `:${encodeURIComponent(dev)}` : ""}&t=${Date.now().toString(36)}${dev ? `#d-${encodeURIComponent(dev)}` : ""}`);
    if (!viewer || viewer.uid !== row.user_id) return back("signin");
    const r = game.destroySpecimen(row.user_id, req.body.id);
    if (!r.ok) return back(r.error);
    console.log(`[web] ${row.login} scrapped a ${r.deviation} for ${r.gained} + ${r.units} unit(s)`);
    back(`ok|${r.gained}|${r.units}`, r.deviation);
  });


  // ---- trading ----
  const sameSite = (req) => { const o = req.get("origin") || req.get("referer") || ""; return !o || o.startsWith(cfg.BASE_URL); };
  const tradeMsg = (code) => (code === "sent" ? { ok: true, text: "Trade offer sent!" } : code === "accepted" ? { ok: true, text: "Trade done! Check your Securement Pods." } : code === "declined" ? { ok: true, text: "Trade declined." } : code === "cancelled" ? { ok: true, text: "Offer cancelled." } : code === "reversed" ? { ok: true, text: "Trade reversed — everything is back with who had it before." } : code ? { ok: false, text: tradeMod.ERR[code] || "Something went wrong." } : null);
  // Fusion placeholder (B 2026-11-08): coming soon, big picture of the fusion machine (ext/fusion.png)
  // Fusion page (B 2026-11-08). Its text and the "Can't be fused" list live in docs/site/fusion.json and are read
  // from GitHub at request time (cached 2 min), so editing them is a docs-only push: NO deploy, the bot never restarts
  // (B: "This has nothing to do with the bot so this shouldn't effect the bot at all").
  const FUSION_FALLBACK = { title: "Deviation Fusion", badge: "Coming soon", blurb: "Fuse your deviations into something new. Stay tuned!", excluded: [{ name: "Variations", note: "any ✨ Variation of a deviation" }, { name: "Chaos", note: "Chaos deviations" }] };
  let fusionCache = { at: 0, data: FUSION_FALLBACK };
  async function fusionData() {
    if (Date.now() - fusionCache.at < 120000) return fusionCache.data;
    try {
      const r = await fetch("https://raw.githubusercontent.com/imb0n3s/ohdeviationhunt/main/docs/site/fusion.json", { signal: AbortSignal.timeout(4000) });
      if (r.ok) fusionCache = { at: Date.now(), data: { ...FUSION_FALLBACK, ...(await r.json()) } };
      else fusionCache.at = Date.now();
    } catch { fusionCache.at = Date.now(); }
    return fusionCache.data;
  }
  require("./referralweb")(app, { page, esc, fmt, viewerOf, isOwner, cfg, pool, express, getCookie });
  require("./fusionweb")(app, { page, esc, fmt, viewerOf, isOwner, cfg, fusionData, express });
  app.get("/trade", (req, res) => {
    const v = viewerOf(req);
    if (!v) return res.redirect("/login?next=/trade");
    res.set("Cache-Control", "no-store").send(tradeHomePage(v, tradeMsg(req.query.m)));
  });
  app.get("/trade/new", (req, res) => {
    const v = viewerOf(req);
    const withLogin = String(req.query.with || "").toLowerCase().replace(/^@/, "").trim();
    if (!v) return res.redirect(`/login?next=${encodeURIComponent("/trade")}`);
    if (!db.q.getPlayer.get(v.uid)) return res.redirect("/trade?m=not_player");
    const other = db.q.getPlayerByLogin.get(withLogin);
    if (!other) return res.redirect("/trade?m=no_such_player");
    if (other.user_id === v.uid) return res.redirect("/trade?m=self");
    res.set("Cache-Control", "no-store").send(tradeNewPage(v, other, null));
  });
  app.post("/trade", express.urlencoded({ extended: false, limit: "4kb" }), (req, res) => {
    if (!sameSite(req)) return res.status(403).send("forbidden");
    const v = viewerOf(req);
    if (!v) return res.redirect(303, "/login?next=/trade");
    const r = tradeMod.create(v.uid, req.body.with, req.body.give, req.body.get);
    if (!r.ok) return res.redirect(303, `/trade?m=${r.error}`);
    console.log(`[trade] #${r.id} ${v.login} -> ${r.to.login}`);
    res.redirect(303, "/trade?m=sent");
  });
  app.post("/trade/:id/:action(accept|decline|cancel)", (req, res) => {
    if (!sameSite(req)) return res.status(403).send("forbidden");
    const v = viewerOf(req);
    if (!v) return res.redirect(303, "/login?next=/trade");
    const fn = { accept: tradeMod.accept, decline: tradeMod.decline, cancel: tradeMod.cancel }[req.params.action];
    const r = fn(v.uid, req.params.id);
    if (r.ok && req.params.action === "accept") console.log(`[trade] #${req.params.id} accepted by ${v.login}`);
    res.redirect(303, `/trade?m=${r.ok ? { accept: "accepted", decline: "declined", cancel: "cancelled" }[req.params.action] : r.error}`);
  });

  app.get("/trade/log", (req, res) => {
    const v = viewerOf(req);
    if (!v) return res.redirect("/login?next=/trade/log");
    res.set("Cache-Control", "no-store").send(tradeLogPage(v));
  });
  app.get("/trade/admin", (req, res) => {
    const v = viewerOf(req);
    if (!v) return res.redirect("/login?next=/trade/admin");
    if (!isOwner(v)) return res.status(403).send(page("Not allowed", `<h1>Not allowed</h1><p>${esc(tradeMod.ERR.not_owner)}</p><p><a href="/trade">← Trades</a></p>`));
    let msg = tradeMsg(req.query.m);
    if (req.query.m === "cant_reverse" && req.query.missing) msg = { ok: false, text: `${tradeMod.ERR.cant_reverse} (specimen ${String(req.query.missing).replace(/[^0-9,]/g, "").split(",").join(", ")})` };
    res.set("Cache-Control", "no-store").send(tradeAdminPage(v, msg, String(req.query.player || "").trim()));
  });
  app.post("/trade/:id/reverse", express.urlencoded({ extended: false, limit: "2kb" }), (req, res) => {
    if (!sameSite(req)) return res.status(403).send("forbidden");
    const v = viewerOf(req);
    if (!v) return res.redirect(303, "/login?next=/trade/admin");
    if (!isOwner(v)) return res.status(403).send("forbidden");
    const r = tradeMod.reverse(v.login, req.params.id, req.body.reason);
    if (r.ok) console.log(`[trade] #${req.params.id} REVERSED by ${v.login}${req.body.reason ? ` (${String(req.body.reason).slice(0, 200)})` : ""}`);
    res.redirect(303, `/trade/admin?m=${r.ok ? "reversed" : r.error}${r.missing ? `&missing=${r.missing.join(",")}` : ""}`);
  });

  // Owner list of channels that took the game off (B 2026-10-14). Removal time/how recorded since 2026-10-14.
  app.get("/admin/channels", (req, res) => {
    const v = viewerOf(req);
    if (!v) return res.redirect("/login?next=/admin/channels");
    if (!isOwner(v)) return res.status(403).send(page("Not allowed", "<h1>Not allowed</h1>"));
    const d = (t) => t ? new Date(t).toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";
    const rows = db.listRemovedChannels().map((c) => `<tr><td><a href="https://twitch.tv/${esc(c.login)}" target="_blank" rel="noopener">${esc(c.display_name)}</a></td><td>${c.removed_at ? d(c.removed_at) : '<span class="muted">before Oct 14, 2026</span>'}</td><td>${esc(c.removed_how || "")}</td><td>${d(c.joined_at)}</td><td>${fmt(c.spawns)}</td><td>${fmt(c.catches)}</td></tr>`).join("");
    res.set("Cache-Control", "no-store").send(page("Removed channels", `<h1>Channels that removed the game</h1><p class="muted">${db.listRemovedChannels().length} channel(s). How/when it was removed is recorded from Oct 14, 2026 on.</p>${(() => { try { const a = JSON.parse(db.getSetting("audit:last") || "null"); return a ? `<p class="muted">Last nightly check (00:00 Central): ${d(a.at)} — ${a.ok}/${a.checked} channels still have the bot${(a.renamed || []).length ? `; renamed ${esc(a.renamed.join(", "))}` : ""}${a.resubscribed.length ? `; reconnected ${esc(a.resubscribed.join(", "))}` : ""}${a.removed.length ? `; removed ${esc(a.removed.join(", "))}` : ""}${a.refusedButKept ? `; ${a.refusedButKept} refused at once — kept (likely our token problem)` : ""}.</p>` : `<p class="muted">The nightly check runs at 00:00 Central.</p>`; } catch { return ""; } })()}<div class="card"><table><tr><th>Channel</th><th>Removed</th><th>How</th><th>Added</th><th>Spawns</th><th>Caught</th></tr>${rows || '<tr><td colspan="6">None</td></tr>'}</table></div>`));
  });

  // Owner switch for Bits (B 2026-10-14): flips Bits on/off live, no restart. On = packs + Artisan's Touch for everyone
  // and the higher glove prices; off = only owners see them (for testing). Env BITS_ENABLED=1 forces it on.
  // Owner-only, private (B 2026-11-10): who's playing and who dropped off. Not linked anywhere, noindex.
  app.get("/admin/activity", (req, res) => {
    const v = viewerOf(req);
    if (!v) return res.redirect("/login?next=/admin/activity");
    if (!isOwner(v)) return res.status(403).send(page("Not allowed", "<h1>Not allowed</h1>"));
    const R = db.raw, now = Date.now(), DAY = 864e5, DROP = 14 * DAY, QUIET = 7 * DAY;
    const lastByChan = new Map(R.prepare(`SELECT channel, MAX(t) t, SUM(n) n FROM (SELECT channel, MAX(caught_at) t, COUNT(*) n FROM specimens GROUP BY channel UNION ALL SELECT channel, MAX(caught_at) t, COUNT(*) n FROM scrapped GROUP BY channel) WHERE channel IS NOT NULL GROUP BY channel`).all().map((r) => [r.channel, r]));
    const bot = db.getBotAccount()?.user_id;
    const chans = R.prepare(`SELECT * FROM channels WHERE broadcaster_id != ?`).all(bot || "").map((c) => ({ ...c, last: lastByChan.get(c.broadcaster_id)?.t || 0, n: lastByChan.get(c.broadcaster_id)?.n || 0 }));
    const lastCatch = new Map(R.prepare(`SELECT user_id, MAX(t) t, SUM(n) n FROM (SELECT user_id, MAX(caught_at) t, COUNT(*) n FROM specimens GROUP BY user_id UNION ALL SELECT user_id, MAX(caught_at) t, COUNT(*) n FROM scrapped GROUP BY user_id) GROUP BY user_id`).all().map((r) => [r.user_id, r]));
    const players = R.prepare(`SELECT user_id, login, display, created_at, last_active_at FROM players`).all().map((p) => ({ ...p, last: Math.max(p.last_active_at || 0, lastCatch.get(p.user_id)?.t || 0), n: lastCatch.get(p.user_id)?.n || 0 }));
    const d = (t) => (t ? new Date(t).toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric" }) : "never");
    const ago = (t) => (t ? `${Math.floor((now - t) / DAY)}d ago` : "—");
    const table = (rows, cols) => rows.length ? `<table><tr>${cols.map((c) => `<th style="text-align:left">${c[0]}</th>`).join("")}</tr>${rows.map((r) => `<tr>${cols.map((c) => `<td>${c[1](r)}</td>`).join("")}</tr>`).join("")}</table>` : "<p class=\"muted\">None.</p>";
    const chCols = [["Channel", (c) => `<a href="https://twitch.tv/${esc(c.login)}">${esc(c.display_name)}</a>`], ["Added", (c) => d(c.joined_at)], ["Last catch there", (c) => `${d(c.last)} (${ago(c.last)})`], ["Catches", (c) => c.n], ["Status", (c) => c.enabled ? "running" : `removed ${d(c.removed_at)}${c.removed_how ? ` (${esc(c.removed_how)})` : ""}`]];
    const plCols = [["Player", (p) => `<a href="/u/${esc(p.login)}">${esc(p.display)}</a>`], ["Started", (p) => d(p.created_at)], ["Last played", (p) => `${d(p.last)} (${ago(p.last)})`], ["Caught", (p) => p.n]];
    const byLast = (a, b) => b.last - a.last;
    const chActive = chans.filter((c) => c.enabled && now - c.last < QUIET).sort(byLast);
    const chQuiet = chans.filter((c) => c.enabled && now - c.last >= QUIET && now - c.last < DROP).sort(byLast);
    const chDropped = chans.filter((c) => !c.enabled || now - c.last >= DROP).sort(byLast);
    const plActive = players.filter((p) => now - p.last < QUIET).sort(byLast);
    const plQuiet = players.filter((p) => now - p.last >= QUIET && now - p.last < DROP).sort(byLast);
    const plDropped = players.filter((p) => now - p.last >= DROP && p.n > 0).sort(byLast);
    res.set("Cache-Control", "no-store").set("X-Robots-Tag", "noindex").send(page("Activity", `<h1>Who's playing (private)</h1><p class="muted">Owner only. Active = played in the last 7 days · Quiet = 7–14 days · Dropped = 14+ days (or the game was removed).</p>
<div class="card"><h2>Streamers (${chans.length})</h2><h3>Active (${chActive.length})</h3>${table(chActive, chCols)}<h3>Quiet (${chQuiet.length})</h3>${table(chQuiet, chCols)}<h3>Dropped (${chDropped.length})</h3>${table(chDropped, chCols)}</div>
<div class="card"><h2>Players (${players.length})</h2><h3>Active (${plActive.length})</h3>${table(plActive, plCols)}<h3>Quiet (${plQuiet.length})</h3>${table(plQuiet, plCols)}<h3>Dropped (${plDropped.length})</h3>${table(plDropped, plCols)}</div>`));
  });
  // Bits used (B 2026-11-18): every credited Bits receipt (bits_tx). Owner accounts' rows are marked as tests.
  function bitsReport() {
    const R = db.raw, ownerIds = new Set(R.prepare(`SELECT user_id FROM players WHERE lower(login) IN (${cfg.OWNER_LOGINS.map(() => "?").join(",") || "''"})`).all(...cfg.OWNER_LOGINS).map((r) => r.user_id));
    const rows = R.prepare(`SELECT t.*, p.display, p.login, c.display_name AS chan FROM bits_tx t LEFT JOIN players p ON p.user_id=t.user_id LEFT JOIN channels c ON c.broadcaster_id=t.channel ORDER BY t.at DESC`).all();
    const since = +(db.getSetting("bits:enabledAt") || 0);
    const real = rows.filter((r) => !ownerIds.has(r.user_id)), after = since ? real.filter((r) => r.at >= since) : real;
    const sum = (a) => a.reduce((n, r) => n + r.bits, 0), buyers = (a) => new Set(a.map((r) => r.user_id)).size;
    const bySku = {}; for (const r of real) { const k = bySku[r.sku] || (bySku[r.sku] = { n: 0, bits: 0 }); k.n++; k.bits += r.bits; }
    const when = (t) => new Date(t).toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    return `<div class="card"><h2>Bits used</h2>
<p><b>${fmt(sum(real))} Bits</b> from ${fmt(real.length)} unlock${real.length === 1 ? "" : "s"} by ${fmt(buyers(real))} viewer${buyers(real) === 1 ? "" : "s"} (owner test unlocks not counted: ${fmt(rows.length - real.length)}, ${fmt(sum(rows) - sum(real))} Bits).</p>
${since ? `<p>Since Bits were switched ON (${when(since)} CT): <b>${fmt(sum(after))} Bits</b> · ${fmt(after.length)} unlocks.</p>` : ""}
${Object.keys(bySku).length ? `<p>${Object.entries(bySku).sort((a, b) => b[1].bits - a[1].bits).map(([k, v]) => `${esc(k)}: ${fmt(v.n)}× = ${fmt(v.bits)} Bits`).join(" · ")}</p>` : ""}
<table><tr><th>When (CT)</th><th>Who</th><th>Item</th><th>Bits</th><th>Channel</th></tr>${rows.slice(0, 100).map((r) => `<tr><td>${when(r.at)}</td><td>${esc(r.display || r.login || r.user_id)}${ownerIds.has(r.user_id) ? " <span class=\"muted\">(test)</span>" : ""}</td><td>${esc(r.sku)}</td><td>${fmt(r.bits)}</td><td>${esc(r.chan || "")}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">No Bits used yet.</td></tr>`}</table></div>`;
  }
  app.get("/admin/bits", (req, res) => {
    const v = viewerOf(req);
    if (!v) return res.redirect("/login?next=/admin/bits");
    if (!isOwner(v)) return res.status(403).send(page("Not allowed", "<h1>Not allowed</h1>"));
    const b = require("../shared/bits"), on = b.live();
    const gl = GLOVES.map((g) => `${esc(g.name)} ${fmt(g.price)} (${g.catches} catches)`).join(" · ");
    res.set("Cache-Control", "no-store").send(page("Bits switch", `<h1>Bits switch</h1><div class="card"><p>Bits are <b>${on ? "ON for everyone" : "OFF (only owners can test them)"}</b>.</p><p>Glove prices now: ${gl}</p>
<form method="post" action="/admin/bits"><input type="hidden" name="on" value="${on ? "0" : "1"}"><button class="tbtn" type="submit">${on ? "Switch Bits OFF" : "Switch Bits ON (raises glove prices)"}</button></form>${on ? "" : `<hr><p>Review mode is <b>${b.review() ? "ON" : "OFF"}</b>: while ON, anyone using the 0.0.2 panel (Twitch reviewers + accounts on its tester list) sees the Bits Shop and gets what they buy (test Bits are free). Glove prices don't change. Keep 0.0.2's tester list to just you while it's on.</p><form method="post" action="/admin/bits"><input type="hidden" name="review" value="${b.review() ? "0" : "1"}"><button class="tbtn ghost" type="submit">${b.review() ? "Turn review mode OFF" : "Turn review mode ON"}</button></form>`}${cfg.BITS_ENABLED ? "<p class=\"muted\">Railway env BITS_ENABLED=1 keeps it on regardless.</p>" : ""}</div>${bitsReport()}`));
  });
  app.post("/admin/bits", express.urlencoded({ extended: false, limit: "1kb" }), (req, res) => {
    if (!sameSite(req)) return res.status(403).send("forbidden");
    const v = viewerOf(req);
    if (!v || !isOwner(v)) return res.status(403).send("forbidden");
    if (req.body.review != null) { require("../shared/bits").setReview(req.body.review === "1"); return res.redirect(303, "/admin/bits"); }
    require("../shared/bits").setLive(req.body.on === "1"); // the bot picks it up within a few seconds (bot.js)
    console.log(`[bits] switch set by ${v.login}`);
    require("./wikisync").scheduleWikiSync(1000); // the guide's glove prices change with it
    res.redirect(303, "/admin/bits");
  });

  // Owner: make every channel's NEXT spawn one deviation / variation / skin (B 2026-10-24)
  // Owner: release a deviation right now in any live channel, as the game itself (B 2026-11-10 "do it as the game")
  const looseText = (bid) => { const a = pool.spawns.active.get(bid); return a ? `${a.dev?.name || "?"}${a.variant ? ` — ${a.variant.name} (${a.variant.kind})` : ""}${a.endsAt ? ` · ${Math.max(0, Math.ceil((a.endsAt - Date.now()) / 1000))}s left` : ""}` : "—"; };
  app.get("/admin/spawn/status", (req, res) => {
    const v = viewerOf(req);
    if (!v || !isOwner(v)) return res.status(403).json({});
    const live = db.listEnabledChannels().filter((c) => pool.spawns.live.has(c.broadcaster_id));
    res.set("Cache-Control", "no-store").json({ live: live.map((c) => c.broadcaster_id), status: Object.fromEntries(live.map((c) => [c.broadcaster_id, looseText(c.broadcaster_id)])) });
  });
  // Legendary Takeover (B 2026-12-19): only Legendaries in one channel for 3 hours
  app.post("/admin/takeover", express.urlencoded({ extended: false, limit: "2kb" }), (req, res) => {
    const v = viewerOf(req);
    if (!isOwner(v)) return res.status(403).send(page("Not allowed", "<h1>Not allowed</h1>"));
    const ch = db.listEnabledChannels().find((c) => c.login.toLowerCase() === String(req.body.login || "").toLowerCase());
    if (!ch) return res.redirect("/admin/spawn?done=" + encodeURIComponent("Channel not found"));
    const hours = Math.floor(Number(req.body.hours));
    if (hours === 0) { db.setSetting(`takeover:${ch.broadcaster_id}`, "0"); return res.redirect("/admin/spawn?done=" + encodeURIComponent(`${ch.display_name}: Legendary Takeover stopped`)); }
    if (!(hours >= 1 && hours <= 10)) return res.redirect("/admin/spawn?done=" + encodeURIComponent("Pick 1 to 10 hours"));
    const until = require("../shared/game").startTakeover(ch.broadcaster_id, hours);
    db.setSetting(`takeover:last:${ch.broadcaster_id}`, JSON.stringify({ at: Date.now(), hours })); // shown next to the button (B 2026-12-24)
    res.redirect("/admin/spawn?done=" + encodeURIComponent(`${ch.display_name}: only Legendaries for ${hours} hour${hours > 1 ? "s" : ""}, until ${new Date(until).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" })} CT`));
  });
  // "Last takeover" next to the button (B 2026-12-24): the owner's own starts are logged from 12-24 (takeover:last:<bid>);
  // before that only the end time of the channel's latest takeover (any source) is known.
  const ctTime = (t) => new Date(t).toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " CT";
  const lastTakeover = (bid) => {
    let l = null; try { l = JSON.parse(db.getSetting(`takeover:last:${bid}`) || "null"); } catch {}
    if (l && l.at) return `Your last: ${ctTime(l.at)} (${l.hours}h)`;
    const end = Number(db.getSetting(`takeover:${bid}`) || 0);
    return end > 0 ? `Last one ended ${ctTime(end)}` : "No takeover on record";
  };
  app.get("/admin/spawn", (req, res) => {
    const v = viewerOf(req);
    if (!v) return res.redirect("/login?next=/admin/spawn");
    if (!isOwner(v)) return res.status(403).send(page("Not allowed", "<h1>Not allowed</h1>"));
    const live = db.listEnabledChannels().filter((c) => pool.spawns.live.has(c.broadcaster_id)).sort((a, b) => a.login.localeCompare(b.login));
    const msg = req.query.done ? `<p class="notice">${esc(String(req.query.done))}</p>` : "";
    // which deviation is loose (B 2026-11-20), refreshed every 5s by the page
    // dropdown after Spawn now (B 2026-11-20): Random, or a specific deviation / variation / skin
    const devOpts = data.all().slice().sort((a, b) => a.name.localeCompare(b.name)).flatMap((d) => [`<option value="${esc(d.id)}|">${esc(d.name)}</option>`, ...d.variants.map((x) => `<option value="${esc(d.id)}|${esc(x.name)}">${esc(d.name)} — ${esc(x.name)} (${x.kind})</option>`)]).join("");
    const rows = live.map((c) => `<tr><td>${esc(c.display_name)}</td><td class="spst" data-bid="${esc(c.broadcaster_id)}">${esc(looseText(c.broadcaster_id))}</td><td><form method="post" action="/admin/spawn" style="margin:0"><input type="hidden" name="login" value="${esc(c.login)}"><button class="tbtn" type="submit">Spawn now</button> <select name="pick" aria-label="Which deviation" style="margin-left:8px;max-width:340px"><option value="">Random</option>${devOpts}</select></form></td><td>${(() => { const u = require("../shared/game").takeoverUntil(c.broadcaster_id); return u > Date.now() ? `<form method="post" action="/admin/takeover" style="margin:0">🌟 Takeover until ${new Date(u).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" })} CT <input type="hidden" name="login" value="${esc(c.login)}"><input type="hidden" name="hours" value="0"><button class="tbtn ghost" type="submit" style="margin-left:6px">Stop</button></form>` : `<form method="post" action="/admin/takeover" style="margin:0"><input type="hidden" name="login" value="${esc(c.login)}"><select name="hours" aria-label="Hours" style="margin-right:6px">${Array.from({ length: 10 }, (_, i) => `<option value="${i + 1}"${i === 0 ? " selected" : ""}>${i + 1} hour${i ? "s" : ""}</option>`).join("")}</select><button class="tbtn ghost" type="submit">🌟 Legendary Takeover</button> <small class="muted" style="margin-left:6px">${esc(lastTakeover(c.broadcaster_id))}</small></form>`; })()}</td></tr>`).join("");
    res.set("Cache-Control", "no-store").send(page("Spawn now", `<h1>Spawn a deviation now</h1>${msg}<div class="card"><p>Live channels. Sends a deviation right away, from the game bot (wakes a quiet chat too). Leave the list on Random, or pick a deviation, variation or skin first.</p><table>${rows || "<tr><td>No channels live.</td></tr>"}</table><p class="muted" id="spupd" style="font-size:.85em">Updates every 5 seconds.</p></div>
<script>(function(){const ids=[...document.querySelectorAll(".spst")].map(e=>e.dataset.bid).sort().join(",");setInterval(async()=>{try{const r=await fetch("/admin/spawn/status",{cache:"no-store"});if(!r.ok)return;const d=await r.json();if(d.live.slice().sort().join(",")!==ids&&!document.activeElement.matches("select")){location.href="/admin/spawn";return;}document.querySelectorAll(".spst").forEach(e=>{e.textContent=d.status[e.dataset.bid]??"(not live)";});}catch(e){}},5000);})();</script>`));
  });
  app.post("/admin/spawn", express.urlencoded({ extended: false, limit: "2kb" }), async (req, res) => {
    if (!sameSite(req)) return res.status(403).send("forbidden");
    const v = viewerOf(req);
    if (!v || !isOwner(v)) return res.status(403).send("forbidden");
    const c = db.getChannelByLogin?.(String(req.body.login || "").toLowerCase()) || db.listEnabledChannels().find((x) => x.login === String(req.body.login || "").toLowerCase());
    let done;
    if (!c) done = "No such channel.";
    else {
      pool.spawns.noteChat(c.broadcaster_id);
      const [devId, varName] = String(req.body.pick || "").split("|");
      const dev = devId ? data.get(devId) : null, variant = dev && varName ? dev.variants.find((x) => x.name === varName) || null : null;
      const r = (devId && !dev) || (varName && !variant) ? { error: "that deviation isn't in the game" }
        : await pool.spawns.spawn(c.broadcaster_id, true, dev ? { dev, variant } : null).catch((e) => ({ error: e.message }));
      done = r?.error === "already" ? `${c.display_name}: a deviation is already loose.` : r?.error ? `${c.display_name}: ${r.error}` : `${c.display_name}: ${dev ? `${dev.name}${variant ? ` — ${variant.name}` : ""}` : "random deviation"} released.`;
      console.log(`[admin] ${v.login} spawned in ${c.login}: ${done}`);
    }
    res.redirect(303, "/admin/spawn?done=" + encodeURIComponent(done));
  });
  app.get("/feralight", (req, res) => res.redirect(302, "/dex#feralight")); // a tab on All Deviations now
  app.get("/admin/packs", (req, res) => res.redirect(302, "/dex#feralight")); // was the private gallery until 2026-12-31
  // Who owns what (B 2027-01-01: "does anyone have Shatterveil yet?" -> "yes do that"): owner-only list of every creature, variation and
  // skin with how many players hold one right now (specimens table; scrapped ones don't count) and, when 10 or fewer, who. Rarest first.
  app.get("/admin/owners", (req, res) => {
    const v = viewerOf(req);
    if (!v) return res.redirect("/login?next=/admin/owners");
    if (!isOwner(v)) return res.status(403).send(page("Not allowed", "<h1>Not allowed</h1>"));
    const rows = db.raw.prepare(`SELECT s.deviation AS d, s.variant AS vr, COUNT(DISTINCT s.user_id) AS owners, COUNT(*) AS n,
        GROUP_CONCAT(DISTINCT p.display) AS who FROM specimens s LEFT JOIN players p ON p.user_id = s.user_id GROUP BY s.deviation, s.variant`).all();
    const got = new Map(rows.map((r) => [`${r.d}|${r.vr || ""}`, r]));
    const order = ["epiclegendary", "legendary", "epic", "rare", "uncommon", "common"];
    const list = [];
    for (const d of data.collection()) {
      list.push({ key: `${d.id}|`, name: d.name, tier: d.rarity, pack: !!d.pack });
      for (const x of d.variants || []) list.push({ key: `${d.id}|${x.name}`, name: `${d.name} — ${x.name}`, tier: x.epic ? "epiclegendary" : "legendary", kind: x.epic ? "Epic Legendary Variation" : x.kind === "skin" ? "Skin" : /^chaos$/i.test(x.name) ? "Chaos" : "Variation", pack: false });
    }
    for (const it of list) { const r = got.get(it.key); it.owners = r ? r.owners : 0; it.n = r ? r.n : 0; it.who = r ? String(r.who || "").split(",") : []; }
    list.sort((a, b) => (order.indexOf(a.tier) - order.indexOf(b.tier)) || (a.owners - b.owners) || a.name.localeCompare(b.name));
    const nobody = list.filter((x) => !x.owners).length;
    const tr = list.map((x) => `<tr data-s="${esc((x.name + " " + x.who.join(" ")).toLowerCase())}"><td>${esc(x.name)}${x.pack ? " 🐾" : ""}</td><td style="color:${TIERS[x.tier]?.color || "inherit"}">${esc(x.kind || TIERS[x.tier]?.label || x.tier)}</td><td><b>${x.owners}</b></td><td>${x.n}</td><td class="muted">${x.owners && x.owners <= 10 ? esc(x.who.join(", ")) : x.owners ? "…" : "nobody yet"}</td></tr>`).join("");
    res.set("Cache-Control", "no-store").send(page("Who owns what", `<h1>Who owns what</h1><div class="card"><p>Every creature, Variation and Skin, rarest first, with how many players hold one <b>right now</b> (scrapped or fused-away ones don't count). Names show when 10 or fewer own it. 🐾 = Feralight. ${nobody} of ${list.length} are owned by nobody yet.</p>
<p><input id="q" placeholder="Search a creature or player…" style="width:100%;max-width:420px;padding:8px"></p>
<div style="overflow-x:auto"><table class="tbl"><tr><th>Creature</th><th>Tier</th><th>Players</th><th>Specimens</th><th>Who</th></tr>${tr}</table></div></div>
<script>document.getElementById("q").addEventListener("input",function(){var q=this.value.toLowerCase();document.querySelectorAll("tr[data-s]").forEach(function(r){r.style.display=r.dataset.s.indexOf(q)>=0?"":"none";});});</script>`));
  });

  app.get("/admin/nextspawn", (req, res) => {
    const v = viewerOf(req);
    if (!v) return res.redirect("/login?next=/admin/nextspawn");
    if (!isOwner(v)) return res.status(403).send(page("Not allowed", "<h1>Not allowed</h1>"));
    const f = game.forcedNext();
    const cur = f ? `<p>Set: <b>${esc(data.get(f.dev)?.name || f.dev)}${f.variant ? ` — ${esc(f.variant)}` : ""}</b> · used in ${f.done.length} channel${f.done.length === 1 ? "" : "s"} so far · ends ${new Date(f.until).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" })} Central</p><form method="post" action="/admin/nextspawn"><input type="hidden" name="dev" value=""><button class="tbtn ghost" type="submit">Clear</button></form>` : "<p>Nothing set — spawns are random.</p>";
    const opts = data.all().slice().sort((a, b) => a.name.localeCompare(b.name)).flatMap((d) => [`<option value="${esc(d.id)}|">${esc(d.name)}</option>`, ...d.variants.map((x) => `<option value="${esc(d.id)}|${esc(x.name)}">${esc(d.name)} — ${esc(x.name)} (${x.kind})</option>`)]).join("");
    res.set("Cache-Control", "no-store").send(page("Next spawn", `<h1>Next spawn for everyone</h1><div class="card">${cur}<hr><p>Every channel's next spawn (within 3 hours) will be:</p><form method="post" action="/admin/nextspawn"><select name="pick">${opts}</select> <button class="tbtn" type="submit">Set</button></form></div>`));
  });
  app.post("/admin/nextspawn", express.urlencoded({ extended: false, limit: "2kb" }), (req, res) => {
    if (!sameSite(req)) return res.status(403).send("forbidden");
    const v = viewerOf(req);
    if (!v || !isOwner(v)) return res.status(403).send("forbidden");
    try {
      const [dev, variant] = String(req.body.pick ?? req.body.dev ?? "").split("|");
      game.setForcedNext(dev || null, variant || null);
      console.log(`[nextspawn] ${v.login} set ${dev || "(cleared)"} ${variant || ""}`);
    } catch (e) { return res.status(400).send(esc(e.message)); }
    res.redirect(303, "/admin/nextspawn");
  });

  // "My Securement Pods": your own page if you're signed in, otherwise sign in with Twitch first
  app.get("/me", (req, res) => {
    const v = viewerOf(req);
    if (!v) return res.redirect("/login?next=/me");
    if (db.q.getPlayer.get(v.uid)) return res.redirect(`/u/${encodeURIComponent(v.login)}`);
    res.send(simple("No Securement Pods yet", "No Securement Pods yet", `You're signed in as <b>${esc(v.login)}</b>, but you haven't played yet. Type <kbd>!secure</kbd> in any channel running ${esc(cfg.BOT_NAME)} the next time a deviation is spotted — see <a href="/channels">where to play</a>. · <a href="/logout">sign out</a>`));
  });

  app.get("/login", (req, res) => {
    const next = /^\/(u\/[a-z0-9_]{1,40}|me|shop|streamers|hub|hub\/news|hub\/giftcard|giftcards|trade|trade\/log|trade\/admin|fusion|fusion\/admin|referrals|setup|admin\/[a-z]+)$/i.test(String(req.query.next || "")) ? req.query.next : "/";
    const state = sign({ purpose: "viewer", next, nonce: crypto.randomBytes(8).toString("hex"), ts: Date.now() });
    // after a sign-out, make Twitch ask which account (force_verify shows "Not you?"); otherwise Twitch silently
    // signs you straight back in as whoever is logged in to twitch.tv in that browser (B 2026-10-11, phone)
    const switching = getCookie(req, "dh_switch") === "1";
    res.setHeader("Set-Cookie", [cookie(state), ...(switching ? [`dh_switch=; Path=/; Max-Age=0`] : [])]);
    res.redirect(twitch.authorizeUrl({ scopes: [], state, forceVerify: switching }));
  });
  app.get("/logout", (req, res) => {
    const next = /^\/(shop|u\/[a-z0-9_]{1,40})$/i.test(String(req.query.next || "")) ? req.query.next : "/";
    res.setHeader("Set-Cookie", [sessionCookie("", 0), `dh_switch=1; Path=/; SameSite=Lax; Max-Age=86400${cfg.BASE_URL.startsWith("https") ? "; Secure" : ""}`]);
    res.redirect(next);
  });
  app.get("/health", (req, res) => res.set("Cache-Control", "no-store").json({ ok: true, channels: pool.channelCount, botSetUp: !!db.getBotAccount(), data: data.info(), livePoll: pool.liveStatus || null,
    eventsub: { session: !!pool.sessionId, attachedAt: pool.attachedAt || null, lastError: pool.lastError || null },
    // two programs since 2026-12-25: what each one runs and since when
    modCheck: modbot.source(), website: { release: process.env.DH_RELEASE || null, startedAt: STARTED_AT }, bot: { ...pool.botInfo(), connected: pool.connected() } }));
  // every player login (public anyway via /u/<login>) — used to keep the Twitch panel tester allowlist in sync
  app.get("/api/players", (req, res) => res.json(db.q.playerLogins.all().map((r) => r.login)));
  // Top Streams audit (B 2026-10-11): counters vs. the spawn log vs. the specimens actually caught there
  app.get("/api/streams-audit", (req, res) => {
    const R = db.raw;
    res.set("Cache-Control", "no-store").json(db.topStreams(15).map((c) => {
      const id = R.prepare(`SELECT broadcaster_id FROM channels WHERE login=?`).get(c.login).broadcaster_id;
      const log = R.prepare(`SELECT COUNT(*) AS spawns, COALESCE(SUM(caught),0) AS caught, COALESCE(SUM(attempts),0) AS throws, COALESCE(MAX(caught),0) AS maxCaught,
        SUM(CASE WHEN caught>1 THEN 1 ELSE 0 END) AS multi, MIN(ts) AS first FROM spawn_log WHERE broadcaster_id=?`).get(id);
      const spec = R.prepare(`SELECT COUNT(*) AS n, COUNT(DISTINCT user_id) AS players FROM specimens WHERE channel=?`).get(id);
      const scr = R.prepare(`SELECT COUNT(*) AS n FROM scrapped WHERE channel=?`).get(id).n;
      return { stream: c.display_name, counter: { spawns: c.spawns, caught: c.catches }, spawnLog: log, specimens: spec.n + scr, catchers: spec.players };
    }));
  });
  // Owner activity data (B 2026-12-12): raw catches of the last 35 days for analysis, behind a token (sha256 below)
  const ACTIVITY_HASH = "9e12e22908ff35ea7eab583b2009fc5716ded29b386ff1c2fd8129935bdb4038";
  // each channel's Twitch broadcast language (the streamer's own setting; Twitch shares no location), cached 6h
  let langCache = { at: 0, map: {} };
  async function channelLangs(ids) {
    if (Date.now() - langCache.at < 6 * 3600e3) return langCache.map;
    const map = {};
    for (let i = 0; i < ids.length; i += 100) {
      const q = ids.slice(i, i + 100).map((id) => `broadcaster_id=${encodeURIComponent(id)}`).join("&");
      try { const r = await twitch.helix("GET", `/channels?${q}`, { as: "app" }); for (const c of r.data || []) map[c.broadcaster_id] = c.broadcaster_language || ""; } catch (e) { console.error("[report] langs", e.message); }
    }
    langCache = { at: Date.now(), map };
    return map;
  }
  app.get("/report/activity.json", async (req, res) => {
    const h = crypto.createHash("sha256").update(String(req.query.key || "")).digest("hex");
    if (!crypto.timingSafeEqual(Buffer.from(h), Buffer.from(ACTIVITY_HASH))) return res.status(404).send("not found");
    const R = db.raw, since = Date.now() - 70 * 864e5;
    const catches = R.prepare(`SELECT user_id u, caught_at t, channel c, variant v FROM specimens WHERE caught_at>=? UNION ALL SELECT user_id, caught_at, channel, variant FROM scrapped WHERE caught_at>=?`).all(since, since);
    const players = R.prepare(`SELECT user_id u, login, display, created_at, last_active_at FROM players`).all();
    const channels = R.prepare(`SELECT c.broadcaster_id id, c.login, c.display_name, c.enabled, c.joined_at, c.joined_via, c.readded_at, c.removed_at, c.removed_how, c.region, r.referrer_login ref_by FROM channels c LEFT JOIN referrals r ON r.new_bid=c.broadcaster_id`).all();
    const langs = await channelLangs(channels.map((c) => c.id));
    for (const c of channels) c.lang = langs[c.id] ?? null;
    const dailies = R.prepare(`SELECT user_id u, channel c, at t FROM daily_claims WHERE at>=?`).all(since);
    const spawns = R.prepare(`SELECT ts t, broadcaster_id c, variant v, attempts a, caught n FROM spawn_log WHERE ts>=?`).all(since);
    // every !secure throw per player (B 2026-12-28: active player = 5+ throws a week); logged from 2026-12-28, empty before
    let throws = [];
    try { throws = R.prepare(`SELECT user_id u, channel c, at t, caught k FROM throw_log WHERE at>=?`).all(since); } catch {}
    // Bits per channel, all time, no names: only since Bits were switched on, owner test unlocks left out (B 2026-12-21)
    const own = cfg.OWNER_LOGINS.map((l) => String(l).toLowerCase()), week = Date.now() - 7 * 864e5;
    const bits = R.prepare(`SELECT t.channel c, SUM(t.bits) total, SUM(CASE WHEN t.at>=? THEN t.bits ELSE 0 END) week, COUNT(*) n FROM bits_tx t LEFT JOIN players p ON p.user_id=t.user_id
      WHERE t.at>=? AND lower(COALESCE(p.login,'')) NOT IN (${own.map(() => "?").join(",") || "''"}) GROUP BY t.channel`).all(week, +(db.getSetting("bits:enabledAt") || 0), ...own);
    let panels = []; // channels where the Twitch panel has been opened, since 2026-12-25 (website/extension.js notePanel)
    try { panels = R.prepare(`SELECT channel c, first_seen first, last_seen last FROM panel_channels`).all(); } catch {}
    // Website sales through Stripe (B 2026-12-26, for the investor reports): totals per item, and Fusion subscription counts. No names.
    let stripeSales = [], subs = null;
    try { stripeSales = R.prepare(`SELECT item, COUNT(*) n, SUM(qty) qty, SUM(amount_cents) cents, MIN(at) first, MAX(at) last FROM stripe_tx GROUP BY item`).all(); } catch {}
    try { const st = require("./stripe").subStats(); subs = { fusion: { active: st.active, cancelling: st.cancelling, monthlyUSD: st.monthlyUSD, ever: R.prepare(`SELECT COUNT(*) n FROM fusion_subs`).get().n } }; } catch {}
    res.set("Cache-Control", "no-store").set("X-Robots-Tag", "noindex").json({ at: Date.now(), bot: db.getBotAccount()?.user_id || null, owners: cfg.OWNER_LOGINS, catches, players, channels, dailies, spawns, throws, bits, panels, stripeSales, subs });
  });
  // Feralight Tracking (B 2027-01-01), same key: who switched to the new creatures, when they went back. scripts/feralight-report.py makes the PDF.
  app.get("/report/feralight.json", (req, res) => {
    const h = crypto.createHash("sha256").update(String(req.query.key || "")).digest("hex");
    if (!crypto.timingSafeEqual(Buffer.from(h), Buffer.from(ACTIVITY_HASH))) return res.status(404).send("not found");
    const R = db.raw, since = Date.parse("2026-12-29T00:00:00-06:00");
    const channels = R.prepare(`SELECT c.broadcaster_id id, c.login, c.display_name, c.enabled, c.removed_at, s.value pack FROM channels c LEFT JOIN settings s ON s.key='pack:'||c.broadcaster_id`).all();
    const switches = R.prepare(`SELECT channel c, at t, from_pack "from", to_pack "to" FROM pack_switches ORDER BY at, id`).all();
    // f = 1: a Feralight creature, 0: Once Human. Only channels that ever had one.
    const spawns = R.prepare(`SELECT ts t, broadcaster_id c, (instr(deviation,'-')>0) f, attempts a, caught n FROM spawn_log WHERE ts>=? AND broadcaster_id IN (SELECT broadcaster_id FROM spawn_log WHERE ts>=? AND instr(deviation,'-')>0) ORDER BY ts`).all(since, since);
    res.set("Cache-Control", "no-store").set("X-Robots-Tag", "noindex").json({ at: Date.now(), logSince: Number(db.getSetting("packlog:since")) || null, bot: db.getBotAccount()?.user_id || null, channels, switches, spawns });
  });
  // Last nightly mod check (B 2026-12-24), same key as the activity report
  app.get("/report/mods.json", (req, res) => {
    const h = crypto.createHash("sha256").update(String(req.query.key || "")).digest("hex");
    if (!crypto.timingSafeEqual(Buffer.from(h), Buffer.from(ACTIVITY_HASH))) return res.status(404).send("not found");
    res.set("Cache-Control", "no-store").set("X-Robots-Tag", "noindex").json(require("../shared/modcheck").report());
  });
  app.get("/api/stats", (req, res) => res.json({ channels: db.countChannels(), players: db.countPlayers(), catches: db.totalCatches(), spawns: db.totalSpawns(), starchromSpent: db.starchromSpent() }));

  const cookie = (state) => `dh_state=${state}; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=600${cfg.BASE_URL.startsWith("https") ? "; Secure" : ""}`;

  // "Make the bot a mod" (website/modbot.js): a separate, optional Twitch approval after adding the game
  app.get("/mod-bot", (req, res) => {
    if (!db.getBotAccount()) return res.status(503).send(simple("Not ready", "Bot not set up yet", "The bot owner hasn't finished setup."));
    const state = sign({ purpose: "mod", from: req.query.from === "hub" ? "hub" : "", nonce: crypto.randomBytes(8).toString("hex"), ts: Date.now() });
    res.setHeader("Set-Cookie", cookie(state));
    res.redirect(twitch.authorizeUrl({ scopes: modbot.SCOPES, state }));
  });

  app.get("/auth/twitch", (req, res) => {
    if (!db.getBotAccount()) return res.status(503).send(simple("Not ready", "Bot not set up yet", "The bot owner hasn't finished setup."));
    const action = req.query.action === "remove" ? "remove" : "add";
    const state = sign({ purpose: "streamer", action, nonce: crypto.randomBytes(8).toString("hex"), ts: Date.now() });
    res.setHeader("Set-Cookie", cookie(state));
    res.redirect(twitch.authorizeUrl({ scopes: action === "add" ? twitch.STREAMER_SCOPES : [], state }));
  });

  app.get("/setup", (req, res) => {
    // no key needed when signed in on this site as an owner (imbon3s) or as the bot account itself (B 2026-10-29)
    const v = viewerOf(req);
    const okViewer = v && (isOwner(v) || String(v.login).toLowerCase() === String(db.getBotAccount()?.login || "").toLowerCase());
    if (req.query.key !== cfg.ADMIN_KEY && !okViewer) {
      if (!v) return res.redirect("/login?next=/setup");
      return res.status(403).send(simple("Forbidden", "Not allowed", `Signed in as <b>${esc(v.login)}</b>. Sign in as imbon3s or the bot account (<a href="/logout">sign out</a>).`));
    }
    const state = sign({ purpose: "bot", nonce: crypto.randomBytes(8).toString("hex"), ts: Date.now() });
    res.setHeader("Set-Cookie", cookie(state));
    const cur = db.getBotAccount();
    res.send(simple("Bot setup", "Log in as the bot account",
      `Click below and log in to Twitch <b>as the account the game should chat from</b>, not your personal account. ${cur ? `Currently set up as <b>${esc(cur.login)}</b>; doing this again replaces it.` : ""}`,
      `<p><a class="btn" href="${esc(twitch.authorizeUrl({ scopes: twitch.BOT_SCOPES, state, forceVerify: true }))}">Log in as the bot account</a></p>`));
  });

  // shown after adding the game, and again after "Make the bot a mod"
  const addedPage = (user, { modded = false, added = false, problem = "" } = {}) => {
    const regions = require("../shared/region");
    const regionForm = `<form method="post" action="/region" style="margin-top:18px"><input type="hidden" name="t" value="${esc(sign({ id: user.id, ts: Date.now() }))}"><label>Which region do you stream from? <select name="region" required><option value="">Choose…</option>${regions.REGIONS.map((r) => `<option value="${r.key}"${regions.get(user.id) === r.key ? " selected" : ""}>${esc(r.name)}</option>`).join("")}</select></label> <button class="btn" type="submit">Save</button></form>`;
    return simple("Added", modded && !added ? "Done! The bot is a mod." : `Added to ${user.display_name}'s channel!`,
      `Deviations will appear every 7 minutes while you're live (change it in the <a href="/hub">Streamer Hub</a>). Want one now? Type <code>!hunt spawn</code> in your chat.
<h3 style="margin:18px 0 6px">3 quick setup steps</h3>
<ol style="line-height:1.7;padding-left:22px;margin:0">
<li>${modded ? `<b>Mod the bot:</b> ✅ done` : `<b>Mod the bot:</b><div class="card">${problem ? `<p><b>${problem}</b></p>` : ""}${modbot.card(user.login)}</div>`}</li>
<li><b>OBS overlay:</b> add a <b>Browser</b> source in OBS (600 × 600) with your link <code>${esc(require("../shared/obslink").linkFor(user.id))}</code> — viewers see each deviation on stream. More options on <a href="/streamers#obs">For Streamers</a>.</li>
<li><b>Securement Pods panel:</b> <a href="${esc(cfg.PANEL_URL)}" target="_blank" rel="noopener">install the panel extension</a> and activate it as a panel under your stream, so viewers can see their collection, scrap deviations and unlock items with Bits. You earn a share of every Bit used in your channel (Affiliates and Partners).</li>
</ol>${regionForm}`);
  };

  app.get("/auth/callback", async (req, res) => {
    try {
      if (req.query.error && verify(req.query.state)?.purpose === "mod") {
        const v = viewerOf(req), ch = v && db.getChannel(v.uid);
        return res.send(simple("Bot not modded", "No problem", modbot.why("cancelled"), ch ? modbot.manual(ch.login) : `<p>Type <code>/mod ${esc(db.getBotAccount().login)}</code> in your chat and press Enter.</p>`));
      }
      if (req.query.error) return res.status(400).send(simple("Cancelled", "Cancelled", `Twitch said: ${esc(req.query.error_description || req.query.error)}. Nothing was changed.`));
      const state = verify(req.query.state);
      if (!state || getCookie(req, "dh_state") !== req.query.state) return res.status(400).send(simple("Error", "Login expired", "Please start again."));
      const tok = await twitch.exchangeCode(req.query.code);
      const user = await twitch.getUser(tok.access_token);
      if (require("../shared/blocklist").isBlocked(user.id, user.login)) return res.status(403).send(simple("Not available", "Not available", "This Twitch account can't use DeviationHunt."));

      // adding the game or modding the bot also signs them in here, so the site can tell whose channel it is
      const signIn = () => res.append("Set-Cookie", sessionCookie(sign({ purpose: "session", uid: user.id, login: user.login, exp: Date.now() + SESSION_DAYS * 864e5, ts: Date.now() }), SESSION_DAYS * 86400));
      if (state.purpose === "mod") {
        const ch = db.getChannel(user.id);
        if (!ch?.enabled) return res.status(400).send(simple("Not added yet", `${user.display_name} doesn't have the game yet`, `You signed in to Twitch as <b>${esc(user.display_name)}</b>. <a href="/auth/twitch?action=add">Add the game to this channel</a> first, or sign in to Twitch with your streaming account and try again.`));
        signIn();
        const r = await modbot.makeMod(tok.access_token, user.id); // used once; the login is never stored
        if (r.ok) { console.log(`[modbot] bot is now a mod in ${user.login}`); pool.modcheck(); }
        if (state.from === "hub" && r.ok) return res.redirect(303, `/hub?ok=1&m=${encodeURIComponent(`Done! The bot is a mod in ${user.display_name}'s chat.`)}`);
        if (state.from === "hub") return res.send(page("Bot not modded", `<h1>That didn't work yet</h1><p>${modbot.why(r.why)}</p><div class="card">${modbot.card(user.login, "hub")}</div><p><a href="/hub">&larr; Streamer Hub</a></p>`));
        return res.send(addedPage(user, r.ok ? { modded: true } : { problem: modbot.why(r.why) }));
      }
      if (state.purpose === "viewer") {
        const v = sign({ purpose: "session", uid: user.id, login: user.login, exp: Date.now() + SESSION_DAYS * 864e5, ts: Date.now() });
        res.setHeader("Set-Cookie", sessionCookie(v, SESSION_DAYS * 86400));
        const hasPlayer = !!db.q.getPlayer.get(user.id);
        // back to where they came from: /me, /streamers, the trades page, or someone else's page (e.g. "Sign in to trade with X")
        const otherPage = /^\/u\/[a-z0-9_]{1,40}$/i.test(state.next || "") && state.next.toLowerCase() !== `/u/${user.login}`;
        return res.redirect(state.next === "/me" ? "/me" : state.next === "/streamers" ? "/streamers#obs-links" : /^\/(shop|hub(\/news|\/giftcard)?|giftcards|trade(\/log|\/admin)?|fusion(\/admin)?|referrals|setup|admin\/[a-z]+)$/.test(state.next || "") ? state.next : otherPage ? state.next : hasPlayer ? `/u/${encodeURIComponent(user.login)}` : (state.next || "/"));
      }
      if (state.purpose === "bot") {
        const wasSetUp = !!db.getBotAccount();
        db.saveBotAccount({ user_id: user.id, login: user.login, access_token: tok.access_token, refresh_token: tok.refresh_token, expires_at: Date.now() + tok.expires_in * 1000 });
        db.addChannel({ broadcaster_id: user.id, login: user.login, display_name: user.display_name, joined_via: "web" });
        await pool.join(user.id).catch((e) => console.error("[setup] join own channel failed:", e.message));
        await pool.joinAllFromDb().catch((e) => console.error("[setup] rejoin failed:", e.message)); // always reconnect every channel (B 2026-10-29)
        pool.modcheck(); // new permission may have just been granted: refresh the mod check now
        return res.send(simple("Setup complete", `Bot is running as ${user.display_name}`, `Streamers can now add it from <a href="/">the home page</a> or with <code>!join</code> in <a href="https://twitch.tv/${esc(user.login)}">twitch.tv/${esc(user.login)}</a>.`));
      }
      if (state.action === "remove") {
        db.removeChannel(user.id, "website Remove");
        await pool.leave(user.id);
        return res.send(simple("Removed", `Removed from ${user.display_name}'s channel`, "The game has left your chat. Collections are kept, so you can add it back any time."));
      }
      if (require("../shared/blocklist").isChannelBlocked(user.id, user.login)) return res.status(403).send(simple("Not available", "Not available", "DeviationHunt isn't available for this channel."));
      const wasNew = !db.getChannel(user.id);
      db.addChannel({ broadcaster_id: user.id, login: user.login, display_name: user.display_name, joined_via: "web" });
      try { await pool.join(user.id); }
      catch (e) {
        if (e.message !== "NEEDS_PERMISSION") throw e;
        return res.status(500).send(simple("Almost", "Twitch didn't grant the bot permission", `Try <a href="/auth/twitch?action=add">Add</a> again and click <b>Authorize</b>, or type <code>/mod ${esc(db.getBotAccount().login)}</code> in your chat first.`));
      }
      pool.refreshLive?.();
      if (wasNew) db.setSetting(`welcome3h:${user.id}`, "pending"); // first 3 live hours = Legendary Takeover (B 2026-12-24)
      const refBy = require("../shared/referral").record(user.id, user.login, decodeURIComponent(getCookie(req, "dh_ref") || ""), "web", wasNew);
      if (refBy) res.append("Set-Cookie", "dh_ref=; Path=/; Max-Age=0");
      signIn();
      return res.send(addedPage(user, { modded: (await modbot.isMod(user.id)) === true, added: true }));
    } catch (e) {
      console.error("[auth] callback error:", e);
      res.status(500).send(simple("Error", "Something went wrong", esc(e.message)));
    }
  });

  // streamer region from the form on the "Added" page (signed for that channel, 10 minutes) — B 2026-12-12
  app.post("/region", express.urlencoded({ extended: false, limit: "2kb" }), (req, res) => {
    const d = verify(req.body.t);
    if (!d || !d.id) return res.status(400).send(simple("Expired", "That form expired", "Type <code>!region</code> in your own chat to set it instead."));
    const ok = require("../shared/region").set(d.id, String(req.body.region || ""));
    res.send(simple("Saved", ok ? "Thanks — region saved!" : "Pick a region", ok ? "You can change it any time with <code>!region</code> in your chat." : "Go back and choose one from the list."));
  });
  app.get("/admin", (req, res) => {
    if (req.query.key !== cfg.ADMIN_KEY) return res.status(403).send("forbidden");
    const rows = db.listEnabledChannels().map((c) => `<tr><td><a href="https://twitch.tv/${esc(c.login)}">${esc(c.display_name)}</a></td><td>${new Date(c.joined_at).toISOString().slice(0, 10)}</td><td>${pool.spawns.live.has(c.broadcaster_id) ? "LIVE" : "offline"}</td><td>${c.spawns_on ? `every ${require("../shared/game").spawnMinutes(c.broadcaster_id)}m` : "off"}</td><td>${c.spawns}</td><td>${c.catches}</td><td>${pool.isJoined(c.broadcaster_id) ? "ok" : "<b>not subscribed</b>"}</td></tr>`).join("");
    const d = data.info();
    res.send(page("Admin", `<h1>Admin</h1><div class="card"><table><tr><th>Channel</th><th>Joined</th><th>Stream</th><th>Spawns</th><th>#</th><th>Caught</th><th>Chat</th></tr>${rows}</table></div>
<p>Conduit ${esc(pool.conduitId || "none")} · ${pool.channelCount} subscriptions · data: ${d.count} deviations from ${esc(d.source)} (${d.loadedAt ? new Date(d.loadedAt).toISOString() : "never"}) · <a href="/admin/reload?key=${esc(req.query.key)}">reload wiki data</a></p>`));
  });
  app.get("/admin/reload", async (req, res) => {
    // owner signed in on the site (imbon3s) works too, no key needed (B 2026-11-10)
    const v = viewerOf(req);
    if (req.query.key !== cfg.ADMIN_KEY && !(v && isOwner(v))) return v ? res.status(403).send("forbidden") : res.redirect("/login?next=/admin/reload");
    await Promise.all([data.refresh(), pool.reloadData().catch((e) => console.error("[admin] bot reload:", e.message))]);
    res.json(data.info());
  });
  app.get("/admin/say", async (req, res) => {
    if (req.query.key !== cfg.ADMIN_KEY) return res.status(403).send("forbidden");
    const ch = db.getChannelByLogin(String(req.query.channel || db.getBotAccount()?.login || ""));
    if (!ch) return res.status(404).json({ error: "channel not joined" });
    res.json({ result: await pool.send(ch.broadcaster_id, String(req.query.text || `test message from ${cfg.BOT_NAME}`)) });
  });

  return app;
}

// 🎁 Top referrers (B 2026-12-07): streamers who brought in the most new streamers
function referrerBoard(n = 25) {
  const rows = require("../shared/referral").leaderboard(n);
  return `<h2>🎁 Top Referrers</h2><p>Streamers who brought the most new streamers to DeviationHunt. <a href="/hub">Get your referral link</a></p>${rows.length
    ? `<div class="card"><table><tr><th>#</th><th>Streamer</th><th>Streamers brought in</th><th>Reached 100 catches</th></tr>${rows.map((r, i) => `<tr><td>${i + 1}</td><td><a href="https://twitch.tv/${esc(r.login)}" target="_blank" rel="noopener">${esc(r.display)}</a></td><td>${r.joined}</td><td>${r.qualified}</td></tr>`).join("")}</table></div>`
    : `<p class="muted">No referrals yet — be the first!</p>`}`;
}

module.exports = { createApp, referrerBoard };
