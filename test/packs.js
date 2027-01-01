// node test/packs.js — creature packs: every streamer has the Hub switch, only their own chat changes, pack catches count in the
// full collection (B 2026-12-31), and they can't be traded or fused. The 24/7 channel follows the clock.
Object.assign(process.env, { TWITCH_CLIENT_ID: "x", TWITCH_CLIENT_SECRET: "x", ADMIN_KEY: "adminkey", DATA_DIR: "/tmp/dhtest-packs", BASE_URL: "http://127.0.0.1:3997" });
require("fs").rmSync("/tmp/dhtest-packs", { recursive: true, force: true });
const crypto = require("crypto"), assert = require("assert");
const web = require("../website/web"), db = require("../shared/db"), data = require("../shared/data"), packs = require("../shared/packs"), game = require("../shared/game");
const sign = (d) => { const b = Buffer.from(JSON.stringify(d)).toString("base64url"); return `${b}.${crypto.createHmac("sha256", "adminkey").update(b).digest("base64url")}`; };
const sess = (uid, login) => "dh_user=" + sign({ purpose: "session", uid, login, exp: Date.now() + 1e8, ts: Date.now() });
(async () => {
  await data.refresh(); await require("../shared/traits").refresh();
  // the real pack has no variations/skins yet: give one creature some for this test
  data.get("original-fluffynox").variants.push({ name: "Test Variation", kind: "variation", img: null }, { name: "Test Skin", kind: "skin", img: null });
  const said = [], sp = new game.Spawns(async (b, t) => said.push([b, t]));
  sp.streamInfo = new Map();
  const B = "http://127.0.0.1:3997", srv = web.createApp({ spawns: sp, channelCount: 0 }).listen(3997);
  for (const [id, l] of [["1", "imbon3s"], ["2", "streamy"]]) db.addChannel({ broadcaster_id: id, login: l, display_name: l, joined_via: "test" });
  const own = sess("1", "imbon3s"), st = sess("2", "streamy"), viewer = sess("3", "viewer");
  const get = async (p, c) => { const r = await fetch(B + p, { headers: c ? { Cookie: c } : {}, redirect: "manual" }); return { s: r.status, t: await r.text() }; };
  const post = async (p, c, b, origin = B) => (await fetch(B + p, { method: "POST", redirect: "manual", headers: { ...(c ? { Cookie: c } : {}), Origin: origin, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(b) })).status;

  // 1. who sees / can use the switch
  assert.ok((await get("/hub", own)).t.includes('action="/hub/pack"'));
  { const n = (k) => data.all().reduce((t, d) => t + d.variants.filter((v) => v.kind === k).length, 0), h = (await get("/hub", own)).t;
const D = data.all().length, want = `<b>Once Human:</b> ${D} deviations + ${n("skin")} skins + ${n("variation")} variations`; assert.ok(h.includes(want) && h.includes(`>Once Human (${D + n("skin") + n("variation")})<`), want); console.log("   " + want); }
  { const o = await get("/hub", st); assert.equal(o.s, 200); assert.ok(o.t.includes('action="/hub/pack"') && o.t.includes("/dex#feralight") && !/only you see/i.test(o.t)); } // released: every streamer
  assert.ok((await get("/streamers", viewer)).t.includes("Feralight"));
  assert.equal(await post("/hub/pack", null, { pack: "original" }), 404); assert.equal(await post("/hub/pack", viewer, { pack: "original" }), 404); // needs a channel with the game
  assert.equal(await post("/hub/pack", st, { pack: "original" }), 303); assert.equal(packs.forChannel("2").id, "original");
  await post("/hub/pack", st, { pack: "once-human" }); assert.equal(packs.forChannel("2"), null);
  assert.equal(await post("/hub/pack", own, { pack: "original" }, "https://evil.example"), 403);
  await post("/hub/pack", own, { pack: "nope" }); assert.equal(packs.forChannel("1"), null);
  assert.equal(await post("/hub/pack", own, { pack: "original" }), 303); assert.equal(packs.forChannel("1").id, "original");
  assert.ok((await get("/hub", own)).t.includes('value="original" selected'));
  // every real switch is logged once, in order (B 2027-01-01); saving the same list again or a bad one logs nothing
  await post("/hub/pack", own, { pack: "original" });
  assert.deepEqual(db.raw.prepare(`SELECT channel, from_pack f, to_pack t FROM pack_switches ORDER BY id`).all().map((r) => `${r.channel}:${r.f}>${r.t}`), ["2:once-human>original", "2:original>once-human", "1:once-human>original"]);
  assert.equal((await get("/report/feralight.json?key=wrong")).s, 404);

  // public gallery: every creature with its number, for everyone
  { const r = await get("/dex"); assert.equal(r.s, 200); assert.ok(!/private|only you/i.test(r.t)); for (const c of packs.all()[0].creatures) assert.ok(r.t.includes(`<div class="n">${c.name}</div>`) && r.t.includes(`#${String(c.no).padStart(3, "0")}`), c.name);
    assert.equal((await get("/admin/packs")).s, 302); assert.equal((await get("/feralight")).s, 302); assert.ok(r.t.includes('href="#feralight"') && r.t.includes('id="dex-feralight"')); }

  // 2. only channel 1 changes, every kind of spawn
  for (let i = 0; i < 3000; i++) { assert.ok(packs.isPackId(game.rollSpawn("1").dev.id)); assert.ok(!packs.isPackId(game.rollSpawn("2").dev.id)); }
  game.startTakeover("1", 1); game.startTakeover("2", 1);
  for (const c of ["1", "2"]) { const { spawn } = await sp.spawn(c, true); assert.ok(spawn.variant); assert.equal(packs.isPackId(spawn.dev.id), c === "1"); await sp.resolve(c); }
  db.setSetting("takeover:1", "0"); db.setSetting("takeover:2", "0");
  game.setForcedNext(data.all()[0].id, null);
  for (const c of ["1", "2"]) { const { spawn } = await sp.spawn(c, true); assert.equal(packs.isPackId(spawn.dev.id), c === "1"); await sp.resolve(c); }
  game.setForcedNext(null);

  // 3. a real catch (streamer in own chat = 100%), a restart in the middle, then a 2nd one to scrap
  const c6 = data.get("original-fluffynox"), v = c6.variants[0];
  game.loadPlayer("1", "imbon3s", "imbon3s"); const before = db.q.getPlayer.get("1").starchrom;
  await sp.spawn("1", true, { dev: c6, variant: v }); assert.ok(sp.attempt("1", "1", "imbon3s", "imbon3s").includes("100% catch"));
  const again = new game.Spawns(async () => {}); clearTimeout(sp.active.get("1").timer); again.restore();
  assert.equal(again.active.get("1").dev.id, c6.id); sp.active.delete("1"); await again.resolve("1");
  await sp.spawn("1", true, { dev: c6, variant: null }); sp.attempt("1", "1", "imbon3s", "imbon3s"); await sp.resolve("1");
  assert.ok(db.q.getPlayer.get("1").starchrom > before);
  const specs = db.q.userSpecimens.all("1"); assert.equal(specs.length, 2);
  const sum = game.collectionSummary("1"); assert.deepEqual([sum.species, sum.variants, sum.total], [1, 1, 2]); // Feralight counts in the full collection
  assert.equal(game.podsUsed(db.q.getPlayer.get("1").units ? game.loadPlayer("1", "imbon3s", "imbon3s") : {}) >= 2, true);
  assert.ok(game.specimenText("1", "imbon3s", "imbon3s", "fluffynox", B, "1").includes("Fluffynox"));
  assert.equal(game.info("fluffynox", B, "2"), null); assert.ok(game.info("fluffynox", B, "1").startsWith("Fluffynox"));

  // Feralight: combat only, ratings 1-5, never a trait (not even a hidden Legendary one)
  assert.ok(packs.all()[0].creatures.length >= 10 && packs.all()[0].creatures.every((c) => c.category === "combat" && c.noTraits));
  for (let i = 0; i < 40; i++) {
    db.raw.prepare("UPDATE players SET starchrom=9999, units='{\"standard\":5}', grenades='{\"1\":9}' WHERE user_id='1'").run();
    await sp.spawn("1", true, { dev: c6, variant: null }); assert.equal(sp.active.get("1").legendary, null); sp.attempt("1", "1", "imbon3s", "imbon3s"); await sp.resolve("1");
  }
  const got = db.raw.prepare("SELECT * FROM specimens WHERE deviation LIKE 'original-%'").all(); assert.ok(got.length >= 40);
  for (const x of got) { assert.deepEqual([x.t1, x.t1_level, x.t2, x.t3], [null, null, null, null]); assert.ok(x.power >= 1 && x.power <= 5 && x.mood >= 1 && x.mood <= 5); }
  assert.ok(!/slot|trait/i.test(game.specimenText("1", "imbon3s", "imbon3s", "fluffynox", B, "1")));
  await sp.spawn("2", true, { dev: data.all()[0], variant: null }); sp.attempt("2", "2", "streamy", "streamy"); await sp.resolve("2");
  assert.ok(/slot|trait/i.test(game.specimenText("2", "streamy", "streamy", "", B, "2")), "Once Human keeps its traits");

  // 4. pages: everyone's Pods show Feralight, missing ones greyed out
  const mine = (await get("/u/imbon3s", own)).t; assert.ok(mine.includes("Feralight") && mine.includes("Fluffynox") && mine.includes("Pyrokin")); assert.ok(!mine.includes("fusion left") && mine.includes("Skill ")); assert.ok(mine.includes(`<b>1/${data.collection().length}</b>`));
  game.loadPlayer("3", "viewer", "viewer"); assert.ok((await get("/u/viewer", own)).t.includes(`<b>0/${data.collection().length}</b>`));
  const pic = await fetch(c6.img); assert.equal(pic.status, 200); assert.ok(pic.headers.get("content-type").includes("webp"));

  // 5. full collection = Once Human + Feralight: the star, leaderboard, 24/7 page and panel agree; a removed creature never counts
  { const N = data.collection().length; assert.equal(N, data.all().length + packs.all()[0].creatures.length);
    game.loadPlayer("9", "fan", "Fan"); const add = (id) => db.q.addCatch.run("9", id, "", "base", Date.now(), "2"), row = () => db.leaderboard(100).find((r) => r.login === "fan");
    for (const d of data.all()) add(d.id); add(packs.all()[0].removed[0].id);
    assert.equal(row().species, data.all().length); assert.equal(game.collectionSummary("9").species, data.all().length); assert.equal(game.champStar("9"), " ⭐"); { const t = (await get("/top")).t; assert.ok(t.includes(">⭐</span>") && !t.includes(">👑</span>")); }
    { const l = JSON.parse((await get("/live/streamy/data")).t); assert.deepEqual([l.champCount, l.crownCount, l.metas[0].mark], [1, 0, "⭐"]); } assert.equal(game.champStar("1"), "");
    for (const c of packs.all()[0].creatures) add(c.id);
    assert.equal(row().species, N); assert.equal(game.collectionSummary("9").species, N); assert.equal(game.champStar("9"), " 👑"); assert.ok((await get("/top")).t.includes(">👑</span>"));
    const lv = JSON.parse((await get("/live/streamy/data")).t); assert.deepEqual([lv.champCount, lv.crownCount, lv.totalDevs, lv.metas[0].mark], [1, 1, N, "👑"]);
    // 🐾 = every Feralight creature without all of Once Human (B 2026-12-31): one short = nothing
    game.loadPlayer("7", "paws", "Paws"); const P = packs.all()[0].creatures, give = (id) => db.q.addCatch.run("7", id, "", "base", Date.now(), "2"), paw = async () => /paws"[^>]*>Paws<\/a> <span title="Collection Champion: every Feralight creature">🐾</.test((await get("/top")).t);
    for (const c of P.slice(1)) give(c.id); give(data.all()[0].id); give(packs.all()[0].removed[0].id); assert.equal(await paw(), false); assert.equal(game.champStar("7"), "");
    give(P[0].id); assert.equal(await paw(), true); assert.equal(game.champStar("7"), " 🐾"); const lp = JSON.parse((await get("/live/streamy/data")).t); assert.deepEqual([lp.champCount, lp.pawCount, lp.crownCount, lp.metas[0].mark, lp.metas[1].mark], [1, 2, 1, "👑", "🐾"]);
    if (process.env.KEEP) { require("fs").writeFileSync("/tmp/lk", "1"); await new Promise((r) => setTimeout(r, 25000)); }
    assert.ok(game.dex("9", "fan", "Fan", B).includes(`${N}/${N} deviations`)); assert.ok((await get("/u/fan")).t.includes(`<b>${N}/${N}</b>`)); }
  const n = data.all()[0]; db.q.addSpecimen.run({ user_id: "3", deviation: n.id, variant: "", power: 1, mood: 1, t1: null, t1_level: null, t2: null, t3: null, caught_at: Date.now(), channel: "2" });
  const vs = db.q.userSpecimens.all("3")[0];
  assert.equal(require("../website/trade").create("3", "imbon3s", [vs.id], [specs[0].id]).error, "pack");
  assert.ok(!(await get("/trade/new?with=imbon3s", viewer)).t.includes("Fluffynox"));
  assert.equal(require("../website/fusion").mySpecimens("1").length, 0); assert.ok(require("../website/fusion").whyNot(specs[0], []));
  const liveSrc = await get("/live/streamy/data"); assert.equal(liveSrc.s, 200); assert.ok(liveSrc.t.includes("Fluffynox")); // released: catches show on the 24/7 page

  // 6. scrap an extra, then switch back
  assert.ok(game.destroySpecimen("1", specs[0].id).ok); for (const x of db.q.userSpecimens.all("1").slice(1)) assert.ok(game.destroySpecimen("1", x.id).ok); assert.equal(game.destroySpecimen("1", db.q.userSpecimens.all("1")[0].id).error, "last_one");
  await post("/hub/pack", own, { pack: "once-human" }); assert.equal(packs.forChannel("1"), null); assert.ok(!packs.isPackId(game.rollSpawn("1").dev.id));

  for (const c of packs.all()[0].creatures) assert.equal((await fetch(c.img)).status, 200, c.name);

  // numbers shown run 1..N with no gaps, in Encyclopedia order
  { const l = packs.all()[0].creatures.slice().sort((a, b) => a.no - b.no); l.forEach((c, i) => { assert.equal(c.no, i + 1); if (i) assert.ok(c.srcNo > l[i - 1].srcNo); }); }
  // removed creatures: never spawn, not in the gallery, Hub count or !info; whoever caught one keeps it
  { const P = packs.all()[0]; assert.ok(P.removed.length >= 19); const gone = new Set(P.removed.map((c) => c.id));
    db.setSetting("pack:1", "original"); for (let i = 0; i < 20000; i++) assert.ok(!gone.has(game.rollSpawn("1").dev.id));
    const g = (await get("/dex")).t; for (const c of P.removed) assert.ok(!g.includes(c.name), c.name);
    assert.equal(game.info("mireloom", B, "1"), null); assert.ok((await get("/hub", own)).t.includes(`<b>Feralight:</b> ${P.creatures.length} deviations`));
    const had = data.get("original-mireloom"); db.raw.prepare("UPDATE players SET starchrom=9999, units='{\"standard\":5}', grenades='{\"1\":9}' WHERE user_id='1'").run(); await sp.spawn("1", true, { dev: had, variant: null }); sp.attempt("1", "1", "imbon3s", "imbon3s"); await sp.resolve("1");
    assert.ok((await get("/u/imbon3s", own)).t.includes("Mireloom")); }

  // own tier odds: Feralight Legendary 2%, Once Human keeps 4%
  { const pct = (bid) => { let n = 0; const N = 60000; for (let i = 0; i < N; i++) if (game.rollSpawn(bid).dev.rarity === "legendary") n++; return n / N; };
    db.setSetting("pack:1", "original"); const f = pct("1"); assert.ok(f > 0.016 && f < 0.024, `Feralight Legendary ${f}`);
    const T = require("../shared/rarity").TIERS; assert.equal(T.legendary.weight, 4); assert.equal(T.common.weight, 40);
    assert.throws(() => packs.build({ id: "x", name: "X", weights: { shiny: 2 }, creatures: [] }), /weights/); }

  // the 24/7 channel follows the clock: 11-14 and 19-22 Central = All Deviations (both mixed)
  { const at = (h, m = 0) => packs.scheduled(Date.parse(`2026-12-31T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00-06:00`))?.id || null;
    for (let h = 0; h < 24; h++) assert.equal(at(h), (h >= 11 && h < 14) || (h >= 19 && h < 22) ? "all" : null, String(h));
    assert.deepEqual([at(10, 59), at(13, 59), at(18, 59), at(21, 59)], [null, "all", null, "all"]);
    assert.equal(packs.scheduled(Date.parse("2027-07-01T16:30:00Z")).id, "all"); // 11:30 in summer time
    const bot = db.getBotAccount; db.getBotAccount = () => ({ user_id: "77", login: "deviationhunt" });
    db.setSetting("packhours", JSON.stringify({ pack: "original", hours: [[0, 24]] })); assert.equal(packs.forChannel("77").id, "original"); assert.ok(packs.isPackId(game.rollSpawn("77").dev.id));
    db.setSetting("packhours", JSON.stringify({ pack: "all", hours: [[0, 24]] })); assert.equal(packs.forChannel("77").id, "all");
    { let f = 0; for (let i = 0; i < 4000; i++) if (packs.isPackId(game.rollSpawn("77").dev.id)) f++; console.log("24/7 mix: Feralight share", f / 4000); assert.ok(f > 400 && f < 3600); }
    db.setSetting("packhours", JSON.stringify({ pack: "original", hours: [] })); assert.equal(packs.forChannel("77"), null); assert.ok(!packs.isPackId(game.rollSpawn("77").dev.id));
    db.setSetting("packhours", ""); db.getBotAccount = bot; }
  // Legendary Takeover on Feralight = only its Legendary creatures
  { const F = data.get("original-fluffynox"), keep = F.variants.splice(0); db.setSetting("pack:1", "original");
    const seen = new Set(); for (let i = 0; i < 2000; i++) { const p = game.rollLegendarySpawn("1"); assert.equal(p.dev.rarity, "legendary"); assert.ok(packs.isPackId(p.dev.id)); seen.add(p.dev.id); }
    assert.equal(seen.size, 12); assert.ok(game.rollLegendarySpawn("2").variant); F.variants.push(...keep); }

  // 7. bad pack files are refused with a reason; 259 creatures load
  assert.throws(() => packs.build({ id: "x", name: "X", creatures: [{ name: "A", rarity: "shiny" }] }), /rarity/);
  assert.throws(() => packs.build({ id: "x", name: "X", creatures: [{ name: "A", rarity: "rare" }, { name: "a", rarity: "rare" }] }), /twice/);
  assert.equal(packs.build({ id: "x", name: "X", creatures: Array.from({ length: 259 }, (_, i) => ({ name: `C ${i}`, rarity: "common" })) }).creatures.length, 259);
  console.log("creature packs ✓"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
