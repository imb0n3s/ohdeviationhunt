// New-player retention (B 2026-12-22): first catch guaranteed, first-throw welcome, !daily streak.
process.env.TWITCH_CLIENT_ID ||= "x"; process.env.TWITCH_CLIENT_SECRET ||= "x"; process.env.ADMIN_KEY ||= "k";
process.env.DATA_DIR = require("path").join(__dirname, "..", "data-test-np");
require("fs").rmSync(process.env.DATA_DIR, { recursive: true, force: true });
process.env.SPAWN_WINDOW_SECONDS = "1";
const assert = require("assert");
const data = require("../shared/data");
const db = require("../shared/db");
const game = require("../shared/game");
const { ECONOMY } = require("../shared/rarity");
(async () => {
  await data.refresh().catch(() => {});
  await require("../shared/traits").refresh().catch(() => {});
  assert(data.all().length > 0, "no deviation data");
  db.saveBotAccount({ user_id: "999", login: "ohdeviationhunt", access_token: "a", refresh_token: "r", expires_at: 0 });
  db.addChannel({ broadcaster_id: "100", login: "streamer", display_name: "streamer", joined_via: "web" });
  game.setStreamLookup((bid) => (bid ? `stream-${bid}` : null));
  const out = [];
  const spawns = new game.Spawns(async (b, t) => { out.push(t); });
  const hard = data.all().slice().sort((a, b) => require("../shared/rarity").TIERS[a.rarity].catch - require("../shared/rarity").TIERS[b.rarity].catch)[0];
  // 1) 20 brand-new players throw at the hardest normal deviation: all 20 must secure it
  await spawns.spawn("100", true, hard);
  const welcome = spawns.attempt("100", "u1", "newbie1", "Newbie1");
  assert(/welcome/.test(welcome) && /This catch is guaranteed, and for your first 5 days your first catch each day is guaranteed too/.test(welcome) && welcome.length <= 500 && /grenade thrown/.test(welcome) && /twitch\.tv\/ohdeviationhunt/.test(welcome), welcome);
  for (let i = 2; i <= 20; i++) spawns.attempt("100", `u${i}`, `newbie${i}`, `Newbie${i}`);
  await spawns.resolve("100");
  for (let i = 1; i <= 20; i++) assert(db.q.hasCaught.get(`u${i}`), `u${i} should have caught`);
  // 2) second throw: normal message, no guarantee
  await spawns.spawn("100", true, hard);
  const second = spawns.attempt("100", "u1", "newbie1", "Newbie1");
  assert(!/welcome/.test(second) && /grenade thrown/.test(second), second);
  const s = spawns.active.get("100"); assert.strictEqual(s.attempts.get("u1").sure, false);
  await spawns.resolve("100");
  // 3) a brand-new player's first catch of the day is guaranteed at a Legendary too (B 2026-12-28)
  const withVar = data.all().find((d) => d.variants && d.variants.length);
  if (withVar) { await spawns.spawn("100", true, { dev: withVar, variant: withVar.variants[0] }); const w = spawns.attempt("100", "u99", "fresh", "Fresh"); assert(/welcome/.test(w) && /This catch is guaranteed/.test(w), w); assert.strictEqual(spawns.active.get("100").attempts.get("u99").sure, true); await spawns.resolve("100"); }
  // 3b) first 5 days (B 2026-12-28): the first catch of each day is guaranteed, other throws are not; day 6 = normal
  const D0 = 864e5, back = (days) => { db.raw.prepare("UPDATE players SET created_at=created_at-? WHERE user_id='u1'").run(days * D0); db.raw.prepare("UPDATE throw_log SET at=at-? WHERE user_id='u1'").run(days * D0); };
  back(1); // it is now u1's day 2 and they haven't caught today
  await spawns.spawn("100", true, hard);
  const day2 = spawns.attempt("100", "u1", "newbie1", "Newbie1");
  assert(spawns.active.get("100").attempts.get("u1").sure === true && /day 2 of 5/.test(day2), day2);
  await spawns.resolve("100");
  await spawns.spawn("100", true, hard); spawns.attempt("100", "u1", "newbie1", "Newbie1");
  assert.strictEqual(spawns.active.get("100").attempts.get("u1").sure, false); // second catch of the day: normal rate
  await spawns.resolve("100");
  back(4); // day 6
  await spawns.spawn("100", true, hard); const day6 = spawns.attempt("100", "u1", "newbie1", "Newbie1");
  assert(spawns.active.get("100").attempts.get("u1").sure === false && !/new player/.test(day6), day6);
  await spawns.resolve("100");
  // 4) streak: day 1, then a claim "yesterday" continues it, a gap resets it
  const sc = () => db.q.getPlayer.get("u5").starchrom;
  let before = sc(); let r = game.daily("u5", "newbie5", "Newbie5", "100");
  assert(/Check-in #1/.test(r) && !/streak:/.test(r) && /tomorrow for \+50/.test(r), r);
  assert(sc() - before >= ECONOMY.daily.starchrom && db.q.getPlayer.get("u5").daily_streak === 1);
  const D = 864e5, move = (ms) => db.raw.prepare("UPDATE daily_claims SET at=at-?, stream_id=stream_id||'-moved' WHERE user_id=?").run(ms, "u5");
  for (let day = 2; day <= 8; day++) { move(D); before = sc(); r = game.daily("u5", "newbie5", "Newbie5", "100");
    const bonus = Math.min(300, 50 * (day - 1)); assert(new RegExp(`Day ${day} streak: \\+${bonus}`).test(r), r);
    if (day === 7) assert(/Lv\.3 Binding Grenade for 7 days in a row/.test(r), r); }
  move(3 * D); r = game.daily("u5", "newbie5", "Newbie5", "100");
  assert(!/streak:/.test(r) && db.q.getPlayer.get("u5").daily_streak === 1, r);
  // 5) offline channel points to the 24/7 stream
  game.setStreamLookup(() => null); r = game.daily("u6", "newbie6", "Newbie6", "100"); assert(/twitch\.tv\/ohdeviationhunt/.test(r), r);
  console.log("new-player tests passed"); require("fs").rmSync(process.env.DATA_DIR, { recursive: true, force: true }); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
