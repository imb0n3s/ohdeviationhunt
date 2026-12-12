// Streamer regions (B 2026-12-12): Twitch shares no location, so streamers tell us — a dropdown after the website Add,
// or "!region <code>" (broadcaster only) in their own chat. A channel with no region gets ONE ask in chat while live.
// Used by the owner activity report (markets for marketing / investors).
const db = require("./db");
const REGIONS = [
  { key: "na", name: "North America", alias: ["na", "northamerica", "usa", "us", "canada", "ca", "america"] },
  { key: "latam", name: "Latin America", alias: ["latam", "la", "southamerica", "sa", "centralamerica", "mexico", "mx", "brazil", "br", "latinamerica"] },
  { key: "eu", name: "Europe", alias: ["eu", "europe", "uk", "gb"] },
  { key: "mea", name: "Middle East & Africa", alias: ["mea", "middleeast", "africa", "me", "af"] },
  { key: "asia", name: "Asia", alias: ["asia", "as", "sea", "apac"] },
  { key: "oce", name: "Oceania", alias: ["oce", "oceania", "au", "australia", "nz", "newzealand"] },
];
try { db.raw.exec(`ALTER TABLE channels ADD COLUMN region TEXT`); } catch {}
const CODES = REGIONS.map((r) => r.key.toUpperCase()).join(", ");
function find(text) {
  const t = String(text || "").toLowerCase().replace(/[^a-z]/g, "");
  return REGIONS.find((r) => r.key === t || r.alias.includes(t)) || null;
}
const nameOf = (key) => REGIONS.find((r) => r.key === key)?.name || null;
function get(bid) { return db.raw.prepare(`SELECT region FROM channels WHERE broadcaster_id=?`).get(String(bid))?.region || null; }
function set(bid, key) {
  if (!REGIONS.some((r) => r.key === key)) return false;
  db.raw.prepare(`UPDATE channels SET region=? WHERE broadcaster_id=?`).run(key, String(bid));
  return true;
}
// one-time ask: true the first time only (per channel, ever)
function shouldAsk(bid) {
  if (get(bid)) return false;
  const k = `region:asked:${bid}`;
  if (db.getSetting(k)) return false;
  db.setSetting(k, String(Date.now()));
  return true;
}
const ASK = (name) => `@${name} quick one for Deviation Hunt: which region do you stream from? Type !region NA, LATAM, EU, MEA, ASIA or OCE (only you can set it).`;
module.exports = { REGIONS, CODES, find, nameOf, get, set, shouldAsk, ASK };
