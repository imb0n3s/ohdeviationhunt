// scripts/wiki-page.js — builds the player guide for https://ohwikiguide.com/Deviation_Hunt
// straight from the game's own settings, so the numbers on the wiki always match the bot.
//
//   node scripts/wiki-page.js > docs/Deviation_Hunt.wiki
//
// Re-run and re-publish whenever rarity.js, config.js, traits.js or the commands change.
for (const k of ["TWITCH_CLIENT_ID", "TWITCH_CLIENT_SECRET", "ADMIN_KEY", "SESSION_SECRET"]) process.env[k] ||= "wiki"; // config.js needs them; unused here
process.env.BASE_URL ||= "https://deviationhunt.com";
const path = require("path");
const cfg = require("../shared/config");
const { TIERS, VARIANT, UNITS, ECONOMY, GLOVES, SOUP, GRENADES, GRENADE_PACK, rarityOf, isChaos, setBitsLive, BITS_PACKS } = require("../shared/rarity");
if (process.env.BITS_LIVE === "1") setBitsLive(true); // wikisync.js passes this once Bits are on (glove prices rise)
const { RATING_WEIGHTS, SLOT_CHANCE } = require("../shared/traits");
const devs = require(path.join(__dirname, "..", "shared", "combat-fallback.json"));

const URL = cfg.BASE_URL;
const BOT = "deviationhunt";
const SC = "Starchrom";
const pct = (x) => `${Math.round(x * 1000) / 10}%`;
const fmt = (n) => Number(n).toLocaleString("en-US");
const file = (img) => decodeURIComponent(String(img).split("?")[0].split("/").pop());

// ---------- building blocks in the wiki's own style ----------
const box = (tag, title, body, right = "") => `
<div class="pn-box" style="background:#0d1319; border:1px solid #1f2a35; border-radius:14px; overflow:hidden; margin-bottom:14px;">
<div style="display:flex; align-items:center; gap:14px; padding:16px 18px;">
<span style="color:#0ea5e9; font-weight:800;">${tag}</span>
<span style="font-weight:700; color:#e6edf3; font-size:16px; flex:1;">${title}</span>${right ? `\n<span style="color:#6b7a8c; font-size:13px;">${right}</span>` : ""}
</div>
<div style="padding:14px 20px 18px; border-top:1px solid #1f2a35; color:#cfd6df; line-height:1.7;">
${body.trim()}
</div>
</div>
`;

const TH = 'style="background:#131c27; color:#e6edf3; text-align:left;"';
function table(headers, rows) {
  return `{| class="wikitable" style="width:100%; background:#0f1620; color:#cfd6df; border:1px solid #1f2a35; margin-top:10px;"
${headers.map((h) => `! ${TH} | ${h}`).join("\n")}
${rows.map((r) => `|-\n| ${r.join(" || ")}`).join("\n")}
|}`;
}
const CODE = 'style="background:#131c27; color:#7dd3fc; border:1px solid #1f2a35; border-radius:6px; padding:1px 6px; font-family:monospace; font-size:13px;"';
const cmd = (c) => `<span ${CODE}><nowiki>${c}</nowiki></span>`;
const code = (c) => `<span ${CODE}>${c}</span>`;
const hl = (t) => `<span style="color:#0ea5e9; font-weight:800;">${t}</span>`;
const tierTag = (t) => `<span style="color:${TIERS[t].color}; font-weight:800;">${TIERS[t].label}</span>`;

// ---------- numbers ----------
const totalWeight = Object.values(TIERS).filter((t) => t.weight > 0).reduce((s, t) => s + t.weight, 0);
const byTier = {};
for (const d of devs) (byTier[rarityOf(d.name)] ||= []).push(d);
const nVar = devs.reduce((s, d) => s + d.variants.filter((v) => v.kind === "variation").length, 0);
const nSkin = devs.reduce((s, d) => s + d.variants.filter((v) => v.kind === "skin").length, 0);
const cats = ["combat", "crafting", "territory"].map((c) => [c, devs.filter((d) => d.category === c).length]);
const ratingTotal = RATING_WEIGHTS.reduce((a, b) => a + b, 0);
const unitPrice = UNITS.standard.price;
const skinReward = TIERS[VARIANT.skin.rarity].reward * VARIANT.skin.rewardMult;

const chips = (list) => `<div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:6px;">${list
  .sort((a, b) => a.name.localeCompare(b.name))
  .map((d) => `<span style="display:inline-flex; align-items:center; gap:6px; background:#131c27; border:1px solid #1f2a35; border-radius:8px; padding:2px 8px 2px 2px; font-size:13px;">[[File:${file(d.img)}|28px|link=]] ${d.name}</span>`)
  .join("")}</div>`;

// ---------- page ----------
const out = [];
out.push(`<div style="max-width:1000px; margin:0 auto;">
<div style="background:linear-gradient(135deg,#0d1319,#10202e); border:1px solid #1f2a35; border-radius:16px; padding:22px 24px; margin-bottom:16px;">
<div style="color:#0ea5e9; font-weight:800; font-size:13px; letter-spacing:1px; text-transform:uppercase;">Twitch Chat Game</div>
<div style="color:#e6edf3; font-size:28px; font-weight:800; margin:4px 0 6px;">Deviation Hunt</div>
<div style="color:#cfd6df; line-height:1.7;">A catching game that lives in Twitch chat, with Once Human deviations and the original Feralight creatures. While a stream is live, deviations are spotted in chat — type ${cmd("!secure")} to catch them, collect all ${devs.length} Once Human deviations with their variations and skins and all ${require("../shared/packs").all()[0].creatures.length} Feralight creatures, and roll the best Skill Rating, Activity Rating and traits. Your Securement Pods follows you to '''every''' channel that runs the game.</div>
<div style="margin-top:12px; display:flex; flex-wrap:wrap; gap:10px;">
<span style="background:#0ea5e9; border-radius:8px; padding:6px 14px; font-weight:700;">[${URL} <span style="color:#04121c;">Add it to your channel</span>]</span>
<span style="background:#131c27; border:1px solid #1f2a35; border-radius:8px; padding:6px 14px; font-weight:700;">[${URL}/channels <span style="color:#e6edf3;">Where to play</span>]</span>
<span style="background:#131c27; border:1px solid #1f2a35; border-radius:8px; padding:6px 14px; font-weight:700;">[${URL}/top <span style="color:#e6edf3;">Leaderboard</span>]</span>
<span style="background:#131c27; border:1px solid #1f2a35; border-radius:8px; padding:6px 14px; font-weight:700;">[[Deviation_Main_Page|<span style="color:#e6edf3;">Deviation database</span>]]</span>
</div>
</div>
`);

out.push(box("Start", "How to Play", `
# Watch a stream that has '''${BOT}''' in chat — [${URL}/channels see every channel running it].
# When the bot posts ''"👀 A … has been spotted in chat!"'', type ${cmd("!secure")} within '''${cfg.SPAWN_WINDOW_SECONDS} seconds'''. Each throw costs ${ECONOMY.throwCost} ${SC} and '''1 Binding Grenade'''; the bot replies with how many Securement Units you'll have left if you catch it. When time runs out the bot posts ''"⏱️ Time's up! … can no longer be captured."'' — throws after that are too late (nothing is spent).
# When the timer ends the bot posts who secured it, along with each new specimen's Skill and Activity Rating.
# Check your collection any time with ${cmd("!pods")} or on your own page: ${code(`<nowiki>${URL}/u/</nowiki>''yourname''`)}

Your first ${cmd("!secure")} signs you up automatically — you start with '''${ECONOMY.starterUnits.standard} Securement Units''', '''${ECONOMY.starterGrenades} Lv.1 Binding Grenades''' and '''${ECONOMY.starterStarchrom} ${SC}'''. '''New players get guaranteed catches:''' the first deviation you throw at (a normal one, not a Legendary) is always secured, and for your '''first ${ECONOMY.newPlayerSureDays} days''' your first catch of each day is guaranteed too, Legendaries included (every other throw has the normal chance). Every ${cmd("!secure")} throw costs '''${ECONOMY.throwCost} ${SC} and 1 Binding Grenade''' (used up whether you catch it or not) — you need a grenade '''and''' an empty Securement Unit to throw. ${cmd("!secure")} throws your lowest-level grenade first; ${cmd("!secure 1")}, ${cmd("!secure 3")} or ${cmd("!secure 5")} picks the level. You get +${ECONOMY.hourlyGrenades} Lv.1 Binding Grenade with every hourly gift; buy more in packs of ${GRENADE_PACK}: ${GRENADES.map((g) => `Lv.${g.level} ${fmt(g.packPrice)} ${SC}${g.bonus ? ` (+${+(g.bonus * 100).toFixed(1)}% catch chance)` : " (no extra catch chance)"}`).join(", ")} with ${cmd("!buy grenade")}, ${cmd("!buy grenade3")} or ${cmd("!buy grenade5")}, or on your collection page. A Securement Unit is only used to '''house''' a deviation you catch — if it breaks free, you keep the unit. You need at least one empty unit to throw, and you get one throw per spawn.
`));

out.push(box("Chat", "List of All Commands", table(["Command", "Effect"], [
  [cmd("!secure"), `Throw at the deviation that's loose in chat (${ECONOMY.throwCost} ${SC} + 1 Binding Grenade — your lowest level first, or pick with ${cmd("!secure 1")} / ${cmd("!secure 3")} / ${cmd("!secure 5")}; a catch goes into one of your Securement Units). Also works as ${cmd("!catch")}. One throw per person per spawn.`],
  [cmd("!donate <amount>"), `\'\'\'Legendary pool:\'\'\' while a Legendary (a Variation, Skin or Legendary Feralight creature) is loose, put up to ${ECONOMY.legendaryPoolMax} ${SC} into its pool (${cmd("!donate max")} for the most you can). If it reaches ${fmt(ECONOMY.legendaryPoolGoal)} ${SC} before time runs out, everyone who donated and throws ${cmd("!secure")} catches it \'\'\'100%\'\'\'. Until it fills, each donor adds '''+${+(ECONOMY.legendaryPoolPerDonor * 100).toFixed(2)}% catch chance''' for every donor who throws. Donations are '''not refunded''', even if it doesn't fill. ${cmd("!pool")} shows the total.`],
  [cmd("!units"), `Show your Securement Units, ${SC}, and when your next free unit arrives. Also ${cmd("!inv")}.`],
  [cmd("!starchrom"), `Shows how much ${SC} you have. Also works as ${cmd("!sc")}.`],
  [cmd("!shop"), `Show what the shop sells and the prices. The Securement Pods panel has the same shop in its '''Shop''' tab.`],
  [cmd("!buy <amount>"), `Buy Securement Units for ${fmt(unitPrice)} ${SC} each, e.g. ${cmd("!buy 2")}.`],
  [cmd("!daily"), `Claim your daily supply drop: +${ECONOMY.daily.starchrom} ${SC} and ${ECONOMY.daily.units.standard} Securement Unit, and turn on your hourly perks (${ECONOMY.hourlyUnits} free Securement Unit + ${ECONOMY.hourlyStarchrom} ${SC} every hour; free units come up to ${ECONOMY.freeUnitCap} Securement Pods) for that stream. '''Once a day''' — resets at midnight Central time — and only during a live stream. You don't have to type it: your '''first''' ${cmd("!secure")} '''of the day''' at a deviation claims it for you (the throw reply shows the check-in). The bot also tells you your check-in number (how many days you've claimed it, no limit). '''Bonus prizes:''' each !daily also has a ${Math.round(ECONOMY.daily.soupChance * 100)}% chance of a free bowl of Capture Soup (+${SOUP.bonus * 100}% catch chance for 1 hour) and a ${Math.round(ECONOMY.daily.grenade3Chance * 100)}% chance of a free Lv.3 Binding Grenade. '''Streak:''' claim it on days in a row for +${ECONOMY.streak.perDay} ${SC} more per day (day 2 +${ECONOMY.streak.perDay}, up to +${ECONOMY.streak.max} from day ${ECONOMY.streak.max / ECONOMY.streak.perDay + 1}), and every 7th day in a row brings a Lv.3 Binding Grenade. Miss a day (midnight Central) and the streak starts again at day 1. The 24/7 stream is always live, so you can keep your streak there.`],
  [cmd("!hourly"), `Turn on hourly perks for the stream you\'re in: ${ECONOMY.hourlyUnits} free Securement Unit (up to ${ECONOMY.freeUnitCap} Securement Pods) + ${ECONOMY.hourlyStarchrom} ${SC} every hour while you\'re there. Your first ${cmd("!secure")} or ${cmd("!daily")} in that stream turns them on too. \'\'\'One stream at a time\'\'\' — in another channel they move over when you type ${cmd("!hourly")} or ${cmd("!secure")} there, and your timer keeps going; the next broadcast needs ${cmd("!hourly")} again. Typed again in the same stream, it shows when the next one arrives.`],
  [cmd("!timercheck"), `When your next free hourly Securement Unit (+${ECONOMY.hourlyStarchrom} ${SC}) arrives, or how to start/resume your timer. Also ${cmd("!timer")}.`],
  [cmd("!pods [name]"), `Your collection count (unique deviations, variations and skins, counted separately) and a link to your collection page. Add a name to see someone else's. Also ${cmd("!pod")}.`],
  [cmd("!traits <deviation>"), `Catch results in chat don't show ratings — type ${cmd("!stats")} on its own for the one you just caught. With a name: Skill Rating, Activity Rating and all three traits of your top specimen of that deviation (best skin, else best variation, else best). Also ${cmd("!stats")}.`],
  [cmd("!dev <deviation>"), `Info about a deviation: what it does, its variations and skins, and a wiki link.`],
  [cmd("!hunttop"), `Top collectors across every channel. Also ${cmd("!leaderboard")}.`],
  [cmd("!todaysleader"), `Who has secured the most deviations in the current stream (top 5).`],
  [cmd("!hunt"), `Short help message with a link to this guide.`],
])));

out.push(box("Mods", "Streamer & Mod Commands", `
Only the broadcaster and moderators can use these.
${table(["Command", "Effect"], [
  [cmd("!hunt spawn"), "Spawn a random deviation right now."],
  [cmd("!hourlycheck"), "Lists everyone whose hourly timer is running in this channel right now, with minutes until their next free Securement Unit."],
  [cmd("!streamtop"), `Top 5 catchers in your channel this month and of all time. ${cmd("!streamtop month")} or ${cmd("!streamtop all")} for just one.`],
  [cmd("!hunt off") + " / " + cmd("!hunt on"), "Pause or resume spawns. Other commands keep working."],
  [cmd("!hunt status"), "Live status, spawn timer, what's loose, and this channel's spawn/catch totals."],
  [cmd("!hunt obs"), "Posts your channel's OBS Source link (see Add Deviation Hunt to Your Channel)."],
  [cmd("!hunt chatdelay <seconds>"), `While your OBS Source is on stream, the bot waits this long (0–30, default ${cfg.RESULT_CHAT_DELAY_SECONDS}) before announcing a new deviation and before posting who secured it, so viewers see it on screen first. ${cmd("!hunt chatdelay 0")} posts right away.`],
  [cmd("!hunt spawnchat on / off"), "Turn off the chat message when a deviation appears, so it only shows on your OBS Source. Results (who secured it, or that it got away) always post in chat. Only applies while your OBS Source is open — without it, chat still announces spawns so the game keeps working."],
  [cmd("!hunt surprise on / off"), "Surprise mode: chat and your OBS Source show a variation or skin as the normal deviation until the result reveals it. Off by default — chat and the OBS Source name a variation or skin as soon as it appears."],
  [cmd("!hunt leave"), "Remove the bot from your channel."],
  [cmd("!hunt help"), "List the mod commands in chat."],
])}
`));

out.push(box("Trading", "Swap deviations with other players", `
Trade deviations one-to-one on the website. Sign in with Twitch, open another player's Securement Pods page and click '''Trade with …''', or go to '''Trades''' in the site menu.
* Offer '''up to 5''' of your deviations for '''up to 5''' of theirs. You can have 5 offers waiting at a time; an offer expires after '''3 days'''.
* They '''accept''' or '''decline''' on their Trades page; you can '''cancel''' an offer you sent.
* On accept everything is checked again (you both still own every specimen and have Securement Pod room) and the swap happens all at once, or not at all.
* A traded deviation keeps its Skill and Activity Rating, its traits and its Variation or Skin. Every trade is saved in your '''Trade Log'''.
`));

out.push(box("Streamer referrals", "Bring in new streamers, earn Legendaries", `
Streamers who run Deviation Hunt can bring in new streamers and get rewarded. Get your link on the website under '''Streamer Hub''' (/hub) (signed in with Twitch).
* A streamer who has never run the game adds it from your link, or types ${cmd("!join <your name>")} in the bot's chat.
* When their channel reaches '''100 deviations caught''' in their own chat, you get '''1,500 ${SC}''' and '''5 Legendary Takeover hours'''.
* During a Legendary Takeover every deviation that spawns in your chat is a Legendary (✨ Variations, Skins, even Chaos). Use all 5 hours at once or one hour at a time while you're live: ${cmd("!legendary 1")} (up to ${cmd("!legendary 5")}) in your chat or the button on the referrals page.
* No limit on how many streamers you bring in; you can't refer yourself.
`));

out.push(box("Fusion", "Fuse two deviations into a new one", `
Fuse deviations on the website: sign in with Twitch and open '''Fusion''' in the site menu. Website only — not in chat or the panel.
* Pick one deviation on the '''left''' and one on the '''right''', and up to '''3 in the middle''' (optional). Hit '''Fuse''': it takes '''5 minutes''', with a countdown on the fusion board.
* The new deviation is one of the two outside ones, '''50/50''' — a copy of one of them in the middle makes it '''100%''' that one (the one with more copies in the middle wins).
* '''Skill and Activity''': each takes one outside deviation's number, then −1, the same or +1 (1–5). Two 5/5 deviations make a 5/5, except a 1 in 2,000 chance it comes out lower.
* '''Traits''': a trait only one of them has carries over '''60%''' of the time, '''+10%''' for every other deviation with the same trait in that slot or with no traits at all, '''−10%''' for each with a different trait in that slot. A trait both outside deviations have always carries over. Traits stay in their own type (combat, crafting, territory), and a variation's or skin's own trait stays on that one.
* Every deviation has '''1 fusion chance'''. The middle ones are '''used up'''; the outside two come back with '''0 fusions left'''; the new one has '''1'''. Your Securement Pods page shows each deviation's fusions left.
* Chaos can't be fused; variations only from the list on the Fusion page, and only with the same kind of deviation.
* Each fusion costs '''500 ${SC}''' and needs the '''Unlimited Fusion Package''' ('''$9.99/month''', card through Stripe, sales tax where it applies; cancel anytime, refunds within 24 hours of buying).
`));

out.push(box("Shop", "Securement Units, Binding Grenades, Capture Soup & Gloves", `
Buy with ${cmd("!buy")} in chat, in the Securement Pods panel's '''Shop''' tab, or on the website's '''Shop''' page (${code(`<nowiki>${URL}/shop</nowiki>`)}, signed in with Twitch). Buying gloves in the panel or on the website is announced in the chat of the live stream you're playing in.
${table(["Item", "Description", "Price"], [
  ["'''Securement Unit'''", "Houses one deviation you catch. Only used when a catch succeeds; you need an empty one to throw. " + cmd("!buy <amount>"), `${fmt(unitPrice)} ${SC}`],
  ...GRENADES.map((g) => [`'''<span style="color:${g.color};">${g.name}</span>''' <small>(pack of ${GRENADE_PACK})</small>`, `Every ${cmd("!secure")} throw uses one Binding Grenade.${g.bonus ? ` Lv.${g.level} adds '''+${+(g.bonus * 100).toFixed(1)}% catch chance'''.` : " Lv.1 adds no extra catch chance."} ${cmd(g.level === 1 ? "!buy grenade" : "!buy grenade" + g.level)} · use it with ${cmd("!secure " + g.level)}`, `${fmt(g.packPrice)} ${SC}`]),
  [`'''<span style="color:#fb923c;">Capture Soup</span>'''`, `+${SOUP.bonus * 100}% catch chance on every throw for '''1 hour''' after you buy it. Stacks with your gloves; each extra bowl adds another hour. ${cmd("!buy soup")}`, `${fmt(SOUP.price)} ${SC}`],
  ...GLOVES.map((g) => [`'''<span style="color:${g.color};">${g.name}</span>''' <small>(${g.rarity})</small>`, `+${Math.round(g.bonus * 100)}% catch chance on every throw. Lasts '''${g.catches} successful catches'''. ${cmd("!buy " + g.id)}`, `${fmt(g.price)} ${SC}`]),
])}
You have up to '''${ECONOMY.unitCap} Securement Pods''' — every deviation you've caught '''and''' every empty Securement Unit takes one. '''Free units''' (hourly and ${cmd("!daily")}) keep coming until you use '''${ECONOMY.freeUnitCap} Pods'''; after that you buy Securement Units with ${SC} (${cmd("!buy <amount>")}), up to ${ECONOMY.unitCap}. Free space by scrapping extra specimens on your collection page or in the Twitch panel.

'''Gloves wear out.''' Each successful catch made wearing them uses one up; when they run out they're gone and you buy a new pair (${GLOVES.map((g) => `${g.name} ${g.catches}`).join(", ")} — the same Starchrom per catch for every pair). Throws that miss don't count. '''You wear one pair of gloves at a time.''' Buying a better pair replaces the one you have — there's '''no refund''' for the old pair, and gloves can't be scrapped. You can't buy a pair weaker than (or the same as) the one you wear. The bonus is added to the catch chance (a ${pct(TIERS.legendary.catch)} Legendary becomes ${pct(TIERS.legendary.catch + GLOVES[GLOVES.length - 1].bonus)} with ${GLOVES[GLOVES.length - 1].name}), still capped at ${pct(ECONOMY.maxCatchChance)}.
'''Store (website, by card).''' The website's '''Shop''' page also has a Store where you pay by card through Stripe: Starchrom packs, +5 permanent Securement Pod space and Artisan's Touch. Add what you want to the cart and pay for everything together.

${process.env.BITS_LIVE === "1" ? `
'''Bits Shop (Twitch panel).''' In the Securement Pods panel's Shop tab you can also use Bits (Bits support the streamer whose channel you're in):
${table(["Item", "What you get", "Bits"], [
  ...BITS_PACKS.filter((x) => x.starchrom).map((x) => [`'''${fmt(x.starchrom)} ${SC}'''`, "Added to your wallet right away", fmt(x.bits)]),
  ...BITS_PACKS.filter((x) => x.capacity).map((x) => [`'''+${x.capacity} Securement Pods'''`, "Permanent extra Securement Pod space", fmt(x.bits)]),
  ...BITS_PACKS.filter((x) => x.repair).map((x) => [`'''${x.name}'''`, `Repairs the gloves you wear back to their full catches (no gloves on, or they are already like new: ${fmt(x.bits * 5)} ${SC} instead)`, fmt(x.bits)]),
])}
` : ""}
'''Ways to get Securement Units'''
${table(["Source", "Amount"], [
  ["Starting supply", `${ECONOMY.starterUnits.standard} units`],
  ["Free hourly unit", `+${ECONOMY.hourlyUnits} unit every hour (up to ${ECONOMY.freeUnitCap} Securement Pods — after that, buy units with ${SC}) in the live stream where you turned on hourly perks with ${cmd("!hourly")}, your first ${cmd("!secure")} or ${cmd("!daily")}. \'\'\'One stream at a time\'\'\' — in another channel they move over as soon as you type ${cmd("!hourly")} or ${cmd("!secure")} there, and your timer keeps going (switching never restarts the hour). A new broadcast needs ${cmd("!hourly")} again. Each one comes with \'\'\'+${ECONOMY.hourlyStarchrom} ${SC}\'\'\' (you still get the ${SC} if your pods are full). The bot tells you in chat each time one arrives. ${cmd("!timercheck")} shows when the next one arrives.`],
  [cmd("!daily"), `+${ECONOMY.daily.units.standard} unit, once a day (resets at midnight Central; up to ${ECONOMY.freeUnitCap} Securement Pods)`],
  ["Scrapping an extra specimen (Twitch panel or your collection page)", `+${ECONOMY.destroyUnits} unit (plus ${fmt(ECONOMY.destroyValue)} ${SC})`],
  [cmd("!buy <amount>") + " or the panel's '''Shop''' tab", `${fmt(unitPrice)} ${SC} each`],
])}
`));

out.push(box("Currency", SC, `
${SC} is earned by securing deviations and spent on throws (${ECONOMY.throwCost} per ${cmd("!secure")}) and Securement Units.
${table(["How", SC], [
  ["Securing a deviation", Object.entries(TIERS).map(([k, t]) => `${tierTag(k)} ${t.reward}`).join(" · ")],
  ["Securing a Variation (always Legendary)", `${TIERS[VARIANT.variation.rarity].reward * VARIANT.variation.rewardMult}`],
  ["Securing a Skin (always Legendary)", `${skinReward}`],
  ["First time you secure a deviation (or a new variant of it)", `+${ECONOMY.newSpeciesBonus} bonus`],
  [cmd("!daily"), `+${ECONOMY.daily.starchrom}, plus the streak bonus: +${ECONOMY.streak.perDay} per day in a row after the first, up to +${ECONOMY.streak.max}`],
  ["Every hour in the stream where you used !hourly / !secure / !daily", `+${ECONOMY.hourlyStarchrom} (with your free Securement Unit, which comes up to ${ECONOMY.freeUnitCap} Securement Pods; the ${SC} keeps coming after that)`],
  ["Scrapping an extra specimen (Twitch panel or your collection page)", `+${fmt(ECONOMY.destroyValue)} each, plus ${ECONOMY.destroyUnits} Securement Unit back (only while you own more than one)`],
])}
`));

const rarityRows = Object.entries(TIERS).filter(([, t]) => t.weight > 0).map(([k, t]) => [
  tierTag(k), pct(t.weight / totalWeight), pct(t.catch), `${t.reward}`, `${(byTier[k] || []).length}`,
]);
out.push(box("Odds", "Spawn Rates & Capture Rates", `
Each spawn first rolls a rarity, then a deviation of that rarity. Everyone who throws gets their own roll — any number of people can secure the same deviation.
${table(["Rarity", "Spawn chance", "Capture rate", `${SC} reward`, "Deviations"], rarityRows)}

* '''${tierTag("epiclegendary")}''' is the rarest of all: Rebecca's Aberrant Progeny variation and the Feralight creature Shatterveil. Each one shows up '''only once every 3 months''' across every stream, never during a Legendary Takeover or Legendary Hour. Capture rate '''${pct(TIERS.epiclegendary.catch)}''' (lower than Chaos), worth ${fmt(TIERS.epiclegendary.reward)} ${SC}, always caught at '''4/4 or better''' (Skill and Activity), and the ${cmd("!donate")} pool opens for it.
* '''Every Legendary''' (Variations, Skins, Chaos and Legendary Feralight creatures) is caught at '''3/3 or better''' (Skill and Activity); an Epic Legendary at 4/4 or better.
* '''Every Variation and Skin is ${tierTag("legendary")}''', no matter the rarity of the deviation it belongs to — a Common deviation's variations and skins are Legendary too.
* '''Variations and skins are announced as they appear.''' Chat and the streamer's OBS Source name the variation or skin right away — unless the streamer turned on surprise mode (!hunt surprise on); then both show the normal deviation and the result reveals it.
* '''Variations''' are about ${pct(VARIANT.variation.chance)} of spawns (on deviations that have them), with a flat '''${pct(VARIANT.variation.catch)}''' capture rate and ${TIERS[VARIANT.variation.rarity].reward * VARIANT.variation.rewardMult} ${SC}.
* '''Skins''' are about ${pct(VARIANT.skin.chance)} of spawns (on deviations that have them), with a flat '''${pct(VARIANT.skin.catch)}''' capture rate and ${skinReward} ${SC}.
* '''Chaos variation''' — the rarest in the game. ${devs.filter((d) => d.variants.some(isChaos)).map((d) => d.name).join(", ")} can secretly be their ''Chaos'' variation in '''1 in ${Math.round(1 / VARIANT.chaos.chance)}''' of all spawns, with a flat '''${+(VARIANT.chaos.catch * 100).toFixed(1)}%''' capture rate (Legendary, ${TIERS[VARIANT.chaos.rarity].reward * VARIANT.chaos.rewardMult} ${SC}).
* '''Streamer perks:''' the streamer throwing in their own chat '''always catches''' (100%, Legendaries and Chaos included). Every '''100 deviations caught''' in a streamer's chat earns them '''1 Legendary Takeover hour''' (<code>!legendary</code> while live: every deviation in that chat is a Legendary for an hour). A streamer new to Deviation Hunt gets their '''first 3 hours live''' as a Legendary Takeover.
* '''$25 gift card:''' a streamer who refers 5 new streamers (each reaching 100 captures in their own chat) and brings 10 new players into the game through their stream (new players count from Dec 26, 2026) earns a $25 USD gift card of their choice, after a 30-day check. First 10 payouts only. Progress: <code>!ccreferral</code> in your chat or the Streamer Hub (${URL}/hub/giftcard).
* Capture rates never go above ${pct(ECONOMY.maxCatchChance)}.
`));

out.push(box("Deviations", `All ${devs.length} Deviations by Rarity`, `
On channels that play Once Human, every deviation from the [[Deviation_Main_Page|Deviation database]] can spawn: ${cats.map(([c, n]) => `${n} ${c}`).join(", ")}. Together they have ${nVar} variations and ${nSkin} skins to collect.
${Object.keys(TIERS).filter((k) => byTier[k]).map((k) => `\n<div style="margin-top:12px;">${tierTag(k)} <span style="color:#6b7a8c;">— ${byTier[k].length} deviations · ${pct(TIERS[k].catch)} capture</span></div>\n${chips(byTier[k])}`).join("\n")}
`));

out.push(box("Shiny", "Variations & Skins", `
Variations and skins are Deviation Hunt's shinies. Chat and the streamer's OBS Source name them as soon as they appear — unless the streamer turned on surprise mode (!hunt surprise on), where they look like the normal deviation until the result reveals what it really was:
${code(`🌟🌟🌟🌟🌟 LEGENDARY SECURED! 🌟🌟🌟🌟🌟 Grumpy Bulb — it was a ✨ Variation: Violet Robe (Legendary)! — @metabones! 🔒 +${TIERS.legendary.reward} ${SC} each.`)}

* Each variation and skin is its own entry in your Securement Pods, and the first one of each earns the +${ECONOMY.newSpeciesBonus} new-entry bonus.
* Your collection page and the Twitch panel count '''Variations''' and '''Skins''' separately (their own totals and their own lists on each deviation). Caught variations glow '''<span style="color:#fbbf24;">gold</span>''' and caught skins glow '''<span style="color:#f472b6;">pink</span>''', showing the variant's picture.
* Some deviations have a trait that belongs to one variant only (e.g. Grumpy Bulb's Slot 1 trait is ''Violet Robe'') — see Traits below.
`));

out.push(box("Ratings", "Skill Rating & Activity Rating", `
Every deviation you secure is its own specimen with two ratings from 1 to 5 — '''Skill Rating''' (Deviant Power) and '''Activity Rating''' (Mood). Higher is rarer:
${table(["Rating", "1", "2", "3", "4", "5"], [["Chance", ...RATING_WEIGHTS.map((w) => pct(w / ratingTotal))]])}

A 5/5 specimen gets a ⭐ in chat. Catch the same deviation again to hunt for better ratings, then scrap the ones you don't want in the Twitch panel or on your collection page (signed in with Twitch).
`));

out.push(box("Traits", "Traits", `
Each specimen has three trait slots, and '''each slot may or may not have a trait''' — so a specimen can have none, one, two or all three. Filled slots follow the exact rules of the [[Deviation_Trait_Page|Deviation Trait Page]], for the deviation's own category (combat, crafting or territory):
${table(["Slot", "Chance of a trait", "What it can roll"], [
  ["'''Slot 1'''", pct(SLOT_CHANCE[1]), `Any Global trait (with a random level), or — sometimes — that deviation's own Slot 1 trait.`],
  ["'''Slot 2'''", pct(SLOT_CHANCE[2]), `Any general Slot 2 trait of its category, or — sometimes — one of that deviation's own Slot 2 traits. Another deviation's own trait can never appear.`],
  ["'''Slot 3'''", pct(SLOT_CHANCE[3]), `Any Slot 3 (fused) trait of its category.`],
])}

* A deviation's own traits that belong to a specific variation or skin only ever appear on that variant — and that variant always carries it, so its slot is never empty.
* Own traits that aren't tied to a variant can appear on any specimen of that deviation.
* See any specimen's traits with ${cmd("!traits <deviation>")}, on your collection page, or in the Twitch panel.
`));

out.push(box("Collection", "Securement Pods & Twitch Panel", `
Your collection is tied to your Twitch account, not to a channel — everything you catch on any stream lands in the same Securement Pods, and a name change doesn't lose it.

* '''Collection page:''' ${code(`<nowiki>${URL}/u/</nowiki>''yourname''`)} — every deviation grouped by Combat / Crafting / Territory, your top specimen's ratings and traits (your best skin, else best variation, else best overall — the one pictured), and caught variations and skins highlighted. On anyone's page, '''View all''' on a card with more than one shows every specimen they own of it with its ratings and traits. ${cmd("!pods")} posts your link. On the site, '''My Securement Pods''' in the top menu takes you straight to yours. Click '''Sign in with Twitch''' on your own page to use the '''Shop''' there too — buy Securement Units and Gloves with your Starchrom (signing in only confirms who you are).
* '''Twitch panel:''' the ''Securement Pods'' panel extension shows your own collection under the stream on any channel that installs it. Click '''Show my Securement Pods''' once to let Twitch share your username with it. Under your name, a countdown shows how long until your next free hourly Securement Unit (or reminds you to type ${cmd("!daily")} or ${cmd("!hourly")} first), plus a link to your own collection page. Click a deviation to see '''every''' specimen you own with its Skill Rating, Activity Rating and traits — when you have more than one, you can '''scrap''' the one you pick for '''${fmt(ECONOMY.destroyValue)} ${SC} + ${ECONOMY.destroyUnits} Securement Unit''' (you always keep at least one). The '''Commands''' tab lists every chat command. Switch to the '''Shop''' tab to buy Securement Units with your Starchrom without typing in chat. Streamers: [${cfg.PANEL_URL} install the panel] and activate it under your stream.
* '''Leaderboard:''' [${URL}/top ${URL.replace(/^https?:\/\//, "")}/top] or ${cmd("!hunttop")}. '''Collection Champions:''' ⭐ after a name = every Once Human deviation; 🐾 = every Feralight creature; 👑 = both, the full collection. They also show in chat.
`));

out.push(box("Scrap", "How to Scrap Extra Deviations", `
Caught the same deviation more than once? Keep the best one and scrap the rest. Each scrap gives you '''${fmt(ECONOMY.destroyValue)} ${SC} + ${ECONOMY.destroyUnits} Securement Unit''' and frees up a Securement Pod. You always keep at least one of every deviation (you can't scrap your last one). Variations and skins can be scrapped too, but only if you pick them. There is no chat command for scrapping — ${cmd("!scrap")} just tells you where to go.

'''On the website'''
# Go to [${URL}/me ${URL.replace(/^https?:\/\//, "")}/me] (''My Securement Pods'') and click '''Sign in with Twitch'''. The Scrap buttons only appear on your own page while you're signed in.
# Find the deviation you have extras of (the '''×2''', '''×3'''… in the corner of its card).
# Click the red '''Scrap extras''' button at the bottom of that card — clicking the picture itself does nothing.
# Every copy you own is listed with its Skill/Activity Rating, variation or skin, and traits. Your best one is marked '''Best''' (a skin beats a variation, a variation beats a normal one, then a Legendary trait such as Upper Hand, then the higher rating, then more traits).
# Click '''Scrap''' on the one you don't want and confirm.

'''In the Twitch panel'''
# Under the stream, open the ''Securement Pods'' panel and click '''Show my Securement Pods''' (first time only).
# Click the deviation you have extras of.
# Every copy you own is listed with its ratings and traits.
# Click '''Scrap for ${fmt(ECONOMY.destroyValue)} ${SC} + ${ECONOMY.destroyUnits} Securement Unit''' on the one you don't want, then '''Scrap''' to confirm.
`));

out.push(box("Streamers", "Add Deviation Hunt to Your Channel", `
# Go to [${URL} ${URL.replace(/^https?:\/\//, "")}] and click '''Add to my channel''' (sign in with Twitch). Or type ${cmd("!join")} in [https://www.twitch.tv/${BOT} ${BOT}'s chat].
# If the bot says it needs permission, type ${cmd(`/mod ${BOT}`)} in your chat and try again.
# '''Mod the bot''' either way: type ${cmd(`/mod ${BOT}`)} in your chat so its messages aren't rate-limited.
# '''OBS overlay''': type ${cmd("!hunt obs")} in your chat for your link (details below).
# '''Securement Pods panel''': [${cfg.PANEL_URL} install the panel extension] on Twitch and activate it as a panel under your stream, so viewers can see their collection, scrap deviations and unlock items with Bits. Streamers earn a share of every Bit used in their channel (Affiliates and Partners).
# That's it. Deviations appear every '''7 minutes''' while you're '''live''' (the streamer can pick 5–15 minutes in the Streamer Hub; every 5 minutes on the 24/7 stream) and someone has chatted in the last ${cfg.ACTIVITY_WINDOW_MIN} minutes.

'''OBS Source (optional):''' type ${cmd("!hunt obs")} in your chat to get your channel's link, then in OBS add a '''Browser''' source with it (600 × 600). It shows the deviation with a countdown while it can be caught, then for 12 seconds who secured it (with their Skill/Activity ratings, gold for Legendary catches). If nobody catches it, it just disappears. While a deviation can be caught it shows its picture, name and a countdown; it disappears when the deviation is secured or gets away. Add ${code("?demo=1")} to the link while positioning it.

'''Progress bar:''' add ${code("/bar")} to the end of the link (e.g. ${code("…/obs-source/yourcode/bar")}, Browser source 600 × 50) for a simple see-through bar that fills up as the next deviation gets closer and turns gold while one is loose. The normal link (no options) shows only the deviation, with no countdown to the next one.

'''Countdown version:''' add ${code("?countdown=1")} to the link and, between spawns, the OBS Source shows a ring counting down to the next deviation (or "Zzz — say hi in chat" when chat has been quiet), then the deviation, who caught it, and back to the countdown. Without it, the OBS Source stays hidden until a deviation appears.

'''Timer pill version:''' add ${code("?pill=1")} to the link and, between spawns, only a "Type !secure when it shows up" pill shows, filling up until the next deviation. The deviation appears above it, and the pill counts down the time left to catch it.

'''Spawn alert:''' when a deviation appears the OBS Source plays a scanner ping and a voice: ''"A Deviation has been located."'' Variations and skins get a golden sparkle and ''"A Legendary Deviation has been located."'' (with surprise mode on, every spawn gets the normal alert). Tick '''Control audio via OBS''' on the Browser source: the alert then goes to the '''stream only''' (viewers hear it, the streamer doesn't) and gets its own volume slider in the Audio Mixer. Ready-to-copy links with sound, quieter and with no sound are on the website's For Streamers page. Link options: ${code("?volume=40")} (0–100, default 100) or ${code("?sound=0")} for no sound; ${code("?demo=base")} / ${code("?demo=variation")} play the normal / Legendary alert for testing.
'''Shop overlay (break scene):''' add a second Browser source with ${code("<nowiki>"+URL+"/obs-shop</nowiki>")} (800×450) to show the Shop, every item's price and ${cmd("!buy")} command, the total Starchrom spent and the latest purchase. Same link for every channel; ${code("?bg=1")} adds a dark background.

'''Choose your creatures:''' in the '''Streamer Hub''' (/hub) a streamer can switch their channel from Once Human deviations to '''Feralight''', a set of ${require("../shared/packs").all()[0].creatures.length} original creatures. Commands, ${SC}, gloves, grenades and Pods stay the same. See them all at [${URL}/dex#feralight ${URL.replace(/^https?:\/\//, "")}/dex]. They count toward the full collection together with the Once Human deviations. Feralight creatures have Skill and Activity ratings but no traits, and can't be traded or fused yet. The 24/7 stream plays Feralight from 11 AM to 2 PM and 7 PM to 10 PM Central.

To remove it, type ${cmd("!hunt leave")} in your chat or ${cmd("!leave")} in ${BOT}'s chat.
`));

const faq = [
  ["How do I start?", `Just type ${cmd("!secure")} the next time a deviation shows up. Your first throw signs you up with ${ECONOMY.starterUnits.standard} Securement Units and ${ECONOMY.starterStarchrom} ${SC}.`],
  ["I typed !secure and the bot didn't answer.", `That's normal — the bot stays quiet so chat isn't spammed. Results for everyone are posted when the ${cfg.SPAWN_WINDOW_SECONDS}-second window ends. It only replies right away if you're out of units.`],
  ["Why wasn't my name in the result?", `The result names who secured it and who it broke free from. If it broke free from you, you only spent the ${ECONOMY.throwCost} ${SC} throw — your Securement Unit stays empty and ready.`],
  ["I'm out of Securement Units.", `Claim ${cmd("!daily")} during a live stream: you get 1 right away, and 1 free every hour in that stream (${cmd("!hourly")} or your first ${cmd("!secure")} turns that on too) — free units come up to ${ECONOMY.freeUnitCap} Securement Pods. Or ${cmd("!buy <amount>")} for ${fmt(unitPrice)} ${SC} each. ${cmd("!units")} shows when the next free one arrives.`],
  ["Do better units exist?", `No — there's a single Securement Unit. Your odds depend only on the deviation's rarity and whether it's a variation or skin.`],
  ["Does my collection carry over between channels?", "Yes. It's tied to your Twitch account and shared across every channel running Deviation Hunt."],
  ["Why aren't deviations spawning?", `They only appear while the stream is live and chat has been active in the last ${cfg.ACTIVITY_WINDOW_MIN} minutes. A mod may also have used ${cmd("!hunt off")} — ${cmd("!hunt status")} shows what's going on.`],
  ["Where do the deviations, traits and pictures come from?", "The Once Human ones come straight from this wiki — the [[Deviation_Main_Page|Deviation database]] and [[Deviation_Trait_Page|Deviation Trait Page]]. When the wiki is updated, the game picks it up within a few hours. The Feralight creatures are originals made for Deviation Hunt."],
];
out.push(box("FAQ", "Frequently Asked Questions", faq.map(([q, a]) => `'''Q: ${q}'''<br>A: ${a}`).join("\n\n")));

out.push(`</div>
__NOTOC__`);

process.stdout.write(out.join("\n"));
