// node test/modcheck.js — nightly mod check: paging, own channel and removed channels left out, once a day, failures keep the last result
Object.assign(process.env, { TWITCH_CLIENT_ID: "x", TWITCH_CLIENT_SECRET: "x", ADMIN_KEY: "x", DATA_DIR: "/tmp/dhtest-modcheck" });
require("fs").rmSync("/tmp/dhtest-modcheck", { recursive: true, force: true }); require("fs").mkdirSync("/tmp/dhtest-modcheck");
const assert = require("assert");
const db = require("../shared/db"), twitch = require("../shared/twitch"), mc = require("../shared/modcheck");
(async () => {
  db.saveBotAccount({ user_id: "BOT", login: "bot", access_token: "x", refresh_token: "x", expires_at: Date.now() + 1e9 });
  for (const id of ["BOT", "A", "B", "C", "D", "E"]) db.addChannel({ broadcaster_id: id, login: id.toLowerCase(), display_name: id, joined_via: "test" });
  db.removeChannel("E", "website Remove");
  db.logSpawn("D", "x", "", 0, 0);
  let calls = 0, fail = null;
  twitch.helix = async (m, path, { query } = {}) => {
    calls++;
    if (fail) { const e = new Error("nope"); e.status = fail; throw e; }
    assert.equal(path, "/moderation/channels"); assert.equal(query.user_id, "BOT");
    return query.after ? { data: [{ broadcaster_id: "B" }], pagination: {} } : { data: [{ broadcaster_id: "A" }, { broadcaster_id: "ZZ" }], pagination: { cursor: "p2" } };
  };
  const t0 = Date.now();
  const r = await mc.tick(t0);
  assert.equal(calls, 2); assert.equal(r.checked, 4); assert.equal(r.modded, 2);
  assert.deepEqual(r.missing.map((c) => c.login), ["d", "c"]); // most recently active first
  assert.equal(await mc.tick(t0 + 36e5 / 60), null); assert.equal(calls, 2); // done for the day
  fail = 401;
  await mc.tick(t0 + 864e5); // next day, scope missing
  let rep = mc.report();
  assert.equal(rep.error.needsSetup, true); assert.equal(rep.last.modded, 2);
  const n = calls; await mc.tick(t0 + 864e5 + 60000); assert.equal(calls, n); // waits before retrying
  fail = 500; await mc.run(); assert.equal(mc.report().error.needsSetup, false);
  fail = null; await mc.run(); assert.equal(mc.report().error, null);
  db.removeChannel("C", "website Remove"); // removed after the check: not reported any more
  rep = mc.report(); assert.deepEqual(rep.last.missing.map((c) => c.login), ["d"]); assert.equal(rep.last.checked, 3); assert.equal(rep.last.modded, 2);
  console.log("mod check ✓"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
