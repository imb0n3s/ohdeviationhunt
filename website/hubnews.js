// hubnews.js — the News tab of the Streamer Hub (B 2026-12-26). B (OWNER_LOGINS) writes, edits and deletes posts on the page
// itself; streamers get a red "N new" on the tab, a banner in the Hub, and a red "Streamer Hub" in the menu of every page until they open News.
const db = require("../shared/db");

db.raw.exec(`
CREATE TABLE IF NOT EXISTS hub_news (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL, edited_at INTEGER);
CREATE TABLE IF NOT EXISTS hub_news_seen (user_id TEXT PRIMARY KEY, last_id INTEGER NOT NULL);`);
const Q = {
  list: db.raw.prepare(`SELECT * FROM hub_news ORDER BY id DESC LIMIT 100`),
  get: db.raw.prepare(`SELECT * FROM hub_news WHERE id=?`),
  add: db.raw.prepare(`INSERT INTO hub_news (title, body, at) VALUES (?,?,?)`),
  edit: db.raw.prepare(`UPDATE hub_news SET title=?, body=?, edited_at=? WHERE id=?`),
  del: db.raw.prepare(`DELETE FROM hub_news WHERE id=?`),
  seen: db.raw.prepare(`SELECT last_id FROM hub_news_seen WHERE user_id=?`),
  setSeen: db.raw.prepare(`INSERT INTO hub_news_seen (user_id, last_id) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET last_id=MAX(last_id, excluded.last_id)`),
};
const TITLE_MAX = 120, BODY_MAX = 5000;

// posts this streamer hasn't opened yet, newest first (never opened News = everything since they added the game)
function unread(uid) {
  const s = Q.seen.get(uid), since = s ? 0 : db.getChannel(uid)?.joined_at || 0;
  return Q.list.all().filter((n) => n.id > (s ? s.last_id : 0) && n.at >= since);
}

module.exports = function hubNews(app, { page, esc, viewerOf, isOwner, cfg, express }) {
  const CSS = `<style>.hubtabs{display:flex;flex-wrap:wrap;gap:0 8px;margin:0 0 18px;border-bottom:1px solid #2c3644}.hubtabs a{padding:10px 16px;border-radius:8px 8px 0 0;text-decoration:none;font-weight:600;color:#9fb0c0}
.hubtabs a.on{background:#1f2933;color:#fff;box-shadow:inset 0 -3px 0 #9147ff}.newtag{display:inline-block;background:#ef4444;color:#fff;border-radius:999px;padding:1px 8px;margin-left:6px;font-size:.75rem;font-weight:700;vertical-align:middle}
.hubalert{display:block;background:#3b1d1d;border:1px solid #ef4444;border-radius:10px;padding:12px 16px;margin:0 0 18px;color:#fff;text-decoration:none;overflow-wrap:anywhere}.hubalert u{color:#fca5a5}
.newsbody{white-space:pre-wrap;overflow-wrap:anywhere}.newsform input[type=text],.newsform textarea{display:block;box-sizing:border-box;width:100%;margin:4px 0 12px;padding:10px;border-radius:8px;border:1px solid #3a4757;background:#0f151c;color:inherit;font:inherit}
.newsform textarea{min-height:140px;resize:vertical}.newsown{display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap;margin-top:12px}.newsown details{flex:1 1 260px}.newsown summary{cursor:pointer}</style>`;
  const day = (t) => new Date(t).toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric", year: "numeric" });
  // plain text; web addresses become links
  const text = (s) => String(s).split(/(https?:\/\/[^\s<>"]+)/).map((p, i) => {
    if (i % 2 === 0) return esc(p);
    const url = p.replace(/[.,!?;:)]+$/, "");
    return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)}</a>${esc(p.slice(url.length))}`;
  }).join("");
  // open pages ask this once a minute, so the menu lights up (or clears) without a reload
  app.get("/hub/unread", (req, res) => { const v = viewerOf(req); res.set("Cache-Control", "no-store").json({ n: v && db.getChannel(v.uid)?.enabled ? unread(v.uid).length : 0 }); });
  const count = (n) => (n ? `<span class="newtag">${n} new</span>` : "");
  // the two tabs, plus the alert on the first one
  const tabs = (uid, on) => {
    const u = unread(uid);
    return `${CSS}<div class="hubtabs"><a href="/hub"${on === "tools" ? ` class="on" aria-current="page"` : ""}>Tools</a><a href="/hub/news"${on === "news" ? ` class="on" aria-current="page"` : ""}>📰 News${on === "news" ? "" : count(u.length)}</a><a href="/hub/giftcard"${on === "giftcard" ? ` class="on" aria-current="page"` : ""}>💵 Gift Card</a><a href="/giftcards"${on === "giftall" ? ` class="on" aria-current="page"` : ""}>👥 Everyone's Progress</a></div>
${on === "tools" && u.length ? `<a class="hubalert" href="/hub/news">🔔 <b>${u.length === 1 ? "New update" : `${u.length} new updates`}:</b> ${esc(u[0].title)} <u>Read it</u></a>` : ""}`;
  };

  const fields = (n) => `<label>Title<input type="text" name="title" maxlength="${TITLE_MAX}" required value="${esc(n?.title || "")}"></label><label>Message<textarea name="body" maxlength="${BODY_MAX}" required>\n${esc(n?.body || "")}</textarea></label>`;
  app.get("/hub/news", (req, res) => {
    const v = viewerOf(req);
    if (!v) return res.redirect("/login?next=/hub/news");
    const owner = isOwner(v), ch = db.getChannel(v.uid);
    if (!owner && !ch?.enabled) return res.redirect("/hub");
    const fresh = new Set(unread(v.uid).map((n) => n.id)), list = Q.list.all();
    if (list.length) Q.setSeen.run(v.uid, list[0].id); // opened = read
    const done = { posted: "Posted. Streamers will see an alert in their Hub.", saved: "Changes saved.", deleted: "Post deleted.", empty: "Write a title and a message first." }[req.query.done];
    res.set("Cache-Control", "no-store").send(page("Streamer Hub News", `<h1>🎙️ Streamer Hub</h1>${tabs(v.uid, "news")}${done ? `<div class="note ${req.query.done === "empty" ? "err" : "ok"}">${done}</div>` : ""}
${owner ? `<div class="card"><h2 style="margin-top:0">Post an update</h2><form class="newsform" method="post" action="/hub/news">${fields()}<button class="btn">Post</button></form><p class="muted">Only you see this box. Links you paste become clickable.</p></div>` : ""}
${list.map((n) => `<div class="card" id="n${n.id}"><h2 style="margin:0 0 4px;overflow-wrap:anywhere">${esc(n.title)}${fresh.has(n.id) ? `<span class="newtag">New</span>` : ""}</h2><p class="muted" style="margin:0 0 12px">${day(n.at)}${n.edited_at ? " · edited" : ""}</p><div class="newsbody">${text(n.body)}</div>${owner ? `<div class="newsown"><details><summary>Edit</summary><form class="newsform" method="post" action="/hub/news/${n.id}">${fields(n)}<button class="btn">Save</button></form></details><form method="post" action="/hub/news/${n.id}/delete" onsubmit="return confirm('Delete this post?')"><button>Delete</button></form></div>` : ""}</div>`).join("") || `<p class="muted">No news yet.</p>`}`));
  });

  const form = express.urlencoded({ extended: false, limit: "60kb" });
  const ownerPost = (path, fn) => app.post(path, form, (req, res) => {
    const o = req.get("origin") || req.get("referer") || "";
    let same = !o; try { same ||= new URL(o).origin === new URL(cfg.BASE_URL).origin; } catch {}
    const v = viewerOf(req);
    if (!same || !isOwner(v)) return res.status(403).send("forbidden");
    res.redirect(303, `/hub/news?done=${fn(req, v)}`);
  });
  const input = (req) => ({ title: String(req.body.title || "").trim().slice(0, TITLE_MAX), body: String(req.body.body || "").replace(/\r\n?/g, "\n").trim().slice(0, BODY_MAX) });
  ownerPost("/hub/news", (req, v) => {
    const { title, body } = input(req);
    if (!title || !body) return "empty";
    const id = Number(Q.add.run(title, body, Date.now()).lastInsertRowid);
    Q.setSeen.run(v.uid, id); // no alert for your own post
    console.log(`[hub] news ${id} posted by ${v.login}`);
    return "posted";
  });
  ownerPost("/hub/news/:id(\\d+)", (req) => { const { title, body } = input(req); if (!title || !body) return "empty"; Q.edit.run(title, body, Date.now(), req.params.id); return "saved"; });
  ownerPost("/hub/news/:id(\\d+)/delete", (req) => { Q.del.run(req.params.id); return "deleted"; });

  return { tabs };
};

// The menu's "Streamer Hub" link is red while a signed-in streamer has news they haven't opened (B 2026-12-26). Everybody
// else gets the normal menu.
const LINK = `<a href="/hub">Streamer Hub</a><a href="/commands">`;
const WATCH = `<script>(function(){var a=document.getElementById("hublink");if(!a)return;function c(){if(document.hidden)return;fetch("/hub/unread").then(function(r){return r.json()}).then(function(d){a.className=d.n?"hubnew":"";a.title=d.n?"New in Streamer Hub News":""}).catch(function(){})}
setInterval(c,60000);document.addEventListener("visibilitychange",c);window.addEventListener("pageshow",function(e){if(e.persisted)c()})})();</script>`;
module.exports.navAlert = (viewerOf) => (req, res, next) => {
  if (req.method !== "GET") return next();
  const send = res.send;
  res.send = function (body) {
    res.send = send;
    try {
      if (typeof body === "string" && body.includes(LINK)) {
        const v = viewerOf(req);
        if (v && db.getChannel(v.uid)?.enabled) {
          const on = unread(v.uid).length > 0;
          body = body.replace(LINK, () => LINK.replace(`<a href="/hub">`, `<a href="/hub" id="hublink"${on ? ` class="hubnew" title="New in Streamer Hub News"` : ""}>`)).replace("</body></html>", () => `${WATCH}</body></html>`);
          if (!res.get("Cache-Control")) res.set("Cache-Control", "private, no-cache");
        }
      }
    } catch (e) { console.error("[hub] menu alert:", e.message); } // never break a page over it
    return send.call(this, body);
  };
  next();
};
