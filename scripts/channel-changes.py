#!/usr/bin/env python3
"""Daily channel check (B 2026-12-22): who added Deviation Hunt and who removed it in the last 24 hours.
Usage: python3 scripts/channel-changes.py <activity-key> [hours=24]  -> plain-text summary."""
import json, sys, urllib.request, datetime as dt
from zoneinfo import ZoneInfo
CT = ZoneInfo("America/Chicago")
d = json.load(urllib.request.urlopen("https://deviationhunt.ohwikiguide.com/report/activity.json?key=" + sys.argv[1], timeout=60))
hours = float(sys.argv[2]) if len(sys.argv) > 2 else 24
now = d["at"]; since = now - hours * 3600e3
when = lambda t: dt.datetime.fromtimestamp(t / 1000, CT).strftime("%b %d %-I:%M %p CT")
link = lambda c: f"{c['display_name']} (twitch.tv/{c['login']})"
HOW = {"chat": "typed !join in the bot's chat", "web": "Add button on the website", "bot": "the bot's own channel"}
def how(c):  # where/how they added it (B 2026-12-24); joined_via is from their FIRST add
    h = HOW.get(c.get("joined_via"), c.get("joined_via") or "")
    if c.get("ref_by"): h += f", referred by {c['ref_by']}"
    return f" ({h})" if h else ""
added = [c for c in d["channels"] if c["enabled"] and c.get("joined_at", 0) >= since]
back = [c for c in d["channels"] if c["enabled"] and (c.get("readded_at") or 0) >= since and c.get("joined_at", 0) < since]
removed = [c for c in d["channels"] if not c["enabled"] and (c.get("removed_at") or 0) >= since]
print(f"Channel check for the {hours:g} hours up to {when(now)}")
print(f"Channels running the game now: {sum(1 for c in d['channels'] if c['enabled'])}")
print(f"\nADDED ({len(added)}):" + ("".join(f"\n- {link(c)} at {when(c['joined_at'])}{how(c)}" for c in added) or " none"))
print(f"\nCAME BACK ({len(back)}):" + ("".join(f"\n- {link(c)} at {when(c['readded_at'])}" for c in back) or " none"))
print(f"\nREMOVED ({len(removed)}):" + ("".join(f"\n- {link(c)} at {when(c['removed_at'])}" + (f" (how: {c['removed_how']})" if c.get('removed_how') else "") for c in removed) or " none"))
