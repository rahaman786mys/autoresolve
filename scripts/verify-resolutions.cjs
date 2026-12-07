/**
 * Verify every settlement in public/resolutions.json against Solana:
 *  - the market account exists, is resolved, and its winning side matches the log
 *  - the resolver transaction exists and succeeded
 *  - the settlement policy held (Pyth publish time at/after expiry)
 *
 * Exit 1 on any mismatch. Run in CI on every push and before the keeper commits.
 */
const fs = require("node:fs");
const path = require("node:path");
const { Connection, PublicKey } = require("@solana/web3.js");
const { PmAmmClient } = require("@pm-amm/sdk");
const { RPC, PROGRAM_ID, USDC_MINT, RESOLUTIONS_FILE } = require("../keeper/common.cjs");

async function main() {
  const resolutions = JSON.parse(fs.readFileSync(RESOLUTIONS_FILE, "utf8"));
  const connection = new Connection(RPC, "confirmed");
  const client = PmAmmClient.readOnly(connection, PROGRAM_ID, USDC_MINT);
  let failures = 0;

  for (const r of resolutions) {
    const label = `${r.asset}${r.comparator || ">="}${r.strike} -> ${r.side}`;
    try {
      const market = await client.fetchMarket(new PublicKey(r.pda));
      if (!market || !market.resolved) throw new Error("market not resolved on-chain");
      const onChain = market.winningSide === 1 ? "YES" : market.winningSide === 2 ? "NO" : null;
      if (onChain !== r.side) throw new Error(`winningSide mismatch: chain=${onChain} log=${r.side}`);

      const tx = await connection.getTransaction(r.signature, {
        maxSupportedTransactionVersion: 0,
        commitment: "confirmed",
      });
      if (!tx) throw new Error("resolver transaction not found on this RPC");
      if (tx.meta?.err) throw new Error(`resolver transaction failed: ${JSON.stringify(tx.meta.err)}`);

      if (r.publishTime != null && r.endTs != null && r.publishTime < r.endTs) {
        throw new Error(`pre-expiry Pyth print: publishTime=${r.publishTime} endTs=${r.endTs}`);
      }

      console.log(`PASS ${label} · ${r.signature.slice(0, 12)}…`);
    } catch (err) {
      failures++;
      console.error(`FAIL ${label} · ${err.message}`);
    }
  }

  console.log(`${resolutions.length - failures}/${resolutions.length} settlements verified`);
  if (failures > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
