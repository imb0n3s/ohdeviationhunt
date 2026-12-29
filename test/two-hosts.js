// node test/two-hosts.js — deviationhunt.com shows the site, but sign-in links go to the main address (BASE_URL)
const MAIN = process.env.TEST_MAIN || "deviationhunt.ohwikiguide.com", OTHER = MAIN === "deviationhunt.com" ? "deviationhunt.ohwikiguide.com" : "deviationhunt.com";
Object.assign(process.env, { TWITCH_CLIENT_ID: "x", TWITCH_CLIENT_SECRET: "x", ADMIN_KEY: "adminkey", DATA_DIR: "/tmp/dhtest-hosts", BASE_URL: `https://${MAIN}` });
require("fs").rmSync("/tmp/dhtest-hosts", { recursive: true, force: true }); require("fs").mkdirSync("/tmp/dhtest-hosts", { recursive: true });
const assert = require("assert"), http = require("http");
const web = require("../website/web"), data = require("../shared/data");
(async () => {
  await data.refresh?.();
  const db = require("../shared/db"); db.saveBotAccount({ user_id: "9", login: "ohdeviationhunt", access_token: "a", refresh_token: "r", expires_at: Date.now() + 1e7 });
  const srv = web.createApp({ spawns: { live: new Set(), streamInfo: new Map(), active: new Map() }, channelCount: 0 }).listen(0);
  const get = (host, path) => new Promise((ok, no) => http.get({ port: srv.address().port, path, headers: { Host: host } }, (r) => { let b = ""; r.on("data", (d) => b += d).on("end", () => ok({ status: r.statusCode, h: r.headers, b })); }).on("error", no));
  for (const p of ["/login?next=%2Fu%2Falice", "/login", "/logout", "/mod-bot?from=hub", "/auth/twitch?action=add", "/auth/twitch?action=remove"]) {
    let r = await get(OTHER, p); assert.equal(r.status, 302, p); assert.equal(r.h.location, `https://${MAIN}${p}`); assert.ok(!r.h["set-cookie"], p);
    r = await get(MAIN, p); assert.ok(!String(r.h.location).startsWith(`https://${MAIN}`), "no loop: " + p);
    if (/^\/(login|auth|mod)/.test(p)) { assert.match(r.h.location, /^https:\/\/id\.twitch\.tv/); assert.ok(r.h["set-cookie"]); }
  }
  console.log("sign-in links hop to the main address, and work there");
  let r = await get(OTHER, "//evil.example/login"); assert.ok(!/^(https?:)?\/\/evil/.test(r.h.location || ""));
  for (const host of [MAIN, OTHER]) for (const p of ["/", "/commands", "/channels", "/dex"]) { r = await get(host, p); assert.equal(r.status, 200, host + p); assert.equal(r.h.link, `<https://${MAIN}${p}>; rel="canonical"`); }
  console.log("pages open on both, main address marked for Google");
  for (const p of ["/api/stats", "/panel/panel.js"]) { r = await get(OTHER, p); assert.equal(r.status, 200, p); assert.ok(!r.h.link); }
  console.log("ok"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
