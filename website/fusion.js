// fusion.js — Deviation Fusion (B 2026-11-08 → 2026-12-03). Website only (/fusion), never chat or the Twitch panel.
// Rules: docs/fusion-rules.md. Two outside parents (left + right) and up to 3 middle deviations; costs 500 Starchrom;
// takes 5 minutes. The middle ones are used up, the parents come back with 0 fusion chances, the new one has 1.
// Owners can reverse a fusion (/fusion/admin) when one is found to be flawed.
const db = require("../shared/db");
const data = require("../shared/data");
const traits = require("../shared/traits");
const game = require("../shared/game");
const { isChaos } = require("../shared/rarity");

const COST = 500;
const DURATION = 5 * 60e3;
const MAX_MIDDLE = 3;

try { db.raw.exec(`ALTER TABLE specimens ADD COLUMN fuse_left INTEGER NOT NULL DEFAULT 1`); } catch {}
db.raw.exec(`CREATE TABLE IF NOT EXISTS fusions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, status TEXT NOT NULL,   -- running | done | reversed
  parent_a INTEGER NOT NULL, parent_b INTEGER NOT NULL,
  parents_snap TEXT NOT NULL, mid_snap TEXT NOT NULL, scrapped_ids TEXT NOT NULL,
  result TEXT NOT NULL, board TEXT NOT NULL, cost INTEGER NOT NULL,
  started_at INTEGER NOT NULL, done_at INTEGER NOT NULL, new_specimen INTEGER,
  reversed_by TEXT, reversed_at INTEGER, note TEXT)`);
db.raw.exec(`CREATE INDEX IF NOT EXISTS fusions_user ON fusions(user_id, id)`);

const Q = Object.fromEntries(Object.entries({
  spec: `SELECT * FROM specimens WHERE id=?`,
  setFuse: `UPDATE specimens SET fuse_left=? WHERE id=?`,
  insertSpec: `INSERT INTO specimens (user_id, deviation, variant, power, mood, t1, t1_level, t2, t3, caught_at, channel, fuse_left)
    VALUES (@user_id, @deviation, @variant, @power, @mood, @t1, @t1_level, @t2, @t3, @caught_at, @channel, @fuse_left)`,
  restoreSpec: `INSERT INTO specimens (id, user_id, deviation, variant, power, mood, t1, t1_level, t2, t3, caught_at, channel, fuse_left)
    VALUES (@id, @user_id, @deviation, @variant, @power, @mood, @t1, @t1_level, @t2, @t3, @caught_at, @channel, @fuse_left)`,
  scrap: `INSERT INTO scrapped (user_id, deviation, variant, channel, caught_at, scrapped_at) VALUES (?, ?, ?, ?, ?, ?)`,
  unscrap: `DELETE FROM scrapped WHERE id=?`,
  insert: `INSERT INTO fusions (user_id, status, parent_a, parent_b, parents_snap, mid_snap, scrapped_ids, result, board, cost, started_at, done_at)
    VALUES (?, 'running', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  get: `SELECT * FROM fusions WHERE id=?`,
  due: `SELECT * FROM fusions WHERE status='running' AND done_at<=?`,
  setDone: `UPDATE fusions SET status='done', new_specimen=? WHERE id=? AND status='running'`,
  setReversed: `UPDATE fusions SET status='reversed', reversed_by=?, reversed_at=?, note=? WHERE id=?`,
  forUser: `SELECT * FROM fusions WHERE user_id=? ORDER BY id DESC LIMIT ?`,
  running: `SELECT * FROM fusions WHERE user_id=? AND status='running' ORDER BY id DESC`,
  all: `SELECT * FROM fusions ORDER BY id DESC LIMIT ?`,
}).map(([k, sql]) => [k, db.raw.prepare(sql)]));

const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const clamp = (v) => Math.max(1, Math.min(5, v));
const variantsOf = (dev) => (dev ? dev.variants.map((v) => v.name) : []);

// display info for one specimen
function view(sp) {
  const dev = data.get(sp.deviation), cat = dev?.category || "combat";
  const v = dev?.variants.find((x) => x.name === sp.variant);
  return {
    id: sp.id, deviation: sp.deviation, name: dev?.name || sp.deviation, variant: sp.variant || "", kind: v?.kind || "",
    img: (v && v.img) || dev?.img || "", cat, skill: sp.power, act: sp.mood, fuseLeft: sp.fuse_left ?? 1,
    traits: [traits.traitName(1, sp.t1, sp.t1_level, sp.variant, cat), traits.traitName(2, sp.t2, null, sp.variant, cat), traits.traitName(3, sp.t3, null, null, cat)],
  };
}

// can this specimen take part at all? (Chaos never; variations/skins only from the allowed list)
function whyNot(sp, allowedVariants) {
  const dev = data.get(sp.deviation);
  if (!dev) return "Unknown deviation";
  if (dev.pack) return "This creature can't be fused yet";
  if (!sp.variant) return null;
  if (isChaos(sp.variant)) return "Chaos can't be fused";
  const list = (allowedVariants || []).find((x) => norm(x.deviation) === norm(dev.name));
  if (!list || !list.variants.some((v) => norm(v) === norm(sp.variant))) return "This variation can't be fused";
  return null;
}

const traitKey = (sp, s) => (s === 1 ? (sp.t1 ? `${sp.t1}#${sp.t1_level || ""}` : null) : s === 2 ? sp.t2 || null : sp.t3 || null);
const blank = (sp) => !sp.t1 && !sp.t2 && !sp.t3;

// Check the picks and work out the odds (used for the board before and after the Fuse button).
function plan(userId, aId, bId, midIds, allowedVariants) {
  const ids = [aId, bId, ...midIds].map(Number);
  if (!aId || !bId) return { ok: false, error: "Pick a deviation on the left and on the right." };
  if (midIds.length > MAX_MIDDLE) return { ok: false, error: `Up to ${MAX_MIDDLE} in the middle.` };
  if (new Set(ids).size !== ids.length) return { ok: false, error: "Each deviation can only go in one slot." };
  const all = ids.map((id) => Q.spec.get(id));
  if (all.some((sp) => !sp || sp.user_id !== userId)) return { ok: false, error: "One of those deviations isn't yours any more." };
  const [A, B, ...mid] = all;
  for (const sp of all) { const w = whyNot(sp, allowedVariants); if (w) return { ok: false, error: `${view(sp).name}${sp.variant ? ` (${sp.variant})` : ""}: ${w}.` }; }
  if ((A.fuse_left ?? 1) < 1 || (B.fuse_left ?? 1) < 1) return { ok: false, error: "Both outside deviations need a fusion chance left." };
  if (all.some((sp) => sp.variant) && all.some((sp) => sp.deviation !== A.deviation))
    return { ok: false, error: "A variation can only be fused with the same kind of deviation (every slot)." };
  // which deviation comes out
  const mA = mid.filter((m) => m.deviation === A.deviation).length, mB = mid.filter((m) => m.deviation === B.deviation).length;
  let pA, why;
  if (A.deviation === B.deviation) { pA = 0.5; why = "Both outside deviations are the same kind: 50/50 which one it copies"; }
  else if (mA > mB) { pA = 1; why = `The middle has ${mA} ${view(A).name}: 100% ${view(A).name}`; }
  else if (mB > mA) { pA = 0; why = `The middle has ${mB} ${view(B).name}: 100% ${view(B).name}`; }
  else if (mA) { pA = 0.5; why = "The middle matches both equally: 50/50"; }
  else { pA = 0.5; why = "No match in the middle: 50/50"; }
  return { ok: true, A, B, mid, pA, why };
}

// odds for each trait slot if the result is parent R (the other one is O)
function traitOdds(p, R) {
  const dev = data.get(R.deviation), cat = dev?.category || "combat", vars = variantsOf(dev), out = [];
  for (let s = 1; s <= 3; s++) {
    const ka = traitKey(p.A, s), kb = traitKey(p.B, s), row = { slot: s, options: [] };
    const nm = (sp, k) => (k ? traits.traitName(s, s === 1 ? sp.t1 : s === 2 ? sp.t2 : sp.t3, s === 1 ? sp.t1_level : null, s === 3 ? null : sp.variant, data.get(sp.deviation)?.category || "combat") : null);
    const key = (sp) => (s === 1 ? sp.t1 : s === 2 ? sp.t2 : sp.t3);
    if (ka && ka === kb) {
      const ok = traits.fits(s, key(p.A), dev?.name, cat, R.variant, vars);
      row.options.push({ from: "both", name: nm(p.A, ka), chance: ok ? 1 : 0, why: ok ? "both outside deviations have it" : `can't go on ${dev?.name}`, k: ka, sp: p.A });
    } else {
      for (const [P, k] of [[p.A, ka], [p.B, kb]]) {
        if (!k) continue;
        const pc = data.get(P.deviation)?.category || "combat";
        if (!traits.fits(s, key(P), dev?.name, cat, R.variant, vars)) {
          row.options.push({ from: P.id, name: nm(P, k), chance: 0, why: pc !== cat ? `${pc} trait, ${dev?.name} is ${cat}` : `only for ${data.get(P.deviation)?.name}${P.variant ? ` ${P.variant}` : ""}`, k, sp: P });
          continue;
        }
        let plus = 0, minus = 0;
        for (const o of [p.A, p.B, ...p.mid].filter((x) => x !== P)) { const ok2 = traitKey(o, s); if (ok2 === k || blank(o)) plus++; else if (ok2) minus++; }
        const ch = Math.max(0, Math.min(1, 0.6 + 0.1 * plus - 0.1 * minus));
        row.options.push({ from: P.id, name: nm(P, k), chance: ch, why: `60%${plus ? ` +${plus * 10}%` : ""}${minus ? ` −${minus * 10}%` : ""}`, k, sp: P });
      }
    }
    out.push(row);
  }
  return out;
}

// what the board shows: both possible results with their trait odds, and the rating ranges
function board(p) {
  const res = [];
  if (p.pA > 0) res.push({ parent: p.A.id, chance: p.pA, name: view(p.A).name, variant: p.A.variant || "", traits: traitOdds(p, p.A) });
  if (p.pA < 1) res.push({ parent: p.B.id, chance: 1 - p.pA, name: view(p.B).name, variant: p.B.variant || "", traits: traitOdds(p, p.B) });
  const rng = (a, b) => [Math.max(1, Math.min(a, b) - 1), Math.min(5, Math.max(a, b) + 1)];
  const top = p.A.power === 5 && p.A.mood === 5 && p.B.power === 5 && p.B.mood === 5;
  return {
    why: p.why, results: res.map((r) => ({ ...r, traits: r.traits.map((t) => ({ slot: t.slot, options: t.options.map(({ k, sp, ...o }) => o) })) })),
    skill: top ? [5, 5] : rng(p.A.power, p.B.power), act: top ? [5, 5] : rng(p.A.mood, p.B.mood), top,
    left: view(p.A), right: view(p.B), middle: p.mid.map(view), cost: COST, minutes: DURATION / 60e3,
  };
}

function roll(p) {
  const R = Math.random() < p.pA ? p.A : p.B;
  let power, mood;
  if (p.A.power === 5 && p.A.mood === 5 && p.B.power === 5 && p.B.mood === 5) {
    [power, mood] = Math.random() < 0.0005 ? pick([[4, 5], [5, 4], [4, 4]]) : [5, 5];
  } else {
    power = clamp(pick([p.A.power, p.B.power]) + pick([-1, 0, 1]));
    mood = clamp(pick([p.A.mood, p.B.mood]) + pick([-1, 0, 1]));
  }
  const out = { deviation: R.deviation, variant: R.variant || "", power, mood, t1: null, t1_level: null, t2: null, t3: null }, rolls = [];
  const dev = data.get(R.deviation), cat = dev?.category || "combat", taken = new Set();
  for (const row of traitOdds(p, R)) {
    const won = [];
    for (const o of row.options) {
      if (!o.chance) { rolls.push({ slot: row.slot, name: o.name, chance: 0, kept: false, why: o.why }); continue; }
      const kept = o.chance >= 1 || Math.random() < o.chance;
      rolls.push({ slot: row.slot, name: o.name, chance: o.chance, kept, why: o.why });
      if (kept) won.push(o);
    }
    if (!won.length) continue;
    const w = won.length > 1 ? pick(won) : won[0];         // both passed: the slot keeps one of them, 50/50
    if (won.length > 1) rolls.push({ slot: row.slot, name: w.name, note: "both passed — this one kept (50/50)" });
    const base = traits.nameOf(row.slot, row.slot === 1 ? w.sp.t1 : row.slot === 2 ? w.sp.t2 : w.sp.t3, cat);
    if (base && taken.has(base)) continue;                // never the same trait twice on one deviation
    taken.add(base);
    if (row.slot === 1) { out.t1 = w.sp.t1; out.t1_level = w.sp.t1_level || null; } else if (row.slot === 2) out.t2 = w.sp.t2; else out.t3 = w.sp.t3;
  }
  return { result: out, parent: R.id, rolls };
}

// Press the Fuse button: pay, use up the middle ones, lock the parents' chances, start the 5 minutes
function start(userId, aId, bId, midIds, allowedVariants) {
  let res = null;
  db.tx(() => {
    const p = plan(userId, aId, bId, midIds, allowedVariants);
    if (!p.ok) { res = p; return; }
    const row = db.q.getPlayer.get(userId), pl = game.loadPlayer(userId, row.login, row.display);
    if (pl.starchrom < COST) { res = { ok: false, error: `Fusing costs ${COST} Starchrom.` }; return; }
    if (game.podsUsed(pl) - p.mid.length + 1 > game.unitCap(pl)) { res = { ok: false, error: "Your Securement Pods are full — the new deviation needs a free Pod." }; return; }
    const b = board(p), r = roll(p), now = Date.now();
    b.left.fuseLeft = 0; b.right.fuseLeft = 0;           // they come back with 0 fusions
    pl.starchrom -= COST; game.savePlayer(pl);
    const parentsSnap = [p.A, p.B].map((s) => ({ id: s.id, fuse_left: s.fuse_left ?? 1 }));
    Q.setFuse.run(0, p.A.id); Q.setFuse.run(0, p.B.id);
    const scrappedIds = [];
    for (const m of p.mid) {
      scrappedIds.push(Number(Q.scrap.run(userId, m.deviation, m.variant, m.channel, m.caught_at, now).lastInsertRowid));
      db.q.deleteSpecimen.run(m.id);
      db.q.decCatch.run(userId, m.deviation, m.variant);
      db.q.dropEmptyCatch.run(userId, m.deviation, m.variant);
    }
    const id = Number(Q.insert.run(userId, p.A.id, p.B.id, JSON.stringify(parentsSnap), JSON.stringify(p.mid), JSON.stringify(scrappedIds),
      JSON.stringify(r), JSON.stringify(b), COST, now, now + DURATION).lastInsertRowid);
    res = { ok: true, id };
  })();
  return res;
}

// after 5 minutes the new deviation lands in the player's Securement Pods (runs every few seconds + on page loads)
function finishDue(now = Date.now()) {
  const done = [];
  for (const f of Q.due.all(now)) {
    db.tx(() => {
      const r = JSON.parse(f.result).result, dev = data.get(r.deviation), kind = dev?.variants.find((v) => v.name === r.variant)?.kind || "base";
      const sid = Number(Q.insertSpec.run({ user_id: f.user_id, ...r, caught_at: Date.now(), channel: null, fuse_left: 1 }).lastInsertRowid);
      db.q.addCatch.run(f.user_id, r.deviation, r.variant, kind, Date.now(), "fusion");
      if (Q.setDone.run(sid, f.id).changes !== 1) throw new Error("already finished");
      const row = db.q.getPlayer.get(f.user_id);
      try { db.logPurchase(f.user_id, row?.display || "", null, `🧬 fused a ${dev?.name || r.deviation}${r.variant ? ` (${r.variant})` : ""} ${r.power}/${r.mood}`); } catch {}
      done.push(f.id);
    })();
  }
  return done;
}

// Owner: undo a fusion that was flagged as flawed. Gives back the middle deviations, the parents' fusion
// chances and the 500 Starchrom, and takes the new deviation away (it must still be with the player).
function reverse(fid, by, note = "") {
  let res = null;
  db.tx(() => {
    const f = Q.get.get(Number(fid));
    if (!f) { res = { ok: false, error: "No such fusion." }; return; }
    if (f.status === "reversed") { res = { ok: false, error: "Already reversed." }; return; }
    if (f.status === "done") {
      const sp = Q.spec.get(f.new_specimen);
      if (!sp || sp.user_id !== f.user_id) { res = { ok: false, error: "The fused deviation is no longer with the player (traded, scrapped or fused) — can't reverse." }; return; }
      db.q.deleteSpecimen.run(sp.id);
      db.q.decCatch.run(f.user_id, sp.deviation, sp.variant);
      db.q.dropEmptyCatch.run(f.user_id, sp.deviation, sp.variant);
    }
    for (const m of JSON.parse(f.mid_snap)) {
      Q.restoreSpec.run({ ...m, fuse_left: m.fuse_left ?? 1 });
      const kind = data.get(m.deviation)?.variants.find((v) => v.name === m.variant)?.kind || "base";
      db.q.addCatch.run(f.user_id, m.deviation, m.variant, kind, m.caught_at, m.channel);
    }
    for (const sid of JSON.parse(f.scrapped_ids)) Q.unscrap.run(sid);
    for (const ps of JSON.parse(f.parents_snap)) Q.setFuse.run(ps.fuse_left, ps.id);
    const row = db.q.getPlayer.get(f.user_id), pl = game.loadPlayer(f.user_id, row.login, row.display);
    pl.starchrom += f.cost; game.savePlayer(pl);
    Q.setReversed.run(by, Date.now(), String(note || "").slice(0, 300), f.id);
    res = { ok: true, user: row.login };
  })();
  return res;
}

const get = (id) => Q.get.get(Number(id));
const forUser = (uid, n = 20) => Q.forUser.all(uid, n);
const running = (uid) => Q.running.all(uid);
const all = (n = 200) => Q.all.all(n);
const mySpecimens = (uid) => db.q.userSpecimens.all(uid).filter((sp) => !require("../shared/packs").isPackId(sp.deviation)); // packs: no fusion yet

module.exports = { COST, DURATION, MAX_MIDDLE, plan, board, start, finishDue, reverse, get, forUser, running, all, view, whyNot, mySpecimens };
