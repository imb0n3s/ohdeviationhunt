// node test/channel-creatures.js — Where to Play says which creatures spawn on each channel (B 2027-01-01)
Object.assign(process.env, { TWITCH_CLIENT_ID: "x", TWITCH_CLIENT_SECRET: "x", ADMIN_KEY: "k", DATA_DIR: "/tmp/dhtest-cw", BASE_URL: "http://127.0.0.1" });
const fs = require("fs"), assert = require("assert");
fs.rmSync("/tmp/dhtest-cw", { recursive: true, force: true }); fs.mkdirSync("/tmp/dhtest-cw", { recursive: true });
const web = require("../website/web"), db = require("../shared/db"), packs = require("../shared/packs"), data = require("../shared/data");
(async () => {
  await data.refresh?.();
  for (const l of ["SqWeDaLySpUtCh", "jpretty_streaming", "MixedOne", "SpawnsOff", "offliner"]) db.addChannel({ broadcaster_id: l, login: l.toLowerCase(), display_name: l, joined_via: "test" });
  db.raw.prepare("UPDATE channels SET spawns_on=0 WHERE broadcaster_id='SpawnsOff'").run();
  const fl = packs.all()[0].id; assert.ok(packs.setForChannel("jpretty_streaming", fl) && packs.setForChannel("MixedOne", "all") && packs.setForChannel("offliner", fl) && packs.setForChannel("SpawnsOff", fl));
  const live = new Set(["SqWeDaLySpUtCh", "jpretty_streaming", "MixedOne", "SpawnsOff"]);
  const srv = web.createApp({ spawns: { live, streamInfo: new Map([["MixedOne", { viewers: 49 }]]), active: new Map() }, channelCount: 5 }).listen(0);
  const get = async (p) => (await fetch(`http://127.0.0.1:${srv.address().port}${p}`)).text();
  const line = (h, n) => { const c = h.split('<a class="chan').find((x) => x.includes(`<div class="cn">${n}`)); assert.ok(c, n); return (c.match(/<div class="cw">(.*?)<\/div>/) || [, ""])[1].replace(/<[^>]+>/g, ""); };
  for (const p of ["/channels", "/"]) {
    const h = await get(p); if (p !== "/") fs.writeFileSync("/tmp/cw.html", h);
    assert.equal(line(h, "SqWeDaLySpUtCh"), "Once Human"); assert.equal(line(h, "jpretty_streaming"), "🐾 Feralight");
    assert.equal(line(h, "MixedOne"), "Once Human + 🐾 Feralight"); assert.equal(line(h, "offliner"), "🐾 Feralight"); assert.equal(line(h, "SpawnsOff"), "");
  }
  packs.setForChannel("jpretty_streaming", packs.MAIN); assert.equal(line(await get("/channels"), "jpretty_streaming"), "Once Human"); // a switch shows at once
  console.log("ok"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
