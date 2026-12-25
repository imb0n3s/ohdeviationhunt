// node test/unit-cap.js — players can hold at most ECONOMY.unitCap Securement Units
Object.assign(process.env, { TWITCH_CLIENT_ID: "x", TWITCH_CLIENT_SECRET: "x", ADMIN_KEY: "x", DATA_DIR: "/tmp/dhtest-cap" });
require("fs").rmSync("/tmp/dhtest-cap", { recursive: true, force: true }); require("fs").mkdirSync("/tmp/dhtest-cap", { recursive: true });
const assert = require("assert"), game = require("../shared/game"), shop = require("../shared/shop"), db = require("../shared/db"), { ECONOMY } = require("../shared/rarity");
const set = (units, sc = 1e6) => { const p = game.loadPlayer("A"); p.units.standard = units; p.starchrom = sc; game.savePlayer(p); };
game.loadPlayer("A", "alice", "Alice");
assert.equal(ECONOMY.unitCap, 250); assert.equal(ECONOMY.freeUnitCap, 75);
set(248); let p = game.loadPlayer("A");
assert.equal(shop.purchase(p, "unit", 3).error, "too_many");
assert.equal(shop.purchase(p, "unit", 2).ok, true); assert.equal(p.units.standard, 250);
assert.equal(shop.purchase(p, "unit", 1).error, "full");
set(250); console.log(game.buy("A", "alice", "Alice", ["1"]));
set(247); console.log(game.buy("A", "alice", "Alice", ["5"]));
set(249); console.log(game.buy("A", "alice", "Alice", ["1"]));
p = game.loadPlayer("A"); p.extra_cap = 50; assert.equal(game.unitRoom(p), 50); console.log("extra capacity works");
// caught deviations count too: 10 caught + 88 empty = 98 used → room for 2
set(238); db.q.addCatch.run("A", "grumpybulb", "", "base", Date.now(), "1");
db.db ? 0 : 0; for (let i = 0; i < 9; i++) db.q.addCatch.run("A", "grumpybulb", "", "base", Date.now(), "1");
p = game.loadPlayer("A"); assert.equal(game.podsUsed(p), 248 + (p.extra_cap ? 0 : 0)); p.extra_cap = 0;
assert.equal(shop.purchase(p, "unit", 3).error, "too_many"); assert.equal(shop.purchase(p, "unit", 2).ok, true);
console.log("caught + empty share the 250 pods");
// free units stop at 75 pods (B 2026-10-10); buying with Starchrom still works up to 250
set(70); p = game.loadPlayer("A"); assert.equal(game.freeRoom(p), 0);           // 70 empty + 10 caught = 80 used
set(60); p = game.loadPlayer("A"); assert.equal(game.freeRoom(p), 5);           // 70 used -> 5 free left
assert.equal(shop.purchase(p, "unit", 100).ok, true); assert.equal(game.podsUsed(p), 170);
console.log("free units stop at 75 pods, Starchrom buys up to 250");
console.log("unit cap checks passed");
