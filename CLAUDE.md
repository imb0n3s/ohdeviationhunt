# Deviation Hunt — working notes

- BOT AND WEBSITE ARE TWO SEPARATE PROGRAMS (B 2026-12-25: "separate the bot and the website from one another so i can make
  changes to either one"). launcher.js runs both on the one Railway service (the SQLite volume can only belong to one service),
  checks GitHub main every 30s and updates only what changed:
  - `website/` `ext/` `scripts/` -> ONLY the website updates, no downtime (new one starts beside the old one). The bot isn't touched.
  - `bot/` -> ONLY the bot restarts (a few seconds). The website stays up.
  - `shared/` -> both (game.js, rarity.js, db.js, shop.js, config.js…). For a website-only request, make the change in website/, NOT
    here; if it truly needs shared/ or bot/, tell B first that the bot will restart.
  - root files (launcher.js, package*.json, Dockerfile, railway.json) -> Railway redeploys everything. `docs/ test/ *.md` -> nothing.
  - Never put program code back in the repo root: root *.js / *.json trigger a full Railway redeploy (Watch Paths).
  A version that doesn't start is dropped and the working one stays (Railway log: "[launcher] … did not start"). Railway env AUTO_UPDATE=0
  stops updates from GitHub. /health shows website.release / bot.release (commit) + startedAt of each: use it to confirm an update.
  How they talk: website/botlink.js <-> bot/link.js on 127.0.0.1 (live state copied twice a second + calls: join, leave, send, spawn…);
  pages still use `pool`. The website never posts in chat or refreshes the bot token itself.
  DATABASE RULE: both write the same database, so every read-change-save (loadPlayer … savePlayer, JSON settings) must run inside
  db.tx()/db.atomic() with the load INSIDE it; otherwise a chat throw and a website purchase can overwrite each other.
  Where the notes below name a file (web.js, game.js, …) look in website/, bot/ (was index.js -> bot/bot.js) or shared/.

- After ANY change to gameplay, commands, balance (rarity.js), economy, traits, spawn timing,
  the collection page or the Twitch panel: update scripts/wiki-page.js if wording changed,
  run `npm run wiki`, commit and push. The WIKI REPUBLISHES ITSELF: every time the website updates, website/wikisync.js runs
  scripts/wiki-page.js and edits https://ohwikiguide.com/Deviation_Hunt via api.php with a bot password
  (Railway env WIKI_BOT_USER / WIKI_BOT_PASS; only edits when the text changed; check the deploy log for
  "[wiki] sync"). A push to scripts/ is enough (updates the website only). Fallback if the env vars are missing: api.php action=edit from
  B's logged-in browser, text from raw.githubusercontent.com/imb0n3s/ohdeviationhunt/<commit>/docs/Deviation_Hunt.wiki.
- Pushing to main goes live by itself within about a minute (see the top note).
- Railway security incident 2026-10-21/22: all secrets rotated by B on 10-22 (TWITCH_CLIENT_SECRET, WIKI_BOT_PASS, EXT_SECRET,
  ADMIN_KEY, SESSION_SECRET). EXT_SECRET accepts several secrets comma-separated (config.js EXT_SECRETS): when rotating the
  extension secret, put NEW,OLD in it — Twitch keeps signing viewer tokens with the old one for up to ~1h, or the panel 401s.
- Twitch extension edits (details, images, zip upload) need the version in Local Test. Afterwards,
  move it back to Hosted Test (the button opens a "Move" confirm dialog — click it), then RELOAD the status page and confirm "Current Status: Hosted Test"
  (the move can silently fail); in Local Test the panel loads from localhost and shows blank.
  Panel zip: `npm run zip:ext`, commit a copy to docs/ext-assets/ (git add -f), upload in the Files tab.
- SITE MOVED to https://deviationhunt.com (B 2026-12-30; Namecheap DNS: ALIAS @ -> giq4moul.up.railway.app). shared/config.js sets BASE_URL to it for the bot and the website;
  Railway's BASE_URL env still says the old address (changing it redeploys everything, bot included).
  https://deviationhunt.ohwikiguide.com must stay up forever (Cloudflare record + Railway domain): pages 301 to the new address, but the Twitch panel
  (/ext, /panel, and every address sent to the panel: website/extension.js), OBS links (/obs-…), /live, /stripe and /report answer on both, never forward.
  Undo: remove the BASE_URL line in shared/config.js and push. Test: node test/two-hosts.js .
- BOT ACCOUNT RENAMED ohdeviationhunt -> deviationhunt (B 2026-12-29, same Twitch id 1545869064). website/renamed.js saves the current name by
  id (start + every 10 min); /live/ohdeviationhunt must keep working (the VPS stream has it open). "ohdeviationhunt" elsewhere (repo, Railway, old
  notes) is just the old name. shared/ and bot/ only have it in fallbacks/comments: change them the next time the bot restarts anyway.
- Old address https://deviationhunt.ohwikiguide.com (Railway custom domain; Cloudflare CNAME
  deviationhunt -> wlw9g11p.up.railway.app, DNS only). The older
  *.up.railway.app address 301-redirects pages; /ext, /auth, /health still answer there.
  Twitch app redirect URLs and the extension allowlists include both addresses.
- A Railway redeploy (root files only) takes both offline for a short while (the volume prevents overlap). Railway Watch
  Paths = /*.js, /*.json, /Dockerfile: leave them like that, bot/ website/ shared/ are updated by launcher.js instead.
  (Negation patterns like !/docs/** broke detection — don't use them.)
- Twitch panel testers: 0.0.1 is RELEASED, so everyone sees the panel without being on any list. The Testing Account
  Allowlist only decides who sees a version under test (now 0.0.2). Twitch caps it at 100 accounts: docs/tester-allowlist.txt
  = streamers + the most active players (2026-10-14). The old hourly tester task (trig_01LiwN3w1y6fy7RZGGNND3XB) is disabled —
  it moved 0.0.1 to Local Test, which would blank the panel; never re-enable it as written.
- Bits switch (B 2026-10-14): NO env change / restart needed any more. Owner page /admin/bits (signed in as an OWNER_LOGINS account)
  flips setting bits:enabled live (bits.js). On = packs for everyone AND the launch glove prices (rarity.js GLOVE_DEFS base->launch
  getters; catches follow: Rustic 8, BBQ 17, Savior 30) and a wiki re-sync with a Bits Shop table. Off = only owners see/get
  credit for packs (for testing 0.0.2 in Hosted Test, where Twitch makes Bits free). Env BITS_ENABLED=1 still forces it on.
  Artisan's Touch (sku artisan250, 250 Bits = $2.50, ext/artisan.png from the wiki's File:Artisans_Touch.png): repairs the worn
  gloves to full catches; bought with no gloves on = 1,250 Starchrom. Panel only (Bits). Twitch product: artisan250 / 250.
  REVIEW MODE (B 2026-10-20, after Twitch put 0.0.2 on hold: "Bits shop tab doesn't show"): /admin/bits second button, setting
  bits:review — everyone using a Bits-capable panel (0.0.2 only) sees packs and gets credit; glove prices unchanged; 0.0.2 tester
  list cut to just imbon3s while it's on. Switching Bits live turns review mode off.
  0.0.2 RESUBMITTED 2026-10-20 ~12:30 CT with review mode ON and tester list = imbon3s only (docs/tester-allowlist.txt; the 100-name list is in git history). First submitted 2026-10-14 23:30 CT (B chose: test purchases are NOT credited during review; review notes say
  the Bits Shop shows only for the owner until release). WHEN APPROVED: Monetization -> set all 10 products In Development = No,
  Release 0.0.2, then B flips /admin/bits ON (raises glove prices, re-syncs the wiki).
  2nd REJECTION 2026-10-26 (1.3 "could not see the Bits shop" + 4.5 links to deviationhunt.ohwikiguide.com): panel now has its own
  "Bits" tab that works BEFORE "Show my Securement Pods" (GET /ext/bitsshop; /ext/bits/complete credits the buyer named in the
  Twitch-signed receipt, no identity needed) and shows an explanation when Twitch says Bits are off on the channel; ALL website links
  removed from the panel (no "open my collection", no URLs; /ext/commands strips them server-side). Keep the panel link-free.
  3rd/4th REJECTIONS (11-02: reviewer saw 0.0.1, description; 11-09: rule 6.5): NEVER use buy/purchase/spend/support/donation/currency wording or "1 Bit = N" rates for Bits, in the panel, the description or the review notes — Bits "unlock" digital items. /ext/commands rewrites Buy->Get outside `backticks`.
  Extension: 0.0.1 is RELEASED (everyone sees it). 0.0.2 = Bits + Artisan's Touch, tested from Local/Hosted Test with Testing
  Base URI = <BASE_URL>/panel/ so testers never get a blank panel.
- Bits: panel Shop sells Starchrom packs for Bits (rarity.js BITS_PACKS, 1 Bit = 5 Starchrom; receipts verified at
  POST /ext/bits/complete, one credit per transactionId in bits_tx). Hidden until Twitch Bits is on. TO SWITCH ON (after B
  finishes Monetization onboarding): Local Test → Monetization tab → "Bits enabled" → add one product per pack with the
  SAME sku + Bits amount (starchrom25/5, starchrom125/25, starchrom250/50, starchrom500/100, starchrom2500/500, starchrom5000/1000, starchrom10000/2000, starchrom17500/3500, pods5/50, artisan250/250), In Development = No,
  Save All → back to Hosted Test (reload/confirm) → set BITS_ENABLED=1 → RAISE GLOVE PRICES (rarity.js GLOVES:
  Rustic 5,000 = $10, BBQ 10,000 = $20, Savior 17,500 = $35; B 2026-09-30) → add Bits to the wiki page.
  Server kill switch: Bits are refused unless Railway env BITS_ENABLED=1 (unset = off; packs hidden, /ext/bits/complete → 403) —
  set it only when switching Bits on. B's call (2026-09-28): DON'T switch Bits on until it takes real Bits — i.e. after the extension is
  approved/released (in Local/Hosted Test Twitch makes Bits purchases free). Onboarding was submitted 2026-09-28.
- Pod cap (B 2026-10-10; raised to 500 by B 2027-01-01): ECONOMY.unitCap = 500 Securement Pods = caught deviations + empty Securement Units (+ players.extra_cap).
  FREE units (hourly, !daily) only while under ECONOMY.freeUnitCap = 75 Pods (game.freeRoom); past that, Starchrom (!buy) up to 500. Extra room is sold for Bits:
  pods5 = +5 capacity for 50 Bits (in BITS_PACKS; decided by B 2026-09-28). When switching Bits on, the Twitch
  products are: starchrom25/5, starchrom125/25, starchrom250/50, starchrom500/100, starchrom2500/500, starchrom5000/1000, starchrom10000/2000, starchrom17500/3500 AND pods5/50.
- B's call (2026-09-29): keep the extension in HOSTED TEST; only go to Local Test briefly to add testers / upload, then
  straight back (reload + confirm). In Local Test the panel is blank for everyone. (web.js also serves ext/ at /panel —
  unused for now; it would let Local Test work if Asset Hosting → Testing Base URI pointed at <BASE_URL>/panel/.)
- Twitch console: extension client id 73v1sq51zyzp7r1fjn5y6wg8ccpjtc, version 0.0.1
  (https://dev.twitch.tv/console/extensions/73v1sq51zyzp7r1fjn5y6wg8ccpjtc/0.0.1/status). Zip upload from a
  cloud session: fetch the committed docs/ext-assets/deviation-bag-panel.zip from raw.githubusercontent.com in the
  console tab, put it on the Files tab's input[type=file] via DataTransfer, dispatch change, click "Upload Assets",
  then check the MD5 shown matches `md5sum deviation-bag-panel.zip`.
- Shop item pictures load from <BASE_URL>/panel/<file> (shop.js iconUrl), NOT the zip: a new item = drop its PNG in ext/
  + add it in rarity.js/shop.js and push (no extension review). The console Image Domains allowlist has
  deviationhunt.ohwikiguide.com + the railway URL; allowlists are LOCKED once the extension is submitted for review.
- B's decisions (2026-09-30 → 10-03), not obvious from code:
  - Variations/skins are rolled per spawn (variation 1 in 30, skin 1 in 75, Chaos 1 in 750) with their own
    capture rates (12% / 9% / 2.5%). Surprise mode (setting surprise:<bid>, OFF by default) controls chat AND OBS together
    (B 2026-10-05): off = spawn message, throw replies and the OBS Source name the variant right away; "!hunt surprise on" =
    both show the normal deviation and only the result reveals "it was a ✨ Variation: X (Legendary)!".
  - Catch banner: one ⭐ for a normal catch; 🌟×5 LEGENDARY only for variations/skins/Chaos. No rarity label on
    normal catches.
  - Chat delay default 14s (RESULT_CHAT_DELAY_SECONDS) while a channel's OBS Source is open: spawn announcement and
    result both wait; the catch window is silently extended by the delay (overlay counts down the normal 90s;
    never mention the extra time).
  - OBS Source cards scale to fill the whole browser source (600×600 recommended).
  - Best specimen order: skin > variation > Legendary trait (Upper Hand, Power Rewind 2) > Skill+Activity > traits.
  - Rebecca's "Aberrant" trait = the Aberrant Progeny variation (B 2026-10-21): traits.js locks an own trait whose name starts a variant's
    name to that variant; backfillVariantTraits promotes normal specimens carrying it and fills variant ones missing it (every start + 6h).
  - Leaderboard (/top), B 2026-10-12: Top Streams on top, then Metas — Top 100 (viewers only, NO streamers) with Top Streamers
    (everyone whose channel runs the game) right NEXT to it, side by side. No tabs (B didn't want them).
  - Homepage stats: Channels · Metas · Deviations Secured · Deviations Attempted (all !secure throws) · Deviations ·
    Starchrom spent (capitalized).
- 24/7 stream: /live/<login> page (live.js) + streamer/ (Docker: Xvfb+Chromium+ffmpeg). See docs/live-stream.md. The bot's
  own channel is auto-added as a game channel (index.js) and hidden from Top Streams (TOP_STREAMS_HIDE; imbon3s IS shown there, B 2026-10-09). It is "always on"
  (Spawns.alwaysOn): spawns keep coming with a quiet chat (B 2026-10-06 "keep it up"); setting alwayson:<bid>=on does the same elsewhere.
  Ticker: Legendaries (variants/skins) AND perfect 5/5 catches on ANY stream (24/7 included) flash a BREAKING NEWS line that crosses
  ONCE (who, deviation + variant, Skill/Activity, which stream; live.js breakingQ; B 2026-10-08, one-shot + 5/5 since B 2026-10-11). Shop and Bits purchases on ANY stream
  show there too, but cross the bar only ONCE (one-shot pass, then gone; purchase_log, logged in shop.purchase +
  /ext/bits/complete; who, what, which stream; B 2026-10-09).
  A channel going live with the game gets the same one-shot BREAKING NEWS pass: "🔴 NOW LIVE: X just went live with Deviation Hunt"
  (once per broadcast, keyed login+startedAt; streams already live when the page loads aren't announced; B 2026-10-11).
  Accepted trades (not reversed) also get a one-shot BREAKING NEWS pass: "🤝 TRADE: @A traded X (+N more) to @B for Y" (live.js recentTrades; B 2026-10-12).
  Leaderboard box rotates every 7.5s (B 2026-10-09), one view at a time: Collection Champions (x/61, ⭐ when they have all) -> Most Collected (top 5 by total caught)
  -> Top Streams (top 5) -> Shop as 3 slides: Securement (units + Capture Soup) -> Binding Grenades -> Gloves (flashes in, shows total Starchrom spent; B 2026-10-09/10). imbon3s is back on every list (website Top 100 + 24/7 lists, B 2026-10-11).
  OBS progress bar (B 2026-10-10): <obs link>/bar (overlay.js barPage; demo at /obs-source/demo/bar) — see-through bar filling from
  the last spawn (Spawns.nextFrom) to nextAt; polls state?bar=1 so it does NOT count as the OBS Source being open (no chat delay).
  The normal link (no options) = deviation only, no countdown to the next one.
  Shop OBS overlay (B 2026-10-09): <BASE_URL>/obs-shop (live.js shopPage; ?bg=1 dark background) — same link for every streamer, for a
  break scene; items + !buy commands, total Starchrom spent, latest purchase. Explained inside the OBS Source section of For Streamers (#shop-overlay) and the wiki.
  Music: songs in /root/dh-music on the VPS play on shuffle via mpv + PulseAudio mix (docs/live-stream.md; Spotify doesn't work —
  it refuses unofficial players). The VPS is IONOS 67.217.241.137 (B SSHes in from PowerShell).
- Legendary pool (B 2026-10-08): !donate up to 750 Starchrom per viewer while a shown Legendary is loose; at 10,000 every donor who
  threw !secure catches it 100% (donated, never threw = spent); not filled = still spent, NO refunds (B 2026-10-08), but each donor adds +1.75% catch chance for every donor who throws
  (ECONOMY.legendaryPoolPerDonor; Spawns.poolBonus). ECONOMY.legendaryPool*, Spawns.donate.
- Removing the game (B 2026-10-13): besides !hunt leave / !leave / website Remove, a Twitch-side removal (EventSub revocation
  authorization_revoked / user_removed / moderator_removed, or a 403 NEEDS_PERMISSION on startup or the 10-min pool.recheck)
  disables the channel at once (index.js pool.onRemoved) -> gone from Where to Play, Top Streams, Top Streamers, 24/7 lists.
  Safety: >3 refusals in one pass = our auth problem, nothing is removed (eventsub.js dropDenied).
  NIGHTLY AUDIT (B 2026-10-18): 00:00 Central, index.js -> pool.audit() lists the real chat subscriptions on Twitch; missing/disabled
  ones get one re-subscribe, refused/revoked = channel removed (same as above). Result in setting audit:last, shown on /admin/channels.
- !hunt spawn is always random (B 2026-10-06 removed picking a deviation/variation/skin; data.findWithVariant is unused).
  EXCEPTION (B 2026-10-24): owner page /admin/nextspawn sets EVERY channel's next spawn (once per channel, 3h window; setting nextspawn,
  game.takeForcedNext). Seeded once on deploy with Extradimensional Cat — Luminous Night Cat (index.js, setting nextspawn:seed).
- Trading (website, one-to-one) is LIVE since 2026-10-12 (B: "Turn on trading, don't add bits yet") — merged from branch `trading` into main. trade.js; /trade, /trade/new, /trade/log, /trade/admin; nav "Trades"; homepage + wiki have a Trading section.
- Hourly perks (B 2026-10-07): belong to ONE stream — switched on by !hourly, the first !secure, or !daily in that live
  stream (players.hourly_stream). Another channel: !hourly or !secure there moves them and the timer carries over (no restart; B 2026-10-08). Next broadcast needs !hourly again. !timercheck / !hourlycheck (mods). The panel zip still says "Type !daily…" — B: leave the panel/extension review alone, don't re-upload for this.
- Gloves wear out + scrap value (B 2026-10-08): scrapping a deviation = 300 Starchrom (ECONOMY.destroyValue). Savior Gloves last 30
  successful catches; the others get the same Starchrom per catch: catches = floor(price × 30 / Savior price) → Rustic 9, BBQ 22
  (GLOVES[].catches, computed in rarity.js — it rescales by itself when glove prices rise at Bits launch). Counted in players.glove_left;
  only catches made wearing that pair count; at 0 the pair is removed and the result message says it wore out.
- Blocked accounts: blocklist.js (auravella was blocked 2026-10-09, UNBLOCKED by B 2026-10-14 — her old data was already wiped, she starts fresh; nobody is blocked by default now). On every start their player, collection, channel, spawn stats and
  settings are deleted and the bot leaves their chat; their commands are ignored, the website login and the panel refuse them.
  More via Railway env BLOCKED_LOGINS. Other players' catches made in a blocked channel are kept (channel name cleared).
  Channel-only block (B 2026-10-09: nobles_tv): can NEVER add the game to their channel (!join and the website refuse; removed if
  present on start) but can still play in other streams. More via Railway env NO_CHANNEL_LOGINS.
- Scrapping never lowers "caught" (B 2026-10-09): scrapped specimens are copied to the `scrapped` table; leaderboard totals,
  Most Caught, homepage Deviations Secured and !todaysleader count specimens + scrapped. (Scraps before 2026-10-09 weren't recorded.)
- Binding Grenades (B 2026-10-10): every !secure throw needs 1 Binding Grenade + an empty Securement Unit (+ the 10 Starchrom).
  rarity.js GRENADES: Lv.1 +0% (5 for 200), Lv.3 +2.5% (5 for 750), Lv.5 +5% (5 for 1,500); GRENADE_PACK=5. players.grenades JSON
  (default {"1":15} = every player starts with 15 Lv.1). Hourly gives +1 Lv.1 (ECONOMY.hourlyGrenades). !secure uses the LOWEST level owned first (B 2026-10-19; was best);
  !secure 1/3/5 picks a level. Sold on the website shop, chat (!buy grenade / grenade3 / grenade5) and obs-shop — NOT the panel
  — and in the Twitch panel since B 2026-10-14 (served by the server, so the released 0.0.1 panel shows them too; 0.0.2 has a proper Binding Grenades section). Pictures: ext/grenade1/3/5.png.
- Fusion (B 2026-11-08): /fusion is a COMING SOON placeholder (ext/fusion.png = 4K Real-ESRGAN upscale). Page text, "Can't be fused" list and the fusable-variations list (allowedVariants) = docs/site/fusion.json, read from GitHub raw at request time (2-min cache): edit + push docs ONLY, no deploy/restart (B 2026-11-08: website-only changes must not touch the bot). Full rules: docs/fusion-rules.md.
- !daily bonus prizes (B 2026-11-07): each !daily rolls 5% a bowl of Capture Soup (+1h) and 10% a Lv.3 Binding Grenade, independently (ECONOMY.daily.soupChance / grenade3Chance).
- 24/7 title banner (B 2026-11-11): setting "title:banner" = {text, until} prefixes the bot channel's Twitch title ("<text> | <normal>"), index.js titleTick every 10 min; normal title kept in "title:base" and restored after "until". Seeded once: Veterans Day until 2026-11-18 20:58 CT. Needs bot scope channel:manage:broadcast (added to BOT_SCOPES 11-11; B must redo /setup as the bot once).
- Support notice (server costs / donations, every 45 min in the 24/7 chat) was REMOVED by B 2026-12-21 — don't bring it back.
- 24/7 chat timer (B 2026-10-10): index.js posts TIMER_DEFAULT (the Binding Grenades message) in the bot's own chat every 15 min
  while that channel is live. Override the text with setting "timer:msg" (empty string = off).
- Deviation data source (2026-10-10): the wiki page moved from Deviation_Main_Page to "Deviation" (the old title is a redirect);
  config DEVIATION_PAGE defaults to "Deviation" and data.js follows #REDIRECTs. New wiki variations/skins join the game on the
  next refresh (6h) or deploy. Added that way: Mini Wonder skin "Collapse Meowster" (B 2026-10-10).
  Trading has a full per-player Trade Log (/trade/log, snapshots of each specimen as traded) and an owner page
  /trade/admin (Twitch logins in env OWNER_LOGINS, default imbon3s) that can Reverse an accepted trade while every
  specimen is still with whoever received it.
- Homepage video (B 2026-11-12): YouTube embed between the stats and Where to Play = docs/site/home.json {youtube: <11-char id>, title}
  (read from GitHub raw, 2-min cache; empty youtube = hidden). Change it with a docs-only push, no deploy. Current (B 2027-01-01): "125 New Creatures to Catch in Twitch Chat"
  https://youtu.be/PrWgcnq3AEM. Before: "A Free Once Human Game for Your Twitch Chat" https://youtu.be/xIsV9vW65hs, Bits showcase https://youtu.be/Z9S4FLG1Pak.
  (website/web.js homeCache holds the same id as a fallback if GitHub can't be read.)
- Stripe (B 2026-11-25), WEBSITE ONLY — never in the Twitch panel (the panel only takes Bits): stripe.js. "Artisan's Touch ×3" for $2.99
  (Stripe live product prod_Vh9fcgCZvQp27c, price lookup key artisan3_web) on the owner's Securement Pods shop (/u/<login>): Buy ->
  Stripe Checkout (automatic sales tax on top; STRIPE_AUTOMATIC_TAX=0 turns it off) -> webhook POST /stripe/webhook
  (checkout.session.completed / async_payment_succeeded, signature checked, one credit per session in stripe_tx) -> +3
  players.artisan_left; "Use one" repairs worn gloves to full or gives 1,250 Starchrom. Hidden until Railway env STRIPE_SECRET_KEY
  (restricted key: Checkout Sessions write + Prices read) and STRIPE_WEBHOOK_SECRET are set. Fusion monthly package
  ($9.99, lookup key fusion_monthly, prod_Vgpgy0y55SLXjo) is set up in Stripe but NOT built yet (docs/fusion-rules.md).
- FUSION LIVE (B 2026-12-03): fusion.js (rules, odds, start/finish/reverse; specimens.fuse_left, table fusions) + fusionweb.js
  (/fusion builder: Left · Middle up to 3 · Right -> Fuse -> 5-min board /fusion/<id>; owner /fusion/admin Reverse; /admin/subs;
  /report/subs.json?key=<token, only in B's daily scheduled task; sha256 in fusionweb.js>). Needs the $9.99/month Unlimited Fusion
  Package (Stripe subscription, lookup key fusion_monthly; webhook events customer.subscription.* + checkout.session.completed;
  Customer Portal for cancel) — OWNER_LOGINS fuse without it. 24-hour refunds: B in the Stripe dashboard (refund + cancel).
  Rules + launch assumptions: docs/fusion-rules.md. Fusion results show on the 24/7 ticker via purchase_log.
- STREAMER REFERRALS (B 2026-12-07): referral.js + referralweb.js. Link <BASE_URL>/r/<login> (cookie dh_ref 30 days -> /streamers ->
  website Add) or "!join <login>" in the bot's chat. Only channels NEW to the game count (no prior channels row), never yourself;
  referrer must run the game. When the new channel reaches 100 caught in its own chat (specimens+scrapped with channel=bid; checked
  every 5 min), referrer gets 1,500 Starchrom + 5 Legendary Takeover HOURS (players.legend_launches now counts hours; B 2026-12-21,
  was 5 single launches — old balances carried over 1:1). Spend 1..all at once on their own live channel (takeover:<bid>, extends a running one):
  /referrals hours picker or "!legendary <hours>" (broadcaster only, default 1). Owner: /admin/referrals.
- LEGENDARY HOUR (B 2026-12-10): every spawn on ALL channels is a Legendary (variation/skin, Chaos included at its natural weight via
  game.rollLegendarySpawn) daily 18:00-19:00 Central through 2027-01-31 (B 2027-01-01 "Extend Legendary Hour till the end of Jan": website/server.js writes setting legendhour once, key legendhour:seed; the code default still says 2027-01-02; game.legendaryHourOn; setting "legendhour" {from,to,until}
  overrides the default, e.g. until:"" to stop early). Forced next spawn (/admin/nextspawn) still wins. 24/7 ticker: one-shot BREAKING NEWS "LEGENDARY HOUR" pass at the start and every 15 min while on (live.js legendHour).
- ACTIVITY REPORT (B 2026-12-12, for investors): GET /report/activity.json?key=<token> (web.js, sha256 ACTIVITY_HASH; 404 without it) = raw
  catches/spawns/dailies of the last 70 days (was 35 until 2026-12-24; 70 so the monthly report can compare with the month before) + players/channels (channels[].lang = Twitch broadcast language via Helix, cached 6h — the market signal; Twitch gives no location). scripts/weekly-report.py <key> prints the Markdown report. Scheduled
  task "Deviation Hunt Monthly Report (investors)" (trig_01Kf9v7nPNNiyVQUciAPJARa, 1st of each month 7:31 CT; weekly until 2026-12-24) builds the investor report from it. Never put the key in the repo.
- STREAMER REGION (B 2026-12-12, for marketing/investors; B: "regional", NOT language): region.js, channels.region (na/latam/eu/mea/asia/oce).
  Set by the streamer: dropdown on the website "Added" page (POST /region, signed 10 min) or "!region <code>" (broadcaster only).
  A live channel with no region gets ONE chat ask, ever (setting region:asked:<bid>). Weekly report "Markets" = by region (language table removed).
- LEGENDARY TAKEOVER (B 2026-12-19): one channel gets ONLY Legendary spawns until setting "takeover:<bid>" (epoch ms); game.takeoverUntil/startTakeover.
  Owner control per live channel on /admin/spawn: pick 1–10 hours, defaults to 1 (B 2026-12-19) + "🌟 Legendary Takeover"; running ones show the end time + Stop (POST /admin/takeover hours=0). Seeded once: jpretty_streaming 3h on the 12-19 deploy.
  Reward for the Dec 19 Discord offer: NEW streamers (no prior channels row) who add the game that day get one 3h takeover when they ask.
- CHRISTMAS 2026 (B 2026-12-21): all of Dec 25 Central the 24/7 channel spawns ONLY Legendaries (game.christmasDay inside takeoverUntil);
  index.js posts a 1-2 sentence "CHRISTMAS LEGENDARY TAKEOVER" message in the 24/7 chat every 2 hours while live until Dec 26 00:00 CT;
  the 24/7 LIVE NOW ticker shows a 🎄 CHRISTMAS LEGENDARY TAKEOVER item first in the rotation until then (live.js xmas).
- OUTAGE 2026-12-21 09:57–10:23 CT: no channel showed live and chat commands got no answer. A Twitch call hung (no timeout) and main()
  waited forever on the EventSub socket, so the live poll never started. Fixed: twitch.js fetch times out after 20s, refreshLive
  abandons a check stuck >60s, Conduit.init waits max 45s for the socket. /health now shows livePoll + eventsub {session, attachedAt, lastError}.
- SPAWN TIMER (B 2026-12-24, replaces the 12-22 fixed timer): 24/7 channel fixed at 5 min; every other channel 7 min by default, and the streamer
  can pick 5–15 min (1-min steps) in the Streamer Hub (POST /hub/timer, setting spawnmin:<bid>, game.spawnMinutes/setSpawnMinutes). Applies from
  the next spawn, spawn to spawn, no random ±20%. "!hunt interval" only replies with the current time + Hub link; channels.interval_min is ignored.
- DAILY CHANNEL CHECK (B 2026-12-22): scheduled task "Deviation Hunt daily channel check" (06:00 Central) runs
  scripts/channel-changes.py <activity key> -> who ADDED the game (joined_at), CAME BACK (channels.readded_at, new column set when a
  removed channel re-adds) or REMOVED it (removed_at + removed_how) in the last 24h. activity.json channels carry those fields.
  Also (B 2026-12-24) how each new channel joined (joined_via + referrer) and BOT NOT A MOD: every streamer channel with the game where the bot
  isn't a mod — from /report/mods.json when last night's server check ran, else Twitch's public mod lists via api.ivr.fi (works without the bot scope).
- Where to Play (B 2026-12-22): channels with spawns switched off (!hunt off, channels.spawns_on=0) stay listed and counted on /channels and
  the homepage, but are NEVER shown as LIVE there (no badge, not in the live count) — web.js channelList isLive requires spawns_on.- Wording (B 2026-12-23): spawns are "spotted in chat" — never "in the wild" (chat, site, OBS card, wiki). The Twitch panel zip still says it; leave it (no re-upload).
- STREAMER 100% CATCH (B 2026-12-24, replaced the +25% streamer bonus of 12-23): the broadcaster throwing !secure in their OWN chat always catches
  (game.js streamerSure -> attempt.sure), Legendaries + Chaos included. Throw reply shows "🎙️ streamer: 100% catch". ECONOMY.streamerBonus is unused now.
- STREAMER MILESTONES (B 2026-12-24): every 100 deviations caught in a streamer's own chat (counted from 12-24 or from joining; specimens+scrapped
  with channel=bid) = +1 Legendary Takeover hour (players.legend_launches, spent with !legendary / /referrals). referral.js milestoneCheck every 5 min
  (referralweb.js interval), setting milestone:<bid> {base, paid}; tells the streamer in chat if live. Not the 24/7 channel. On For Streamers + wiki.
- SETUP STEPS (B 2026-12-23): after a successful !join the bot posts a 2nd message: 1) /mod the bot 2) !hunt obs for the OBS overlay 3) install the Securement Pods panel (config PANEL_URL, env override; Twitch extension page) + "you earn a share of every Bit used in your channel" (Twitch splits extension Bits 80% streamer / 20% developer; B 2026-12-23). Same 3 steps on the website "Added" page (with the streamer's own OBS link), For Streamers "Setup in 5 Steps" and the wiki. Keep the chat message under Twitch's 500 chars.
- REFERRAL REMINDER (B 2026-12-23): ~8s after the FIRST spawn of a stream the bot posts the streamer's referral link + reward in their own chat, once every 5 streams (streams 1, 6, 11… from launch; referral.js streamReminder, setting refremind:<bid> {last startedAt, n}). Not on the 24/7 channel; only live streams.
- !daily nudge (B 2026-12-23: 107/178 recent players never used !daily): every "⏱️ Time's up!" post ends with "🎁 Don't forget your free !daily…" (game.js dailyNudge).
- AUTO !daily (B 2026-12-23: "secure and daily merged"): a player's FIRST !secure of the day at a live spawn claims !daily for them (commands.js, before the throw so its Starchrom/unit count; game.daily(..., auto=true) returns a short line appended to the throw reply, or posted separately if the reply would pass 480 chars). Typing !daily still works. Same streak rules. Welcome text + cmdlist + wiki say so.
- 24/7 box "💎 Most Bits Used — on this channel" (B 2026-12-23): top 5 viewers by Bits used in the 24/7 channel (bits_tx channel=bot,
  since bits:enabledAt, owner test unlocks left out; live.js bitsTop). Shown right after the Shop · Bits slide (end of the rotation; B 2026-12-23), only once someone has used Bits there.
- 24/7 box headers (B 2026-12-23): Collection Champions shows "N champions" (players with every deviation, same as the ⭐), Top Streams shows "N streams total" (listEnabledChannels, same as homepage Channels), Most Collected shows "N players" (countPlayers = homepage Metas).
- 24/7 Shop · Bits slide (B 2026-12-23): Artisan's Touch + the 7 biggest Starchrom packs, two columns of 4 (live.js shopSlides cols:2). The card's height = tallest slide, measured once on load.
- FUSION REMINDER (B 2026-12-23): every 5 hours in the 24/7 chat while live, "🧬 Fusion is now live on the website!… <BASE_URL>/fusion" (index.js; setting fusionremind:last survives restarts, fusionremind:msg overrides, empty = off).
- CHAMPION STAR (B 2026-12-23): players who have every deviation (Collection Champions) get " ⭐" after their @name in their !secure throw reply and in the "secured it" result list, on every channel (game.js champStar).
- For Streamers "Setup in 5 Steps" step 4 shows ext/panel-bits.png (B 2026-12-24): the panel Bits tab, rendered from ext/panel.html with a mocked Twitch helper (no player data). Re-render it if the Bits tab changes.
- STREAMER HUB (B 2026-12-24): /hub (nav "Streamer Hub", right of For Streamers), referralweb.js. Twitch sign-in; Legendary Takeover hours + Start, progress to the next 100-catch hour (referral.milestoneProgress), streamer perks, referral link + list, OBS link. /referrals 301-redirects to /hub. Put future streamer tools here.
  NEWS TAB (B 2026-12-26): /hub/news, website/hubnews.js. B posts / edits / deletes on the page itself (OWNER_LOGINS; tables hub_news, hub_news_seen);
  streamers get a red "N new" on the tab + a banner on /hub until they open News, AND "Streamer Hub" in the site menu is red on every page
  (hubnews.js navAlert + /hub/unread polled each minute; B 2026-12-26). Website only: not in chat or the panel.
- NEW STREAMER WELCOME (B 2026-12-24): a channel NEW to the game (no prior channels row; !join or website Add sets setting welcome3h:<bid>=pending) gets a 3h Legendary Takeover starting at its first spawn while live (game.js spawn, before the roll) + a thank-you chat message with the Discord link (cfg.DISCORD_URL); then welcome3h = done:<ts>. On For Streamers + wiki.
- GO-LIVE MESSAGE (B 2026-12-27: "N more caught in total (across all your streams)" so streamers don't think it's 100 per stream; B 2026-12-24; shortened + "Your chat caught N deviations last stream. Can you beat it today?" approved by B 12-24 — referral.lastStreamCaught:
  previous golive:<bid> start, else the last catch session before a >2h gap): when a streamer's broadcast starts, the bot posts in their chat how many more deviations until their next free
  Legendary Takeover hour (milestoneProgress), hours ready, and <BASE_URL>/hub. referral.js goLiveMessage, called from the live poll (index.js);
  once per broadcast (setting golive:<bid> = startedAt), only if the stream started <30 min ago (no post on deploys mid-stream). Not 24/7, not with spawns off.
- /admin/spawn shows "Your last: <time> (Nh)" next to each 🌟 Legendary Takeover button (B 2026-12-24; owner starts logged in setting takeover:last:<bid> from 12-24; older = end time of the channel's latest takeover from takeover:<bid>).
- /top (B 2026-12-24): "N streams run Deviation Hunt" under Top Streams (listEnabledChannels) and "N Metas in total" under Metas — Top 100 (countPlayers) — same numbers as the homepage. Collection Champions (species = all) get ⭐ after their name in both lists.
- NIGHTLY MOD CHECK (B 2026-12-24): modcheck.js, 00:00 Pacific (index.js minute tick; retries every 30 min on failure): Helix /moderation/channels
  = channels where the bot is a mod; enabled channels missing from it go in setting modcheck:last. Needs bot scope user:read:moderated_channels
  (B must redo /setup as the bot once). GET /report/mods.json?key=<activity key>; scripts/mod-check.py <key> prints it; the daily channel check
  (06:00 Central) includes it so B can contact those streamers (the separate "Deviation Hunt mod check" task was turned off by B 12-24). The bot never messages them itself.
- GO-LIVE MOD REMINDER (B 2026-12-24): right after the go-live message, if Twitch says the bot is NOT a mod there (modcheck.isBotMod, fresh Helix
  /moderation/channels, cached 5 min; unknown = no message), the bot posts a 2nd message ~4s later: how to add it (/mod <bot>) and why
  (Twitch slows/drops non-mod bot messages). Every stream until they mod it (index.js live poll, modcheck.MOD_REMINDER).
- !stats / !traits with nothing caught yet (B 2026-12-25): the reply ends with "Your Securement Pods: <BASE_URL>/u/<login>" to promote the website (game.js specimenText).
- PANEL ATTACH RATE (B 2026-12-25): website/extension.js notePanel saves every channel whose Twitch panel sends a verified token
  (table panel_channels: channel, first_seen, last_seen; at most one write per channel per 10 min) — counting started 2026-12-25.
  activity.json "panels" = [{c, first, last}]. Attach rate = streamer channels with the game (enabled, not the 24/7) that appear in it.
  Shown as a growth lever in the internal growth diagnosis and as an opportunity in the investor deck/monthly report.
- STRIPE IN THE REPORTS (B 2026-12-26): activity.json "stripeSales" = per item {item, n, qty, cents, first, last} from stripe_tx and
  "subs" = {fusion: {active, cancelling, monthlyUSD, ever}} (no names). The Stripe account (OHWikiGuide) is shared with OHWikiGuide
  donations, so the monthly investor report counts only Deviation Hunt products (Artisan prod_Vh9fcgCZvQp27c, Fusion prod_Vgpgy0y55SLXjo,
  and any future Deviation Hunt subscription) — from this feed, or the Stripe connector when the task has it.
- GIFT CARD REWARDS (B 2026-12-26): $25 USD gift card of the streamer's choice. Logic shared/giftcard.js (rules in RULES; status/settle/everyone):
  5 referred streamers (referrals table) + 5 of them at 100 captures in their own channel and still running + 10 NEW PLAYERS (first-ever catch in
  the streamer's channel, then 5+ catches on 2+ Central days within 10 days, any channel incl. 24/7; traded-in specimens don't count) + 30-day
  check (max of the 5 counted streamers' readded_at||joined_at + 30 days, all still enabled). Existing referrals count (new players do NOT: they start over from 12-26). First N payouts
  (setting giftcard:cap, default 10, only raised); slots in table gift_payouts (earned/sent/rejected; rejected frees the slot), assigned by settle()
  on page views + every 10 min in bot.js, which also posts a one-time "you earned it" message in the streamer's chat when live (announced=1).
  Streamer: Hub tab /hub/giftcard (website/giftcardweb.js; lists each counted new player with first catch + catches + different days as proof of rule 4) + summary card on /hub + "!ccreferral" in chat (bot/commands.js; no "payouts left" in chat, B 12-26). Owner tracker:
  /admin/giftcards (mark sent with card/note, reject, reopen, raise limit) and /admin/giftcards/<login> (referred streamers, new players with
  Twitch account age — "new account" = made <7 days before first catch — and Exclude/Count again; setting giftcard:excluded). On For Streamers, wiki, cmdlist.
  COMPACT TRACKER (B 2026-12-26): /giftcards — one line per streamer, tap for referrals / new players / check date. Since B 2027-01-02 it is the Hub tab "Everyone's Progress" for every streamer with the game (others are sent to /hub/giftcard); payout states/counts, excluded referrals and /admin links show ONLY to the owner, and /admin/giftcards stays owner only. Places 1-10 (= giftcard:cap) are numbered, sorted by finished -> 30-day check date -> % (B 2027-01-02); the payout itself still goes to the first 10 to FINISH (settle()), a rejected one holds no place and is hidden from streamers. Test: node test/giftcard-tracker.js.
  Streamers with NO referrals are listed too as soon as they have a new player, counted or still on the way (website allProgress; B 2026-12-26).
- THROW LOG (B 2026-12-28: weekly active player = 5+ !secure throws in the week, not 1 catch): table throw_log (at = throw time, user_id,
  channel, caught 1/0), one row per throw, written when the spawn resolves (game.js resolve). activity.json "throws" = [{u,c,t,k}] (last 70 days;
  logging started 2026-12-28, nothing before). Blocked accounts' rows are deleted too. The weekly growth report switches to it once a full week exists.
- NEW PLAYERS, FIRST 5 DAYS (B 2026-12-28, extends PR #2's guaranteed first catch): for a player's first ECONOMY.newPlayerSureDays = 5 Central
  days (players.created_at day + 4) their FIRST catch of each day is guaranteed (game.js newPlayerDay / caughtToday from throw_log;
  Legendaries included, B 2026-12-28; one pending guaranteed throw at a time across chats). Every other throw = normal rate. The very first
  throw's welcome mentions it; later guaranteed throws show "🎁 new player: today's first catch is guaranteed (day N of 5)". Wiki says so.
- MAKE THE BOT A MOD (B 2026-12-27): website/modbot.js. Twitch can't prefill a chat command by link, so the "Added" page (step 1), the Streamer Hub (first card,
  above Legendary Takeover, with the reason) and under "Add Deviation Hunt to my channel" (homepage + For Streamers) have a button: /mod-bot -> Twitch approval (channel:manage:moderators) -> Helix adds the
  bot as mod. Token used once, never stored, NEVER revoked (a revocation could remove the game). Fallback: copy "/mod ..." + open their popout chat.
  Shown only to a signed-in streamer with the game whose channel is KNOWN not to have the bot as a mod: modbot.js isMod = live Twitch check (app login, 20s cache)
  -> public mod list (api.ivr.fi) -> nightly check; unknown = hidden. /health modCheck shows the source last used. Adding the game now also signs them in on the site.
- NO 24/7 PROMO IN STREAMERS' CHATS (B 2026-12-28): chat replies never mention/link the 24/7 stream (game.js allDayLink returns ""; it fed the first-throw welcome and the "!daily only works while live" reply). Don't add it back anywhere in chat.
  In its place (B 2026-12-28) both replies link the player's own Securement Pods page (game.js podsLink: <BASE_URL>/u/<login>, "View, scrap or trade your deviations").

- CREATURE PACKS (RELEASED to every streamer by B 2026-12-31; was an imbon3s-only test from 12-28): shared/packs.js + shared/packs/<id>.json (format in the file header), pictures in ext/packs/<id>/. A channel's whole
  creature list can be switched on /hub (POST /hub/pack, setting pack:<bid>); same mechanics, wallet and Pods. Default = Once Human; every streamer picks for their own channel. Env PACK_ONLY=<logins> limits it again.
  24/7 CHANNEL (B 2027-01-01): All Deviations (Once Human + Feralight mixed; was Feralight only) 11:00-14:00 and 19:00-22:00 Central, Once Human the rest (packs.js scheduled; setting "packhours" overrides).
  Takeovers + Legendary Hour on a Feralight channel spawn its 12 Legendary creatures (game.rollLegendarySpawn). Announced on For Streamers + the wiki.
  Pack ids contain "-", Once Human ids never do (packs.isPackId / MAIN_SQL). CHAMPION MARKS (B 2026-12-31): ⭐ = every Once Human deviation, 🐾 = every Feralight creature (website/champ.js + game.champMark), 👑 = the full collection with Feralight (game.champMark; the 👑 replaces the ⭐), in chat, on /top (with a key + Once Human / Feralight split) and in the 24/7 box; older notes that say "⭐ = all" mean this. FULL COLLECTION (B 2026-12-31 "make the Feralight included in the full collection"): data.collection() = Once Human + every pack creature (187 now); x/N, the ⭐, /top, the 24/7 page, /u and the Twitch panel all use it (removed creatures don't count: table pack_out, filled by packs.js). Pack creatures
  are left out of trades and fusion; /u/<login> shows them all, missing ones greyed out.
  "original" = B's own creatures shown as "Feralight" (B 2026-12-29, for now; keep the id), all combat, no fusion, Skill/Activity 1-5 but NO traits ("traits": false); all 259 loaded, from his Encyclopedia docx + pictures (768px webp). New/changed creatures = shared/ push (bot restarts). PUBLIC gallery since 2026-12-31: the Feralight tab on All Deviations, /dex#feralight (numbers + names; /feralight and /admin/packs forward there). B removed 19 on 2026-12-29 and had Claude pick 58 more + 14 household objects with a face (131, 132, 135 "and any in the same type"; must-stay objects 11 23 49 53 65 70 104 114 kept) on 2026-12-30, + Pipstryx, Poreveil, Gleambend on 2026-12-31, + 40 more the same day (B: "take out the low quality, non popular ones to cut it down to 125. Keep my original list") = 125 creatures (B's test: "work like Pokemon do" = a creature + one clear idea/power visible at a glance, loved by the public; cute alone or a recolored real animal is not enough; not judged by tier fit; his must-stay list: 1-3 5-9 11 13 15 18 21 23 26 28 45 47 49 53 65 70 74 76 78 83 84 89 90 93 98 104 105 108 114 134 136 140 150 154 157 159 165 167 168 174 180 182 183 185 193 197) ("removed": true in the JSON; NUMBERS (B 2026-12-30): what B SEES is 1..N with no gaps, worked out in packs.js from the creatures still in; the JSON "no" / picture names keep the Encyclopedia number (srcNo) and every number in THIS note is that one. When B names a number, it is the number shown: look it up with `node -e` on packs.all() (no -> srcNo) before removing anything, and all numbers of one message at once, because a removal shifts the ones after it; players who caught one keep it). To remove more, set that flag, don't delete the entry. B 2026-12-29: Fluffynox, Pyrokin, Aquarix are Legendary, Reefbastion, Mosshelix, Puffvolt, Drillmere, Capscout, Cavernawl, Umberok, Griplet, Pelagard, Silkstrider, Copperhop, Bootskulk, Crestibis, Treadling, Sapphurr, Vinetread, Siltbeak, Seasilk, Petalwade, Rimebask, Abyssflit and Cirruspaw Common, Foldwhisp, Tinkrill, Ibexar, Pearlphage, Mandivolt, Rivermask, Voxcicada, Talonspur, Duskpouch, Postmite, Rulestep, Limuvault, Dripwright, Glacibek, Pyrecoati, Bloomrusk, Turacrest and Tanglequoll Uncommon, Veilray, Tundramble, Sunstilt, Frostmaul, Tuskflare, Ceratolith, Gloomgill, Duneskarn, Thornbast, Aurorazeb and Triluxor Rare, and since 2026-12-31 (B: "just do it", more Commons) Terrabramble, Echolet, Ferrilob, Knotwarden, Venomtrill, Glacislink, Luminastel, Mufflebuoy, Reboundrel, Brinetch Common (the Encyclopedia says otherwise; the JSON is right). TIER SIZES (B 2026-12-31, overrides the older rarity lists above): most Common, then Uncommon, Rare, Epic, Legendary = 37 / 32 / 25 / 19 / 12 (Stitchwarden Legendary by B, Fracthalon made room -> Epic); keep that order (and 12 Legendaries) after any later change. TIER ODDS (B 2026-12-31 "make the legendary harder to find"): "weights" in the JSON = 42/28/18/10/2 for Feralight only (Once Human keeps 40/28/18/10/4 from rarity.js). For batches 020-026 (191-259) B lets Claude lower some rarities itself to keep the odds in order, listing every change to him (B 2026-12-30). Test: node test/packs.js.
- OBS LINKS (B 2026-12-30): For Streamers #obs lists every version (Deviation only, Countdown) as finished links: with sound, quieter (volume=40), no sound (sound=0); Progress bar and Shop never play sound;
  test links in a fold-out. Streamers must never have to put ?/& options together themselves: a new link option = a new ready-made row in obsLinksHtml (web.js). Check: node test/obs-links.js.
- SHOP PAGE (B 2026-12-30): the website Shop (Starchrom items + the Stripe "Store" box) is its own page /shop, "Shop" in the menu, no longer on /u/<login> (which has a 🛒 Shop button).
  Signed out = items and prices + sign in. Purchases still post to /u/<login>/buy and /artisan/…, then return to /shop?shop=<code>; old /u/<login>?shop=… forwards there.
- STORE CART (B 2026-12-30): /shop shows the Starchrom Shop and the card Store side by side. The Store sells the Bits packs too, at 1 Bit = 1 cent (stripe.js PRODUCTS,
  built from BITS_PACKS), + Artisan's Touch ×3. Cart = the player's browser (localStorage) -> POST /shop/checkout -> ONE Stripe Checkout -> webhook credits all of it once
  (stripe_tx: one row per item, "<session>#2"…; metadata cart "starchrom500:2,pods5:1"). Stripe refuses under $0.50, so the cart does too. Each item needs an active Stripe price with lookup key
  dh_<sku>_web and the SAME amount as shown, or checkout refuses. New Deviation Hunt Stripe products all have metadata app=deviationhunt (count them in the investor report;
  the feed's stripeSales already does). STRIPE_AUTOMATIC_TAX is off in Railway and Stripe Tax isn't set up (no head office / registrations): no sales tax is collected. Website only: never link or mention the Store in the Twitch panel. Test: node test/store-cart.js.
- ONCE HUMAN | FERALIGHT TABS (B 2026-12-31): /dex and every Securement Pods page (/u/<login>) show them as two tabs (web.js dexTabs): #feralight opens that tab, #d-<id> opens the tab that has the card (used after scrapping).
- NAME IS ONE WORD: "DeviationHunt" (B 2026-12-31), website and chat (BOT_NAME in shared/config.js). Still two words: the wiki page (its title is Deviation_Hunt), the Twitch panel zip and Stripe's payment descriptions.
- BOT RESTARTS (B 2026-12-31): push bot/ or shared/ changes only at a moment when no deviation is out on any channel and none is due for ~50s (GET /live/<login>/data: active, nextAt; the restart comes 10-45s after the push). Streamers may be live.
- LEGENDARY POOL FOR FERALIGHT (B 2026-12-31): !donate / the pool also open for pack Legendaries (dev.pack && rarity "legendary", e.g. Zenithram), not only Variations/Skins (game.js poolOpen / packLegendary); their spawn message carries the same 💰 pool line.
- CATCH TICKER (B 2026-12-31): website/ticker.js, a bar at the top of every website page: latest 15 catches from every stream scroll by; a new catch flashes green (Legendary: gold) and crosses once.
  GET /ticker.json polled every 10s; catches are held 20s so the site never beats the chat result. Website only. Test: node test/ticker.js.
- ALL DEVIATIONS OPTION (B 2027-01-01): the Hub creature list also offers "All Deviations" (packs.ALL = "all", setting pack:<bid>=all): Once Human + every pack creature, Once Human tier odds; listed FIRST but Once Human stays the default. Takeovers/Legendary Hour there roll Once Human Legendaries (variants exist); the owner's forced next spawn skips it like any pack.
- FERALIGHT TRACKING (B 2027-01-01): every creature-list switch on /hub is logged in table pack_switches (website/referralweb.js; setting packlog:since = when logging began). GET /report/feralight.json?key=<same key as activity.json> (web.js).
  scripts/feralight-report.py <key> <out.pdf> makes B's daily 6 AM PDF "Feralight Tracking": who switched to Feralight or All Deviations, when they went back and how long they stayed. Website only.
- WHERE TO PLAY SHOWS THE CREATURES (B 2027-01-01): under each streamer's name on /channels and the homepage: Once Human, 🐾 Feralight or both = what spawns there at that moment (web.js spawnsHere -> packs.forChannel; the 24/7 channel follows its hours). Nothing shown when spawns are off. Test: node test/channel-creatures.js.
- TIMER PILL OBS VERSION (B 2027-01-01): <obs link>?pill=1 (overlay.js, website only). Between spawns ONLY the "Type !secure when it shows up · m:ss" pill at the bottom (time left until the next spawn), filling up from the last spawn (next.from) to the next (next.at); offline/paused/asleep say so in it. A spawn (and the result card) shows in the space above it; while it is loose the pill turns gold and drains with "Type !secure to catch it · m:ss". Demo ?demo=pill. For Streamers #obs has its ready-made rows (sound / quieter / no sound) + a test link; test/obs-links.js checks them.
- OVERLAY GALLERY (B 2027-01-01): For Streamers #obs "Pick your overlay" = a preview of every overlay with its NAME under it + "Get the link" to that overlay's links (#ov-deviation, -countdown, -pill, -bar, -shop). Every new overlay must be added there AND in obsLinksHtml, same name in both. Test: node test/obs-links.js.
- EPIC LEGENDARY (B 2027-01-01: "Change Shatterveil to Epic Legendary. Those only show up once every 3 months" + "Also change Rebecca - Aberrant Progeny to same chance. It's even lower to capture than Chaos"): rarity "epiclegendary" (rarity.js TIERS, weight 0 = never in the normal tier roll, catch 1.5% < Chaos 2.5%, 1,000 Starchrom, pink) = Feralight Shatterveil (JSON rarity) + Rebecca's Aberrant Progeny ONLY (VARIANT.epic.only "rebecca:aberrantprogeny"; data.js markEpic sets v.epic; the same variation name on other deviations stays a normal Variation). game.js rollEpicLegend: each one spawns ONCE across the whole game every 90 days, own clock: setting "epiclegend:next:<key>" (key = dev id, or "<dev id>:<variation name>"; first time = a random moment in the 90 days from the deploy); once due, each spawn on a channel that has it gets a 1-in-25 chance, first hit claims it in a db.tx and moves next +90 days; "epiclegend:last:<key>" = {bid,at}. Never in Takeovers / Legendary Hour / referral random Legendary. Every catch is 4/4 or better (Skill and Activity each 4-5, B 2027-01-01; game.js resolve). Own chat line ("🚨💎 AN EPIC LEGENDARY…", respects surprise mode for the variation), 💎 EPIC LEGENDARY SECURED banner, !donate pool opens, OBS card says "💎 Epic Legendary…". Feralight tiers now 37/32/25/18/12 + 1 Epic Legendary. To bring one forward: set its epiclegend:next:<key> to a past time.
- WHO OWNS WHAT (B 2027-01-01): owner page /admin/owners (website/web.js): every creature, Variation and Skin (data.collection() + variants), rarest first (Epic Legendary on top), with how many players hold one right now (specimens; scrapped/fused-away not counted; no copies column, B 2027-01-01), names when 10 or fewer, search box. Website only.
- LEGENDARY 3/3 FLOOR (B 2027-01-02: "Legendaries can only be 3/3 and above now, nothing below it"): every Legendary catch (Variation, Skin, Chaos, pack Legendary) has Skill and Activity 3-5 (a roll under 3 is rerolled to 3-5; game.js resolve, next to the Epic Legendary 4/4 line). New catches only.
