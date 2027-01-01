// referralweb.js — website side of the streamer referral program (B 2026-12-07): /r/<login> (referral link: remembers
// who sent you for 30 days, then the normal "add to my channel" page), /referrals (your link, the streamers you brought in
// with their progress to 100 catches, your Legendary Takeover hours + a Start button), owner page /admin/referrals.
const db = require("../shared/db");
const ref = require("../shared/referral");

module.exports = function mountReferrals(app, { page, esc, fmt, viewerOf, isOwner, cfg, pool, express, getCookie }) {
  const form = express.urlencoded({ extended: false, limit: "1kb" });
  const news = require("./hubnews")(app, { page, esc, viewerOf, isOwner, cfg, express }); // the Hub's News tab
  require("./giftcardweb")(app, { page, esc, fmt, viewerOf, isOwner, cfg, express, tabs: news.tabs }); // the Hub's Gift Card tab (B 2026-12-26)
  const packs = require("../shared/packs"); // creature packs: the switch only exists for channels allowed to test it
  // every creature-list switch, for the daily "Feralight Tracking" PDF (B 2027-01-01); read by /report/feralight.json
  try {
    db.raw.exec(`CREATE TABLE IF NOT EXISTS pack_switches (id INTEGER PRIMARY KEY, channel TEXT NOT NULL, at INTEGER NOT NULL, from_pack TEXT NOT NULL, to_pack TEXT NOT NULL)`);
    db.raw.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES ('packlog:since', ?)`).run(String(Date.now()));
  } catch (e) { console.error("[hub] pack_switches table:", e.message); }
  const modbot = require("./modbot")({ esc }); // "Make the bot a mod" card (B 2026-12-27)
  // the referral link
  app.get("/r/:login([A-Za-z0-9_]{1,40})", (req, res) => {
    const r = ref.referrerByLogin(req.params.login);
    if (r) res.setHeader("Set-Cookie", `dh_ref=${encodeURIComponent(r.login)}; Path=/; Max-Age=${30 * 86400}; SameSite=Lax; Secure; HttpOnly`);
    res.redirect(302, "/streamers");
  });

  const CSS = `<style>.fz-list{border-collapse:collapse}.fz-list td,.fz-list th{padding:4px 10px;text-align:left;font-size:.9rem;border-bottom:1px solid #2c3644}</style>`;
  const rules = `<ul style="margin:0;padding-left:20px">
<li>Share your link with a streamer who hasn't run DeviationHunt before. They add it from your link (or type <code>!join ${"<your name>"}</code> in the bot's chat).</li>
<li>When their channel reaches <b>${ref.GOAL} deviations caught</b> in their own chat, you get <b>${fmt(ref.REWARD_STARCHROM)} Starchrom</b> and <b>${ref.REWARD_LAUNCHES} Legendary Takeover hours</b>.</li>
<li>During a Legendary Takeover, <b>every deviation that spawns in your chat is a Legendary</b> (✨ Variations, Skins, even Chaos). Use all your hours at once or one hour at a time, whenever you like — from this page or by typing <code>!legendary 1</code> (or 2, 3…) in your chat while you're live.</li>
<li>Only channels that are new to DeviationHunt count, and you can't refer yourself. No limit on how many streamers you bring in.</li></ul>`;

  // STREAMER HUB (B 2026-12-24): one signed-in page for streamers — Legendary Takeover hours + launch, 100-catch milestone progress,
  // referrals, OBS link. Future streamer tools go here too. /referrals redirects here.
  app.get("/referrals", (req, res) => res.redirect(301, "/hub" + (req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "")));
  app.get("/hub", async (req, res) => {
    const v = viewerOf(req);
    const T = "Streamer Hub", H = `<h1>🎙️ Streamer Hub</h1>`;
    if (!v) return res.send(page(T, `${H}<p>Your streamer tools in one place: Legendary Takeover hours, your referrals and more.</p><p><a class="btn" href="/login?next=/hub">Sign in with Twitch</a></p><div class="card"><h2 style="margin-top:0">Referrals</h2>${rules}</div>`));
    const ch = db.getChannel(v.uid), isStreamer = !!(ch && ch.enabled);
    const msg = req.query.m ? `<div class="note ${req.query.ok ? "ok" : "err"}">${esc(String(req.query.m).slice(0, 200))}</div>` : "";
    if (!isStreamer) return res.set("Cache-Control", "no-store").send(page(T, `${H}${msg}<p>The Streamer Hub is for streamers who run DeviationHunt. <a href="/streamers">Add it to your channel</a> first, then come back here.</p><div class="card"><h2 style="margin-top:0">Referrals</h2>${rules}</div>`));
    const link = `${cfg.BASE_URL}/r/${v.login}`, list = ref.mine(v.uid), left = ref.launchesLeft(v.uid), mp = ref.milestoneProgress(v.uid);
    let obs = ""; try { obs = require("../shared/obslink").linkFor(v.uid); } catch {}
    const rows = list.map((r) => `<tr><td>${esc(r.display_name || r.new_login)}</td><td>${new Date(r.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</td><td>${r.qualified_at ? `✅ ${ref.GOAL}/${ref.GOAL} — rewarded` : `${Math.min(r.caught, ref.GOAL)}/${ref.GOAL}`}</td><td>${r.enabled ? "running" : "removed"}</td></tr>`).join("");
    const needsMod = await modbot.needsMod(v.uid); // first thing on the page until the bot is a mod (B 2026-12-27)
    res.set("Cache-Control", "no-store").send(page(T, `${CSS}${H}${news.tabs(v.uid, "tools")}<p class="muted">Signed in as ${esc(v.login)}.</p>${msg}
${needsMod ? `<div class="card" style="border:2px solid #fbbf24"><h2 style="margin-top:0">🛡️ The bot isn't a mod in your chat yet</h2>${modbot.card(v.login, "hub")}</div>` : ""}
<div class="card"><h2 style="margin-top:0">🌟 Legendary Takeover hours: ${left}</h2>${(() => { const u = require("../shared/game").takeoverUntil(v.uid); return u > Date.now() ? `<p><b>A takeover is running in your chat until ${new Date(u).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" })} CT.</b> Starting more hours adds to it.</p>` : ""; })()}${left ? `<form method="post" action="/referrals/launch"><select name="hours" aria-label="Hours" style="margin-right:8px;padding:6px">${Array.from({ length: left }, (_, i) => `<option value="${i + 1}">${i + 1} hour${i ? "s" : ""}</option>`).join("")}</select><button class="btn">Start my Legendary Takeover</button></form><p class="muted">Every deviation in your chat is a Legendary until it ends. Works while you're live. In chat: <code>!legendary 1</code> (or 2, 3…).</p>` : `<p class="muted">You don't have any hours yet. Earn them below.</p>`}
<p style="margin-bottom:4px"><b>Next free hour:</b> ${mp.done}/${mp.goal} deviations caught in your chat</p><div style="background:#1b2530;border-radius:6px;height:10px;max-width:520px;overflow:hidden"><div style="background:#fbbf24;height:100%;width:${Math.min(100, Math.round(mp.done / mp.goal * 100))}%"></div></div>
<p class="muted">Every ${mp.goal} deviations caught in your chat = 1 Legendary Takeover hour. Every streamer you refer who reaches ${ref.GOAL} catches = ${ref.REWARD_LAUNCHES} hours + ${fmt(ref.REWARD_STARCHROM)} Starchrom.</p></div>
${(() => { try { const gc = require("../shared/giftcard"), g = gc.status(v.uid); return `<div class="card"><h2 style="margin-top:0">💵 Earn a ${gc.RULES.prize}</h2><p style="margin:0 0 6px">${g.steps.streamers}/${gc.RULES.streamers} streamers referred · ${g.steps.at100}/${gc.RULES.streamers} at ${gc.RULES.streamerGoal} catches · ${g.steps.players}/${gc.RULES.players} new players from your stream. <b>${gc.slotsLeft()} of ${gc.cap()} payouts left.</b></p><a href="/hub/giftcard">See your progress and the rules →</a></div>`; } catch { return ""; } })()}
<div class="card"><h2 style="margin-top:0">⏱️ Spawn timer</h2>${(() => { const g = require("../shared/game"), cur = g.spawnMinutes(v.uid); return `<form method="post" action="/hub/timer"><label>A deviation spawns in your chat every <select name="min" aria-label="Minutes" style="padding:6px">${Array.from({ length: g.SPAWN_MAX - g.SPAWN_MIN + 1 }, (_, i) => g.SPAWN_MIN + i).map((m) => `<option value="${m}"${m === cur ? " selected" : ""}>${m} minutes${m === g.SPAWN_DEFAULT ? " (default)" : ""}</option>`).join("")}</select></label> <button class="btn">Save</button></form><p class="muted">Pick anything from ${g.SPAWN_MIN} to ${g.SPAWN_MAX} minutes. A change applies from the next spawn.</p>`; })()}</div>
${packs.canSwitch(v.uid) ? packCard(v.uid, isOwner(v)) : ""}
<div class="card"><h2 style="margin-top:0">🎙️ Your streamer perks</h2><p style="margin:0">When you throw <code>!secure</code> in your own chat you <b>always catch it</b>, Legendaries and Chaos included.</p></div>
<div class="card"><h2 style="margin-top:0">🎁 Your referral link</h2><p><input readonly value="${esc(link)}" style="width:100%;max-width:520px;padding:8px" onclick="this.select()"></p><p class="muted">Or have them type <code>!join ${esc(v.login)}</code> in <a href="https://twitch.tv/${esc(db.getBotAccount()?.login || "deviationhunt")}">the bot's chat</a>.</p>
<h3>Streamers you brought in</h3>${rows ? `<table class="fz-list"><tr><th>Streamer</th><th>Joined</th><th>Deviations caught</th><th>Status</th></tr>${rows}</table>` : `<p class="muted">Nobody yet — share your link!</p>`}</div>
${obs ? `<div class="card"><h2 style="margin-top:0">📺 Your OBS overlay</h2><p>Add a <b>Browser</b> source in OBS (600 × 600) with this link:</p><p><input readonly value="${esc(obs)}" style="width:100%;max-width:520px;padding:8px" onclick="this.select()"></p><p class="muted">Keep it private. More options on <a href="/streamers#obs">For Streamers</a>.</p></div>` : ""}
<div class="card"><h2 style="margin-top:0">How referrals work</h2>${rules}</div>`));
  });

  // dropdown: "Once Human (243)" = deviations + skins + variations, with the breakdown under it (B 2026-12-29); counted live from the lists
  const sizeOf = (id) => {
    const list = id === packs.MAIN ? require("../shared/data").all() : id === packs.ALL ? packs.allPack().creatures : packs.all().find((p) => p.id === id)?.creatures || [];
    const n = (kind) => list.reduce((t, d) => t + d.variants.filter((v) => v.kind === kind).length, 0);
    const parts = [[list.length, "deviation"], [n("skin"), "skin"], [n("variation"), "variation"]];
    return { total: parts.reduce((t, [c]) => t + c, 0), text: parts.map(([c, w]) => `${c} ${w}${c === 1 ? "" : "s"}`).join(" + ") };
  };
  const packCard = (uid, owner) => {
    const cur = packs.forChannel(uid)?.id || packs.MAIN;
    return `<div class="card"><h2 style="margin-top:0">🐾 Choose your creatures <span class="muted" style="font-size:.7em">new</span></h2><form method="post" action="/hub/pack"><label>Spawn creatures from <select name="pack" aria-label="Creature pack" style="padding:6px;max-width:100%">${packs.options().map((o) => `<option value="${esc(o.id)}"${o.id === cur ? " selected" : ""}>${esc(o.name)} (${sizeOf(o.id).total})</option>`).join("")}</select></label> <button class="btn">Save</button></form><p class="muted">${packs.options().map((o) => `<b>${esc(o.name)}:</b> ${sizeOf(o.id).text}`).join("<br>")}<br><a href="/dex#feralight">See all the Feralight creatures</a></p><p class="muted">Only your chat changes, from the next spawn. Starchrom, gloves, grenades and Pods stay the same, and you can switch back any time. Feralight creatures have Skill and Activity ratings but no traits, and can't be traded or fused yet.</p></div>`;
  };
  app.post("/hub/pack", form, (req, res, next) => {
    const o = req.get("origin") || req.get("referer") || "";
    if (o && !o.startsWith(cfg.BASE_URL)) return res.status(403).send("forbidden");
    const v = viewerOf(req), ch = v && db.getChannel(v.uid);
    if (!ch || !ch.enabled || !packs.canSwitch(v.uid)) return next(); // same as a page that doesn't exist
    const from = db.getSetting(`pack:${v.uid}`) || packs.MAIN;
    const ok = packs.setForChannel(v.uid, String(req.body.pack || ""));
    const to = db.getSetting(`pack:${v.uid}`) || packs.MAIN;
    if (ok && from !== to) try { db.raw.prepare(`INSERT INTO pack_switches (channel, at, from_pack, to_pack) VALUES (?, ?, ?, ?)`).run(String(v.uid), Date.now(), from, to); } catch (e) { console.error("[hub] pack_switches:", e.message); }
    const name = packs.forChannel(v.uid)?.name || packs.MAIN_NAME;
    if (ok) console.log(`[hub] ${ch.login} switched creature pack to ${name}`);
    res.redirect(303, `/hub?${ok ? "ok=1&" : ""}m=${encodeURIComponent(ok ? `Creature pack saved: ${name}, starting from the next spawn.` : "That pack isn't available.")}`);
  });

  app.post("/hub/timer", form, (req, res) => {
    const o = req.get("origin") || req.get("referer") || "";
    if (o && !o.startsWith(cfg.BASE_URL)) return res.status(403).send("forbidden");
    const v = viewerOf(req);
    if (!v) return res.redirect(303, "/login?next=/hub");
    const ch = db.getChannel(v.uid);
    if (!ch || !ch.enabled) return res.redirect(303, "/hub");
    const g = require("../shared/game"), ok = g.setSpawnMinutes(v.uid, req.body.min);
    if (ok) console.log(`[hub] ${ch.login} set spawn timer to ${g.spawnMinutes(v.uid)} min`);
    res.redirect(303, `/hub?${ok ? "ok=1&" : ""}m=${encodeURIComponent(ok ? `Spawn timer saved: every ${g.spawnMinutes(v.uid)} minutes, starting from the next spawn.` : `Pick ${g.SPAWN_MIN} to ${g.SPAWN_MAX} minutes.`)}`);
  });

  app.post("/referrals/launch", form, async (req, res) => {
    const o = req.get("origin") || req.get("referer") || "";
    if (o && !o.startsWith(cfg.BASE_URL)) return res.status(403).send("forbidden");
    const v = viewerOf(req);
    if (!v) return res.redirect(303, "/login?next=/hub");
    const r = ref.launch(v.uid, pool.spawns, req.body.hours);
    res.redirect(303, `/hub?${r.ok ? "ok=1&" : ""}m=${encodeURIComponent(r.ok ? `Legendary Takeover started! Every deviation in your chat is a Legendary until ${r.endsAt}. ${r.left} hour${r.left === 1 ? "" : "s"} left.` : r.error)}`);
  });

  app.get("/admin/referrals", (req, res) => {
    const v = viewerOf(req); if (!isOwner(v)) return res.redirect("/login?next=/admin/referrals");
    const list = ref.all();
    res.set("Cache-Control", "no-store").send(page("Referrals admin", `${CSS}<h1>Referrals</h1><p class="muted">Private page. ${list.length} referred channel${list.length === 1 ? "" : "s"}, ${list.filter((r) => r.qualified_at).length} rewarded.</p>
<table class="fz-list"><tr><th>New streamer</th><th>Referred by</th><th>How</th><th>Joined</th><th>Caught</th><th>Rewarded</th><th>Status</th></tr>${list.map((r) => `<tr><td>${esc(r.display_name || r.new_login)}</td><td>${esc(r.referrer_login)}</td><td>${esc(r.via)}</td><td>${new Date(r.at).toLocaleDateString("en-US")}</td><td>${Math.min(r.caught, ref.GOAL)}/${ref.GOAL}</td><td>${r.qualified_at ? new Date(r.qualified_at).toLocaleDateString("en-US") : ""}</td><td>${r.enabled ? "running" : "removed"}</td></tr>`).join("") || `<tr><td colspan="7" class="muted">No referrals yet.</td></tr>`}</table>`));
  });
};
