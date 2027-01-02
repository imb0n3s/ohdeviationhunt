// node test/giftcard-tracker.js — /giftcards, everyone's gift card progress: owner's copy and the streamers' copy (no payouts; B 2027-01-02)
Object.assign(process.env, { TWITCH_CLIENT_ID: "x", TWITCH_CLIENT_SECRET: "x", ADMIN_KEY: "adminkey", DATA_DIR: "/tmp/dhtest-gctrack", BASE_URL: "http://127.0.0.1:3995" });
require("fs").rmSync("/tmp/dhtest-gctrack", { recursive: true, force: true });
const crypto = require("crypto"), assert = require("assert");
const web = require("../website/web"), db = require("../shared/db"), gc = require("../shared/giftcard"), ref = require("../shared/referral");
const sign = (d) => { const b = Buffer.from(JSON.stringify(d)).toString("base64url"); return `${b}.${crypto.createHmac("sha256", "adminkey").update(b).digest("base64url")}`; };
const sess = (uid, login) => "dh_user=" + sign({ purpose: "session", uid, login, exp: Date.now() + 1e8, ts: Date.now() });
const DAY = 864e5, R = gc.RULES;
(async () => {
  const srv = web.createApp({ spawns: { live: new Set(), streamInfo: new Map(), active: new Map() }, channelCount: 0 }).listen(3995);
  const ch = (id, l) => { db.addChannel({ broadcaster_id: id, login: l, display_name: l, joined_via: "test" }); };
  const cols = db.raw.prepare(`PRAGMA table_info(scrapped)`).all(), catchIt = (u, c, t) => { const v = { user_id: u, caught_at: t, channel: c }; const use = cols.filter((x) => x.name in v || (x.notnull && x.dflt_value == null && !x.pk)); db.raw.prepare(`INSERT INTO scrapped (${use.map((x) => x.name)}) VALUES (${use.map(() => "?")})`).run(...use.map((x) => v[x.name] ?? (/INT|REAL/.test(x.type) ? 0 : "x"))); };
  const rc = db.raw.prepare(`PRAGMA table_info(referrals)`).all();
  const refer = (from, fl, id, l, n, addedDaysAgo) => { ch(id, l); db.raw.prepare(`UPDATE channels SET joined_at=? WHERE broadcaster_id=?`).run(Date.now() - addedDaysAgo * DAY, id); const v = { new_bid: id, new_login: l, referrer_uid: from, referrer_login: fl, at: Date.now() - addedDaysAgo * DAY, via: "test" }; const use = rc.filter((x) => x.name in v); db.raw.prepare(`INSERT INTO referrals (${use.map((x) => x.name)}) VALUES (${use.map(() => "?")})`).run(...use.map((x) => v[x.name])); for (let i = 0; i < n; i++) catchIt("old" + id, id, gc.PLAYERS_FROM - DAY); };
  ch("1", "imbon3s"); ch("10", "winner"); ch("20", "starter<b>"); ch("30", "waiter");
  for (let i = 0; i < 5; i++) { refer("10", "winner", "11" + i, "win" + i, 100, 40); refer("30", "waiter", "31" + i, "wait" + i, 120, 3); }
  refer("20", "starter", "210", "newbie", 42, 2);
  for (const c of ["10", "30"]) for (let i = 0; i < 10; i++) for (let k = 0; k < 5; k++) catchIt(`p${c}_${i}`, c, gc.PLAYERS_FROM + k * DAY / 2);
  catchIt("pend", "20", Math.max(gc.PLAYERS_FROM, Date.now() - 1000));
  ch("40", "norefs"); catchIt("n1", "40", Math.max(gc.PLAYERS_FROM, Date.now() - 1000)); // no referrals, one new player on the way
  ch("50", "nothing"); catchIt("oldie", "50", gc.PLAYERS_FROM - DAY); // only an old player: not listed
  const get = async (c) => { const r = await fetch("http://127.0.0.1:3995/giftcards", { redirect: "manual", headers: c ? { Cookie: c } : {} }); return { s: r.status, l: r.headers.get("location"), t: await r.text() }; };
  assert.match((await get()).l, /login\?next=\/giftcards/); assert.equal((await get(sess("999", "viewer"))).l, "/hub/giftcard");
  const { t } = await get(sess("1", "imbon3s"));
  const row = (n) => { const i = t.indexOf(`gtw">${n}`); return t.slice(t.lastIndexOf("<details", i), t.indexOf("</details>", i)); };
  assert.match(row("winner"), /earned[\s\S]*Send card/); assert.match(row("waiter"), /waiting[\s\S]*Check /); assert.match(row("starter&lt;b&gt;"), /42\/100[\s\S]*1\/5 catches, 1\/2 days/);
  assert.match(row("norefs"), /0\/5[\s\S]*0\/10[\s\S]*\+1 on the way[\s\S]*1\/5 catches/); assert.doesNotMatch(t, /gtw">nothing/);
  assert.match(t, /<b>1\/10<\/b> payouts used/); assert.ok(t.indexOf('gtw">winner') < t.indexOf('gtw">waiter') && t.indexOf('gtw">waiter') < t.indexOf('gtw">starter'));
  // places 1-10: more % = higher; the 11th and later are under the line without a number; a rise in % moves a streamer up
  for (let i = 0; i < 9; i++) { ch("60" + i, "more" + i); catchIt("m" + i, "60" + i, Math.max(gc.PLAYERS_FROM, Date.now() - 1000)); }
  const places = async () => { const h = (await get(sess("20", "starter"))).t, cut = h.indexOf('class="gtcut"'); return { l: [...h.matchAll(/class="gtr[^>]*>([^<]+)<\/span><span class="gtw">([^<]+)/g)].map((m) => [m[1], m[2].trim(), m.index > cut]), cut }; };
  await new Promise((r) => { gc.setExcluded("players", "none", true); gc.setExcluded("players", "none", false); r(); }); // drops the 1-min cache
  let pl = await places(); assert.deepEqual(pl.l.slice(0, 10).map((x) => x[0]), ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]); assert.ok(pl.cut > 0 && pl.l.slice(0, 10).every((x) => !x[2]) && pl.l.slice(10).length === 3 && pl.l.slice(10).every((x) => x[0] === "–" && x[2]));
  assert.deepEqual(pl.l.slice(0, 3).map((x) => x[1]), ["winner", "waiter", "starter&lt;b&gt;"]);
  const last = "more8"; assert.ok(pl.l.slice(10).some((x) => x[1] === last)); for (let i = 0; i < 2; i++) refer("608", last, "70" + i, "up" + i, 10, 1); // 2 referred > starter's 1
  pl = await places(); assert.equal(pl.l[2][1], last); assert.equal(pl.l[3][1], "starter&lt;b&gt;");
  // streamers: same progress, nothing about payouts, for every payout state
  gc.setExcluded("channels", "210", true);
  const words = /payouts? used|to send|Send card|No payout left|>Sent<|Rejected|Check for alts|\/admin\/|not counted|only in your copy|Manage payouts|SECRET/;
  for (const st of ["earned", "sent", "rejected"]) {
    gc.setPayout("10", { status: st, card: "SECRETCARD", note: "SECRETNOTE", sent_at: Date.now() });
    const p = (await get(sess("20", "starter"))).t; assert.doesNotMatch(p, words); if (st === "rejected") { assert.doesNotMatch(p, /gtw">winner/); assert.match(p, /gtr" title="Place 1 of 10">1<\/span><span class="gtw">waiter/); } else assert.match(p, /gt done"><summary><span class="gtr" title="Place 1 of 10">1<\/span><span class="gtw">winner[\s\S]*?All steps done/);
    assert.match(p, /gtw">waiter[\s\S]*Check /); assert.match(p, /gtw">starter&lt;b&gt; <small class="gty">you/); assert.match(p, /href="\/giftcards" class="on"/); assert.doesNotMatch(p, /newbie/);
  }
  { const o = (await get(sess("1", "imbon3s"))).t; assert.match(o, /Rejected/); assert.match(o, /newbie <small>not counted/); assert.match(o, /Manage payouts/); } gc.setPayout("10", { status: "earned" }); gc.setExcluded("channels", "210", false);
  for (const u of ["/admin/giftcards", "/admin/giftcards/winner"]) { const r = await fetch("http://127.0.0.1:3995" + u, { redirect: "manual", headers: { Cookie: sess("20", "starter") } }); assert.equal(r.status, 302, u); assert.match(r.headers.get("location"), /^\/login/); }
  { const r = await fetch("http://127.0.0.1:3995/admin/giftcards/pay", { method: "POST", redirect: "manual", headers: { Cookie: sess("20", "starter"), "content-type": "application/x-www-form-urlencoded" }, body: "uid=10&do=sent" }); assert.match(r.headers.get("location"), /^\/login/); assert.equal(gc.status("10").state, "earned"); }
  console.log("gift card tracker checks passed");
  if (process.env.KEEP) return console.log(sess("1", "imbon3s") + "\n" + sess("20", "starter"));
  srv.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
