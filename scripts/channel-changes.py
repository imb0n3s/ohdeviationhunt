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

# BOT NOT A MOD (B 2026-12-24: "make sure this doesn't fall through the cracks"): every channel running the game where the bot
# isn't a moderator, so B can ask the streamer to /mod it. Source 1 = the server's nightly check (/report/mods.json, needs the bot
# scope user:read:moderated_channels). If that hasn't run today, fall back to the public mod list at api.ivr.fi, channel by channel.
import time
PT = ZoneInfo("America/Los_Angeles")
on = [c for c in d["channels"] if c["enabled"] and str(c["id"]) != str(d.get("bot"))]
bot_login = next((c["login"] for c in d["channels"] if str(c["id"]) == str(d.get("bot"))), "ohdeviationhunt").lower()
last_spawn = {}
for s in d.get("spawns", []): last_spawn[s["c"]] = max(last_spawn.get(s["c"], 0), s["t"])
notmod, source, unknown = None, "", []
try:
    m = json.load(urllib.request.urlopen("https://deviationhunt.ohwikiguide.com/report/mods.json?key=" + sys.argv[1], timeout=60))
    L = m.get("last")
    if L and dt.datetime.fromtimestamp(L["at"] / 1000, PT).date() == dt.datetime.fromtimestamp(m["now"] / 1000, PT).date():
        miss = {c["login"] for c in L["missing"]}
        notmod, source = [c for c in on if c["login"] in miss], f"the server's nightly check at {when(L['at'])}"
    elif (m.get("error") or {}).get("needsSetup"):
        source = "NOTE: the server's nightly mod check can't run until B opens https://deviationhunt.ohwikiguide.com/setup and logs in to Twitch as the bot once"
except Exception as e:
    source = f"NOTE: the server's mod check couldn't be read ({e})"
if notmod is None:
    notmod = []
    for c in on:
        try:
            r = json.load(urllib.request.urlopen(urllib.request.Request(f"https://api.ivr.fi/v2/twitch/modvip/{c['login']}", headers={"User-Agent": "deviation-hunt-channel-check"}), timeout=20))
            if bot_login not in {x["login"].lower() for x in r.get("mods", [])}: notmod.append(c)
        except Exception:
            unknown.append(c)
        time.sleep(0.25)
    source = (source + "; " if source else "") + f"checked now from Twitch's public mod lists (api.ivr.fi) at {when(time.time() * 1000)}"
notmod.sort(key=lambda c: -(last_spawn.get(c["id"]) or 0))
print(f"\nBOT NOT A MOD ({len(notmod)} of {len(on)} streamer channels with the game), most recently active first:" + ("" if notmod else " none"))
print(f"(source: {source})")
for c in notmod:
    ls = last_spawn.get(c["id"])
    print(f"- {link(c)}, added {when(c['joined_at'])}, " + (f"last spawn {when(ls)}" if ls else "no spawns in the last 70 days"))
if unknown: print("COULD NOT CHECK: " + ", ".join(link(c) for c in unknown))
