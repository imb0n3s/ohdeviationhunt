#!/usr/bin/env bash
# 24/7 Deviation Hunt stream: opens PAGE_URL in a hidden browser and sends it to Twitch with ffmpeg.
# Env: STREAM_KEY (from the Twitch dashboard — set it on the server, never commit it)
#      PAGE_URL   (default https://deviationhunt.ohwikiguide.com/live/ohdeviationhunt)
#      MUSIC_VOLUME (0-100, default 60; songs go in /music — see music.sh)
#      BITRATE    (default 2500k)   OUT_RES (default 1280x720; 1920x1080 needs ~4 cores)   INGEST (default rtmp://live.twitch.tv/app)   CHROME (browser binary)
set -u
PAGE_URL="${PAGE_URL:-https://deviationhunt.ohwikiguide.com/live/ohdeviationhunt}"
BITRATE="${BITRATE:-2500k}"
OUT_RES="${OUT_RES:-1280x720}"   # the 1920x1080 page is drawn straight at this size (zoomed out), so nothing has to be rescaled
INGEST="${INGEST:-rtmp://live.twitch.tv/app}"
CHROME="${CHROME:-chromium}"
OUT="${OUT_URL:-$INGEST/${STREAM_KEY:?set STREAM_KEY}}"
export DISPLAY=:99

# Audio: a PulseAudio "mix" that the browser (spawn alert) and the music player play into; ffmpeg streams that mix.
AUDIO_IN=(-f lavfi -i anullsrc=channel_layout=stereo:sample_rate=44100)   # fallback: silence
mkdir -p "${XDG_RUNTIME_DIR:-/tmp/xdg}"
if command -v pulseaudio >/dev/null && pulseaudio -D --exit-idle-time=-1 --disallow-exit --log-target=stderr 2>/dev/null; then
  sleep 1
  pactl load-module module-null-sink sink_name=mix sink_properties=device.description=mix >/dev/null && pactl set-default-sink mix \
    && AUDIO_IN=(-thread_queue_size 1024 -f pulse -sample_rate 44100 -channels 2 -i mix.monitor) && echo "[stream] audio: PulseAudio mix"
  /music.sh &
fi

W="${OUT_RES%x*}"; H="${OUT_RES#*x}"
ZOOM=$(awk "BEGIN{printf \"%.4f\", $W/1920}")
# The virtual screen. If it ever dies, ffmpeg can't open :99 ("Cannot open display :99.0") and loops forever —
# that took the 24/7 stream down on 2026-12-15 — so it is (re)started inside the loop whenever it isn't running.
XPID=""
start_xvfb() {
  pkill -x Xvfb 2>/dev/null; rm -f /tmp/.X99-lock /tmp/.X11-unix/X99
  Xvfb :99 -screen 0 "${W}x${H}x24" -nolisten tcp &
  XPID=$!
  for _ in $(seq 1 20); do [ -e /tmp/.X11-unix/X99 ] && break; sleep 0.5; done
  echo "[stream] Xvfb started (pid $XPID)" >&2
}
start_xvfb
FAILS=0
while true; do
  if ! kill -0 "$XPID" 2>/dev/null || [ "$FAILS" -ge 3 ]; then
    echo "[stream] display :99 missing or 3 quick failures — restarting Xvfb" >&2
    pkill -f "$CHROME" 2>/dev/null; start_xvfb; FAILS=0
  fi
  "$CHROME" --no-sandbox --kiosk --start-fullscreen --window-position=0,0 --window-size=1920,1080 --force-device-scale-factor="$ZOOM" \
    --disable-infobars --noerrdialogs --hide-scrollbars --disable-session-crashed-bubble --autoplay-policy=no-user-gesture-required \
    --user-data-dir=/tmp/chrome-profile "$PAGE_URL" >/dev/null 2>&1 &
  CPID=$!
  sleep 8
  STARTED=$(date +%s)
  # audio = the mix (spawn alert + music), or silence if PulseAudio isn't available; 30 fps, keyframe every 2 s
  timeout 24h ffmpeg -hide_banner -loglevel warning \
    -thread_queue_size 1024 -f x11grab -framerate 30 -video_size "${W}x${H}" -draw_mouse 0 -i :99.0 \
    "${AUDIO_IN[@]}" \
    -stats -stats_period 60 -c:v libx264 -preset veryfast -tune zerolatency -b:v "$BITRATE" -maxrate "$BITRATE" -bufsize 6000k \
    -pix_fmt yuv420p -g 60 -keyint_min 60 -af aresample=async=1000 -c:a aac -b:a 128k -ar 44100 -f flv "$OUT"
  RC=$?
  # a run shorter than 2 minutes counts as a quick failure (3 in a row -> fresh Xvfb)
  if [ $(( $(date +%s) - STARTED )) -lt 120 ]; then FAILS=$((FAILS + 1)); else FAILS=0; fi
  echo "[stream] ffmpeg stopped ($RC) — restarting in 5s" >&2
  kill "$CPID" 2>/dev/null; sleep 5   # fresh browser each day / after any drop
done
