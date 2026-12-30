// node test/two-hosts.js — the site lives on MAIN (BASE_URL); the other address forwards its pages, but answers what programs load
const MAIN = process.env.TEST_MAIN || "deviationhunt.com", OTHER = MAIN === "deviationhunt.com" ? "deviationhunt.ohwikiguide.com" : "deviationhunt.com", OLD = "deviationhunt.ohwikiguide.com";
Object.assign(process.env, { TWITCH_CLIENT_ID: "x", TWITCH_CLIENT_SECRET: "x", ADMIN_KEY: "adminkey", DATA_DIR: "/tmp/dhtest-hosts", BASE_URL: `https://${MAIN}` });
require("fs").rmSync("/tmp/dhtest-hosts", { recursive: true, force: true }); require("fs").mkdirSync("/tmp/dhtest-hosts", { recursive: true });
const assert = require("assert"), http = require("http");
const web = require("../website/web"), data = require("../shared/data");
(async () => {
  await data.refresh?.();
  const db = require("../shared/db"), cfg = require("../shared/config"); db.saveBotAccount({ user_id: "9", login: "deviationhunt", access_token: "a", refresh_token: "r", expires_at: Date.now() + 1e7 });
  db.addChannel({ broadcaster_id: "9", login: "deviationhunt", display_name: "DeviationHunt", joined_via: "bot" });
  const code = require("../shared/obslink").codeFor("9");
  const srv = web.createApp({ spawns: { live: new Set(), streamInfo: new Map(), active: new Map(), nextAt: new Map(), nextFrom: new Map() }, channelCount: 0 }).listen(0);
  const get = (host, path, method = "GET") => new Promise((ok, no) => http.request({ port: srv.address().port, path, method, headers: { Host: host } }, (r) => { let b = ""; r.on("data", (d) => b += d).on("end", () => ok({ status: r.statusCode, h: r.headers, b })); }).on("error", no).end());
  for (const p of ["/", "/commands", "/channels?x=1", "/dex", "/u/alice", "/hub", "/hub/news", "/r/imbon3s", "/fusion", "/streamers", "/admin/spawn", "/setup", "/login?next=%2Fu%2Falice", "/login", "/logout", "/mod-bot?from=hub", "/auth/twitch?action=add", "/sitemap.xml", "/lives", "//evil.example/login"]) {
    const r = await get(OTHER, p); assert.equal(r.status, 301, p); assert.equal(r.h.location, `https://${MAIN}/${p.replace(/^\/+/, "")}`); assert.equal(r.h["cache-control"], "no-store"); assert.ok(!r.h["set-cookie"], p);
    const m = await get(MAIN, p); assert.ok(!String(m.h.location || "").startsWith(`https://${MAIN}`), "no loop: " + p);
  }
  console.log("pages and sign-in links forward to the main address, no loops");
  for (const p of ["/login", "/auth/twitch?action=add"]) { const r = await get(MAIN, p); assert.match(r.h.location, /^https:\/\/id\.twitch\.tv/); assert.ok(r.h.location.includes(encodeURIComponent(`https://${MAIN}/auth/callback`))); assert.ok(r.h["set-cookie"]); }
  for (const h of [MAIN, OTHER]) for (const p of [`/obs-source/${code}`, `/obs-source/${code}?countdown=1`, `/obs-source/${code}/bar`, `/obs-source/${code}/state`, "/obs-shop", "/obs-shop/data", "/live/deviationhunt", "/live/ohdeviationhunt", "/live/deviationhunt/data", "/panel/panel.js", "/panel/dh-alert.wav", "/ext/commands", "/ext/bitsshop", "/api/stats", "/report/activity.json", "/auth/callback"]) {
    const r = await get(h, p); assert.ok(![301, 302].includes(r.status) || !String(r.h.location).startsWith("https://" + MAIN), h + p + " " + r.status); if (/^\/(obs|live|panel|api)/.test(p)) assert.equal(r.status, 200, h + p);
  }
  assert.notEqual((await get(OTHER, "/stripe/webhook", "POST")).status, 301);
  console.log("OBS links, 24/7 page, panel, Stripe and reports answer on both");
  const r = await get(MAIN, "/commands"); assert.equal(r.h.link, `<https://${MAIN}/commands>; rel="canonical"`);
  const cmds = (await get(OLD, "/ext/commands")).b; assert.ok(!/ohwikiguide|deviationhunt\.com|https?:/i.test(cmds), "panel text has an address");
  // what the panel is sent only has the address Twitch allows
  const jwt = require("crypto"), ext = require("../website/extension");
  const app = require("express")(); ext.mount(app); app.get("/ext/t", (q, s) => s.json({ shop: require("../shared/shop").catalog() }));
  const s2 = app.listen(0), t = await (await fetch(`http://127.0.0.1:${s2.address().port}/ext/t`)).json();
  assert.ok(t.shop.length); for (const i of t.shop) assert.ok(i.icon.startsWith(`https://${OLD}/panel/`), i.icon);
  console.log("panel pictures keep the allowed address"); console.log("ok"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
