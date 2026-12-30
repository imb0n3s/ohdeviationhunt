// node test/store-cart.js — the card Store: cart -> one Stripe payment -> everything credited once (B 2026-12-30). Fake Stripe.
Object.assign(process.env, { TWITCH_CLIENT_ID: "x", TWITCH_CLIENT_SECRET: "x", ADMIN_KEY: "adminkey", DATA_DIR: "/tmp/dhtest-cart", BASE_URL: "http://127.0.0.1:3992", STRIPE_SECRET_KEY: "rk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x", STRIPE_AUTOMATIC_TAX: "0" });
require("fs").rmSync("/tmp/dhtest-cart", { recursive: true, force: true });
const crypto = require("crypto"), assert = require("assert"), fs = require("fs"), real = globalThis.fetch, B = process.env.BASE_URL;
let sent = [], wrong = false;
globalThis.fetch = async (u, o = {}) => {
  u = String(u); if (u.startsWith(B)) return real(u, o);
  if (u.includes("api.stripe.com/v1/prices")) return Response.json({ data: new URL(u).searchParams.getAll("lookup_keys[]").map((k) => { const x = Object.values(S.PRODUCTS).find((y) => y.lookupKey === k); return { id: "price_" + k, lookup_key: k, unit_amount: x.cents + (wrong ? 1 : 0) }; }) });
  if (u.includes("/checkout/sessions")) { sent.push(Object.fromEntries(new URLSearchParams(o.body))); return Response.json({ url: "https://checkout.stripe.com/c/x" }); }
  return new Response("", { status: 500 });
};
const web = require("../website/web"), S = require("../website/stripe"), game = require("../shared/game"), db = require("../shared/db");
const sign = (d) => { const b = Buffer.from(JSON.stringify(d)).toString("base64url"); return `${b}.${crypto.createHmac("sha256", "adminkey").update(b).digest("base64url")}`; };
const sess = (uid, login) => "dh_user=" + sign({ purpose: "session", uid, login, exp: Date.now() + 1e8, ts: Date.now() });
(async () => {
  web.createApp({ spawns: { live: new Set(), streamInfo: new Map(), active: new Map() }, channelCount: 0 }).listen(3992);
  game.loadPlayer("A", "alice", "Alice"); const A = sess("A", "alice");
  const cents = Object.fromEntries(Object.entries(S.PRODUCTS).map(([k, v]) => [k, v.cents]));
  assert.deepEqual(cents, { artisan3: 299, starchrom25: 5, starchrom125: 25, starchrom250: 50, starchrom500: 100, starchrom2500: 500, starchrom5000: 1000, starchrom10000: 2000, starchrom17500: 3500, pods5: 50 });
  const pay = async (cart, c = A, h = {}) => { const r = await real(B + "/shop/checkout", { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: c, ...h }, body: new URLSearchParams({ cart: typeof cart === "string" ? cart : JSON.stringify(cart) }) }); return [r.status, r.headers.get("location") || ""]; };
  // refused before Stripe is ever asked
  for (const bad of ["", "x", "{}", [], [{ id: "nope", qty: 1 }], [{ id: "constructor", qty: 1 }], [{ id: "pods5", qty: 0 }], [{ id: "pods5", qty: -3 }], [{ id: "pods5", qty: 1.5 }], [{ id: "pods5", qty: 21 }], [{ id: "pods5", qty: 1 }, { id: "pods5", qty: 1 }], [{ id: "starchrom25", qty: 9 }]]) assert.match((await pay(bad))[1], /shop=stripe_cart/, JSON.stringify(bad));
  assert.match((await pay([{ id: "pods5", qty: 1 }], ""))[1], /signin/); assert.match((await pay([{ id: "pods5", qty: 1 }], sess("Z", "zed")))[1], /signin/);
  assert.equal((await pay([{ id: "pods5", qty: 1 }], A, { Origin: "https://evil.example" }))[0], 403);
  wrong = true; assert.match((await pay([{ id: "pods5", qty: 1 }]))[1], /stripe_err/); wrong = false; assert.equal(sent.length, 0);
  // one payment for the whole cart; prices sent by the browser are ignored
  assert.equal((await pay([{ id: "starchrom500", qty: 2, cents: 1 }, { id: "pods5", qty: 3 }, { id: "artisan3", qty: 2 }]))[1], "https://checkout.stripe.com/c/x");
  const f = sent[0]; assert.equal(f["metadata[cart]"], "starchrom500:2,pods5:3,artisan3:2"); assert.equal(f["line_items[0][price]"], "price_dh_starchrom500_web"); assert.equal(f["line_items[0][quantity]"], "2"); assert.equal(f["line_items[2][price]"], "price_artisan3_web"); assert.equal(f["line_items[3][price]"], undefined); assert.equal(f["automatic_tax[enabled]"], undefined);
  // webhook
  const hook = async (o, bad) => { const raw = JSON.stringify({ type: "checkout.session.completed", data: { object: { mode: "payment", payment_status: "paid", currency: "usd", ...o } } }), t = Math.floor(Date.now() / 1000); const r = await real(B + "/stripe/webhook", { method: "POST", body: raw, headers: { "stripe-signature": `t=${t},v1=${crypto.createHmac("sha256", bad ? "no" : "whsec_x").update(`${t}.${raw}`).digest("hex")}` } }); return r.status; };
  const state = () => { const p = game.loadPlayer("A"); return [p.starchrom, p.extra_cap || 0, S.artisanLeft("A")]; }, [s0, c0, a0] = state();
  const paid = { id: "cs_1", amount_total: 948, metadata: { uid: "A", cart: f["metadata[cart]"] } };
  assert.equal(await hook(paid, true), 400); await hook({ ...paid, payment_status: "unpaid" }); assert.deepEqual(state(), [s0, c0, a0]);
  await hook(paid); await hook(paid); await hook(paid); assert.deepEqual(state(), [s0 + 1000, c0 + 15, a0 + 6]); // once, however often Stripe repeats it
  const tx = db.raw.prepare("SELECT session_id s, item i, qty q, amount_cents c FROM stripe_tx ORDER BY rowid").all(); assert.deepEqual(tx, [{ s: "cs_1", i: "starchrom500", q: 2, c: 200 }, { s: "cs_1#2", i: "pods5", q: 3, c: 150 }, { s: "cs_1#3", i: "artisan3", q: 6, c: 598 }]);
  assert.equal(db.raw.prepare("SELECT what FROM purchase_log ORDER BY id DESC").get().what, "2 × 500 Starchrom + 3 × +5 Securement Pod space + 2 × Artisan's Touch ×3 (website)");
  await hook({ id: "cs_old", amount_total: 299, metadata: { uid: "A", item: "artisan3" } }); assert.equal(state()[2], a0 + 9); // started before the cart
  await hook({ id: "cs_gift", amount_total: 500, metadata: {} }); await hook({ id: "cs_x", metadata: { uid: "A", cart: "pods5:999" } }); assert.deepEqual(state(), [s0 + 1000, c0 + 15, a0 + 9]); // OHWikiGuide donations: not ours
  const page = async (c) => (await real(B + "/shop", { headers: { Cookie: c } })).text();
  const mine = await page(A), out = await page(""); assert.match(mine, /class="shop2"/); assert.match(mine, /id="cart"/); assert.doesNotMatch(mine, /sales tax/); assert.match(out, /id="store"/); assert.doesNotMatch(out, /id="cart"/);
  console.log("store cart checks passed"); if (process.env.KEEP) { fs.writeFileSync("/tmp/cookie", A); return; } process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
