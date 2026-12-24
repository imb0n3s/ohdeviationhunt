// referralweb.js — website side of the streamer referral program (B 2026-12-07): /r/<login> (referral link: remembers
// who sent you for 30 days, then the normal "add to my channel" page), /referrals (your link, the streamers you brought in
// with their progress to 100 catches, your Legendary Takeover hours + a Start button), owner page /admin/referrals.
const db = require("./db");
const ref = require("./referral");

module.exports = function mountReferrals(app, { page, esc, fmt, viewerOf, isOwner, cfg, pool, express, getCookie }) {
  const form = express.urlencoded({ extended: false, limit: "1kb" });
  // pay out every few minutes; tell the referrer in their own chat if they're live
  setInterval(() => {
    try {
      ref.checkAll((x) => {
        if (pool.spawns?.live?.has(x.referrerUid)) pool.send(x.referrerUid, `🎁 @${x.referrer} your referral ${x.newLogin} just hit ${ref.GOAL} deviations caught! You earned ${fmt(ref.REWARD_STARCHROM)} Starchrom + ${ref.REWARD_LAUNCHES} Legendary Takeover hours — type !legendary 1 (up to !legendary ${ref.REWARD_LAUNCHES}) to start one.`);
      });
    } catch (e) { console.warn("[referral] check failed:", e.message); }
    try {
      ref.milestoneCheck((x) => {
        if (pool.spawns?.live?.has(x.bid)) pool.send(x.bid, `🌟 ${fmt(x.total)} deviations caught in this chat! @${x.display} earned ${x.add === 1 ? "1 Legendary Takeover hour" : x.add + " Legendary Takeover hours"} (${x.left} saved) — type !legendary to make every deviation a Legendary for an hour.`);
      });
    } catch (e) { console.warn("[milestone] check failed:", e.message); }
  }, 5 * 60e3).unref();

  // the referral link
  app.get("/r/:login([A-Za-z0-9_]{1,40})", (req, res) => {
    const r = ref.referrerByLogin(req.params.login);
    if (r) res.setHeader("Set-Cookie", `dh_ref=${encodeURIComponent(r.login)}; Path=/; Max-Age=${30 * 86400}; SameSite=Lax; Secure; HttpOnly`);
    res.redirect(302, "/streamers");
  });

  const CSS = `<style>.fz-list{border-collapse:collapse}.fz-list td,.fz-list th{padding:4px 10px;text-align:left;font-size:.9rem;border-bottom:1px solid #2c3644}</style>`;
  const rules = `<ul style="margin:0;padding-left:20px">
<li>Share your link with a streamer who hasn't run Deviation Hunt before. They add it from your link (or type <code>!join ${"<your name>"}</code> in the bot's chat).</li>
<li>When their channel reaches <b>${ref.GOAL} deviations caught</b> in their own chat, you get <b>${fmt(ref.REWARD_STARCHROM)} Starchrom</b> and <b>${ref.REWARD_LAUNCHES} Legendary Takeover hours</b>.</li>
<li>During a Legendary Takeover, <b>every deviation that spawns in your chat is a Legendary</b> (✨ Variations, Skins, even Chaos). Use all your hours at once or one hour at a time, whenever you like — from this page or by typing <code>!legendary 1</code> (or 2, 3…) in your chat while you're live.</li>
<li>Only channels that are new to Deviation Hunt count, and you can't refer yourself. No limit on how many streamers you bring in.</li></ul>`;

  app.get("/referrals", (req, res) => {
    const v = viewerOf(req);
    if (!v) return res.send(page("Referrals", `<h1>🎁 Streamer referrals</h1><p><a class="btn" href="/login?next=/referrals">Sign in with Twitch</a> to get your referral link.</p><div class="card">${rules}</div>${require("./web").referrerBoard(25)}`));
    const ch = db.getChannel(v.uid), isStreamer = !!(ch && ch.enabled);
    const msg = req.query.m ? `<div class="note ${req.query.ok ? "ok" : "err"}">${esc(String(req.query.m).slice(0, 200))}</div>` : "";
    if (!isStreamer) return res.set("Cache-Control", "no-store").send(page("Referrals", `<h1>🎁 Streamer referrals</h1>${msg}<p>The referral program is for streamers who run Deviation Hunt. <a href="/streamers">Add it to your channel</a> first, then come back for your link.</p><div class="card">${rules}</div>${require("./web").referrerBoard(25)}`));
    const link = `${cfg.BASE_URL}/r/${v.login}`, list = ref.mine(v.uid), left = ref.launchesLeft(v.uid);
    const rows = list.map((r) => `<tr><td>${esc(r.display_name || r.new_login)}</td><td>${new Date(r.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</td><td>${r.qualified_at ? `✅ ${ref.GOAL}/${ref.GOAL} — rewarded` : `${Math.min(r.caught, ref.GOAL)}/${ref.GOAL}`}</td><td>${r.enabled ? "running" : "removed"}</td></tr>`).join("");
    res.set("Cache-Control", "no-store").send(page("Referrals", `${CSS}<h1>🎁 Streamer referrals</h1>${msg}
<div class="card"><h2 style="margin-top:0">Your referral link</h2><p><input readonly value="${esc(link)}" style="width:100%;max-width:520px;padding:8px" onclick="this.select()"></p><p class="muted">Or have them type <code>!join ${esc(v.login)}</code> in <a href="https://twitch.tv/${esc(db.getBotAccount()?.login || "ohdeviationhunt")}">the bot's chat</a>.</p></div>
<div class="card"><h2 style="margin-top:0">🌟 Legendary Takeover hours: ${left}</h2>${(() => { const u = require("./game").takeoverUntil(v.uid); return u > Date.now() ? `<p><b>A takeover is running in your chat until ${new Date(u).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" })} CT.</b> Starting more hours adds to it.</p>` : ""; })()}${left ? `<form method="post" action="/referrals/launch"><select name="hours" aria-label="Hours" style="margin-right:8px;padding:6px">${Array.from({ length: left }, (_, i) => `<option value="${i + 1}">${i + 1} hour${i ? "s" : ""}</option>`).join("")}</select><button class="btn">Start my Legendary Takeover</button></form><p class="muted">Every deviation in your chat is a Legendary until it ends. Works while you're live. In chat: <code>!legendary 1</code> (or 2, 3…).</p>` : `<p class="muted">Earn ${ref.REWARD_LAUNCHES} hours for every streamer you bring in who reaches ${ref.GOAL} catches.</p>`}</div>
<div class="card"><h2 style="margin-top:0">Streamers you brought in</h2>${rows ? `<table class="fz-list"><tr><th>Streamer</th><th>Joined</th><th>Deviations caught</th><th>Status</th></tr>${rows}</table>` : `<p class="muted">Nobody yet — share your link!</p>`}</div>
<div class="card"><h2 style="margin-top:0">How it works</h2>${rules}</div>${require("./web").referrerBoard(25)}`));
  });

  app.post("/referrals/launch", form, async (req, res) => {
    const o = req.get("origin") || req.get("referer") || "";
    if (o && !o.startsWith(cfg.BASE_URL)) return res.status(403).send("forbidden");
    const v = viewerOf(req);
    if (!v) return res.redirect(303, "/login?next=/referrals");
    const r = ref.launch(v.uid, pool.spawns, req.body.hours);
    res.redirect(303, `/referrals?${r.ok ? "ok=1&" : ""}m=${encodeURIComponent(r.ok ? `Legendary Takeover started! Every deviation in your chat is a Legendary until ${r.endsAt}. ${r.left} hour${r.left === 1 ? "" : "s"} left.` : r.error)}`);
  });

  app.get("/admin/referrals", (req, res) => {
    const v = viewerOf(req); if (!isOwner(v)) return res.redirect("/login?next=/admin/referrals");
    const list = ref.all();
    res.set("Cache-Control", "no-store").send(page("Referrals admin", `${CSS}<h1>Referrals</h1><p class="muted">Private page. ${list.length} referred channel${list.length === 1 ? "" : "s"}, ${list.filter((r) => r.qualified_at).length} rewarded.</p>
<table class="fz-list"><tr><th>New streamer</th><th>Referred by</th><th>How</th><th>Joined</th><th>Caught</th><th>Rewarded</th><th>Status</th></tr>${list.map((r) => `<tr><td>${esc(r.display_name || r.new_login)}</td><td>${esc(r.referrer_login)}</td><td>${esc(r.via)}</td><td>${new Date(r.at).toLocaleDateString("en-US")}</td><td>${Math.min(r.caught, ref.GOAL)}/${ref.GOAL}</td><td>${r.qualified_at ? new Date(r.qualified_at).toLocaleDateString("en-US") : ""}</td><td>${r.enabled ? "running" : "removed"}</td></tr>`).join("") || `<tr><td colspan="7" class="muted">No referrals yet.</td></tr>`}</table>`));
  });
};
