/**
 * AutoResolve keeper: settle every expired market from Pyth.
 *
 *   BUILDER_SECRET='[...]' node keeper/resolve.cjs
 *
 * Run by the GitHub Actions keeper every 30s (continuous self-chaining job).
 * For each expired, unresolved market:
 *  - read the on-chain Pyth price for the market's asset
 *  - compare it to the strike (the same comparison encoded in the name)
 *  - submit resolveMarket(yes|no) as the market authority
 *  - append the settlement to public/resolutions.json
 */
const { Connection } = require("@solana/web3.js");
const { RPC, loadBuilder, getClient, readJson, writeJson, fetchPythPrice, MARKETS_FILE, RESOLUTIONS_FILE } = require("./common.cjs");
const { decideSide, isFresh, parseName } = require("./decide.cjs");

async function main() {
  const builder = loadBuilder();
  const connection = new Connection(RPC, "confirmed");
  const client = getClient(connection, builder);
  const markets = readJson(MARKETS_FILE, []);
  const resolutions = readJson(RESOLUTIONS_FILE, []);
  const now = Math.floor(Date.now() / 1000);

  let resolved = 0;
  for (const meta of markets) {
    if (!meta?.pda || !meta?.endTs) continue;
    if (meta.endTs > now - 5) continue;
    try {
      const account = await client.fetchMarket(meta.pda);
      if (!account) continue;
      if (account.resolved) continue;

      // The on-chain name is the source of truth. markets.json can drift by a
      // few seconds (clock at creation); settling on its endTs could accept a
      // pre-expiry Pyth print. Re-derive the terms before deciding.
      const chainName = Buffer.from(account.name || []).toString("utf8").replace(/\0+$/g, "").trim();
      const terms = parseName(chainName);
      if (!terms) {
        console.error(`skip ${meta.pda}: cannot parse on-chain name (${chainName || "empty"})`);
        continue;
      }
      const nowTs = Math.floor(Date.now() / 1000);
      if (terms.endTs > nowTs - 5) continue;

      const pyth = await fetchPythPrice(connection, terms.asset);
      if (!isFresh(pyth.publishTime, terms.endTs, Math.floor(Date.now() / 1000))) {
        console.log(
          `skip ${meta.pda}: Pyth update ${pyth.publishTime} is pre-expiry (${terms.endTs}) or stale; retrying next tick`,
        );
        continue;
      }
      const side = decideSide(terms.comparator, terms.strike, pyth.price);

      console.log(
        `resolving ${terms.asset}${terms.comparator}${terms.strike} @ ${terms.endTs} with Pyth $${pyth.price.toFixed(2)} (published ${pyth.publishTime}) -> ${side.toUpperCase()}`,
      );
      const signature = await client.send.resolveMarket(meta.pda, side);
      resolutions.unshift({
        pda: meta.pda,
        asset: terms.asset,
        strike: terms.strike,
        comparator: terms.comparator,
        endTs: terms.endTs,
        side: side.toUpperCase(),
        price: Number(pyth.price.toFixed(4)),
        conf: Number(pyth.conf.toFixed(4)),
        publishTime: pyth.publishTime,
        resolvedAt: Math.floor(Date.now() / 1000),
        signature,
      });
      resolved++;
    } catch (err) {
      console.error(`resolve ${meta.pda} failed:`, err.message || err);
    }
  }

  if (resolved > 0) {
    writeJson(RESOLUTIONS_FILE, resolutions.slice(0, 200));
    console.log(`resolved ${resolved} market(s); wrote ${RESOLUTIONS_FILE}`);
  } else {
    console.log("nothing to resolve");
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
