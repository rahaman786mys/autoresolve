/**
 * Create the AutoResolve market series with the builder wallet.
 *
 *   BUILDER_SECRET='[...]' node keeper/create-markets.cjs
 *   (or put the keypair at ./builder.json)
 *
 * Idempotent: markets whose on-chain name already exists are skipped.
 */
const { Connection, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const {
  RPC,
  USDC_MINT,
  loadBuilder,
  getClient,
  readJson,
  writeJson,
  fetchPythPrice,
  ensureUsdc,
  MARKETS_FILE,
} = require("./common.cjs");

const PREFIX = "AR:";

function decodeName(raw) {
  try {
    return Buffer.from(raw).toString("utf8").replace(/\0+$/g, "").trim();
  } catch {
    return "";
  }
}

async function main() {
  const builder = loadBuilder();
  const connection = new Connection(RPC, "confirmed");
  console.log("builder", builder.publicKey.toBase58());

  const sol = (await connection.getBalance(builder.publicKey)) / LAMPORTS_PER_SOL;
  console.log("SOL", sol.toFixed(4), "mUSDC", await ensureUsdc(connection, builder.publicKey, 350));
  if (sol < 0.02) {
    throw new Error(
      `Builder needs devnet SOL for fees. Send ~0.2 SOL to ${builder.publicKey.toBase58()} and re-run.`,
    );
  }

  const client = getClient(connection, builder);
  const spots = {};
  for (const symbol of ["SOL", "BTC", "ETH"]) {
    spots[symbol] = (await fetchPythPrice(connection, symbol)).price;
    console.log(`${symbol}/USD`, spots[symbol].toFixed(2));
  }

  const specs = [
    { asset: "SOL", comparator: ">=", mult: 1.005, duration: 600, bps: 4700, tag: "10m demo" },
    { asset: "SOL", comparator: ">=", mult: 1.015, duration: 3600, bps: 4600, tag: "1h" },
    { asset: "BTC", comparator: ">=", mult: 1.01, duration: 86400, bps: 4700, tag: "24h" },
    { asset: "ETH", comparator: ">=", mult: 1.01, duration: 86400, bps: 4700, tag: "24h" },
    { asset: "SOL", comparator: ">=", mult: 1.04, duration: 259200, bps: 4200, tag: "72h" },
    { asset: "BTC", comparator: "<=", mult: 0.98, duration: 259200, bps: 4300, tag: "72h" },
  ];

  // Existing names, so re-runs don't duplicate.
  let existing = new Set();
  try {
    const all = await client.fetchAllMarkets(443);
    for (const w of all) {
      const name = decodeName(w.account?.name);
      if (name.startsWith(PREFIX)) existing.add(name);
    }
  } catch (err) {
    console.warn("could not enumerate existing markets:", err.message);
  }

  const now = Math.floor(Date.now() / 1000);
  const created = [];
  const stored = readJson(MARKETS_FILE, []);

  for (const spec of specs) {
    const strike = Number((spots[spec.asset] * spec.mult).toFixed(2));
    const endTs = now + spec.duration;
    const name = `${PREFIX}${spec.asset}${spec.comparator}${strike.toFixed(2)}@${endTs}`;
    if (Buffer.byteLength(name) > 64) throw new Error(`name too long: ${name}`);
    if (existing.has(name)) {
      console.log("skip existing", name);
      continue;
    }

    console.log(`creating ${name} (${spec.tag}, seed 50 mUSDC)…`);
    try {
      const res = await client.send.createMarket({
        name,
        durationSecs: spec.duration,
        initialPriceBps: spec.bps,
        depositUsdc: 50,
      });
      const account = await client.fetchMarket(res.marketPda);
      const actualEnd = Number(account.endTs.toString());
      const meta = {
        id: Number(res.marketId),
        pda: res.marketPda,
        asset: spec.asset,
        strike,
        comparator: spec.comparator,
        endTs: actualEnd,
        seed: 50,
        name,
      };
      created.push(meta);
      console.log("  ok", res.marketPda, "end", new Date(actualEnd * 1000).toISOString(), "tx", res.signature);
    } catch (err) {
      console.error("  failed:", err.message);
    }
  }

  if (created.length > 0) {
    const byName = new Map();
    for (const m of [...stored, ...created]) byName.set(m.name, m);
    const merged = Array.from(byName.values()).sort((a, b) => a.endTs - b.endTs);
    writeJson(MARKETS_FILE, merged);
    console.log(`wrote ${merged.length} markets to ${MARKETS_FILE}`);
  } else {
    console.log("nothing new to write");
  }

  const ata = getAssociatedTokenAddressSync(USDC_MINT, builder.publicKey);
  try {
    console.log("builder mUSDC left", (await connection.getTokenAccountBalance(ata)).value.uiAmount);
  } catch {}
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
