// node test/hub-news.js — News tab of the Streamer Hub: who can post, and who gets the alert
Object.assign(process.env, { TWITCH_CLIENT_ID: "x", TWITCH_CLIENT_SECRET: "x", ADMIN_KEY: "adminkey", DATA_DIR: "/tmp/dhtest-hubnews", BASE_URL: "http://127.0.0.1:3996" });
require("fs").rmSync("/tmp/dhtest-hubnews", { recursive: true, force: true });
const crypto = require("crypto"), assert = require("assert");
const web = require("../website/web"), db = require("../shared/db"), data = require("../shared/data");
const sign = (d) => { const b = Buffer.from(JSON.stringify(d)).toString("base64url"); return `${b}.${crypto.createHmac("sha256", "adminkey").update(b).digest("base64url")}`; };
const sess = (uid, login) => "dh_user=" + sign({ purpose: "session", uid, login, exp: Date.now() + 1e8, ts: Date.now() });
(async () => {
  await data.refresh();
  const srv = web.createApp({ spawns: { live: new Set(), streamInfo: new Map(), active: new Map() }, channelCount: 0 }).listen(3996), B = "http://127.0.0.1:3996";
  for (const [id, l] of [["1", "imbon3s"], ["2", "streamy"]]) db.addChannel({ broadcaster_id: id, login: l, display_name: l, joined_via: "test" });
  const own = sess("1", "imbon3s"), st = sess("2", "streamy"), viewer = sess("3", "viewer");
  const get = async (p, c) => { const r = await fetch(B + p, { headers: c ? { Cookie: c } : {}, redirect: "manual" }); return { s: r.status, t: await r.text(), l: r.headers.get("location") }; };
  const post = async (p, c, b, origin = B) => { const r = await fetch(B + p, { method: "POST", redirect: "manual", headers: { Cookie: c, Origin: origin, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(b) }); return { s: r.status, l: r.headers.get("location") }; };
  const alert = /class="hubalert"/, badge = (n) => new RegExp(`newtag">${n} new<`);
  assert.doesNotMatch((await get("/hub", st)).t, alert); assert.match((await get("/hub", st)).t, /href="\/hub\/news"/);
  assert.equal((await post("/hub/news", st, { title: "x", body: "y" })).s, 403); assert.equal((await post("/hub/news", own, { title: "x", body: "y" }, "https://evil.example")).s, 403);
  assert.equal((await post("/hub/news", own, { title: "x", body: "y" }, B + ".evil.example")).s, 403);
  assert.match((await post("/hub/news", own, { title: "", body: "y" })).l, /empty/);
  await post("/hub/news", own, { title: "First <b>", body: "Hi\nsee https://example.com/a?b=1&c=2. <script>x</script>" }); await post("/hub/news", own, { title: "Second", body: "two" });
  assert.doesNotMatch((await get("/hub", own)).t, alert); // not for his own posts
  let h = (await get("/hub", st)).t; assert.match(h, alert); assert.match(h, badge(2)); assert.match(h, /Second/);
  const red = /<a href="\/hub" id="hublink" class="hubnew"/, unreadN = async (c) => JSON.parse((await get("/hub/unread", c)).t).n;
  for (const p of ["/", "/channels", "/top", "/dex", "/commands", "/streamers", "/trade", "/fusion", "/hub", "/hub/giftcard"]) assert.match((await get(p, st)).t, red, p); // the menu is red everywhere
  for (const c of [null, viewer, own]) assert.doesNotMatch((await get("/", c)).t, red); // not for visitors, viewers or the author
  assert.equal(await unreadN(st), 2); assert.equal(await unreadN(viewer), 0); assert.equal(await unreadN(null), 0);
  let n = (await get("/hub/news", st)).t; assert.equal((n.match(/newtag">New</g) || []).length, 2); assert.ok(n.includes("First &lt;b&gt;") && !n.includes("<script>x") && n.includes('href="https://example.com/a?b=1&amp;c=2"')); assert.ok(!/<textarea|Delete/.test(n));
  assert.doesNotMatch(n, red); assert.doesNotMatch((await get("/", st)).t, red); assert.equal(await unreadN(st), 0); // opened = read
  h = (await get("/hub", st)).t; assert.doesNotMatch(h, alert); assert.doesNotMatch(h, badge("\\d+"));
  await post("/hub/news/1", own, { title: "First edited", body: "z" }); assert.doesNotMatch((await get("/hub", st)).t, alert);
  await post("/hub/news", own, { title: "Third", body: "3" }); assert.match((await get("/hub", st)).t, badge(1));
  await post("/hub/news/3/delete", own, {}); assert.doesNotMatch((await get("/hub", st)).t, alert);
  assert.equal((await get("/hub/news", viewer)).l, "/hub"); assert.match((await get("/hub/news")).l, /login/);
  assert.equal((await post("/hub/news/1/delete", st, {})).s, 403);
  await new Promise((r) => setTimeout(r, 5)); db.addChannel({ broadcaster_id: "4", login: "late", display_name: "late", joined_via: "test" }); assert.doesNotMatch((await get("/hub", sess("4", "late"))).t, alert); // old news isn't new to a new streamer
  console.log("hub news checks passed");
  if (process.env.KEEP) { console.log(own); console.log(st); await post("/hub/news", own, { title: "Set your own spawn timer", body: "You can now pick how often deviations spawn in your chat, from 5 to 15 minutes.\n\nIt's in the Tools tab." }); return; }
  srv.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
