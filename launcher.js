// launcher.js — what the server starts. Runs the Twitch bot and the website as two separate programs and updates each on
// its own when main changes on GitHub, so changing one never touches the other:
//
//   website/ ext/ scripts/   -> only the website updates. The new one starts next to the old one and visitors are moved
//                               over once it answers, so the site has no downtime. The bot is not touched.
//   bot/                     -> only the bot restarts. The website stays up.
//   shared/                  -> both (game rules, prices, database: both programs use them).
//   launcher.js, package*.json, Dockerfile, railway.json -> Railway redeploys everything.
//   docs/ test/ *.md         -> nothing restarts.
//
// A new version that doesn't start is dropped and the running one stays. AUTO_UPDATE=0 turns updates from GitHub off.
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawn, execFile } = require("child_process");

const APP = __dirname;
const PORT = Number(process.env.PORT || 3000);
const REPO = process.env.UPDATE_REPO || "https://github.com/imb0n3s/ohdeviationhunt.git";
const BRANCH = process.env.UPDATE_BRANCH || "main";
const EVERY_MS = Number(process.env.UPDATE_SECONDS || 30) * 1000;
const AUTO = process.env.AUTO_UPDATE !== "0";
const RELEASES = process.env.RELEASES_DIR || path.join(os.tmpdir(), "dh-releases");
const START_LIMIT_MS = 90000;
const PARTS = { bot: ["bot", "shared"], website: ["website", "shared", "ext", "scripts"] };
const SERVER_FILES = ["launcher.js", "package.json", "package-lock.json", "Dockerfile", "railway.json"];
const LINK = { DH_LINK_KEY: crypto.randomBytes(24).toString("hex"), DH_LINK_PORT: String(process.env.DH_LINK_PORT || 3901) };

const log = (...a) => console.log("[launcher]", ...a);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let stopping = false;

// ---------- versions ----------
function files(root, rel) {
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) return [];
  if (!fs.statSync(p).isDirectory()) return [rel];
  return fs.readdirSync(p).sort().flatMap((f) => files(root, path.join(rel, f)));
}
function hash(root, list) {
  const h = crypto.createHash("sha256");
  for (const f of list.flatMap((x) => files(root, x))) if (!f.endsWith("-fallback.json")) h.update(f + "\0").update(fs.readFileSync(path.join(root, f))).update("\0");
  return h.digest("hex");
}
// the *-fallback.json wiki snapshots don't count: the programs refresh them by themselves
const release = (dir, sha) => ({ dir, sha, bot: hash(dir, PARTS.bot), website: hash(dir, PARTS.website), server: hash(dir, SERVER_FILES) });

const git = (args, cwd) => new Promise((resolve, reject) => {
  execFile("git", args, { cwd, timeout: 60000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }, (e, out, err) => (e ? reject(new Error(`git ${args[0]}: ${(err || e.message).trim().slice(0, 200)}`)) : resolve(out.trim())));
});
const latestSha = async () => {
  const sha = (await git(["ls-remote", REPO, `refs/heads/${BRANCH}`])).split(/\s/)[0];
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("no such branch on GitHub");
  return sha;
};
async function download() {
  fs.mkdirSync(RELEASES, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(RELEASES, "new-"));
  try {
    await git(["clone", "-q", "--depth", "1", "--single-branch", "--branch", BRANCH, "--filter=blob:none", "--no-checkout", REPO, tmp]);
    await git(["sparse-checkout", "set", "--no-cone", ...["bot", "website", "shared", "ext", "scripts"].map((d) => `/${d}/`), ...SERVER_FILES.map((f) => `/${f}`)], tmp);
    await git(["checkout", "-q", BRANCH], tmp);
    const sha = await git(["rev-parse", "HEAD"], tmp);
    fs.rmSync(path.join(tmp, ".git"), { recursive: true, force: true });
    const dir = path.join(RELEASES, `${sha.slice(0, 12)}-${Date.now().toString(36)}`);
    fs.renameSync(tmp, dir);
    fs.symlinkSync(path.join(APP, "node_modules"), path.join(dir, "node_modules"));
    return release(dir, sha);
  } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
}

// ---------- running programs ----------
function start(part, rel, env) {
  const child = spawn(process.execPath, [path.join(rel.dir, part, part === "bot" ? "bot.js" : "server.js")], { cwd: rel.dir, stdio: "inherit", env: { ...process.env, ...LINK, DH_RELEASE: rel.sha || "", ...env } });
  child.gone = new Promise((r) => { child.once("exit", (code, sig) => { child.over = true; r(sig || code); }); child.once("error", (e) => { child.over = true; r(e.message); }); });
  return child;
}
async function stop(child, limit = 12000) {
  if (!child || child.over) return;
  child.kill("SIGTERM");
  await Promise.race([child.gone, wait(limit)]);
  if (!child.over) { child.kill("SIGKILL"); await child.gone; }
}
function answers(port, url) {
  return new Promise((resolve) => {
    const r = http.get({ host: "127.0.0.1", port, path: url, agent: false, headers: { "x-dh-key": LINK.DH_LINK_KEY } }, (res) => { res.resume(); resolve(res.statusCode === 200); });
    r.setTimeout(3000, () => r.destroy()); r.on("error", () => resolve(false));
  });
}
async function comesUp(child, port, url) {
  const until = Date.now() + START_LIMIT_MS;
  while (Date.now() < until && !child.over && !stopping) { if (await answers(port, url)) return !child.over; await wait(250); }
  return false;
}

const run = { bot: null, website: null }; // { child, rel, port? }
const freePort = () => new Promise((resolve, reject) => { const s = http.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); s.on("error", reject); });

// restart a program that stops by itself, a little slower each time
function watch(part, r) {
  r.child.gone.then(async (why) => {
    if (stopping || run[part] !== r || r.replacing) return;
    const ran = Date.now() - r.at;
    r.fails = ran > 5 * 60e3 ? 1 : (r.fails || 0) + 1;
    const pause = Math.min(30000, 1000 * 2 ** (r.fails - 1));
    log(`${part} stopped (${why}); starting it again in ${pause / 1000}s`);
    await wait(pause);
    await exclusive(async () => {
      if (stopping || run[part] !== r) return;
      const next = { ...r, at: Date.now() };
      next.child = start(part, r.rel, part === "website" ? { DH_WEB_PORT: String(r.port) } : {});
      run[part] = next; watch(part, next);
    });
  });
}
const begin = (part, rel, child, extra = {}) => { const r = { child, rel, at: Date.now(), ...extra }; run[part] = r; watch(part, r); return r; };

// the new website starts beside the old one; visitors move over when it answers
async function updateWebsite(rel) {
  const port = await freePort(), child = start("website", rel, { DH_WEB_PORT: String(port) });
  if (!(await comesUp(child, port, "/health"))) { await stop(child); return false; }
  const old = run.website;
  begin("website", rel, child, { port });
  if (old) { old.replacing = true; stop(old.child); }
  return true;
}
// only one bot may run at a time (two would answer every message twice)
async function updateBot(rel) {
  const old = run.bot;
  if (old) { old.replacing = true; await stop(old.child); }
  const child = start("bot", rel);
  if (await comesUp(child, Number(LINK.DH_LINK_PORT), "/ready")) { begin("bot", rel, child); return true; }
  await stop(child);
  if (old && !stopping) { log("putting the previous bot version back"); begin("bot", old.rel, start("bot", old.rel)); }
  return false;
}

// one update / restart at a time
let queue = Promise.resolve();
const exclusive = (fn) => (queue = queue.then(fn, fn).catch((e) => log("error:", e.message)));

// ---------- updates from GitHub ----------
let seen = null, server = null;
const bad = { bot: null, website: null };
async function check() {
  const sha = await latestSha();
  if (sha === seen || sha === check.told) return;
  const rel = await download();
  if (rel.server !== server) { log(`${rel.sha.slice(0, 7)} changes the server itself: waiting for Railway to redeploy`); check.told = rel.sha; fs.rmSync(rel.dir, { recursive: true, force: true }); return; }
  seen = rel.sha;
  const todo = ["website", "bot"].filter((p) => run[p] && rel[p] !== run[p].rel[p] && rel[p] !== bad[p]);
  if (!todo.length) log(`${rel.sha.slice(0, 7)}: nothing to restart`);
  for (const p of todo) {
    const t = Date.now(), ok = await (p === "bot" ? updateBot : updateWebsite)(rel);
    if (!ok) bad[p] = rel[p];
    log(ok ? `${rel.sha.slice(0, 7)}: ${p} updated in ${((Date.now() - t) / 1000).toFixed(1)}s${todo.length === 1 ? ` (${p === "bot" ? "website" : "bot"} not touched)` : ""}` : `${rel.sha.slice(0, 7)}: the new ${p} did not start — keeping the version that works`);
  }
  const used = new Set([run.bot?.rel.dir, run.website?.rel.dir].map((d) => d && path.resolve(d)));
  for (const d of fs.readdirSync(RELEASES)) if (!used.has(path.resolve(RELEASES, d))) fs.rm(path.join(RELEASES, d), { recursive: true, force: true }, () => {});
}

// ---------- front door ----------
const proxyAgent = new http.Agent({ keepAlive: true, maxSockets: 256 });
const front = http.createServer((req, res) => {
  const w = run.website;
  const fail = () => { if (res.headersSent) return res.destroy(); res.writeHead(503, { "Content-Type": "text/html; charset=utf-8", "Retry-After": "5", "Cache-Control": "no-store" }); res.end("<!doctype html><meta http-equiv=refresh content=5><title>Deviation Hunt</title><p style='font-family:sans-serif'>Deviation Hunt is starting up. This page reloads by itself.</p>"); };
  if (!w) return fail();
  const safe = req.method === "GET" || req.method === "HEAD";
  const go = (port, retried) => {
    // anything that changes data gets its own connection: a reused one could be closing and lose it
    const up = http.request({ host: "127.0.0.1", port, method: req.method, path: req.url, headers: req.headers, agent: safe ? proxyAgent : false }, (r) => { res.writeHead(r.statusCode, r.rawHeaders.length ? pairs(r.rawHeaders) : r.headers); r.pipe(res); r.on("error", () => res.destroy()); });
    up.on("error", (e) => { if (safe && !retried && !res.headersSent && run.website) return setTimeout(() => go(run.website.port, true), 100); if (!res.destroyed) { console.warn(`[launcher] ${req.method} ${req.url.split("?")[0]}: ${e.message}`); fail(); } });
    res.on("close", () => { if (!res.writableFinished) up.destroy(); });
    if (safe) up.end(); else req.pipe(up);
  };
  go(w.port, false);
});
// keeps repeated headers (several Set-Cookie) and drops the ones that only concern our own connection
function pairs(raw) {
  const out = {};
  for (let i = 0; i < raw.length; i += 2) { const k = raw[i], l = k.toLowerCase(); if (l === "connection" || l === "keep-alive" || l === "transfer-encoding") continue; out[k] = k in out ? [].concat(out[k], raw[i + 1]) : raw[i + 1]; }
  return out;
}
front.keepAliveTimeout = 65000;

async function main() {
  const image = release(APP, process.env.RAILWAY_GIT_COMMIT_SHA || null);
  server = image.server;
  let first = image;
  if (AUTO) {
    // a restart long after the last Railway deploy must not bring back old code: start from what's on GitHub now
    try {
      const sha = await latestSha();
      if (sha !== image.sha) { const rel = await download(); if (rel.server === server) first = rel; }
      if (first.sha === sha) seen = sha;
    } catch (e) { log("can't reach GitHub, starting the built-in version:", e.message); }
  }
  log(`starting ${first.sha ? first.sha.slice(0, 7) : "local version"}: bot + website`);
  front.listen(PORT, () => log(`port ${PORT}`));
  await exclusive(async () => {
    const [b, w] = await Promise.all([updateBot(first), updateWebsite(first)]);
    if (stopping) return;
    if (!b && first !== image) { bad.bot = first.bot; log("the newest bot did not start; using the built-in version"); }
    if (!w && first !== image) { bad.website = first.website; log("the newest website did not start; using the built-in version"); }
    // no version to fall back to: keep trying the built-in one
    if (!b) begin("bot", image, start("bot", image));
    if (!w) { const port = await freePort(); begin("website", image, start("website", image, { DH_WEB_PORT: String(port) }), { port }); }
  });
  if (!AUTO) return;
  let trouble = "";
  for (;;) {
    await wait(EVERY_MS);
    await exclusive(() => check().then(() => { trouble = ""; }, (e) => { if (e.message !== trouble) log("update check:", e.message); trouble = e.message; }));
  }
}

for (const s of ["SIGTERM", "SIGINT"]) process.on(s, async () => {
  if (stopping) return; stopping = true;
  log("stopping"); front.close();
  await Promise.all([stop(run.bot?.child, 5000), stop(run.website?.child, 8000)]);
  process.exit(0);
});
process.on("unhandledRejection", (e) => console.error("[launcher] unhandledRejection:", e));
main().catch((e) => { console.error(e); process.exit(1); });
