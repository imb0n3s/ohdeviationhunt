// champ.js — Collection Champion icons on the website (B 2026-12-31): ⭐ = every Once Human deviation, 🐾 = every Feralight creature,
// 👑 = both (the full collection). The 🐾 lives here too so the pages can show it without waiting for a bot restart; chat = shared/game.js champMark.
const data = require("../shared/data"), game = require("../shared/game");
const feralTotal = () => data.collection().length - data.all().length;
const mark = (once, species) => game.champMark(once, species) || (feralTotal() > 0 && species - once >= feralTotal() ? "🐾" : "");
const ORDER = ["", "⭐", "🐾", "👑"];
const NAMES = { "⭐": "every Once Human deviation", "🐾": "every Feralight creature", "👑": "the full collection, Once Human + Feralight" };
module.exports = { mark, NAMES, feralTotal, rank: (m) => ORDER.indexOf(m) };
