// obslink.js — each channel's private OBS Source link (used by the bot for !hunt obs and by the website)
const crypto = require("crypto");
const cfg = require("./config");
const db = require("./db");

// one stable code per channel, created on first use (atomic: the bot and the website may both ask first)
const codeFor = (bid) => db.atomic(() => {
  const key = `obs:${bid}`;
  let code = db.q.getSetting.get(key)?.value;
  if (!code) {
    code = crypto.randomBytes(6).toString("base64url").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8).padEnd(8, "x");
    db.q.setSetting.run(key, code);
    db.q.setSetting.run(`obs-code:${code}`, bid);
  }
  return code;
});
const channelForCode = (code) => db.q.getSetting.get(`obs-code:${String(code).toLowerCase()}`)?.value || null;
const linkFor = (bid) => `${cfg.BASE_URL}/obs-source/${codeFor(bid)}`;

module.exports = { codeFor, channelForCode, linkFor };
