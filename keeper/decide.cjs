/** Pure helpers shared by the keeper and its tests. */

function decideSide(comparator, strike, price) {
  const p = Number(price);
  const s = Number(strike);
  if (comparator === ">=") return p >= s ? "yes" : "no";
  if (comparator === "<=") return p <= s ? "yes" : "no";
  throw new Error(`unknown comparator: ${comparator}`);
}

/**
 * Settlement uses the first Pyth update observed after expiry. Reject an update
 * that predates expiry (would settle from a pre-expiry print) or one older than
 * maxAgeSecs at execution (stale feed / RPC hiccup); the next cron run retries.
 */
function isFresh(publishTime, endTs, now, maxAgeSecs = 600) {
  return Number(publishTime) >= Number(endTs) && Number(now) - Number(publishTime) <= maxAgeSecs;
}

function parseName(name) {
  const m = /^AR:([A-Z]+)(>=|<=)([0-9.]+)@(\d+)$/.exec(String(name || "").trim());
  if (!m) return null;
  return { asset: m[1], comparator: m[2], strike: Number(m[3]), endTs: Number(m[4]) };
}

module.exports = { decideSide, isFresh, parseName };
