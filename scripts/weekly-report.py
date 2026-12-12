#!/usr/bin/env python3
"""Weekly Deviation Hunt activity report (B 2026-12-12, for investors).
Usage: python3 scripts/weekly-report.py <activity-key>  -> prints a Markdown report.
Data: <BASE>/report/activity.json?key=... (last 35 days, token-protected) + public /api/stats."""
import json, sys, urllib.request, collections, datetime as dt
from zoneinfo import ZoneInfo
BASE = "https://deviationhunt.ohwikiguide.com"; CT = ZoneInfo("America/Chicago")
get = lambda p: json.load(urllib.request.urlopen(BASE + p, timeout=60))
d = get("/report/activity.json?key=" + sys.argv[1]); life = get("/api/stats")
now = d["at"]; H = 3600e3; D = 24 * H
P = {p["u"]: p for p in d["players"]}; C = {c["id"]: c for c in d["channels"]}
cat = d["catches"]; bot = d["bot"]
def win(rows, s, e=None, k="t"): return [r for r in rows if r[k] >= s and (e is None or r[k] < e)]
def ppl(rows): return {r["u"] for r in rows}
def pct(a, b): return "n/a" if not b else f"{(a - b) / b * 100:+.0f}%"
tw, lw = win(cat, now - 7 * D), win(cat, now - 14 * D, now - 7 * D)
a72, a30 = ppl(win(cat, now - 72 * H)), ppl(win(cat, now - 30 * D))
sp_tw, sp_lw = win(d["spawns"], now - 7 * D), win(d["spawns"], now - 14 * D, now - 7 * D)
thr = lambda s: sum(x["a"] for x in s)
new_tw = [p for p in P.values() if p["created_at"] >= now - 7 * D]; new_lw = [p for p in P.values() if now - 14 * D <= p["created_at"] < now - 7 * D]
new_tw_play = sum(1 for p in new_tw if p["u"] in ppl(tw))
ret = len(ppl(tw) & ppl(lw)); ch_tw = {r["c"] for r in tw if r["c"]}; ch_lw = {r["c"] for r in lw if r["c"]}
running = sum(1 for c in C.values() if c["enabled"]); new_ch = sum(1 for c in C.values() if c["joined_at"] >= now - 7 * D)
dl_tw = win(d["dailies"], now - 7 * D)
day = collections.defaultdict(set)
for r in tw: day[dt.datetime.fromtimestamp(r["t"] / 1000, CT).strftime("%Y-%m-%d|%a %m/%d")].add(r["u"])
dau = [len(v) for v in day.values()]
cnt = collections.Counter(r["u"] for r in tw); top2 = sum(n for _, n in cnt.most_common(2))
chc = collections.Counter(r["c"] for r in tw); chu = collections.defaultdict(set)
for r in tw: chu[r["c"]].add(r["u"])
leg = sum(1 for r in tw if r["v"])
w4 = []
for w in range(4, 0, -1):
    s = now - w * 7 * D; rows = win(cat, s, s + 7 * D)
    w4.append((dt.datetime.fromtimestamp((s + 7 * D) / 1000, CT).strftime("%b %d"), len(ppl(rows)), len(rows)))
L = []; A = L.append
A(f"# Deviation Hunt — Weekly Report ({dt.datetime.fromtimestamp(now/1000, CT):%b %d, %Y})")
A(f"Week covered: {dt.datetime.fromtimestamp((now-7*D)/1000, CT):%b %d} – {dt.datetime.fromtimestamp(now/1000, CT):%b %d} (Central). Change is vs. the previous 7 days.\n")
A("## Headline numbers")
A("| Metric | This week | Last week | Change |\n|---|---|---|---|")
for name, a, b in [("Weekly active players (caught ≥1)", len(ppl(tw)), len(ppl(lw))), ("Deviations caught", len(tw), len(lw)),
                   ("!secure throws", thr(sp_tw), thr(sp_lw)), ("Spawns", len(sp_tw), len(sp_lw)),
                   ("New player accounts", len(new_tw), len(new_lw)), ("Channels with a catch", len(ch_tw), len(ch_lw))]:
    A(f"| {name} | {a:,} | {b:,} | {pct(a, b)} |")
A(f"\n- Active in the last 72 hours: **{len(a72)}** · last 30 days: **{len(a30)}** · 72h/30d stickiness: **{len(a72)/max(1,len(a30))*100:.0f}%**")
A(f"- Average daily active players this week: **{sum(dau)/max(1,len(dau)):.1f}** (peak {max(dau or [0])})")
A(f"- Week-over-week retention: **{ret}** of last week's {len(ppl(lw))} players played again ({ret/max(1,len(ppl(lw)))*100:.0f}%)")
A(f"- New accounts this week: {len(new_tw)}, of whom {new_tw_play} caught a deviation")
A(f"- !daily claims this week: {len(dl_tw)} by {len(ppl(dl_tw))} players · Legendaries caught: {leg}")
A(f"- Channels running the game: **{running}** ({new_ch} added this week)")
A(f"- Lifetime: {life.get('players',0):,} players · {life.get('channels',0):,} channels · {life.get('catches',0):,} catches · {life.get('spawns',0):,} spawns · {life.get('starchromSpent',0):,} Starchrom spent")
A("\n## 4-week trend\n| Week ending | Active players | Catches |\n|---|---|---|")
for w, p_, c_ in w4: A(f"| {w} | {p_} | {c_:,} |")
A("\n## Daily active players this week\n" + " · ".join(f"{k.split('|')[1]}: {len(v)}" for k, v in sorted(day.items())))
A("\n## Top channels this week (catches / players)")
for k, n in chc.most_common(10): A(f"- {C.get(k, {}).get('display_name', k or 'website/other')}{' (24/7 stream)' if k == bot else ''}: {n:,} / {len(chu[k])}")
A("\n## Top players this week (catches)")
for u, n in cnt.most_common(10): A(f"- {P.get(u, {}).get('display', u)}: {n:,}")
A(f"\nConcentration: the top 2 players made {top2/max(1,len(tw))*100:.0f}% of this week's catches.")
print("\n".join(L))
