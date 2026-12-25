// linkcfg.js — where the website reaches the bot: this machine only, with a key the launcher makes up on every start
module.exports = {
  PORT: Number(process.env.DH_LINK_PORT || 3901),
  KEY: process.env.DH_LINK_KEY || "local-dev",
};
