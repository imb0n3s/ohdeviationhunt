// node test/modbot.js — "Make the bot a mod": Twitch approval -> mod, every failure, nothing stored, nothing revoked
Object.assign(process.env, { TWITCH_CLIENT_ID: "x", TWITCH_CLIENT_SECRET: "x", ADMIN_KEY: "adminkey", DATA_DIR: "/tmp/dhtest-modbot", BASE_URL: "http://127.0.0.1:3994" });
require("fs").rmSync("/tmp/dhtest-modbot", { recursive: true, force: true });
const crypto = require("crypto"), assert = require("assert"), real = globalThis.fetch;
let user = { id: "20", login: "streamy", display_name: "Streamy" }, reply = [204, ""], modsNow = new Set(), helixDown = false, pub = null, calls = [], checks = 0, joins = 0;
globalThis.fetch = async (u, o = {}) => {
  u = String(u); if (u.includes("ivr.fi")) return pub ? Response.json({ mods: pub.map((login) => ({ login })) }) : new Response("", { status: 500 }); if (!u.includes("twitch.tv")) return real(u, o);
  calls.push(`${o.method || "GET"} ${u}`);
  if (u.endsWith("/oauth2/token")) return Response.json({ access_token: "SECRETTOKEN", refresh_token: "SECRETREFRESH", expires_in: 9 });
  if (u.includes("/moderation/channels")) return helixDown ? new Response("no", { status: 401 }) : Response.json({ data: [...modsNow].map((broadcaster_id) => ({ broadcaster_id })), pagination: {} });
  if (u.includes("/helix/users")) return Response.json({ data: [user] });
  if (u.includes("/moderation/moderators")) { assert.equal(o.headers.Authorization, "Bearer SECRETTOKEN"); return new Response(reply[0] === 204 ? null : reply[1], { status: reply[0] }); }
  throw new Error("unexpected " + u);
};
const web = require("../website/web"), db = require("../shared/db");
const sign = (d) => { const b = Buffer.from(JSON.stringify(d)).toString("base64url"); return `${b}.${crypto.createHmac("sha256", "adminkey").update(b).digest("base64url")}`; };
const sess = (uid, login) => "dh_user=" + sign({ purpose: "session", uid, login, exp: Date.now() + 1e8, ts: Date.now() });
(async () => {
  const B = "http://127.0.0.1:3994", pool = { spawns: { live: new Set(), streamInfo: new Map(), active: new Map() }, channelCount: 0, modcheck: () => checks++, join: async () => joins++, refreshLive() {} };
  const srv = web.createApp(pool).listen(3994);
  db.saveBotAccount({ user_id: "900", login: "ohdeviationhunt", access_token: "a", refresh_token: "r", expires_at: Date.now() + 9e8 });
  const get = async (p, c = "") => { const r = await real(B + p, { headers: { Cookie: c }, redirect: "manual" }); return { s: r.status, l: r.headers.get("location"), c: (r.headers.get("set-cookie") || "").split(";")[0], t: await r.text() }; };
  const start = async (p) => { const r = await get(p), u = new URL(r.l); return { u, back: (q, c = "") => get(`/auth/callback?${q}&state=${encodeURIComponent(u.searchParams.get("state"))}`, [r.c, c].filter(Boolean).join("; ")) }; };
  const S = sess("20", "streamy"), CARD = /isn't a mod in your chat yet/;
  // adding the game asks for nothing new, and its page offers the button
  let a = await start("/auth/twitch?action=add"); assert.equal(a.u.searchParams.get("scope"), "channel:bot");
  let r = await a.back("code=1"); assert.match(r.t, /Added to Streamy/); assert.match(r.t, /href="\/mod-bot"/); assert.match(r.t, /twitch\.tv\/popout\/streamy\/chat/); assert.match(r.t, /data-cmd="\/mod ohdeviationhunt"/);
  if (process.env.KEEP) require("fs").writeFileSync("/tmp/added.html", r.t);
  assert.match((await get("/hub", S)).t, CARD);
  // approve -> modded, page shows the remaining steps
  let m = await start("/mod-bot"); assert.equal(m.u.searchParams.get("scope"), "channel:bot channel:manage:moderators");
  calls = []; r = await m.back("code=1"); assert.match(r.t, /Done! The bot is a mod/); assert.match(r.t, /OBS overlay/); assert.doesNotMatch(r.t, /href="\/mod-bot"/);
  assert.ok(calls.some((c) => c === "POST https://api.twitch.tv/helix/moderation/moderators?broadcaster_id=20&user_id=900")); assert.ok(!calls.some((c) => /revoke/.test(c))); assert.equal(checks, 1); assert.equal(joins, 1); assert.match(r.c, /^dh_user=/);
  assert.doesNotMatch((await get("/hub", S)).t, CARD);
  // the check is live: hidden while the bot is a mod, back when it isn't, and only ever for that streamer
  const now = Date.now; const later = (ms) => { const t = Date.now() + ms; Date.now = () => now() - now() + t; };
  const PAGES = ["/", "/streamers", "/hub"], shown = async (c) => { const o = []; for (const p of PAGES) o.push(/Make the bot a mod/.test((await get(p, c)).t)); return o.join(); };
  later(61000); assert.equal(await shown(S), "true,true,true"); // unmodded since
  if (process.env.KEEP) for (const [n, p] of [["home", "/"], ["streamers", "/streamers"], ["hub", "/hub"]]) require("fs").writeFileSync(`/tmp/mod-${n}.html`, (await get(p, S)).t);
  const hub = (await get("/hub", S)).t; assert.ok(hub.indexOf("Make the bot a mod") < hub.indexOf("Why you need to") && hub.indexOf("Why you need to") < hub.indexOf("Legendary Takeover hours:"));
  modsNow.add("20"); later(21000); assert.equal(await shown(S), "false,false,false"); // typed /mod in chat
  assert.match((await (await start("/auth/twitch?action=add")).back("code=1")).t, /Added to Streamy[\s\S]*Mod the bot:<\/b> ✅ done/);
  modsNow.clear(); later(21000); assert.equal(await shown(""), "false,false,false"); assert.equal(await shown(sess("3", "viewer")), "false,false,false");
  helixDown = true; pub = ["ohdeviationhunt"]; later(21000); assert.equal(await shown(S), "false,false,false"); pub = ["x"]; assert.equal(await shown(S), "true,true,true"); // Twitch check down: public list
  pub = null; assert.equal(await shown(S), "false,false,false"); // nobody can say: no nagging
  const last = (missing) => db.setSetting("modcheck:last", JSON.stringify({ at: Date.now() + 1000, checked: 1, modded: 0, missing }));
  last([{ login: "streamy" }]); assert.equal(await shown(S), "true,true,true"); last([]); assert.equal(await shown(S), "false,false,false");
  helixDown = false; Date.now = now;
  // from the Hub: already a mod counts as done
  reply = [400, `{"message":"user is already a mod"}`]; m = await start("/mod-bot?from=hub"); r = await m.back("code=1"); assert.match(decodeURIComponent(r.l), /^\/hub\?ok=1&m=Done!/);
  // failures explain themselves
  for (const [st, body, re] of [[422, "vip", /\/unvip ohdeviationhunt/], [400, `{"message":"user is banned"}`, /\/unban/], [401, "x", /Authorize/], [500, "x", /didn't answer as expected/]]) { reply = [st, body]; r = await (await start("/mod-bot?from=hub")).back("code=1"); assert.match(r.t, re); assert.match(r.t, /\/mod ohdeviationhunt/); }
  calls = []; r = await (await start("/mod-bot")).back("error=access_denied&error_description=no", S); assert.match(r.t, /nothing was changed/); assert.match(r.t, /popout\/streamy/); assert.equal(calls.length, 0);
  assert.match((await (await start("/auth/twitch?action=add")).back("error=access_denied&error_description=no")).t, /Cancelled/);
  // someone else's account, forged state
  user = { id: "77", login: "other", display_name: "Other" }; calls = []; r = await (await start("/mod-bot")).back("code=1"); assert.equal(r.s, 400); assert.match(r.t, /have the game yet/); assert.ok(!calls.some((c) => /moderators/.test(c)));
  assert.match((await get("/auth/callback?code=1&state=" + sign({ purpose: "mod", ts: Date.now() }))).t, /Login expired/);
  // nothing from the streamer's login is kept
  db.raw.pragma("wal_checkpoint(TRUNCATE)"); assert.ok(!require("fs").readFileSync("/tmp/dhtest-modbot/deviation-hunt.sqlite").includes("SECRET"));
  assert.match((await get("/streamers")).t, /click here to mod the bot/);
  console.log("mod button checks passed"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
