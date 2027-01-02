// giftcardweb.js — website side of the Streamer Gift Card Rewards (B 2026-12-26; rules + logic in shared/giftcard.js):
//   /hub/giftcard            the streamer's own tracker (Streamer Hub tab)
//   /giftcards               Streamer Hub tab "Everyone's progress" (B 2027-01-02): one line per streamer, tap to open. Every streamer with the game sees it;
//                            payout states, excluded referrals and the owner links are only in the owner's copy. Others land on /hub/giftcard
//   /admin/giftcards         owner page: everyone's status, payouts (mark sent / reject / reopen), raise the payout limit
//   /admin/giftcards/:login  owner detail: their referred streamers + new players (Twitch account age), exclude/include
const db = require("../shared/db");
const gc = require("../shared/giftcard");
const twitch = require("../shared/twitch");

module.exports = function mountGiftcards(app, { page, esc, fmt, viewerOf, isOwner, cfg, express, tabs }) {
  const form = express.urlencoded({ extended: false, limit: "2kb" });
  const R = gc.RULES;
  const day = (t) => t ? new Date(t).toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric" }) : "—";
  const nameOf = (uid) => { const p = db.raw.prepare(`SELECT display, login FROM players WHERE user_id=?`).get(String(uid)); const c = db.getChannel(uid); return { display: c?.display_name || p?.display || c?.login || p?.login || String(uid), login: c?.login || p?.login || "" }; };
  const bar = (n, of) => `<div class="gcbar"><div style="width:${Math.min(100, Math.round((n / of) * 100))}%"></div></div>`;
  const CSS = `<style>.gcbar{background:#1b2530;border-radius:6px;height:10px;max-width:520px;overflow:hidden;margin:4px 0 2px}.gcbar div{background:#22c55e;height:100%}
.gcstep{margin:0 0 16px}.gcstep h3{margin:0;font-size:1.05rem}.gcok{color:#22c55e;font-weight:700}.gcstate{padding:12px 14px;border-radius:10px;background:#1f2933;border-left:4px solid #fbbf24;margin:0 0 14px}
.gcstate.win{border-color:#22c55e}.gcstate.no{border-color:#ef4444}table.gc{border-collapse:collapse;width:100%}table.gc td,table.gc th{padding:6px 8px;border-bottom:1px solid #2c3644;text-align:left;vertical-align:top}
.gcform{display:inline}.gcform input[type=text]{padding:4px;width:150px}.gcform button{padding:3px 8px}</style>`;
  const sameOrigin = (req) => { const o = req.get("origin") || req.get("referer") || ""; return !o || o.startsWith(cfg.BASE_URL); };

  const RULES_HTML = `<ol style="line-height:1.6;margin:0;padding-left:20px">
<li><b>Refer ${R.streamers} new streamers.</b> Referrals you already have count, and each referral counts once.</li>
<li><b>Each of the ${R.streamers} streamers you refer reaches ${R.streamerGoal} total captures</b> in their own channel. Captures they already have count.</li>
<li><b>Bring in ${R.players} new players through your own stream.</b> Your referred streamers don't need to bring in any.</li>
<li>A <b>new player</b> is a real Twitch account that had never played before, made their first catch in your channel, and got ${R.playerCatches}+ catches across ${R.playerDays}+ different days within ${R.windowDays} days. Later catches on the 24/7 stream count. New players count from <b>Dec 26, 2026</b> on (first catch on or after that day).</li>
<li>Limited to the <b>first ${gc.cap()} payouts</b> total across all streamers. We may extend the program with more payouts, but we'll never lower the limit.</li>
<li>Rewards are sent after a <b>${R.holdDays}-day check</b> that all ${R.streamers} referred streamers still have the game active. For existing referrals, the ${R.holdDays} days start when they added the game. No self-referrals or alts.</li></ol>`;

  function stateBox(s) {
    const left = gc.slotsLeft();
    if (s.state === "earned") return `<div class="gcstate win">🎉 <b>You earned the ${R.prize}!</b> (payout #${s.payout.slot}) Message Bones on <a href="${esc(cfg.DISCORD_URL)}">Discord</a> to pick your card.</div>`;
    if (s.state === "sent") return `<div class="gcstate win">✅ <b>Your gift card was sent</b> on ${day(s.payout.sent_at)}${s.payout.card ? ` (${esc(s.payout.card)})` : ""}. Thank you for growing DeviationHunt!</div>`;
    if (s.state === "rejected") return `<div class="gcstate no">This reward wasn't approved${s.payout.note ? `: ${esc(s.payout.note)}` : ""}. Questions? Message Bones on <a href="${esc(cfg.DISCORD_URL)}">Discord</a>.</div>`;
    if (s.state === "complete" && !left) return `<div class="gcstate no">You finished every step, but all ${gc.cap()} payouts have been claimed. If we add more payouts, you'll be first in line.</div>`;
    if (s.state === "waiting") return `<div class="gcstate">⏳ <b>All steps done!</b> 30-day check on <b>${day(s.checkAt)}</b>: if all ${R.streamers} streamers still have the game then, the reward is yours. ${left} of ${gc.cap()} payouts left.</div>`;
    return `<div class="gcstate">💵 <b>${left} of ${gc.cap()} payouts left.</b> Finish all three steps below to earn a ${R.prize}.</div>`;
  }

  // ---------- the streamer's tracker ----------
  app.get("/hub/giftcard", (req, res) => {
    const v = viewerOf(req), T = "Gift Card Rewards — Streamer Hub", H = `<h1>🎙️ Streamer Hub</h1>`;
    const intro = `<div class="card"><h2 style="margin-top:0">💵 Streamer Referral Rewards: ${R.prize}, from anywhere</h2>${RULES_HTML}</div>`;
    if (!v) return res.send(page(T, `${CSS}${H}<p><a class="btn" href="/login?next=/hub/giftcard">Sign in with Twitch</a> to see your progress.</p>${intro}`));
    const ch = db.getChannel(v.uid);
    if (!ch || !ch.enabled) return res.set("Cache-Control", "no-store").send(page(T, `${CSS}${H}<p>The Streamer Hub is for streamers who run DeviationHunt. <a href="/streamers">Add it to your channel</a> first, then come back here.</p>${intro}`));
    try { gc.settle(); } catch (e) { console.error("[giftcard] settle", e.message); }
    const s = gc.status(v.uid);
    const refRows = s.referred.map((r) => `<tr><td>${esc(r.display_name || r.new_login)}${r.excluded ? " <small>(not counted)</small>" : ""}</td><td>${day(r.addedAt)}</td><td>${r.caught >= R.streamerGoal ? `<span class="gcok">✅ ${fmt(r.caught)}</span>` : `${fmt(r.caught)}/${R.streamerGoal}`}</td><td>${r.enabled ? "running" : "removed"}</td></tr>`).join("");
    // each counted new player with the proof of rule 4: catches + different days in their first 10 days (B 2026-12-26)
    const np = s.newPlayers.map((p) => `<li>✅ ${esc(nameOf(p.user_id).display)}: first catch ${day(p.firstAt)} · ${p.catches} catches on ${p.days} different days in the first ${R.windowDays} days</li>`).join("");
    const pend = s.pending.map((p) => `<li>${esc(nameOf(p.user_id).display)}: ${p.catches}/${R.playerCatches} catches, ${p.days}/${R.playerDays} days — until ${day(p.endsAt)}</li>`).join("");
    res.set("Cache-Control", "no-store").send(page(T, `${CSS}${H}${tabs(v.uid, "giftcard")}<h2 style="margin-top:0">💵 ${R.prize[0].toUpperCase() + R.prize.slice(1)}</h2>${stateBox(s)}
<p><a href="/giftcards">See everyone's progress →</a></p>
<div class="card">
<div class="gcstep"><h3>1. Streamers referred: ${s.steps.streamers}/${R.streamers} ${s.steps.streamers >= R.streamers ? "✅" : ""}</h3>${bar(s.steps.streamers, R.streamers)}<small class="muted">Your link: <code>${esc(cfg.BASE_URL)}/r/${esc(v.login)}</code> (or they type <code>!join ${esc(v.login)}</code> in the bot's chat)</small></div>
<div class="gcstep"><h3>2. Referred streamers at ${R.streamerGoal} catches: ${s.steps.at100}/${R.streamers} ${s.steps.at100 >= R.streamers ? "✅" : ""}</h3>${bar(s.steps.at100, R.streamers)}<small class="muted">Only streamers who still have the game count here.</small></div>
<div class="gcstep"><h3>3. New players from your stream: ${s.steps.players}/${R.players} ${s.steps.players >= R.players ? "✅" : ""}</h3>${bar(s.steps.players, R.players)}<small class="muted">Each needs ${R.playerCatches}+ catches on ${R.playerDays}+ different days within ${R.windowDays} days of their first catch.</small>${np ? `<ul style="margin:6px 0 0">${np}</ul>` : ""}</div>
<div class="gcstep" style="margin:0"><h3>4. ${R.holdDays}-day check: ${s.checkAt ? (Date.now() >= s.checkAt ? "passed ✅" : `on ${day(s.checkAt)}`) : `starts when ${R.streamers} of your streamers reach ${R.streamerGoal} catches`}</h3></div>
</div>
${s.referred.length ? `<div class="card"><h2 style="margin-top:0">Streamers you referred</h2><table class="gc"><tr><th>Streamer</th><th>Added the game</th><th>Captures</th><th>Status</th></tr>${refRows}</table></div>` : ""}
${pend ? `<div class="card"><h2 style="margin-top:0">New players on their way</h2><p class="muted">First catch was in your chat; they count once they reach ${R.playerCatches} catches on ${R.playerDays} different days within ${R.windowDays} days.</p><ul>${pend}</ul></div>` : ""}
${intro}`));
  });

  // ---------- owner pages ----------
  const owner = (req, res, next) => { const v = viewerOf(req); if (!isOwner(v)) return res.redirect("/login?next=" + encodeURIComponent(req.originalUrl)); next(); };
  const STATE = { progress: "In progress", waiting: "Waiting for 30-day check", complete: "Finished (no payout left)", earned: "🎉 EARNED — send card", sent: "✅ Sent", rejected: "❌ Rejected" };

  // everyone with progress, plus streamers with no referrals whose new players are still on their way (B 2026-12-26)
  const allProgress = () => {
    const list = gc.everyone(), have = new Set(list.map((s) => s.uid)), bot = String(db.getBotAccount()?.user_id || "");
    for (const uid of gc.playersByChannel().keys()) {
      if (have.has(uid) || uid === bot || !db.getChannel(uid)?.enabled) continue;
      const s = gc.status(uid);
      if (s.newPlayers.length || s.pending.length) list.push(s);
    }
    return list;
  };

  // the compact tracker (B 2026-12-26: "a simple way to track this on a url with everything condensed")
  app.get("/giftcards", (req, res) => {
    const v = viewerOf(req);
    if (!v) return res.redirect("/login?next=/giftcards");
    const own = isOwner(v);
    if (!own && !db.getChannel(v.uid)?.enabled) return res.redirect("/hub/giftcard");
    try { gc.settle(); } catch (e) { console.error("[giftcard] settle", e.message); }
    const pct = (s) => Math.round((s.steps.streamers / R.streamers + s.steps.at100 / R.streamers + s.steps.players / R.players) / 3 * 100);
    // ranking (B 2027-01-02: top 10 numbered, they move up as their % goes up): finished first, in the order they finished, then the 30-day
    // check by date, then by %. Same % = more captures in referred channels, then new players on the way. A refused payout holds no place.
    const TIER = { earned: 0, sent: 0, complete: 1, waiting: 2, progress: 3, rejected: 4 };
    const near = (s) => s.counted.reduce((t, x) => t + Math.min(x.caught, R.streamerGoal), 0) / (R.streamers * R.streamerGoal);
    const way = (s) => s.pending.reduce((t, x) => t + Math.min(x.catches / R.playerCatches, 1) + Math.min(x.days / R.playerDays, 1), 0);
    const ranked = allProgress().sort((a, b) => TIER[a.state] - TIER[b.state] || (a.payout && b.payout ? a.payout.slot - b.payout.slot : 0) || (a.state !== "progress" ? (a.checkAt || 0) - (b.checkAt || 0) : 0)
      || pct(b) - pct(a) || near(b) - near(a) || way(b) - way(a) || nameOf(a.uid).display.localeCompare(nameOf(b.uid).display));
    const top = gc.cap(), rank = new Map(ranked.filter((s) => s.state !== "rejected").slice(0, top).map((s, i) => [s.uid, i + 1]));
    // streamers see progress only: whether a card was earned, sent, refused or not available is between that streamer and B
    const pub = (s) => (own ? s : { ...s, payout: null, state: s.allButWait && Date.now() < s.checkAt ? "waiting" : s.allButWait ? "done" : "progress", referred: s.referred.filter((x) => !x.excluded) });
    const list = ranked.filter((s) => own || s.state !== "rejected").map(pub);
    const n = (st) => list.filter((s) => s.state === st).length;
    const short = (t) => new Date(t).toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric" });
    const cell = (label, x, of, more = "") => `<span class="gtn${x >= of ? " done" : ""}"><b>${x}/${of}</b> <small>${label}${more}</small></span>`;
    const chips = (a) => (a.length ? `<div class="gtc">${a.join("")}</div>` : `<div class="muted">None yet</div>`);
    const chip = (cls, name, info) => `<span class="${cls}">${esc(name)} <small>${info}</small></span>`;
    let cut = false;
    const rows = list.map((s) => {
      const who = nameOf(s.uid), at = rank.get(s.uid), line = !at && !cut ? ((cut = true), `<div class="gtcut">Not in the top ${top} yet</div>`) : "";
      const tag = { earned: "Send card", waiting: `Check ${short(s.checkAt || 0)}`, complete: "No payout left", sent: "Sent", rejected: "Rejected", done: "All steps done", progress: `${pct(s)}%` }[s.state];
      const refs = s.referred.map((r) => chip(r.excluded || !r.enabled ? "off" : r.caught >= R.streamerGoal ? "ok" : "", r.display_name || r.new_login, r.excluded ? "not counted" : !r.enabled ? "removed the game" : r.caught >= R.streamerGoal ? `✓ ${fmt(r.caught)}` : `${fmt(r.caught)}/${R.streamerGoal}`));
      const pl = [...s.newPlayers.map((x) => chip("ok", nameOf(x.user_id).display, "✓")), ...s.pending.map((x) => chip("", nameOf(x.user_id).display, `${x.catches}/${R.playerCatches} catches, ${x.days}/${R.playerDays} days, until ${short(x.endsAt)}`))];
      return `${line}<details class="gt ${s.state}"><summary>${at ? `<span class="gtr" title="Place ${at} of ${top}">${at}</span>` : `<span class="gtr no">–</span>`}<span class="gtw">${esc(who.display)}${s.uid === String(v.uid) ? ` <small class="gty">you</small>` : ""}</span><span class="gts">${tag}</span><span class="gtx">${cell("referred", s.steps.streamers, R.streamers)}${cell(`at ${R.streamerGoal}`, s.steps.at100, R.streamers)}${cell("new players", s.steps.players, R.players, s.pending.length ? ` <i>+${s.pending.length} on the way</i>` : "")}</span></summary>
<div class="gtd"><b>Referred streamers</b>${chips(refs)}<b>New players</b>${chips(pl)}<b>${R.holdDays}-day check</b><div>${s.checkAt ? (Date.now() >= s.checkAt ? "Passed" : short(s.checkAt)) : "Not started"}</div>${own ? `<a href="/admin/giftcards/${encodeURIComponent(who.login)}">Check for alts or exclude someone</a>` : ""}</div></details>`;
    }).join("");
    res.set("Cache-Control", "no-store").set("X-Robots-Tag", "noindex").send(page("Gift Card Progress — Streamer Hub", `<style>
.gtsum{display:flex;flex-wrap:wrap;gap:6px 22px;margin:0 0 14px}.gt{background:#1f2933;border-radius:10px;margin:0 0 8px;border-left:4px solid #3a4757}.gt.earned{border-color:#22c55e;background:#17352a}.gt.waiting{border-color:#fbbf24}.gt.done{border-color:#22c55e}.gtr{flex:none;width:30px;height:30px;line-height:30px;text-align:center;border-radius:50%;background:#fbbf24;color:#0d1319;font-weight:800}.gtr.no{background:#2c3644;color:#9fb0c0}.gtcut{display:flex;align-items:center;gap:12px;margin:18px 0 10px;color:#9fb0c0;font-weight:600}.gtcut::before,.gtcut::after{content:"";flex:1;border-top:1px dashed #3a4757}.gt.done .gts{color:#22c55e}.gty{background:#9147ff;color:#fff;border-radius:999px;padding:1px 8px;margin-left:4px;font-weight:700}.gt.sent,.gt.rejected{opacity:.65}
.gt summary{display:flex;flex-wrap:wrap;align-items:center;gap:4px 14px;padding:10px 14px;cursor:pointer;list-style:none}.gt summary::-webkit-details-marker{display:none}.gtw{font-weight:700;flex:1 1 150px;min-width:0;overflow-wrap:anywhere}.gts{order:3;min-width:84px;text-align:right;font-weight:600;color:#fbbf24}.gt.earned .gts,.gt.sent .gts{color:#22c55e}
.gtx{order:2;display:flex;gap:16px}.gtn{white-space:nowrap}.gtn i{color:#fbbf24;font-style:normal}.gtn.done b{color:#22c55e}.gtd{padding:4px 14px 14px;display:grid;gap:6px}.gtc{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px}.gtc span{background:#0f151c;border:1px solid #3a4757;border-radius:999px;padding:2px 10px;overflow-wrap:anywhere}.gtc .ok{border-color:#22c55e}.gtc .off{opacity:.55}
@media(max-width:640px){.gts{order:2}.gtx{order:3;width:100%;flex-wrap:wrap;gap:2px 16px}}</style>
<h1>🎙️ Streamer Hub</h1>${tabs(v.uid, "giftall")}<h2 style="margin-top:0">💵 Gift card: everyone's progress</h2><div class="gtsum">${own ? `<span><b>${gc.slotsUsed()}/${gc.cap()}</b> payouts used</span><span><b>${n("earned")}</b> to send</span>` : ""}<span><b>${n("waiting")}</b> in ${R.holdDays}-day check</span><span><b>${n("progress")}</b> in progress</span>${own ? `<a href="/admin/giftcards">Manage payouts</a>` : `<a href="/hub/giftcard">Your progress and the rules</a>`}</div>
<p style="margin-top:0"><b>Only the first ${top} streamers get paid</b>: the first ${top} to finish every step and pass the ${R.holdDays}-day check. Places 1–${top} show who is closest right now: when your progress goes up, you move up.</p>
${rows || `<p class="muted">Nobody has any progress yet.</p>`}
<p class="muted">Tap a streamer to see who counts. This page refreshes every 2 minutes.${own ? " Streamers see this list too, without the payouts, the exclude links or anyone you excluded; those are only in your copy." : ""}</p>
<script>setInterval(function(){if(!document.hidden&&!document.querySelector("details[open]"))location.reload()},120000)</script>`));
  });

  app.get("/admin/giftcards", owner, (req, res) => {
    try { gc.settle(); } catch (e) { console.error("[giftcard] settle", e.message); }
    const list = allProgress().sort((a, b) => (b.payout ? 1 : 0) - (a.payout ? 1 : 0) || (b.steps.streamers + b.steps.at100 + b.steps.players) - (a.steps.streamers + a.steps.at100 + a.steps.players));
    const rows = list.map((s) => { const n = nameOf(s.uid); return `<tr><td><a href="/admin/giftcards/${esc(n.login)}">${esc(n.display)}</a></td><td>${s.steps.streamers}/${R.streamers} <small>(${s.counted.length} total)</small></td><td>${s.steps.at100}/${R.streamers}</td><td>${s.steps.players}/${R.players} <small>(+${s.pending.length} on the way)</small></td><td>${s.checkAt ? day(s.checkAt) : "—"}</td><td>${STATE[s.state] || s.state}${s.payout ? ` <small>#${s.payout.slot}</small>` : ""}</td></tr>`; }).join("");
    const pays = gc.allPayouts().map((p) => { const n = nameOf(p.referrer_uid); return `<tr><td>#${p.slot}</td><td><a href="/admin/giftcards/${esc(n.login)}">${esc(n.display)}</a></td><td>${day(p.earned_at)}</td><td>${STATE[p.status] || p.status}${p.sent_at ? ` ${day(p.sent_at)}` : ""}${p.card ? `<br><small>${esc(p.card)}</small>` : ""}${p.note ? `<br><small>${esc(p.note)}</small>` : ""}</td><td>
<form class="gcform" method="post" action="/admin/giftcards/pay"><input type="hidden" name="uid" value="${esc(p.referrer_uid)}"><input type="text" name="card" placeholder="Card / note" maxlength="120"> <button name="do" value="sent">Mark sent</button> <button name="do" value="rejected">Reject</button> <button name="do" value="earned">Reopen</button></form></td></tr>`; }).join("");
    const msg = req.query.m ? `<div class="note ok">${esc(String(req.query.m).slice(0, 200))}</div>` : "";
    res.set("Cache-Control", "no-store").send(page("Gift card rewards", `${CSS}<h1>💵 Gift Card Rewards</h1><p class="muted">Private page. <a href="/giftcards">Compact tracker</a>. ${gc.slotsUsed()} of ${gc.cap()} payouts used. Streamers see their own progress at <a href="/hub/giftcard">/hub/giftcard</a>; <code>!ccreferral</code> in their chat.</p>${msg}
<div class="card"><h2 style="margin-top:0">Payouts</h2>${pays ? `<table class="gc"><tr><th>#</th><th>Streamer</th><th>Earned</th><th>Status</th><th></th></tr>${pays}</table>` : `<p class="muted">Nobody has finished yet.</p>`}
<form method="post" action="/admin/giftcards/cap" style="margin-top:12px">Payout limit: <input type="number" name="cap" min="${gc.cap() + 1}" value="${gc.cap() + 5}" style="width:80px;padding:4px"> <button>Raise limit</button> <small class="muted">(can only go up)</small></form></div>
<div class="card"><h2 style="margin-top:0">Everyone's progress</h2>${rows ? `<table class="gc"><tr><th>Streamer</th><th>Referred</th><th>At ${R.streamerGoal}</th><th>New players</th><th>30-day check</th><th>Status</th></tr>${rows}</table>` : `<p class="muted">No progress yet.</p>`}</div>
<div class="card"><h2 style="margin-top:0">Rules</h2>${RULES_HTML}</div>`));
  });

  // Twitch account ages for the alt check (cached 6h)
  const ageCache = new Map();
  async function accountAges(ids) {
    const need = ids.filter((id) => { const c = ageCache.get(id); return !c || Date.now() - c.at > 6 * 3600e3; });
    for (let i = 0; i < need.length; i += 100) {
      const q = need.slice(i, i + 100).map((id) => `id=${encodeURIComponent(id)}`).join("&");
      try { const r = await twitch.helix("GET", `/users?${q}`, { as: "app" }); for (const u of r.data || []) ageCache.set(u.id, { at: Date.now(), created: Date.parse(u.created_at) }); } catch (e) { console.error("[giftcard] users", e.message); }
    }
    return Object.fromEntries(ids.map((id) => [id, ageCache.get(id)?.created || null]));
  }

  app.get("/admin/giftcards/:login", owner, async (req, res) => {
    const p = db.q.getPlayerByLogin.get(String(req.params.login).toLowerCase());
    const ch = p ? null : db.raw.prepare(`SELECT broadcaster_id FROM channels WHERE login=?`).get(String(req.params.login).toLowerCase());
    const uid = p?.user_id || ch?.broadcaster_id;
    if (!uid) return res.status(404).send(page("Not found", "<h1>Not found</h1>"));
    const s = gc.status(uid), n = nameOf(uid);
    const ages = await accountAges(s.players.map((x) => x.user_id));
    const exBtn = (kind, id, on) => `<form class="gcform" method="post" action="/admin/giftcards/exclude"><input type="hidden" name="kind" value="${kind}"><input type="hidden" name="id" value="${esc(id)}"><input type="hidden" name="back" value="${esc(n.login)}"><button name="on" value="${on ? 1 : 0}">${on ? "Exclude" : "Count again"}</button></form>`;
    const refRows = s.referred.map((r) => `<tr><td>${esc(r.display_name || r.new_login)}</td><td>${esc(r.via)}</td><td>${day(r.addedAt)}</td><td>${fmt(r.caught)}</td><td>${r.enabled ? "running" : "removed"}</td><td>${r.excluded ? "excluded " : ""}${exBtn("channels", r.new_bid, !r.excluded)}</td></tr>`).join("");
    const plRows = s.players.map((x) => { const a = ages[x.user_id], young = a && x.firstAt - a < 7 * 864e5; return `<tr><td>${esc(nameOf(x.user_id).display)}</td><td>${day(x.firstAt)}</td><td>${x.catches} catches · ${x.days} days</td><td>${x.qualified ? "✅ counts" : x.open ? "on the way" : "didn't make it"}</td><td>${a ? day(a) : "?"}${young ? ` <b style="color:#ef4444">new account</b>` : ""}</td><td>${x.excluded ? "excluded " : ""}${exBtn("players", x.user_id, !x.excluded)}</td></tr>`; }).join("");
    res.set("Cache-Control", "no-store").send(page(`Gift card — ${n.display}`, `${CSS}<p><a href="/admin/giftcards">← All streamers</a></p><h1>💵 ${esc(n.display)}</h1>${stateBox(s)}
<p>Referred ${s.steps.streamers}/${R.streamers} · at ${R.streamerGoal}: ${s.steps.at100}/${R.streamers} · new players ${s.steps.players}/${R.players} · 30-day check ${s.checkAt ? day(s.checkAt) : "—"}</p>
<div class="card"><h2 style="margin-top:0">Referred streamers</h2>${refRows ? `<table class="gc"><tr><th>Streamer</th><th>How</th><th>Added</th><th>Captures</th><th>Status</th><th></th></tr>${refRows}</table>` : `<p class="muted">None.</p>`}</div>
<div class="card"><h2 style="margin-top:0">Players whose first catch was in this chat</h2><p class="muted">"New account" = Twitch account made less than 7 days before its first catch: check it isn't an alt.</p>${plRows ? `<table class="gc"><tr><th>Player</th><th>First catch</th><th>First ${R.windowDays} days</th><th>Counts?</th><th>Twitch account made</th><th></th></tr>${plRows}</table>` : `<p class="muted">None.</p>`}</div>`));
  });

  app.post("/admin/giftcards/exclude", owner, form, (req, res) => {
    if (!sameOrigin(req)) return res.status(403).send("forbidden");
    const kind = req.body.kind === "channels" ? "channels" : "players";
    gc.setExcluded(kind, String(req.body.id || ""), req.body.on === "1");
    res.redirect(303, `/admin/giftcards/${encodeURIComponent(String(req.body.back || ""))}`);
  });
  app.post("/admin/giftcards/pay", owner, form, (req, res) => {
    if (!sameOrigin(req)) return res.status(403).send("forbidden");
    const st = ["sent", "rejected", "earned"].includes(req.body.do) ? req.body.do : null, note = String(req.body.card || "").slice(0, 120);
    if (st) gc.setPayout(req.body.uid, st === "sent" ? { status: st, sent_at: Date.now(), card: note || null } : st === "rejected" ? { status: st, note: note || null } : { status: st, sent_at: null });
    res.redirect(303, "/admin/giftcards?m=" + encodeURIComponent(st ? `Saved: ${st}` : "Nothing changed"));
  });
  app.post("/admin/giftcards/cap", owner, form, (req, res) => {
    if (!sameOrigin(req)) return res.status(403).send("forbidden");
    const ok = gc.raiseCap(req.body.cap);
    res.redirect(303, "/admin/giftcards?m=" + encodeURIComponent(ok ? `Payout limit is now ${gc.cap()}` : "The limit can only go up"));
  });
};
