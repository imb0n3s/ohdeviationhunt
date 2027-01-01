// packs.js — creature packs (B 2026-12-28): a streamer can switch their channel's whole creature list in the Streamer Hub.
// Same mechanics, wallet, Pods and shop as Once Human; only WHAT spawns changes. "once-human" (the wiki list, data.js) is the default.
//
// RELEASED to every streamer 2026-12-31 (B: "we are releasing it to everyone"). Env PACK_ONLY=login,login limits the switch again.
//
// A pack = shared/packs/<id>.json: { id, name, traits?: false (= Skill/Activity ratings only, no trait slots), weights?: { <rarity>: spawn weight } (its own tier odds; a missing tier = rarity.js TIERS), creatures: [{ name, rarity, category?, img?, fn?, variants?: [{ name, kind, img? }] }] }
//   rarity common|uncommon|rare|epic|legendary · category combat|crafting|territory (which traits it can roll) · kind variation|skin
//   removed: true = B took it out: never spawns, in no list or count; only a player who had already caught it still sees theirs
//   img = file in ext/packs/<id>/ (or a full https address)
// Ids are "<pack id>-<name slug>". Once Human ids never contain "-", so the two can't collide and db queries can tell them apart.
const fs = require("fs");
const path = require("path");
const cfg = require("./config");
const db = require("./db");
const { TIERS } = require("./rarity");

const DIR = path.join(__dirname, "packs");
const MAIN = "once-human", MAIN_NAME = "Once Human";
const TESTERS = (process.env.PACK_ONLY || "*").toLowerCase().split(/[\s,]+/).filter(Boolean);
const CATEGORIES = ["combat", "crafting", "territory"];
const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");

function build(raw) {
  const id = slug(raw.id);
  if (!id || !raw.name) throw new Error("needs an id and a name");
  const img = (f) => (!f ? null : /^https:\/\//.test(f) ? f : `${cfg.BASE_URL}/panel/packs/${id}/${encodeURIComponent(f)}`);
  for (const [t, w] of Object.entries(raw.weights || {})) if (!TIERS[t] || !(Number(w) > 0)) throw new Error(`weights: "${t}" must be a rarity with a number above 0`);
  const seen = new Set();
  const creatures = (raw.creatures || []).map((c) => {
    const s = slug(c.name);
    if (!s) throw new Error("a creature has no name");
    if (seen.has(s)) throw new Error(`"${c.name}" is in the list twice`);
    seen.add(s);
    if (!TIERS[c.rarity]) throw new Error(`"${c.name}" has an unknown rarity: ${c.rarity}`);
    if (c.category && !CATEGORIES.includes(c.category)) throw new Error(`"${c.name}" has an unknown category: ${c.category}`);
    const names = new Set();
    const variants = (c.variants || []).map((v) => {
      if (!v.name || names.has(v.name)) throw new Error(`"${c.name}" has a variant with a missing or repeated name`);
      names.add(v.name);
      if (!["variation", "skin"].includes(v.kind)) throw new Error(`"${c.name}" / "${v.name}": kind must be variation or skin`);
      return { name: v.name, kind: v.kind, img: img(v.img) || img(c.img) };
    });
    return { id: `${id}-${s}`, pack: id, no: c.no || 0, element: c.element || "", name: c.name, category: c.category || "combat", rarity: c.rarity, img: img(c.img), fn: c.fn || "", drops: [], variants, noTraits: raw.traits === false, removed: !!c.removed };
  });
  creatures.sort((a, b) => a.name.localeCompare(b.name));
  // The number shown (B 2026-12-30: no gaps) = the place among the creatures still in, in the order of the JSON's "no".
  // The JSON's "no" stays the number in B's Encyclopedia and picture names (srcNo here); a removal closes the gap by itself.
  const live = creatures.filter((c) => !c.removed);
  creatures.forEach((c) => { c.srcNo = c.no; c.no = 0; });
  live.slice().sort((a, b) => a.srcNo - b.srcNo).forEach((c, i) => { c.no = i + 1; });
  return { id, name: raw.name, weights: raw.weights || {}, creatures: live, removed: creatures.filter((c) => c.removed) };
}

// a broken pack file is skipped (logged), never stops the bot or the website
const PACKS = new Map(), byId = new Map();
for (const f of fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((x) => x.endsWith(".json")) : []) {
  try {
    const p = build(JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")));
    PACKS.set(p.id, p);
    for (const c of [...p.creatures, ...p.removed]) byId.set(c.id, c);
  } catch (e) { console.error(`[packs] ${f} skipped: ${e.message}`); }
}

// the creatures that don't count in the full collection anymore (db.js leaderboard + COUNTED_SQL)
try {
  const outIds = [...PACKS.values()].flatMap((p) => p.removed.map((c) => c.id));
  db.raw.transaction(() => { db.raw.prepare("DELETE FROM pack_out").run(); const add = db.raw.prepare("INSERT OR IGNORE INTO pack_out (deviation) VALUES (?)"); for (const id of outIds) add.run(id); }).immediate();
} catch (e) { console.error("[packs] pack_out:", e.message); }

const isPackId = (id) => String(id || "").includes("-");
const COUNTED_SQL = (col = "deviation") => `${col} NOT IN (SELECT deviation FROM pack_out)`; // part of the full collection
const canSwitch = (bid) => TESTERS.includes("*") || TESTERS.includes(String(db.getChannel(bid)?.login || "").toLowerCase());

// The 24/7 channel follows the clock: All Deviations (Once Human + Feralight mixed, B 2027-01-01; was Feralight only) 11 AM-2 PM and 7-10 PM Central, Once Human the rest of
// the day. Setting "packhours" = {"pack":"all","hours":[[11,14],[19,22]]} overrides it without a restart ("hours":[] = never).
const HOURS_DEFAULT = { pack: "all", hours: [[11, 14], [19, 22]] };
function scheduled(now = Date.now()) {
  let c = HOURS_DEFAULT;
  try { const x = JSON.parse(db.getSetting("packhours") || "null"); if (x && Array.isArray(x.hours)) c = x; } catch {}
  const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "2-digit", hourCycle: "h23" }).format(new Date(now)));
  return c.hours.some(([from, to]) => h >= from && h < to) ? (c.pack === ALL ? allPack() : PACKS.get(c.pack) || null) : null;
}

// the pack a channel plays: { id, name, creatures }, or null = Once Human
function forChannel(bid) {
  if (!bid) return null;
  if (String(bid) === String(db.getBotAccount()?.user_id || "")) return scheduled();
  const set = db.getSetting(`pack:${bid}`) || "";
  if (set === ALL && canSwitch(bid)) return allPack();
  const p = PACKS.get(set);
  return p && p.creatures.length && canSwitch(bid) ? p : null;
}
// "All Deviations" (B 2027-01-01): Once Human + every pack's creatures in one list, Once Human's tier odds. Top of the Hub list, not the default.
const ALL = "all", ALL_NAME = "All Deviations";
function allPack() {
  const creatures = [...require("./data").all(), ...[...PACKS.values()].flatMap((p) => p.creatures)];
  return { id: ALL, name: ALL_NAME, creatures, weights: {} };
}
function setForChannel(bid, id) {
  if (!canSwitch(bid)) return false;
  if (id !== MAIN && id !== ALL && !PACKS.get(id)?.creatures.length) return false;
  db.setSetting(`pack:${bid}`, id === MAIN ? "" : id);
  return true;
}
// what the Hub dropdown offers
const options = () => [{ id: ALL, name: ALL_NAME }, { id: MAIN, name: MAIN_NAME }, ...[...PACKS.values()].filter((p) => p.creatures.length).map((p) => ({ id: p.id, name: p.name, count: p.creatures.length }))];

module.exports = { ALL, ALL_NAME, allPack, MAIN, MAIN_NAME, build, all: () => [...PACKS.values()], get: (id) => byId.get(id), isPackId, COUNTED_SQL, canSwitch, scheduled, forChannel, setForChannel, options };
