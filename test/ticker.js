// node test/ticker.js — catch ticker on the website (B 2026-12-31). KEEP=1 leaves the server up 60s and adds catches for a look.
Object.assign(process.env, { TWITCH_CLIENT_ID: "x", TWITCH_CLIENT_SECRET: "x", ADMIN_KEY: "x", DATA_DIR: "/tmp/dhtest-ticker", BASE_URL: "http://127.0.0.1:3986" });
require("fs").rmSync("/tmp/dhtest-ticker", { recursive: true, force: true });
const assert = require("assert"), B = process.env.BASE_URL;
(async () => {
  const data = require("../shared/data"); await data.refresh();
  const db = require("../shared/db"), game = require("../shared/game"), packs = require("../shared/packs"), T = require("../website/ticker");
  db.addChannel({ broadcaster_id: "C", login: "streamy", display_name: "Streamy", joined_via: "test" }); game.loadPlayer("P", "metaryder", "MetaRyder"); game.loadPlayer("X", "evil", `<img src=x onerror=alert(1)>`);
  const all = data.all(), vd = all.find((d) => d.variants.some((v) => v.kind === "skin")), sk = vd.variants.find((v) => v.kind === "skin"), fl = packs.all()[0].creatures.find((c) => c.rarity === "legendary");
  const add = (d, variant, at, u = "P", n = 3) => db.q.addSpecimen.run({ user_id: u, deviation: d.id, variant, power: n, mood: n, t1: null, t1_level: null, t2: null, t3: null, caught_at: at, channel: "C" });
  const now = Date.now(); add(all[0], "", now - 300e3); add(vd, sk.name, now - 200e3); add(fl, "", now - 100e3, "P", 5); add(all[1], "", now - 60e3, "X"); add(all[2], "", now - 5000); // the last one: chat hasn't heard yet
  const l = T.latest(now); assert.equal(l.length, 4); assert.deepEqual(l.map((c) => c.legend), [false, true, true, false]); assert.equal(l[1].perfect, true); assert.equal(l[2].kind, "Skin"); assert.equal(l[0].chan, "Streamy");
  assert.equal(T.latest(now + 20000).length, 5);
  require("../website/web").createApp({ spawns: { live: new Set(), streamInfo: new Map(), active: new Map() }, channelCount: 0 }).listen(3986);
  const get = async (p) => (await fetch(B + p)).text();
  for (const p of ["/", "/top", "/dex", "/shop", "/channels", "/streamers", "/u/metaryder"]) { const t = await get(p); assert.equal(t.split('id="tk"').length, 2, p); }
  for (const p of ["/obs-shop", "/live/streamy"]) assert.ok(!(await get(p)).includes('id="tk"'), p); // not on stream pages
  assert.ok(JSON.parse(await get("/ticker.json")).list.length >= 4);
  console.log("ticker checks passed"); if (!process.env.KEEP) process.exit(0);
  setTimeout(() => add(all[5], "", Date.now() - 21000), 9000); setTimeout(() => add(vd, sk.name, Date.now() - 21000), 9500); setTimeout(() => process.exit(0), 60000);
})().catch((e) => { console.error(e); process.exit(1); });
