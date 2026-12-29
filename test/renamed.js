// node test/renamed.js — the bot's Twitch account changed its name: saved by id, links follow, the old /live address keeps working
Object.assign(process.env, { TWITCH_CLIENT_ID: "x", TWITCH_CLIENT_SECRET: "x", ADMIN_KEY: "adminkey", DATA_DIR: "/tmp/dhtest-renamed", BASE_URL: "http://127.0.0.1", TOP_STREAMS_HIDE: "ohdeviationhunt,deviationhunt" });
require("fs").rmSync("/tmp/dhtest-renamed", { recursive: true, force: true }); require("fs").mkdirSync("/tmp/dhtest-renamed", { recursive: true });
const assert = require("assert"), twitch = require("../shared/twitch"), db = require("../shared/db");
let answer = { data: [{ id: "9", login: "deviationhunt", display_name: "deviationhunt" }] }; twitch.helix = async () => answer;
const rn = require("../website/renamed"), web = require("../website/web"), data = require("../shared/data");
(async () => {
  await data.refresh?.();
  db.saveBotAccount({ user_id: "9", login: "ohdeviationhunt", access_token: "a", refresh_token: "r", expires_at: 5 });
  db.addChannel({ broadcaster_id: "9", login: "ohdeviationhunt", display_name: "OHDeviationHunt", joined_via: "bot" });
  db.addChannel({ broadcaster_id: "20", login: "streamy", display_name: "Streamy", joined_via: "test" });
  db.raw.prepare("UPDATE channels SET catches=50").run();
  const srv = web.createApp({ spawns: { live: new Set(["9"]), streamInfo: new Map(), active: new Map(), nextAt: new Map(), nextFrom: new Map() }, channelCount: 2 }).listen(0);
  const get = async (p) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}${p}`); return { s: r.status, t: await r.text() }; };
  answer = { data: [] }; assert.equal(await rn.syncBotName(), null); assert.equal(db.getBotAccount().login, "ohdeviationhunt"); // no answer = change nothing
  answer = { data: [{ id: "9", login: "deviationhunt", display_name: "DeviationHunt" }] };
  assert.equal(await rn.syncBotName(), "deviationhunt"); assert.equal(await rn.syncBotName(), null);
  const b = db.getBotAccount(); assert.deepEqual([b.login, b.access_token, b.refresh_token, b.expires_at], ["deviationhunt", "a", "r", 5]);
  const c = await get("/channels"); assert.match(c.t, /twitch\.tv\/deviationhunt"/); assert.match(c.t, />DeviationHunt/);
  for (const p of ["/", "/channels", "/commands", "/streamers", "/top"]) { const r = await get(p); assert.equal(r.s, 200, p); const left = r.t.replace(/githubusercontent\.com\/imb0n3s\/ohdeviationhunt/g, "").match(/.{40}ohdeviationhunt.{40}/i); assert.ok(!left, p + ": " + left); }
  assert.ok(!db.topStreams(10).some((x) => x.login === "deviationhunt")); assert.equal(db.topStreams(10).length, 1);
  for (const l of ["ohdeviationhunt", "deviationhunt", "OHDeviationHunt", "streamy"]) assert.equal((await get(`/live/${l}`)).s, 200, l);
  assert.equal((await get("/live/nobody")).s, 404);
  console.log("renamed ok"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
