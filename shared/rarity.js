// rarity.js — game balance in one place. Edit freely.
//
// Every combat deviation gets a rarity tier. Anything added to the wiki later that
// isn't listed here becomes "uncommon" until you give it a tier.

const TIERS = {
  common:    { label: "Common",    weight: 40, catch: 0.70, reward: 10,  color: "#9fb0c0" },
  uncommon:  { label: "Uncommon",  weight: 28, catch: 0.55, reward: 20,  color: "#4ade80" },
  rare:      { label: "Rare",      weight: 18, catch: 0.40, reward: 40,  color: "#38bdf8" },
  epic:      { label: "Epic",      weight: 10, catch: 0.25, reward: 80,  color: "#c084fc" },
  legendary: { label: "Legendary", weight: 4,  catch: 0.12, reward: 200, color: "#fbbf24" },
  // Epic Legendary (B 2027-01-01, Shatterveil; catch below Chaos's 2.5%): never in the normal tier roll (weight 0); ONE spawn somewhere every 3 months (game.js EPIC_LEGEND)
  epiclegendary: { label: "Epic Legendary", weight: 0, catch: 0.015, reward: 1000, color: "#f472b6" },
};

const ASSIGN = {
  common: [
    // combat
    "Butterfly Emissary", "By-the-Wind", "Grumpy Bulb", "Mini Feaster", "Enchanting Void", "Festering Gel",
    // crafting
    "Atomic Lighter", "Disco Ball", "Frog the Leaper", "Harveseed", "Hug-in-a-Bowl", "Party Monkey", "Pup Buddy", "Snow Globe", "Dreamcatcher", "Gingerbread House", "Upper World Spawn",
    // territory
    "Buzzy Bee", "Chefosaurus Rex", "Electric Eel", "Fetch-A-Lot Bunny", "Flame Essence", "Growshroom", "Logging Beaver", "Nutcracker", "Paper Doll", "Rain Man", "Tar Pudding", "The Digby Boy",
  ],
  uncommon: [
    // combat
    "Mini Wonder", "Polar Jelly", "Voodoo Doll",
    // crafting
    "Masonic Pyramid", "Orb Lightning", "Strange Door",
    // territory
    "H37", "Hydronaut Fish", "Lethal Rabbit", "Wish Box",
  ],
  rare: [
    // combat
    "Zapamander", "Mr. Wish", "Snowsprite", "Whalepup", "Zeno-Purifier",
    // crafting
    "Ice Pot", "Space Turner",
    // territory
    "Director Fox", "Doctor Raven", "Extradimensional Cat",
  ],
  epic: [
    // combat
    "Dr. Teddy", "Invincible Sun", "Lonewolf Whisper", "Pyro Dino", "Shattered Maiden", "ZapCam", "Brave George", "Soul Summoner",
    // crafting
    "Artisan's Touch", "Atomic Snail",
  ],
  legendary: [
    // combat
    "Behemoth",
    // territory
    "Rebecca",
  ],
};

// A spawn can be a Variation (from the wiki's Variations tab) or a Skin — the game's "shinies".
const VARIANT = {
  // Every variation and skin is Legendary, whatever the base deviation's rarity.
  variation: { chance: 1 / 30, catch: 0.12, rarity: "legendary", rewardMult: 1, label: "Variation" },
  skin:      { chance: 1 / 75, catch: 0.09, rarity: "legendary", rewardMult: 1, label: "Skin" },
  // the Chaos variation (Mini Wonder, Mr. Wish, Snowsprite, Zeno-Purifier): 1 in 750 of ALL spawns, 2.5% capture
  chaos:     { chance: 1 / 750, catch: 0.025, rarity: "legendary", rewardMult: 1, label: "Chaos Variation", names: ["Chaos"] },
  // Epic Legendary variation (B 2027-01-01: Rebecca's Aberrant Progeny): never rolled like the others; one spawn every 3 months (game.js rollEpicLegend)
  epic:      { chance: 0, catch: 0.015, rarity: "epiclegendary", rewardMult: 1, label: "Epic Legendary Variation", only: ["rebecca:aberrantprogeny"] }, // <deviation id>:<variation name slug>; data.js marks them (v.epic)
};
// which rule a spawned/caught variant follows
const isChaos = (v) => !!v && VARIANT.chaos.names.some((n) => n.toLowerCase() === String(v.name || v).toLowerCase());
const isEpicVariant = (v) => !!(v && v.epic === true);
const markEpic = (dev) => { for (const v of dev.variants || []) { if (VARIANT.epic.only.includes(`${dev.id}:${String(v.name).toLowerCase().replace(/[^a-z0-9]/g, "")}`)) v.epic = true; else delete v.epic; } return dev; };
const variantRule = (v) => (!v ? null : isEpicVariant(v) ? VARIANT.epic : isChaos(v) ? VARIANT.chaos : VARIANT[v.kind] || null);

// One kind of Securement Unit (the "ball"), bought with Starchrom.
const UNITS = {
  standard: { label: "Securement Unit", price: 500, mult: 1.0, aliases: [] },
};

// Binding Grenades (B 2026-10-10): every !secure throw also uses 1 grenade. Higher levels add catch chance (on top of
// gloves/soup, still capped at ECONOMY.maxCatchChance). Sold in packs of 5 on the website and in chat — NOT in the
// Twitch panel (B: don't restart the extension review). Everyone got 15 Level 1 to start; +1 Level 1 every hour.
const GRENADES = [
  { level: 1, name: "Binding Grenade Lv.1", bonus: 0,     packPrice: 200,  icon: "grenade1.png", color: "#38bdf8" },
  { level: 3, name: "Binding Grenade Lv.3", bonus: 0.025, packPrice: 750,  icon: "grenade3.png", color: "#a78bfa" },
  { level: 5, name: "Binding Grenade Lv.5", bonus: 0.05,  packPrice: 1500, icon: "grenade5.png", color: "#fbbf24" },
];
const GRENADE_PACK = 5;

const ECONOMY = {
  starterStarchrom: 200,
  starterGrenades: 15,      // Level 1 Binding Grenades every player starts with (existing players got them too)
  hourlyGrenades: 1,        // Level 1 Binding Grenades with every hourly gift
  starterUnits: { standard: 5 },
  hourlyStarchrom: 25,      // Starchrom that comes with each hourly unit (paid even when your pods are full)
  hourlyUnits: 1,            // free Securement Units every hour, only while the stream you did !daily in is live (no cap)
  // bonus prizes, each rolled on its own (B 2026-11-07): 5% a bowl of Capture Soup (1 hour), 10% a Lv.3 Binding Grenade
  daily: { starchrom: 100, units: { standard: 1 }, soupChance: 0.05, grenade3Chance: 0.10 },
  dailyResetTz: "America/Chicago", // !daily resets at midnight in this time zone
  // New players (B 2026-12-22, growth report: only 11 of 98 new players caught on a second day):
  firstCatchSure: true,   // a player's FIRST throw ever at a normal (non-Legendary) deviation always secures it
  // B 2026-12-28: and for their first 5 Central days (sign-up day + 4) their FIRST catch of each day is guaranteed too
  // (Legendaries too, B 2026-12-28; every other throw at the normal rate). 0 = off.
  newPlayerSureDays: 5,
  // !daily streak: +perDay Starchrom for every day in a row after the first (day 2 +50 … day 7 and on +300),
  // and every 7th day in a row +1 Lv.3 Binding Grenade. Miss a day (midnight Central) = back to day 1.
  streak: { perDay: 50, max: 300, every7Grenade3: 1 },
  newSpeciesBonus: 100,   // first time you secure a deviation (or a new variant of it)
  unitCap: 500,           // most Securement Pods a player can fill (+ players.extra_cap from Bits) — B 2027-01-01 (was 250; 100 before 2026-10-10)
  freeUnitCap: 75,        // free Securement Units (hourly, !daily) only while you use fewer than this many Pods; past it, buy units with Starchrom
  throwCost: 10,          // Starchrom per !secure throw. A Securement Unit is only used to HOUSE a caught deviation;
                          // a throw that misses costs just the Starchrom.
  destroyValue: 300,      // B 2026-10-08 (was 500). Starchrom for scrapping one extra specimen in the panel (you always keep at least one)
  destroyUnits: 1,        // ...plus this many Securement Units back
  maxCatchChance: 0.95,
  streamerBonus: 0.25, // B 2026-12-23: the broadcaster throwing in their OWN chat gets +25% on every throw, no gloves needed (stacks; still capped)
  // Legendary pool (B 2026-10-08): while a Legendary (variation/skin/Chaos) is loose and shown, viewers can !donate
  // Starchrom. If the pool reaches the goal, everyone who donated AND throws !secure catches it 100%.
  // Pool doesn't fill before time runs out -> donations are still spent (no refunds).
  legendaryPoolGoal: 10000,
  legendaryPoolMax: 750,  // most one viewer can put into one Legendary's pool
  // Until it fills, every donor adds +1.75% catch chance to every donor who throws (B 2026-10-08); full = 100%.
  legendaryPoolPerDonor: 0.0175,
};

const lookup = {};
for (const [tier, names] of Object.entries(ASSIGN)) for (const n of names) lookup[n.toLowerCase().replace(/[^a-z0-9]/g, "")] = tier;
const rarityOf = (name) => lookup[String(name).toLowerCase().replace(/[^a-z0-9]/g, "")] || "uncommon";

// Only one unit type now; anything typed after !secure is ignored
function unitKey() { return "standard"; }

// Gloves: you wear ONE pair at a time. Buying a better pair replaces yours (no refund, no scrapping) and a pair wears out after its catches (below); its bonus is added
// straight onto every throw's catch chance (still capped at ECONOMY.maxCatchChance).
// AT BITS LAUNCH (B, 2026-09-30) glove prices rise to match real money at 5 Starchrom/Bit:
//   Rustic 5,000 ($10) · BBQ 10,000 ($20) · Savior 17,500 ($35). Until then 3,000 / 7,500 / 10,000. Automatic: switching
//   Bits on (owner page /admin/bits, or env BITS_ENABLED=1) flips GLOVE_DEFS base -> launch with no restart.
// Capture Soup: +7.5% capture chance for 1 hour after you buy it (another bowl adds another hour). Stacks with gloves.
const SOUP = { id: "soup", name: "Capture Soup", price: 1000, bonus: 0.075, durationMs: 60 * 60 * 1000, icon: "soup.png" };

// price = today's price; launch = the price once Bits are switched on (bits.js setLive -> setBitsLive). Read through
// getters so the switch needs no restart; catches follow the price (see below).
const GLOVE_DEFS = [
  { id: "rustic", name: "Rustic Gloves", bonus: 0.03, base: 3000,  launch: 5000,  rarity: "Basic",     color: "#4ade80", icon: "rustic.png" },
  { id: "bbq",    name: "BBQ Gloves",    bonus: 0.05, base: 7500,  launch: 10000, rarity: "Uncommon",  color: "#c084fc", icon: "bbq.png" },
  { id: "savior", name: "Savior Gloves", bonus: 0.09, base: 10000, launch: 17500, rarity: "Legendary", color: "#fbbf24", icon: "savior.png" },
];
// Gloves wear out (B 2026-10-08): Savior Gloves last 30 successful catches, then you buy a new pair. The others last
// the same Starchrom-per-catch: catches = price / (Savior price / 30), rounded down — 10,000 / 30 = 333 Starchrom per
// catch, a bit more than a scrapped deviation (300), so Rustic 3,000 = 9 catches, BBQ 7,500 = 22, Savior 10,000 = 30.
// At Bits prices: Rustic 8, BBQ 17, Savior 30. Only catches made wearing the pair count.
const SAVIOR_CATCHES = 30;
let bitsLive = false;
const setBitsLive = (on) => { bitsLive = !!on; };
const isBitsLive = () => bitsLive;
const GLOVES = GLOVE_DEFS.map((d) => {
  const g = { ...d };
  Object.defineProperty(g, "price", { enumerable: true, get: () => (bitsLive ? d.launch : d.base) });
  Object.defineProperty(g, "catches", { enumerable: true, get: () => Math.floor((g.price * SAVIOR_CATCHES) / GLOVES[GLOVES.length - 1].price) });
  return g;
});

// Starchrom bought with Bits in the Twitch panel (5 Bits = 100 Starchrom). Each pack must also exist as a
// Bits product with the same SKU and Bits amount in the extension's Monetization tab.
const BITS_PACKS = [
  // 5 Starchrom per Bit (a Bit is ~1 cent to the streamer). The big packs match the glove prices at launch.
  { sku: "starchrom25",    bits: 5,    starchrom: 25 },
  { sku: "starchrom125",   bits: 25,   starchrom: 125 },
  { sku: "starchrom250",   bits: 50,   starchrom: 250 },
  { sku: "starchrom500",   bits: 100,  starchrom: 500 },
  { sku: "starchrom2500",  bits: 500,  starchrom: 2500 },
  { sku: "starchrom5000",  bits: 1000, starchrom: 5000 },   // = Rustic Gloves ($10)
  { sku: "starchrom10000", bits: 2000, starchrom: 10000 },  // = BBQ Gloves ($20)
  { sku: "starchrom17500", bits: 3500, starchrom: 17500 },  // = Savior Gloves ($35)
  // raises the most Securement Units you can hold (ECONOMY.unitCap) by 5, permanently
  { sku: "pods5",         bits: 50,  capacity: 5 },
  // Artisan's Touch (B 2026-10-14): $2.50 — repairs the gloves you wear back to their full catches.
  // Bought without gloves on = 1,250 Starchrom instead (the Bits' worth), so nothing is ever lost.
  { sku: "artisan250",    bits: 250, repair: true, name: "Artisan's Touch", icon: "artisan.png" },
];

module.exports = { setBitsLive, isBitsLive, GRENADES, GRENADE_PACK, TIERS, ASSIGN, VARIANT, isChaos, isEpicVariant, markEpic, variantRule, UNITS, ECONOMY, GLOVES, SOUP, BITS_PACKS, rarityOf, unitKey };
