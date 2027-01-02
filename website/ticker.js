// ticker.js — the catch ticker at the top of every website page (B 2026-12-31: "a ticker like we have on the 24/7 stream").
// The bar scrolls the latest catches from every stream; a new catch interrupts it, flashes and crosses once. Website only.
const db = require("../shared/db"), data = require("../shared/data");
const HOLD_MS = 20000; // chat (and a stream's viewers) hear the result first: up to 14s chat delay while an OBS Source is open
const q = db.raw.prepare(`SELECT s.id, s.deviation, s.variant, s.power, s.mood, s.caught_at, p.login, p.display, c.display_name chan, c.login chlogin
  FROM specimens s JOIN players p ON p.user_id = s.user_id JOIN channels c ON c.broadcaster_id = s.channel WHERE s.caught_at <= ? ORDER BY s.caught_at DESC, s.id DESC LIMIT 15`);
let cache = { at: 0, body: null };
function latest(now = Date.now()) {
  return q.all(now - HOLD_MS).map((r) => {
    const d = data.get(r.deviation), v = r.variant ? d?.variants?.find((x) => x.name === r.variant) : null;
    return { id: r.id, at: r.caught_at, who: r.display, login: r.login, name: d?.name || r.deviation, variant: r.variant || "", kind: r.variant ? (v?.kind === "skin" ? "Skin" : "Variation") : "",
      legend: !!r.variant || (d?.rarity === "legendary" || d?.rarity === "epiclegendary"), perfect: r.power === 5 && r.mood === 5, chan: r.chan, chlogin: r.chlogin };
  });
}
function mount(app) {
  app.get("/ticker.json", (req, res) => {
    const now = Date.now();
    if (now - cache.at > 4000) { try { cache = { at: now, body: { now, list: latest(now) } }; } catch (e) { console.error("[ticker]", e.message); cache = { at: now, body: { now, list: [] } }; } }
    res.set("Cache-Control", "no-store").json(cache.body);
  });
}
const CSS = `.tk{display:flex;height:40px;background:#0a0f14;border-bottom:1px solid var(--line);overflow:hidden;font-size:.92rem;line-height:40px;white-space:nowrap}
.tk .tl{flex:none;padding:0 14px;font-weight:800;background:var(--accent);color:#04121c;z-index:1}.tk .tv{flex:1;min-width:0;position:relative;overflow:hidden}.tk .tr{position:absolute;left:0;top:0;padding-left:14px;will-change:transform;color:var(--muted)}
.tk a{color:var(--text);font-weight:700;text-decoration:none}.tk a:hover{text-decoration:underline}.tk .it{margin-right:34px}.tk .d{color:#7dd3fc;font-weight:700}.tk .lg .d{color:#fbbf24}.tk small{opacity:.8;font-size:.82rem}
.tk.new{animation:tkf .45s ease-in-out 4}.tk.new .tl{background:#22c55e}.tk.new .tr{color:var(--text)}.tk.gold{animation:tkg .45s ease-in-out 5}.tk.gold .tl{background:#fbbf24}@keyframes tkf{50%{background:#14532d}}@keyframes tkg{50%{background:#854d0e}}
@media(max-width:560px){.tk{font-size:.84rem}.tk .tl{padding:0 9px}}@media(prefers-reduced-motion:reduce){.tk,.tk.new,.tk.gold{animation:none}}`;
const HTML = `<div class="tk" id="tk" role="region" aria-label="Latest catches"><div class="tl">🎯 Latest catches</div><div class="tv"><div class="tr"></div></div></div>`;
const JS = `<script>(function(){
var B=document.getElementById("tk"),L=B.querySelector(".tl"),V=B.querySelector(".tv"),R=B.querySelector(".tr"),K="dh_tk",still=matchMedia("(prefers-reduced-motion: reduce)").matches,list=[],queue=[],seen=null,skew=0,anim=null,mode="",first=true;
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
function ago(t){var m=Math.floor((Date.now()+skew-t)/60000);return m<1?"just now":m<60?m+"m ago":m<1440?Math.floor(m/60)+"h ago":Math.floor(m/1440)+"d ago"}
function item(c,news){var s=el("span","it"+(c.legend?" lg":"")),a=el("a","",c.who);a.href="/u/"+encodeURIComponent(c.login);s.appendChild(document.createTextNode(c.legend?"🌟 ":"🎯 "));s.appendChild(a);s.appendChild(document.createTextNode(news?" just caught ":" caught "));
s.appendChild(el("span","d",c.name+(c.variant?" · "+c.kind+": "+c.variant:"")));if(c.legend)s.appendChild(document.createTextNode(" LEGENDARY!"));if(c.perfect)s.appendChild(document.createTextNode(" · perfect 5/5"));
s.appendChild(document.createTextNode(" on "));a=el("a","",c.chan);a.href="https://twitch.tv/"+encodeURIComponent(c.chlogin);a.target="_blank";a.rel="noopener";s.appendChild(a);if(!news)s.appendChild(el("small",""," · "+ago(c.at)));return s}
function run(from,done){if(anim){anim.onfinish=null;anim.cancel();anim=null}if(still){R.style.transform="none";setTimeout(done,mode==="news"?8000:20000);return}
var w=R.scrollWidth,a=from?V.clientWidth:0;anim=R.animate([{transform:"translateX("+a+"px)"},{transform:"translateX("+-w+"px)"}],{duration:(a+w)/(mode==="news"?140:85)*1000,easing:"linear",fill:"forwards"});anim.onfinish=done}
function next(){if(queue.length){var c=queue.shift();mode="news";B.className="tk";void B.offsetWidth;B.className="tk new"+(c.legend?" gold":"");L.textContent=c.legend?"🌟 LEGENDARY":"🎯 Just caught";R.textContent="";R.appendChild(item(c,true));run(true,next);return}
mode="idle";B.className="tk";L.textContent="🎯 Latest catches";R.textContent="";if(!list.length){R.textContent="Nobody has caught anything yet.";return}
list.forEach(function(c){R.appendChild(item(c,false))});run(!first,next);first=false}
function poll(){if(document.hidden)return;fetch("/ticker.json").then(function(r){return r.json()}).then(function(j){skew=j.now-Date.now();list=j.list;var fresh=list.filter(function(c){return seen&&seen.indexOf(c.id)<0&&j.now-c.at<180000}).reverse();
seen=list.map(function(c){return c.id}).concat(seen||[]).filter(function(x,i,a){return a.indexOf(x)===i}).slice(0,60);try{sessionStorage.setItem(K,JSON.stringify(seen))}catch(e){}queue=queue.concat(fresh).slice(-5);if(!mode||(queue.length&&mode==="idle"))next()}).catch(function(){})}
try{seen=JSON.parse(sessionStorage.getItem(K));if(!Array.isArray(seen))seen=null}catch(e){seen=null}
B.addEventListener("mouseenter",function(){if(anim)anim.pause()});B.addEventListener("mouseleave",function(){if(anim&&anim.playState==="paused")anim.play()});
document.addEventListener("visibilitychange",poll);poll();setInterval(poll,10000)})();</script>`;
module.exports = { mount, latest, CSS, HTML, JS, HOLD_MS };
