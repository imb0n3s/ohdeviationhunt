// node test/web-shop.js — shopping from your own collection page
Object.assign(process.env, { TWITCH_CLIENT_ID: "x", TWITCH_CLIENT_SECRET: "x", ADMIN_KEY: "adminkey", DATA_DIR: "/tmp/dhtest-webshop", BASE_URL: "http://127.0.0.1" });
require("fs").rmSync("/tmp/dhtest-webshop", { recursive: true, force: true }); require("fs").mkdirSync("/tmp/dhtest-webshop", { recursive: true });
const crypto = require("crypto"), assert = require("assert");
const web = require("../website/web"), game = require("../shared/game"), data = require("../shared/data");
const sign = (d) => { const b = Buffer.from(JSON.stringify(d)).toString("base64url"); return `${b}.${crypto.createHmac("sha256", "adminkey").update(b).digest("base64url")}`; };
(async () => {
  await data.refresh?.();
  const app = web.createApp({ spawns: { live: new Set(), streamInfo: new Map(), active: new Map() }, channelCount: 0 });
  const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
  game.loadPlayer("A", "alice", "Alice"); const p = game.loadPlayer("A"); p.starchrom = 12000; game.savePlayer(p);
  game.loadPlayer("B", "bob", "Bob");
  const sess = (uid, login) => "dh_user=" + sign({ purpose: "session", uid, login, exp: Date.now() + 1e6, ts: Date.now() });
  const buy = (cookie, body, login = "alice") => fetch(`${base}/u/${login}/buy`, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded", ...(cookie ? { Cookie: cookie } : {}) }, body: new URLSearchParams(body) });
  const said = []; game.setAnnouncer((ch, t) => said.push([ch, t])); game.setStreamLookup((ch) => (ch === "CH" ? "live1" : null));
  require("../shared/db").addChannel({ broadcaster_id: "CH", login: "ch", display_name: "CH", joined_via: "test" });
  require("../shared/db").q.touchActive.run("CH", Date.now(), "live1", "A");
  let r = await buy(null, { item: "unit", qty: "2" }); assert.match(r.headers.get("location"), /shop=signin/); console.log("signed out → sign in first");
  r = await buy(sess("B", "bob"), { item: "unit", qty: "2" }); assert.match(r.headers.get("location"), /shop=signin/); console.log("someone else → refused");
  r = await buy(sess("A", "alice"), { item: "unit", qty: "2" }); assert.match(r.headers.get("location"), /shop=ok%3Aunit%3A2/);
  assert.equal(game.loadPlayer("A").starchrom, 11000); console.log("owner bought 2 units");
  r = await buy(sess("A", "alice"), { item: "saviorgloves" }); assert.equal(game.loadPlayer("A").starchrom, 1000);
  assert.equal(said.length, 1); assert.equal(said[0][0], "CH"); assert.match(said[0][1], /@Alice just bought Savior Gloves \(\+9% capture/); console.log("announced:", said[0][1]);
  r = await buy(sess("A", "alice"), { item: "bbqgloves" }); assert.match(r.headers.get("location"), /outclassed/);
  r = await fetch(`${base}/u/alice/buy`, { method: "POST", redirect: "manual", headers: { Origin: "https://evil.example", Cookie: sess("A", "alice"), "Content-Type": "application/x-www-form-urlencoded" }, body: "item=unit&qty=1" });
  assert.equal(r.status, 403); console.log("cross-site post blocked");
  let html = await (await fetch(`${base}/shop?shop=ok:saviorgloves:1`, { headers: { Cookie: sess("A", "alice") } })).text();
  assert.ok(html.includes("Bought Savior Gloves!") && html.includes("✓ Owned · 30 catches left") && html.includes('action="/u/alice/buy"'));
  // the Shop is its own page, off the Securement Pods page (B 2026-12-30)
  const page = async (p, c) => { const r = await fetch(base + p, { redirect: "manual", headers: c ? { Cookie: c } : {} }); return { s: r.status, l: r.headers.get("location"), t: await r.text() }; };
  let g = await page("/u/alice", sess("A", "alice")); assert.ok(!g.t.includes('name="item"') && !g.t.includes("shopgrid\"") && g.t.includes('href="/shop">🛒 Shop')); require("fs").writeFileSync("/tmp/pods.html", g.t);
  g = await page("/shop", sess("A", "alice")); assert.ok(g.t.includes('name="item"')); require("fs").writeFileSync("/tmp/shop.html", g.t);
  g = await page("/shop"); assert.ok(g.t.includes("/login?next=/shop") && g.t.includes("Savior Gloves") && !g.t.includes('name="item"')); require("fs").writeFileSync("/tmp/shop-out.html", g.t);
  g = await page("/shop", sess("Z", "zed")); assert.ok(g.t.includes("haven't played yet") && !g.t.includes('name="item"')); assert.ok(!require("../shared/db").q.getPlayer.get("Z"));
  g = await page("/u/alice?shop=stripe_paid", sess("A", "alice")); assert.equal(g.l, "/shop?shop=stripe_paid"); assert.ok((await page(g.l, sess("A", "alice"))).t.includes("What you bought is being added"));
  for (const n of ["/shop", "/hub", "/hub/news", "/hub/giftcard"]) { const st = new URL((await page("/login?next=" + n)).l).searchParams.get("state"); assert.equal(JSON.parse(Buffer.from(st.split(".")[0], "base64url")).next, n); }
  assert.equal((await page("/logout?next=/shop")).l, "/shop"); console.log("shop has its own page");
  html = await (await fetch(`${base}/u/alice`)).text(); assert.ok(html.includes("Sign in with Twitch") && !html.includes('name="item"'));
  html = await (await fetch(`${base}/u/alice`, { headers: { Cookie: sess("B", "bob") } })).text(); assert.ok(!html.includes('name="item"'));
  require("fs").writeFileSync("/tmp/webshop.html", (await (await fetch(`${base}/u/alice`, { headers: { Cookie: sess("A", "alice") } })).text()));
  r = await fetch(`${base}/me`, { redirect: "manual" }); assert.equal(r.headers.get("location"), "/login?next=/me");
  r = await fetch(`${base}/me`, { redirect: "manual", headers: { Cookie: sess("A", "alice") } }); assert.equal(r.headers.get("location"), "/u/alice");
  r = await fetch(`${base}/me`, { headers: { Cookie: sess("Z", "zed") } }); assert.ok((await r.text()).includes("haven't played yet")); console.log("/me works");
  // scrapping extras from the collection page
  const db = require("../shared/db");
  for (let i = 0; i < 2; i++) { db.q.addCatch.run("A", "grumpybulb", "", "base", Date.now(), "1"); db.q.addSpecimen.run({ user_id: "A", deviation: "grumpybulb", variant: "", power: 2 + i, mood: 2, t1: null, t1_level: null, t2: null, t3: null, caught_at: Date.now(), channel: "1" }); }
  const specs = db.q.specimensOf.all("A", "grumpybulb");
  const scrap = (cookie, id, extra = {}) => fetch(`${base}/u/alice/scrap`, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded", ...(cookie ? { Cookie: cookie } : {}), ...extra }, body: new URLSearchParams({ id: String(id) }) });
  html = await (await fetch(`${base}/u/alice`, { headers: { Cookie: sess("A", "alice") } })).text(); assert.ok(html.includes("Scrap extras (2)"));
  html = await (await fetch(`${base}/u/alice`, { headers: { Cookie: sess("B", "bob") } })).text(); assert.ok(!html.includes("Scrap extras")); assert.ok(html.includes("View all 2") && html.includes("Skill <b>2/5</b> · Activity <b>2/5</b>") && html.includes("Skill <b>3/5</b>") && html.includes(`<div class="xt"><ul class="tr">`));
  html = await (await fetch(`${base}/u/alice`)).text(); assert.ok(html.includes("View all 2") && !html.includes("Scrap extras")); console.log("visitors can view every specimen");
  r = await scrap(sess("B", "bob"), specs[1].id); assert.match(r.headers.get("location"), /scrap=signin/); assert.equal(db.q.specimensOf.all("A", "grumpybulb").length, 2);
  r = await scrap(sess("A", "alice"), specs[1].id, { Origin: "https://evil.example" }); assert.equal(r.status, 403);
  const sc0 = game.loadPlayer("A").starchrom;
  const tot0 = db.leaderboard(100).find((r) => r.user_id === "A").total, all0 = db.totalCatches(), most0 = db.mostCaught(50).find((r) => r.display === "Alice")?.total;
  r = await scrap(sess("A", "alice"), specs[1].id); assert.match(r.headers.get("location"), /scrap=ok/); assert.equal(game.loadPlayer("A").starchrom, sc0 + 300);
  // scrapping doesn't lower what you've caught (B 2026-10-09)
  assert.equal(db.leaderboard(100).find((r) => r.user_id === "A").total, tot0); assert.equal(db.totalCatches(), all0); assert.ok(most0 > 0); assert.equal(db.mostCaught(50).find((r) => r.display === "Alice")?.total, most0);
  html = await (await fetch(`${base}${r.headers.get("location")}`, { headers: { Cookie: sess("A", "alice") } })).text(); assert.ok(html.includes("Scrapped — +300 Starchrom"));
  r = await scrap(sess("A", "alice"), specs[0].id); assert.match(r.headers.get("location"), /scrap=last_one/); console.log("web scrap works, keeps the last one");
  console.log("all web shop checks passed"); srv.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
