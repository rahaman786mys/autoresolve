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
const { parseName, decideSide } = require("../keeper/decide.cjs");

async function main() {
  const resolutions = JSON.parse(fs.readFileSync(RESOLUTIONS_FILE, "utf8"));
  const connection = new Connection(RPC, "confirmed");
  const client = PmAmmClient.readOnly(connection, PROGRAM_ID, USDC_MINT);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const pdas = resolutions.map((r) => new PublicKey(r.pda));
  // Public devnet RPC 429s a fan-out; read every market account in one call.
  let markets = [];
  try {
    markets = await client.program.account.market.fetchMultiple(pdas);
  } catch (err) {
    console.warn("batch market read failed:", err.message);
  }
  let failures = 0;

  for (let index = 0; index < resolutions.length; index++) {
    const r = resolutions[index];
    const label = `${r.asset}${r.comparator || ">="}${r.strike} -> ${r.side}`;
    try {
      let market = markets[index] ?? null;
      if (!market) market = await client.fetchMarket(pdas[index]);
      if (!market || !market.resolved) throw new Error("market not resolved on-chain");
      const onChain = market.winningSide === 1 ? "YES" : market.winningSide === 2 ? "NO" : null;
      if (onChain !== r.side) throw new Error(`winningSide mismatch: chain=${onChain} log=${r.side}`);

      const onChainName = Buffer.from(market.name).toString("utf8").replace(/\0+$/g, "").trim();
      const parsed = parseName(onChainName);
      if (!parsed) throw new Error(`cannot parse on-chain market name: ${onChainName}`);
      const comparator = r.comparator || ">=";
      if (
        parsed.asset !== r.asset ||
        parsed.strike !== r.strike ||
        parsed.comparator !== comparator ||
        Math.abs(parsed.endTs - r.endTs) > 15
      ) {
        throw new Error(
          `market terms mismatch: chain=${parsed.asset}${parsed.comparator}${parsed.strike}@${parsed.endTs} log=${r.asset}${comparator}${r.strike}@${r.endTs}`,
        );
      }
      const recomputed = decideSide(parsed.comparator, parsed.strike, r.price);
      if (recomputed.toUpperCase() !== r.side) {
        throw new Error(`rule recompute mismatch: price=${r.price} implies ${recomputed.toUpperCase()} log=${r.side}`);
      }

      // Pace transaction reads and retry 429s so one rate-limited call cannot
      // turn a valid settlement log into a red build.
      let tx = null;
      for (let attempt = 0; attempt < 3 && !tx; attempt++) {
        try {
          tx = await connection.getTransaction(r.signature, {
            maxSupportedTransactionVersion: 0,
            commitment: "confirmed",
          });
        } catch (err) {
          if (attempt === 2) throw err;
          await sleep(1500 * (attempt + 1));
        }
      }
      if (!tx) throw new Error("resolver transaction not found on this RPC");
      if (tx.meta?.err) throw new Error(`resolver transaction failed: ${JSON.stringify(tx.meta.err)}`);
      if (tx.blockTime != null && tx.blockTime < parsed.endTs) {
        throw new Error(`resolver tx predates expiry: blockTime=${tx.blockTime} endTs=${parsed.endTs}`);
      }

      if (r.publishTime != null && r.publishTime < parsed.endTs) {
        throw new Error(`pre-expiry Pyth print: publishTime=${r.publishTime} on-chain endTs=${parsed.endTs}`);
      }

      console.log(`PASS ${label} · ${r.signature.slice(0, 12)}…`);
      await sleep(700);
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
