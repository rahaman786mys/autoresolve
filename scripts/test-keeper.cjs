const test = require("node:test");
const assert = require("node:assert/strict");
const { decideSide, isFresh, parseName } = require("../keeper/decide.cjs");

test("decideSide handles both comparators", () => {
  assert.equal(decideSide(">=", 62.29, 62.29), "yes");
  assert.equal(decideSide(">=", 62.29, 62.28), "no");
  assert.equal(decideSide("<=", 45.0, 45.0), "yes");
  assert.equal(decideSide("<=", 45.0, 45.01), "no");
});

test("isFresh rejects pre-expiry and stale prints", () => {
  assert.equal(isFresh(1000, 1000, 1100), true);
  assert.equal(isFresh(999, 1000, 1100), false);
  assert.equal(isFresh(1000, 1000, 1601), false);
  assert.equal(isFresh(1000, 1000, 1600), true);
});

test("parseName round-trips the market manifest format", () => {
  assert.deepEqual(parseName("AR:SOL>=62.29@1796602428"), {
    asset: "SOL",
    comparator: ">=",
    strike: 62.29,
    endTs: 1796602428,
  });
  assert.equal(parseName("not a market"), null);
});
