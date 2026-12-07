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
  ROOT,
  loadBuilder,
  getClient,
  readJson,
  writeJson,
  fetchPythPrice,
  ensureUsdc,
  MARKETS_FILE,
} = require("./common.cjs");
const path = require("node:path");

const { fairYes, strikeAt, seedBps } = require("./pricing.cjs");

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

  // Balanced series: Up/Down at 15m, then target strikes at 1h/24h/72h.
  // Strikes are set at z standard deviations from spot; the initial price is the
  // lognormal fair value, so neither side is systematically cheap.
  const specs = [
    { asset: "SOL", comparator: ">=", z: 0, duration: 900, seed: 15 },
    { asset: "BTC", comparator: ">=", z: 0, duration: 900, seed: 15 },
    { asset: "ETH", comparator: ">=", z: 0, duration: 900, seed: 15 },
    { asset: "SOL", comparator: ">=", z: 0.6, duration: 3600, seed: 15 },
    { asset: "BTC", comparator: "<=", z: -0.6, duration: 3600, seed: 15 },
    { asset: "ETH", comparator: ">=", z: 0.5, duration: 86400, seed: 20 },
    { asset: "BTC", comparator: ">=", z: -0.5, duration: 86400, seed: 20 },
    { asset: "SOL", comparator: "<=", z: -0.75, duration: 259200, seed: 20 },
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
    const strike = Number(strikeAt(spec.asset, spots[spec.asset], spec.duration, spec.z).toFixed(2));
    const endTs = now + spec.duration;
    const name = `${PREFIX}${spec.asset}${spec.comparator}${strike.toFixed(2)}@${endTs}`;
    if (Buffer.byteLength(name) > 64) throw new Error(`name too long: ${name}`);
    if (existing.has(name)) {
      console.log("skip existing", name);
      continue;
    }
    const fair = fairYes(spec.asset, spots[spec.asset], strike, spec.comparator, spec.duration);
    const bps = seedBps(spec.asset, spots[spec.asset], strike, spec.comparator, spec.duration);

    console.log(
      `creating ${name} (${spec.duration / 60}m, ${spec.comparator}, fair ${(fair * 100).toFixed(1)}%, seed ${bps} bps, ${spec.seed} mUSDC)…`,
    );
    try {
      const res = await client.send.createMarket({
        name,
        durationSecs: spec.duration,
        initialPriceBps: bps,
        depositUsdc: spec.seed,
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
        seed: spec.seed,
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
    writeJson(path.join(ROOT, "public", "series.json"), {
      lastCreatedAt: Math.floor(Date.now() / 1000),
      at: new Date().toISOString(),
      markets: merged.length,
    });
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
