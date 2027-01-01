#!/usr/bin/env python3
"""Feralight Tracking PDF (B 2027-01-01): who switched to the new creatures, and how long until they switched back.
Usage: python3 scripts/feralight-report.py <report key> <out.pdf> [saved.json]
Read-only. Times US Central, oldest first. Prints a short summary for the notification. Needs reportlab."""
import json, os, sys, time, urllib.parse, urllib.request
from collections import defaultdict
from datetime import datetime
from xml.sax.saxutils import escape
from zoneinfo import ZoneInfo
CT = ZoneInfo("America/Chicago")
NAMES = {"original": "Feralight", "all": "All Deviations", "once-human": "Once Human", "": "Once Human", None: "Once Human"}
isnew = lambda p: (p or "once-human") != "once-human"
ALL_OUT = datetime(2027, 1, 1, 8, 20, tzinfo=CT).timestamp() * 1000  # before this, a Once Human spawn meant the channel was back on Once Human

def load():
    if len(sys.argv) > 3: return json.load(open(sys.argv[3]))
    url = "https://deviationhunt.com/report/feralight.json?key=" + urllib.parse.quote(sys.argv[1])
    for i in range(4):
        try: return json.load(urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "deviation-hunt-report"}), timeout=90))
        except Exception as e: err = getattr(e, "code", None) or type(e).__name__; time.sleep(4 * (i + 1))
    sys.exit(f"FAILED: couldn't read the Feralight feed ({err})")

def when(t, est=False):
    if not t: return "before the log began"
    d = datetime.fromtimestamp(t / 1000, CT)
    return ("~" if est else "") + d.strftime("%b %-d, %-I:%M %p") + (d.strftime(" %Y") if d.year != datetime.now(CT).year else "")

def span(ms):
    m = max(0, int(ms // 60000)); d, h, m = m // 1440, m % 1440 // 60, m % 60
    return f"{d}d {h}h" if d else f"{h}h {m}m" if h else f"{m}m"

def stints(c, spawns, switches, log, at):
    """Each time on the new creatures: {start, end, est_s, est_e, sets, how}. end None = still on. Before the log: worked out from spawns."""
    out, cur, lastf, backat = [], None, None, None
    def close(t, est, how="Once Human"):
        nonlocal cur
        cur.update(end=t, est_e=est, how=how); out.append(cur); cur = None
    opening = switches[0]["from"] if switches else c["pack"]  # the list in use when the log began
    for s in spawns:
        if s["t"] >= (log or 0): break
        if s["f"]:
            if not cur: cur = dict(start=s["t"], est_s=True, end=None, est_e=False, sets=["original" if s["t"] < ALL_OUT or not isnew(opening) else opening], how=None)
            backat = None
        elif cur:
            if s["t"] < ALL_OUT: close(s["t"], True)
            elif not backat: backat = s["t"]
    if isnew(opening):
        if not cur: cur = dict(start=None, est_s=True, end=None, est_e=False, sets=[opening], how=None)
        elif cur["sets"][-1] != opening: cur["sets"].append(opening)
    elif cur: close(backat, True)
    for x in switches:
        if isnew(x["to"]):
            if cur: cur["sets"].append(x["to"])
            else: cur = dict(start=x["t"], est_s=False, end=None, est_e=False, sets=[x["to"]], how=None)
        elif cur: close(x["t"], False)
    if cur and not c["enabled"] and c["removed_at"]: close(c["removed_at"], False, "removed the game")
    if cur: out.append(cur)
    return out

def main():
    d = load(); at, log, bot, day = d["at"], d["logSince"], str(d["bot"]), d["at"] - 864e5
    sp, sw = defaultdict(list), defaultdict(list)
    for s in d["spawns"]: sp[str(s["c"])].append(s)
    for x in d["switches"]: sw[str(x["c"])].append(x)
    ch = {str(c["id"]): c for c in d["channels"] if str(c["id"]) != bot}
    rows = sorted(((i, s) for i, c in ch.items() for s in stints(c, sp[i], sw[i], log, at)), key=lambda r: r[1]["start"] or 0)
    nm = lambda i: ch[i]["display_name"] or ch[i]["login"]
    total = sum(1 for c in ch.values() if c["enabled"])
    ever = list(dict.fromkeys(i for i, _ in rows)); on = [i for i, s in rows if s["how"] is None]
    backs = [(i, s) for i, s in rows if s["how"] == "Once Human"]; known = [s["end"] - s["start"] for _, s in backs if s["start"] and s["end"]]
    known.sort(); med = (known[(len(known) - 1) // 2] + known[len(known) // 2]) / 2 if known else None
    new24 = [(i, s) for i, s in rows if s["start"] and s["start"] >= day]; back24 = [(i, s) for i, s in rows if s["end"] and s["end"] >= day]

    from reportlab.lib import colors
    from reportlab.lib.pagesizes import letter
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.platypus import KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    F, FB, dj = "Helvetica", "Helvetica-Bold", "/usr/share/fonts/truetype/dejavu/DejaVuSans"
    if os.path.exists(dj + ".ttf") and os.path.exists(dj + "-Bold.ttf"):
        pdfmetrics.registerFont(TTFont("DV", dj + ".ttf")); pdfmetrics.registerFont(TTFont("DVB", dj + "-Bold.ttf")); F, FB = "DV", "DVB"
    ink, mut, line, head = colors.HexColor("#1b2430"), colors.HexColor("#5b6675"), colors.HexColor("#d5dbe3"), colors.HexColor("#eef2f7")
    st = lambda n, f=F, sz=9.5, c=ink, **k: ParagraphStyle(n, fontName=f, fontSize=sz, leading=sz * 1.4, textColor=c, **k)
    H1, H2, P, N, C, CH = st("h1", FB, 18, spaceAfter=2), st("h2", FB, 12, spaceBefore=14, spaceAfter=5), st("p", sz=10), st("n", sz=8.5, c=mut, spaceAfter=3), st("c", sz=8.5), st("ch", FB, 8)
    W = letter[0] - 96
    link = lambda i: f'<a href="https://twitch.tv/{escape(ch[i]["login"])}" color="#1f5fbf">{escape(nm(i))}</a>'
    def table(hd, body, w):
        t = Table([[Paragraph(x, CH) for x in hd]] + [[Paragraph(str(x), C) for x in r] for r in body], colWidths=[W * x for x in w], repeatRows=1)
        t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), head), ("LINEBELOW", (0, 0), (-1, -1), .5, line), ("VALIGN", (0, 0), (-1, -1), "TOP"), ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 5), ("LEFTPADDING", (0, 0), (-1, -1), 5), ("RIGHTPADDING", (0, 0), (-1, -1), 5)])); return t
    def howlong(s):
        if s["how"] is None: return f"Still on it: {span(at - s['start'])} so far" if s["start"] else "Still on it"
        if not (s["start"] and s["end"]): return "Unknown"
        return ("~" if s["est_s"] or s["est_e"] else "") + span(s["end"] - s["start"])
    def backtxt(s): return "Not switched back" if s["how"] is None else (when(s["end"], s["est_e"]) if s["end"] else "before the log began") + (" (removed the game)" if s["how"] != "Once Human" else "")
    date = datetime.fromtimestamp(at / 1000, CT)
    E = [Paragraph("Feralight Tracking", H1), Paragraph(f"{date:%A, %B %-d, %Y} · data pulled {date:%-I:%M %p} Central", N), Spacer(1, 6)]
    lead = f"<b>{len(on)} of {total} channels</b> are on the new deviations now. {len(ever)} {'has' if len(ever) == 1 else 'have'} tried them, and {len({i for i, _ in backs})} went back to Once Human"
    lead += f", after a median of {span(med)}." if med is not None else "."
    E += [Paragraph(lead, P)]
    L = [f"• {link(i)} switched to {NAMES.get(s['sets'][0], s['sets'][0])}, {when(s['start'], s['est_s'])}" for i, s in new24]
    L += [f"• {link(i)} {'switched back to Once Human' if s['how'] == 'Once Human' else 'removed the game'}, {when(s['end'], s['est_e'])}, after {howlong(s)}" for i, s in back24]
    E += [KeepTogether([Paragraph("Last 24 hours", H2)] + [Paragraph(x, P) for x in (L or ["No switches either way."])])]
    E += [Paragraph("Everyone who switched, and how long they stayed", H2)]
    E += [table(["Streamer", "Switched to new", "Creature list", "Switched back", "How long"], [[link(i), when(s["start"], s["est_s"]), " → ".join(NAMES.get(x, x) for x in s["sets"]), backtxt(s), howlong(s)] for i, s in rows], [.22, .2, .19, .2, .19])] if rows else [Paragraph("Nobody yet.", P)]
    use = []
    for i in ever:
        f = [s for s in sp[i] if s["f"]]; use.append([link(i), len(f), sum(s["a"] for s in f), sum(s["n"] for s in f), when(f[-1]["t"]) if f else "none yet"])
    if use: E += [KeepTogether([Paragraph("How much they use it", H2), table(["Streamer", "Feralight spawns", "Throws", "Catches", "Last Feralight spawn"], use, [.28, .18, .14, .14, .26])])]
    notes = ["New deviations = the Feralight list, or All Deviations (Once Human and Feralight mixed). Moving between those two doesn't count as switching back. A streamer who switches more than once gets a row each time.",
             f"Exact switch times are recorded from {when(log)}. Times marked ~ are earlier, worked out from the first creature that spawned after the switch, so they can be late by however long the channel was offline.",
             "“How long” is clock time between the two switches, including time offline. The 24/7 stream is left out because it changes by the clock."]
    E += [KeepTogether([Paragraph("Notes", H2)] + [Paragraph(x, N) for x in notes])]
    foot = lambda c, doc: (c.setFont(F, 8), c.setFillColor(mut), c.drawString(48, 28, "DeviationHunt · Feralight Tracking"), c.drawRightString(letter[0] - 48, 28, f"Page {doc.page}"))
    SimpleDocTemplate(sys.argv[2], pagesize=letter, leftMargin=48, rightMargin=48, topMargin=46, bottomMargin=48, title=f"Feralight Tracking {date:%Y-%m-%d}", author="DeviationHunt").build(E, onFirstPage=foot, onLaterPages=foot)
    print(f"SUMMARY: {len(on)} of {total} channels on the new deviations; tried: {len(ever)}; went back: {len({i for i, _ in backs})}" + (f"; median stay {span(med)}" if med is not None else ""))
    print("LAST 24H SWITCHED TO NEW:", ", ".join(nm(i) for i, _ in new24) or "none"); print("LAST 24H LEFT:", ", ".join(f"{nm(i)} ({'back to Once Human' if s['how'] == 'Once Human' else 'removed the game'}, {howlong(s)})" for i, s in back24) or "none")
if __name__ == "__main__": main()
