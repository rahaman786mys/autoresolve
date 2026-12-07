/** Simple zero-drift lognormal fair value for binary crypto price markets. */
function erf(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-ax * ax);
  return sign * y;
}
const Phi = (x) => 0.5 * (1 + erf(x / Math.SQRT2));

const YEAR = 365 * 24 * 3600;
const VOL = { SOL: 0.75, BTC: 0.5, ETH: 0.6 };

/** P(S_T >= K) under zero drift; for <= return the complement. */
function fairYes(asset, spot, strike, comparator, durationSecs) {
  const tau = Math.max(durationSecs, 1) / YEAR;
  const vol = VOL[asset] ?? 0.6;
  const s = Math.sqrt(tau);
  if (s <= 0 || spot <= 0 || strike <= 0) return 0.5;
  const d2 = (Math.log(spot / strike) - 0.5 * vol * vol * tau) / (vol * s);
  const p = Phi(d2);
  return comparator === ">=" ? p : 1 - p;
}

/** Strike at z standard deviations from spot for the given horizon. */
function strikeAt(asset, spot, durationSecs, z) {
  const tau = Math.max(durationSecs, 1) / YEAR;
  const vol = VOL[asset] ?? 0.6;
  return spot * Math.exp(z * vol * Math.sqrt(tau));
}

function seedBps(asset, spot, strike, comparator, durationSecs) {
  const p = fairYes(asset, spot, strike, comparator, durationSecs);
  return Math.min(9900, Math.max(100, Math.round(p * 10000)));
}

module.exports = { fairYes, strikeAt, seedBps, Phi, VOL };
