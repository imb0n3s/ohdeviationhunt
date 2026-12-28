// node test/throw-log.js — every !secure throw is logged per player (B 2026-12-28: active = 5+ throws a week)
Object.assign(process.env, { TWITCH_CLIENT_ID: "x", TWITCH_CLIENT_SECRET: "x", ADMIN_KEY: "x", DATA_DIR: "/tmp/dhtest-throws" });
require("fs").rmSync("/tmp/dhtest-throws", { recursive: true, force: true }); require("fs").mkdirSync("/tmp/dhtest-throws");
const assert = require("assert");
(async () => {
  const data = require("../shared/data"); await data.refresh(); await require("../shared/traits").refresh();
  const db = require("../shared/db"), game = require("../shared/game");
  db.addChannel({ broadcaster_id: "CH", login: "ch", display_name: "CH", joined_via: "test" });
  const sp = new game.Spawns(async () => {});
  const dev = data.all()[0];
  const give = (id) => { const p = game.loadPlayer(id, "u" + id, "U" + id); p.starchrom = 5000; p.units.standard = 5; game.savePlayer(p); };
  give("1"); give("2"); give("CH");
  await sp.spawn("CH", true, { dev, variant: null });
  sp.attempt("CH", "1", "u1", "U1"); sp.attempt("CH", "2", "u2", "U2"); sp.attempt("CH", "CH", "ch", "CH");
  sp.attempt("CH", "1", "u1", "U1"); // second throw at the same spawn is refused, not logged
  await sp.resolve("CH");
  const rows = db.raw.prepare("SELECT * FROM throw_log ORDER BY user_id").all();
  assert.strictEqual(rows.length, 3);
  assert.deepStrictEqual(rows.map((r) => r.user_id), ["1", "2", "CH"]);
  assert.ok(rows.every((r) => r.channel === "CH" && r.at > 0 && (r.caught === 0 || r.caught === 1)));
  assert.strictEqual(rows.find((r) => r.user_id === "CH").caught, 1); // streamer always catches in their own chat
  const caught = db.raw.prepare("SELECT COUNT(*) n FROM specimens").get().n;
  assert.strictEqual(rows.filter((r) => r.caught).length, caught);
  console.log("throw log ✓ (one row per throw, caught flag matches specimens)");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
