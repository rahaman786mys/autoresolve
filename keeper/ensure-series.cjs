/**
 * Roll the market series when the current one is stale.
 *
 * The daily create workflow relies on GitHub's scheduled cron, which is
 * best-effort (and has not fired for this repo). The continuous keeper calls
 * this at the start of each run instead; create-markets.cjs is idempotent by
 * on-chain name, and this guard prevents a new series on every 3-hour block.
 */
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { ROOT, readJson } = require("./common.cjs");

const STATE = path.join(ROOT, "public", "series.json");
const MAX_AGE_SECS = Number(process.env.SERIES_MAX_AGE_HOURS || 20) * 3600;

const state = readJson(STATE, null);
const now = Math.floor(Date.now() / 1000);
const age = now - Number(state?.lastCreatedAt || 0);

if (state && age < MAX_AGE_SECS) {
  console.log(`series is ${Math.round(age / 3600)}h old; next roll in ${Math.round((MAX_AGE_SECS - age) / 3600)}h`);
  process.exit(0);
}

console.log("series due; creating a new market series");
execFileSync(process.execPath, [path.join(__dirname, "create-markets.cjs")], {
  stdio: "inherit",
  env: process.env,
});
