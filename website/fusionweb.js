// fusionweb.js — the website side of Deviation Fusion (B 2026-12-03): /fusion builder (left parent · up to 3 middle ·
// right parent, then the Fuse button and a 5-minute countdown on the fusion board), /fusion/<id> board, the $9.99/month
// Unlimited Fusion Package (Stripe), owner pages /fusion/admin (reverse a flawed fusion) and /admin/subs, and
// /report/subs.json for B's daily subscriber update.
const crypto = require("crypto");
const db = require("../shared/db");
const fusion = require("./fusion");
const stripe = require("./stripe");

// sha-256 of the token the daily-update task uses (the token itself is only in that scheduled task)
const REPORT_HASH = "0e9de340083b47d5323f5cf0cd35c12f906d36d049b43dae68cd38c3b5fc35f5";

module.exports = function mountFusion(app, { page, esc, fmt, viewerOf, isOwner, cfg, fusionData, express }) {
  const form = express.urlencoded({ extended: false, limit: "2kb" });
  const sameSite = (req) => { const o = req.get("origin") || req.get("referer") || ""; return !o || o.startsWith(cfg.BASE_URL); };
  setInterval(() => { try { fusion.finishDue(); } catch (e) { console.warn("[fusion] finish failed:", e.message); } }, 5000).unref();

  const CSS = `<style>
.fz-cols{display:grid;grid-template-columns:1fr 1.1fr 1fr;gap:14px;align-items:start}
@media (max-width:860px){.fz-cols{grid-template-columns:1fr}}
.fz-col{background:var(--card,#1f2630);border:1px solid #2c3644;border-radius:14px;padding:12px}
.fz-col h3{margin:0 0 8px;font-size:1rem;text-align:center}
.fz-col.mid{border-color:#7c3aed;box-shadow:0 0 0 1px #7c3aed55 inset}
.fz-col select{width:100%;padding:8px;border-radius:8px;background:#0f141b;color:inherit;border:1px solid #334155;margin-bottom:8px}
.fz-card{display:flex;gap:10px;align-items:center;background:#111821;border-radius:10px;padding:8px;min-height:64px}
.fz-card img{width:56px;height:56px;object-fit:contain}
.fz-card .n{font-weight:700}.fz-card .s{font-size:.8rem;color:var(--muted,#9aa7b5)}
.fz-card.empty{justify-content:center;color:var(--muted,#9aa7b5);font-size:.85rem}
.fz-board{margin-top:16px;background:#0f141b;border:1px solid #334155;border-radius:14px;padding:14px}
.fz-board h2{margin-top:0}
.fz-odds{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}
.fz-res{background:#141c26;border-radius:10px;padding:10px}
.fz-res b.pc{color:#a78bfa;font-size:1.3rem}
.fz-res ul{margin:6px 0 0;padding-left:18px;font-size:.85rem}
.fz-go{display:block;margin:16px auto 0;font-size:1.2rem;padding:12px 34px;border-radius:999px;border:0;background:linear-gradient(90deg,#0ea5e9,#a855f7);color:#fff;font-weight:800;cursor:pointer}
.fz-go:disabled{opacity:.4;cursor:not-allowed}
.fz-clock{font-size:3rem;font-weight:800;text-align:center;letter-spacing:.05em;color:#c4b5fd;font-variant-numeric:tabular-nums}
.fz-used{opacity:.55;position:relative}.fz-used:after{content:"used up";position:absolute;right:8px;top:6px;font-size:.7rem;color:#fca5a5}
.fz-new{border:2px solid #a855f7;box-shadow:0 0 30px #a855f766}
.fz-sub{max-width:640px;margin:12px auto;text-align:center}
.fz-list td,.fz-list th{padding:4px 8px;font-size:.85rem;text-align:left}
.fz-zero{color:#fca5a5}.fz-one{color:#86efac}
</style>`;
  const card = (v, cls = "") => v ? `<div class="fz-card ${cls}"><img src="${esc(v.img)}" alt=""><div><div class="n">${esc(v.name)}${v.variant ? ` <span class="s">✨ ${esc(v.variant)}</span>` : ""}</div><div class="s">${v.skill}/${v.act} · ${v.traits.map((t) => esc(t || "—")).join(" · ")}</div><div class="s">🧬 ${v.fuseLeft} fusion${v.fuseLeft === 1 ? "" : "s"} left</div></div></div>` : `<div class="fz-card empty">Empty</div>`;
  const pct = (x) => `${Math.round(x * 100)}%`;
  const oddsHtml = (b) => `<p class="muted" style="margin-top:0">${esc(b.why)} · Skill ${b.skill[0]}–${b.skill[1]} · Activity ${b.act[0]}–${b.act[1]}${b.top ? " (two 5/5 parents: 5/5, 1 in 2,000 comes out lower)" : ""}</p><div class="fz-odds">${b.results.map((r) => `<div class="fz-res"><b class="pc">${pct(r.chance)}</b> ${esc(r.name)}${r.variant ? ` ✨ ${esc(r.variant)}` : ""}<ul>${r.traits.map((t) => t.options.length ? t.options.map((o) => `<li>Slot ${t.slot}: <b>${esc(o.name)}</b> — ${o.chance ? pct(o.chance) : "can't carry over"} <span class="muted">(${esc(o.why)})</span></li>`).join("") : `<li class="muted">Slot ${t.slot}: empty</li>`).join("")}</ul></div>`).join("")}</div>`;

  function fusionGate(v) {
    if (isOwner(v)) return { ok: true, owner: true };
    return { ok: stripe.isSubscribed(v.uid) };
  }

  // ---------- the Fusion page ----------
  app.get("/fusion", async (req, res) => {
    try { fusion.finishDue(); } catch {}
    const f = await fusionData(), v = viewerOf(req);
    const img = f.image || "https://raw.githubusercontent.com/imb0n3s/ohdeviationhunt/main/ext/fusion.png";
    const msg = { thanks: "Thanks! Your Unlimited Fusion Package is active — it can take a few seconds to show up.", cancel: "Checkout cancelled — nothing was charged.", err: "Couldn't open Stripe. Try again in a minute.", portal: "Couldn't open the subscription page. Try again in a minute." }[String(req.query.sub || "")] || "";
    const errMsg = req.query.e ? String(req.query.e).slice(0, 200) : "";
    const lists = `${(f.excluded || []).length ? `<div class="card"><h2 style="margin-top:0">🚫 Can't be fused</h2><ul style="margin:0;padding-left:20px">${f.excluded.map((x) => `<li><b>${esc(x.name)}</b>${x.note ? ` <span class="muted">— ${esc(x.note)}</span>` : ""}</li>`).join("")}</ul></div>` : ""}
${(f.allowedVariants || []).length ? `<div class="card"><h2 style="margin-top:0">✅ Variations that can be fused</h2><p class="muted" style="margin-top:0">Only with the same kind of deviation they are on (in every slot).</p><ul style="margin:0;padding-left:20px">${f.allowedVariants.map((x) => `<li><b>${esc(x.deviation)}:</b> ${x.variants.map(esc).join(", ")}</li>`).join("")}</ul></div>` : ""}`;
    const rules = `<div class="card"><h2 style="margin-top:0">How fusing works</h2><ul style="margin:0;padding-left:20px">
<li>Pick one deviation on the <b>left</b> and one on the <b>right</b>; add up to <b>3 in the middle</b> (optional). Hit <b>Fuse</b> and the 5-minute countdown starts.</li>
<li>It comes out as one of the two outside deviations, 50/50 — a copy of one of them in the middle makes it 100% that one.</li>
<li>Skill and Activity land within 1 of the outside deviations' numbers.</li>
<li>A trait only one of them has carries over 60% of the time: +10% for every other deviation with the same trait in that slot or that has no traits at all, −10% for each with a different trait there. A trait both outside deviations have always carries over. Traits stay in their own type, and a variation's own trait stays on that variation.</li>
<li>The middle ones are used up. The outside two come back with <b>0 fusions left</b>; the new one has <b>1</b>.</li>
<li>Each fusion costs <b>${fmt(fusion.COST)} Starchrom</b> and needs the <b>Unlimited Fusion Package ($9.99/month)</b>.</li></ul></div>`;
    if (!v) return res.send(page("Fusion", `${CSS}<div class="fuse" style="text-align:center"><h1>${esc(f.title || "Deviation Fusion")}</h1><img src="${esc(img)}" alt="" style="width:100%;max-width:620px"><p><a class="btn" href="/login?next=/fusion">Sign in with Twitch to fuse</a></p></div>${rules}${lists}`));
    const me = db.q.getPlayer.get(v.uid);
    if (!me) return res.send(page("Fusion", `${CSS}<h1>Deviation Fusion</h1><p>You're signed in as <b>${esc(v.login)}</b>, but you haven't caught any deviations yet. Catch some with <kbd>!secure</kbd> first.</p>${rules}`));
    const gate = fusionGate(v), sub = stripe.subOf(v.uid), allowed = f.allowedVariants || [];
    const specs = fusion.mySpecimens(v.uid).map((sp) => ({ ...fusion.view(sp), why: fusion.whyNot(sp, allowed) }));
    const running = fusion.running(v.uid);
    const subBox = gate.owner ? `<p class="muted">Owner account: you can fuse without the package.</p>`
      : gate.ok ? `<div class="fz-sub card">💎 <b>Unlimited Fusion Package</b> active${sub?.cancel_at_end ? " (cancels at the end of this month)" : ""}${sub?.period_end ? ` · renews ${new Date(sub.period_end * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""} · <form method="post" action="/fusion/manage" style="display:inline"><button class="btn sm">Manage subscription</button></form></div>`
      : stripe.enabled() ? `<div class="fz-sub card"><h2 style="margin-top:0">💎 Unlimited Fusion Package — $9.99/month</h2><p>Fuse as often as you like while subscribed (each fusion still uses ${fmt(fusion.COST)} Starchrom). Paid by card through Stripe, sales tax added where it applies. Cancel anytime; refunds within 24 hours of buying.</p><form method="post" action="/fusion/subscribe"><button class="fz-go" style="margin-top:4px">Subscribe — $9.99/month</button></form><p class="muted">You can still try the board below to see the odds.</p></div>`
      : `<div class="fz-sub card">💎 The Unlimited Fusion Package is coming soon.</div>`;
    const opt = (s, role) => {
      const no = s.why || (role !== "mid" && s.fuseLeft < 1 ? "0 fusions left" : "");
      return `<option value="${s.id}"${no ? " disabled" : ""}>${esc(s.name)}${s.variant ? ` ✨${esc(s.variant)}` : ""} ${s.skill}/${s.act} · 🧬${s.fuseLeft}${no ? ` — ${esc(no)}` : ""}</option>`;
    };
    const select = (name, role) => `<select name="${name}" data-role="${role}"><option value="">— pick a deviation —</option>${specs.map((s) => opt(s, role)).join("")}</select><div class="slotcard" data-for="${name}">${card(null)}</div>`;
    const table = `<details class="card"><summary><b>Your deviations and their fusion chances</b> (${specs.filter((s) => s.fuseLeft > 0).length} with a fusion left, ${specs.filter((s) => s.fuseLeft < 1).length} with none)</summary><table class="fz-list"><tr><th>Deviation</th><th>Rating</th><th>Traits</th><th>Fusions left</th></tr>${specs.map((s) => `<tr><td>${esc(s.name)}${s.variant ? ` ✨${esc(s.variant)}` : ""}</td><td>${s.skill}/${s.act}</td><td>${s.traits.map((t) => esc(t || "—")).join(" · ")}</td><td class="${s.fuseLeft ? "fz-one" : "fz-zero"}">🧬 ${s.fuseLeft}${s.why ? ` <span class="muted">(${esc(s.why)})</span>` : ""}</td></tr>`).join("")}</table></details>`;
    const runHtml = running.length ? `<div class="card">⏳ Fusing now: ${running.map((r) => `<a href="/fusion/${r.id}">fusion #${r.id}</a>`).join(" · ")}</div>` : "";
    const past = fusion.forUser(v.uid, 10).filter((r) => r.status !== "running");
    const pastHtml = past.length ? `<div class="card"><h2 style="margin-top:0">Your recent fusions</h2><ul style="margin:0;padding-left:20px">${past.map((r) => { const x = JSON.parse(r.result).result; return `<li><a href="/fusion/${r.id}">#${r.id}</a> — ${esc(fusion.view({ ...x, id: 0, fuse_left: 1 }).name)} ${x.power}/${x.mood}${r.status === "reversed" ? " <span class=\"fz-zero\">(reversed)</span>" : ""}</li>`; }).join("")}</ul></div>` : "";
    const data = JSON.stringify(Object.fromEntries(specs.map((s) => [s.id, s]))).replace(/</g, "\\u003c");
    res.set("Cache-Control", "no-store").send(page("Fusion", `${CSS}<h1>🧬 Deviation Fusion</h1>
${msg ? `<div class="note ok">${esc(msg)}</div>` : ""}${errMsg ? `<div class="note err">${esc(errMsg)}</div>` : ""}${subBox}${runHtml}
<form method="post" action="/fusion/start" id="fzf" onsubmit="return confirm('Fuse for ${fusion.COST} Starchrom? The middle deviations are used up and the outside two keep 0 fusions.')">
<div class="fz-cols">
<div class="fz-col"><h3>⬅️ Left</h3>${select("a", "parent")}</div>
<div class="fz-col mid"><h3>Middle (up to 3, optional — used up)</h3>${select("m1", "mid")}${select("m2", "mid")}${select("m3", "mid")}</div>
<div class="fz-col"><h3>Right ➡️</h3>${select("b", "parent")}</div>
</div>
<div class="fz-board" id="board"><h2>Fusion board</h2><p class="muted">Pick a deviation on the left and on the right to see the odds.</p></div>
<button class="fz-go" id="go" disabled${gate.ok ? "" : ' title="Needs the Unlimited Fusion Package"'}>🧬 Fuse — ${fmt(fusion.COST)} Starchrom</button>
<p class="muted" style="text-align:center">${fmt(me.starchrom)} Starchrom${gate.ok ? "" : " · subscribe above to fuse"}</p>
</form>${table}${pastHtml}${rules}${lists}
<script>(function(){const S=${data},can=${gate.ok ? "true" : "false"},f=document.getElementById('fzf'),go=document.getElementById('go'),bd=document.getElementById('board');
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const card=v=>v?'<div class="fz-card"><img src="'+esc(v.img)+'" alt=""><div><div class="n">'+esc(v.name)+(v.variant?' <span class="s">✨ '+esc(v.variant)+'</span>':'')+'</div><div class="s">'+v.skill+'/'+v.act+' · '+v.traits.map(t=>esc(t||'—')).join(' · ')+'</div><div class="s">🧬 '+v.fuseLeft+' left</div></div></div>':'<div class="fz-card empty">Empty</div>';
const pct=x=>Math.round(x*100)+'%';let seq=0;
async function upd(){const val=n=>f.elements[n].value;const picked=['a','b','m1','m2','m3'].map(val);
 document.querySelectorAll('.slotcard').forEach(c=>c.innerHTML=card(S[val(c.dataset.for)]));
 // a deviation can only sit in one slot
 f.querySelectorAll('select').forEach(sel=>[...sel.options].forEach(o=>{if(!o.value)return;const S0=S[o.value],role=sel.dataset.role;const bad=(S0.why)||(role!=='mid'&&S0.fuseLeft<1);o.disabled=bad||(picked.includes(o.value)&&sel.value!==o.value)}));
 go.disabled=true;if(!val('a')||!val('b')){bd.innerHTML='<h2>Fusion board</h2><p class="muted">Pick a deviation on the left and on the right to see the odds.</p>';return}
 const my=++seq;const q=new URLSearchParams({a:val('a'),b:val('b'),m:['m1','m2','m3'].map(val).filter(Boolean).join(',')});
 const r=await fetch('/fusion/preview.json?'+q,{cache:'no-store'}).then(r=>r.json()).catch(()=>({ok:false,error:'Network error'}));if(my!==seq)return;
 if(!r.ok){bd.innerHTML='<h2>Fusion board</h2><p class="note err">'+esc(r.error)+'</p>';return}
 const b=r.board;bd.innerHTML='<h2>Fusion board</h2><p class="muted" style="margin-top:0">'+esc(b.why)+' · Skill '+b.skill[0]+'–'+b.skill[1]+' · Activity '+b.act[0]+'–'+b.act[1]+'</p><div class="fz-odds">'+b.results.map(x=>'<div class="fz-res"><b class="pc">'+pct(x.chance)+'</b> '+esc(x.name)+(x.variant?' ✨ '+esc(x.variant):'')+'<ul>'+x.traits.map(t=>t.options.length?t.options.map(o=>'<li>Slot '+t.slot+': <b>'+esc(o.name)+'</b> — '+(o.chance?pct(o.chance):'can\\'t carry over')+' <span class="muted">('+esc(o.why)+')</span></li>').join(''):'<li class="muted">Slot '+t.slot+': empty</li>').join('')+'</ul></div>').join('')+'</div>';
 go.disabled=!can}
f.addEventListener('change',upd);upd();})();</script>`));
  });

  app.get("/fusion/preview.json", async (req, res) => {
    const v = viewerOf(req);
    if (!v) return res.status(401).json({ ok: false, error: "Sign in first." });
    const f = await fusionData();
    const mid = String(req.query.m || "").split(",").filter(Boolean).map(Number);
    const p = fusion.plan(v.uid, Number(req.query.a), Number(req.query.b), mid, f.allowedVariants || []);
    if (!p.ok) return res.json(p);
    res.set("Cache-Control", "no-store").json({ ok: true, board: fusion.board(p) });
  });

  app.post("/fusion/start", form, async (req, res) => {
    if (!sameSite(req)) return res.status(403).send("forbidden");
    const v = viewerOf(req);
    if (!v) return res.redirect(303, "/login?next=/fusion");
    if (!fusionGate(v).ok) return res.redirect(303, "/fusion?e=" + encodeURIComponent("Fusing needs the Unlimited Fusion Package."));
    const f = await fusionData();
    const mid = ["m1", "m2", "m3"].map((k) => Number(req.body[k])).filter(Boolean);
    const r = fusion.start(v.uid, Number(req.body.a), Number(req.body.b), mid, f.allowedVariants || []);
    if (!r.ok) return res.redirect(303, "/fusion?e=" + encodeURIComponent(r.error));
    console.log(`[fusion] ${v.login} started fusion #${r.id}`);
    res.redirect(303, `/fusion/${r.id}`);
  });

  // the board of one fusion: countdown, then the new deviation
  app.get("/fusion/:id(\\d+)", (req, res) => {
    try { fusion.finishDue(); } catch {}
    const v = viewerOf(req), fr = fusion.get(req.params.id);
    if (!fr || !v || (fr.user_id !== v.uid && !isOwner(v))) return res.status(404).send(page("Fusion", `<h1>Fusion not found</h1><p><a href="/fusion">Back to Fusion</a></p>`));
    const b = JSON.parse(fr.board), r = JSON.parse(fr.result), left = Math.max(0, fr.done_at - Date.now());
    const newSp = fr.new_specimen ? db.raw.prepare(`SELECT * FROM specimens WHERE id=?`).get(fr.new_specimen) : null;
    const resultView = fusion.view({ ...r.result, id: fr.new_specimen || 0, fuse_left: newSp ? newSp.fuse_left : 1 });
    const top = fr.status === "running"
      ? `<div class="fz-clock" id="clk">${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, "0")}</div><p style="text-align:center" class="muted">Fusing… the new deviation lands in your Securement Pods when the countdown ends.</p>`
      : fr.status === "reversed" ? `<div class="note err">This fusion was reversed${fr.note ? `: ${esc(fr.note)}` : ""}. The middle deviations, the fusion chances and the ${fmt(fr.cost)} Starchrom were given back.</div>`
      : `<h2 style="text-align:center">✨ Fusion complete!</h2><div style="max-width:460px;margin:0 auto">${card(resultView, "fz-new")}</div>
<details class="card" style="margin-top:12px"><summary>How each trait rolled</summary><ul>${r.rolls.map((x) => `<li>Slot ${x.slot}: <b>${esc(x.name)}</b> — ${x.note ? esc(x.note) : x.chance ? `${pct(x.chance)} → ${x.kept ? "kept" : "lost"}` : `can't carry over (${esc(x.why)})`}</li>`).join("")}</ul></details>`;
    res.set("Cache-Control", "no-store").send(page(`Fusion #${fr.id}`, `${CSS}<h1>🧬 Fusion #${fr.id}</h1>${top}
<div class="fz-cols" style="margin-top:12px"><div class="fz-col"><h3>⬅️ Left</h3>${card(b.left)}</div>
<div class="fz-col mid"><h3>Middle</h3>${b.middle.length ? b.middle.map((m) => card(m, "fz-used")).join("") : card(null)}</div>
<div class="fz-col"><h3>Right ➡️</h3>${card(b.right)}</div></div>
<div class="fz-board"><h2>The odds</h2>${oddsHtml(b)}</div><p><a href="/fusion">← Back to Fusion</a></p>
${fr.status === "running" ? `<script>(function(){let t=${left};const c=document.getElementById('clk');const i=setInterval(()=>{t-=1000;if(t<=0){clearInterval(i);c.textContent='0:00';setTimeout(()=>location.reload(),6000);return}c.textContent=Math.floor(t/60000)+':'+String(Math.floor(t/1000)%60).padStart(2,'0')},1000)})();</script>` : ""}`));
  });

  // ---------- subscription ----------
  app.post("/fusion/subscribe", form, async (req, res) => {
    if (!sameSite(req)) return res.status(403).send("forbidden");
    const v = viewerOf(req), row = v && db.q.getPlayer.get(v.uid);
    if (!row) return res.redirect(303, "/login?next=/fusion");
    if (stripe.isSubscribed(v.uid)) return res.redirect(303, "/fusion");
    try { res.redirect(303, await stripe.subCheckoutUrl(row, cfg.BASE_URL)); }
    catch (e) { console.warn(`[stripe] subscribe failed for ${row.login}: ${e.message}`); res.redirect(303, "/fusion?sub=err"); }
  });
  app.post("/fusion/manage", form, async (req, res) => {
    if (!sameSite(req)) return res.status(403).send("forbidden");
    const v = viewerOf(req);
    if (!v) return res.redirect(303, "/login?next=/fusion");
    try { res.redirect(303, await stripe.portalUrl(v.uid, cfg.BASE_URL)); }
    catch (e) { console.warn(`[stripe] portal failed for ${v.login}: ${e.message}`); res.redirect(303, "/fusion?sub=portal"); }
  });

  // ---------- owner pages ----------
  const ownerOnly = (req, res) => { const v = viewerOf(req); if (!isOwner(v)) { res.redirect("/login?next=/fusion/admin"); return null; } return v; };
  app.get("/fusion/admin", (req, res) => {
    const v = ownerOnly(req, res); if (!v) return;
    const rows = fusion.all(200), msg = req.query.m ? `<div class="note ${req.query.ok ? "ok" : "err"}">${esc(String(req.query.m).slice(0, 200))}</div>` : "";
    const who = (uid) => db.q.getPlayer.get(uid)?.display || uid;
    res.set("Cache-Control", "no-store").send(page("Fusion admin", `${CSS}<h1>Fusion admin</h1>${msg}<p class="muted">Reverse a flawed fusion: the middle deviations, both fusion chances and the ${fmt(fusion.COST)} Starchrom go back to the player, and the new deviation is taken away (only while it's still with them). Private page.</p>
<table class="fz-list"><tr><th>#</th><th>When (CT)</th><th>Player</th><th>Left + Right (+ middle)</th><th>Result</th><th>Status</th><th></th></tr>${rows.map((r) => { const b = JSON.parse(r.board), x = JSON.parse(r.result).result; return `<tr><td><a href="/fusion/${r.id}">${r.id}</a></td><td>${new Date(r.started_at).toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</td><td>${esc(who(r.user_id))}</td><td>${esc(b.left.name)} ${b.left.skill}/${b.left.act} + ${esc(b.right.name)} ${b.right.skill}/${b.right.act}${b.middle.length ? ` (+ ${b.middle.map((m) => esc(m.name)).join(", ")})` : ""}</td><td>${esc(fusion.view({ ...x, id: 0 }).name)} ${x.power}/${x.mood}</td><td>${r.status}${r.reversed_by ? ` by ${esc(r.reversed_by)}` : ""}</td><td>${r.status !== "reversed" ? `<form method="post" action="/fusion/admin/reverse" onsubmit="return confirm('Reverse fusion #${r.id}?')"><input type="hidden" name="id" value="${r.id}"><input name="note" placeholder="why (optional)" style="width:130px"> <button class="btn sm">Reverse</button></form>` : ""}</td></tr>`; }).join("") || `<tr><td colspan="7" class="muted">No fusions yet.</td></tr>`}</table>`));
  });
  app.post("/fusion/admin/reverse", form, (req, res) => {
    if (!sameSite(req)) return res.status(403).send("forbidden");
    const v = ownerOnly(req, res); if (!v) return;
    const r = fusion.reverse(req.body.id, v.login, req.body.note);
    console.log(`[fusion] reverse #${req.body.id} by ${v.login}:`, JSON.stringify(r));
    res.redirect(303, `/fusion/admin?${r.ok ? "ok=1&" : ""}m=${encodeURIComponent(r.ok ? `Fusion #${req.body.id} reversed (${r.user}).` : r.error)}`);
  });
  app.get("/admin/subs", (req, res) => {
    const v = viewerOf(req); if (!isOwner(v)) return res.redirect("/login?next=/admin/subs");
    const s = stripe.subStats(), rows = stripe.allSubs();
    res.set("Cache-Control", "no-store").send(page("Subscribers", `${CSS}<h1>💎 Unlimited Fusion Package</h1><p><b>${s.active}</b> active subscriber${s.active === 1 ? "" : "s"} (≈ $${s.monthlyUSD.toFixed(2)}/month before tax and fees) · ${s.cancelling} cancelling at period end · ${s.newLast24h} new and ${s.endedLast24h} ended in the last 24 hours. Private page.</p>
<table class="fz-list"><tr><th>Player</th><th>Status</th><th>Since</th><th>Renews</th><th>Cancelling</th></tr>${rows.map((r) => `<tr><td>${esc(r.display || r.user_id)}</td><td>${esc(r.status)}</td><td>${new Date(r.started_at).toLocaleDateString("en-US")}</td><td>${r.period_end ? new Date(r.period_end * 1000).toLocaleDateString("en-US") : "—"}</td><td>${r.cancel_at_end ? "yes" : ""}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">No subscribers yet.</td></tr>`}</table>`));
  });
  // B's daily update: counts only, behind a token only the scheduled task has
  app.get("/report/subs.json", (req, res) => {
    const h = crypto.createHash("sha256").update(String(req.query.key || "")).digest("hex");
    if (h.length !== REPORT_HASH.length || !crypto.timingSafeEqual(Buffer.from(h), Buffer.from(REPORT_HASH))) return res.status(404).send("not found");
    const fz = db.raw.prepare(`SELECT COUNT(*) AS n FROM fusions WHERE status<>'reversed' AND started_at>?`).get(Date.now() - 24 * 3600e3).n;
    res.set("Cache-Control", "no-store").json({ ...stripe.subStats(), fusionsLast24h: fz, at: new Date().toISOString() });
  });
};
