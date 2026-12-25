#!/usr/bin/env python3
"""Morning mod report (B 2026-12-24): which channels running Deviation Hunt haven't done /mod OHDeviationHunt.
Usage: python3 scripts/mod-check.py <activity-key>  -> plain-text summary of last night's 00:00 Pacific check."""
import json, sys, urllib.request, datetime as dt
from zoneinfo import ZoneInfo
CT, PT = ZoneInfo("America/Chicago"), ZoneInfo("America/Los_Angeles")
d = json.load(urllib.request.urlopen("https://deviationhunt.ohwikiguide.com/report/mods.json?key=" + sys.argv[1], timeout=60))
at = lambda t, z=CT: dt.datetime.fromtimestamp(t / 1000, z)
when = lambda t: at(t).strftime("%b %d %-I:%M %p CT")
last, err = d["last"], d["error"]
fresh = bool(last) and at(last["at"], PT).date() == at(d["now"], PT).date()
if not fresh:
    print("STATUS: FAILED - last night's check did not complete")
    print("NEEDS SETUP: yes" if err and err.get("needsSetup") else f"REASON: {err['msg'] if err else 'no run recorded'}")
    print(f"Last good check: {when(last['at']) if last else 'never'}")
    sys.exit(0)
print(f"STATUS: OK - checked {when(last['at'])}")
print(f"Bot is a mod in {last['modded']} of {last['checked']} channels")
print(f"\nNOT A MOD ({len(last['missing'])}), most recently active first:" + ("" if last["missing"] else " none"))
for c in last["missing"]:
    seen = f"last spawn {when(c['last_spawn_at'])}" if c["last_spawn_at"] else "no spawns yet"
    print(f"- {c['display_name']} (twitch.tv/{c['login']}), added {when(c['joined_at'])}, {seen}")
