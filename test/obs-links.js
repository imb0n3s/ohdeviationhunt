// node test/obs-links.js — For Streamers: every OBS version with and without sound, and every link opens (B 2026-12-30)
Object.assign(process.env, { TWITCH_CLIENT_ID: "x", TWITCH_CLIENT_SECRET: "x", ADMIN_KEY: "adminkey", DATA_DIR: "/tmp/dhtest-obslinks", BASE_URL: "http://127.0.0.1:3993" });
require("fs").rmSync("/tmp/dhtest-obslinks", { recursive: true, force: true });
const crypto = require("crypto"), assert = require("assert"), real = globalThis.fetch, B = process.env.BASE_URL;
globalThis.fetch = async (u, o) => (String(u).startsWith(B) ? real(u, o) : new Response("", { status: 500 })); // no outside calls
const web = require("../website/web"), db = require("../shared/db"), { linkFor } = require("../shared/obslink");
const sign = (d) => { const b = Buffer.from(JSON.stringify(d)).toString("base64url"); return `${b}.${crypto.createHmac("sha256", "adminkey").update(b).digest("base64url")}`; };
const OPTS = ["", "?volume=40", "?sound=0", "?countdown=1", "?countdown=1&volume=40", "?countdown=1&sound=0", "?pill=1", "?pill=1&volume=40", "?pill=1&sound=0", "/bar", null, null, "?demo=base", "?demo=variation", "?demo=countdown", "?demo=pill", "?demo=result"];
(async () => {
  await require("../shared/data").refresh(); // falls back to the saved copy
  web.createApp({ spawns: { live: new Set(), streamInfo: new Map(), active: new Map(), spawnTimes: new Map() }, channelCount: 0, refreshLive() {} }).listen(3993);
  db.saveBotAccount({ user_id: "900", login: "ohdeviationhunt", access_token: "a", refresh_token: "r", expires_at: Date.now() + 9e8 });
  db.addChannel({ broadcaster_id: "20", login: "streamy", display_name: "Streamy", joined_via: "test" });
  const get = async (c = "") => (await real(B + "/streamers", { headers: { Cookie: c } })).text();
  const urls = (t) => [...t.matchAll(/data-url="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
  const want = (base) => OPTS.map((o, i) => (o === null ? B + (i === 10 ? "/obs-shop" : "/obs-shop?bg=1") : base + o));
  assert.deepEqual(urls(await get()), want(B + "/obs-source/YOURCODE"));
  const mine = await get("dh_user=" + sign({ purpose: "session", uid: "20", login: "streamy", exp: Date.now() + 1e8, ts: Date.now() }));
  assert.deepEqual(urls(mine), want(linkFor("20"))); assert.doesNotMatch(mine, /YOURCODE/);
  // the gallery names every overlay under its preview and links to that overlay's links (B 2027-01-01)
  for (const [n, id] of [["Deviation only", "ov-deviation"], ["Countdown", "ov-countdown"], ["Timer pill", "ov-pill"], ["Progress bar", "ov-bar"], ["Shop overlay", "ov-shop"]]) assert.ok(mine.includes(`<b>${n}</b>`) && mine.includes(`href="#${id}"`) && mine.includes(`id="${id}"`), n);
  for (const u of [...mine.matchAll(/<iframe src="([^"]+)"/g)].map((m) => B + m[1].replace(/&amp;/g, "&"))) { const r = await real(u); assert.ok(r.status === 200 && !(await r.text()).includes("Unknown"), u); }
  for (const u of urls(mine)) assert.equal((await real(u)).status, 200, u);
  if (process.env.KEEP) { require("fs").writeFileSync("/tmp/obs.json", JSON.stringify({ urls: urls(mine) })); require("fs").writeFileSync("/tmp/obs.html", mine); console.log("obs links checks passed"); return; }
  console.log("obs links checks passed"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
