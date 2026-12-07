/**
 * Honest on-chain traction for AutoResolve markets:
 * swaps, unique external wallets, mUSDC volume and estimated pm-AMM fees.
 *
 * External wallets exclude the operator and the public demo-burner pool.
 * Fees are an estimate: 2% of the USDC leg, labelled as such.
 */
const fs = require("node:fs");
const path = require("node:path");
const { Connection, PublicKey } = require("@solana/web3.js");
const { RPC, PROGRAM_ID, USDC_MINT, MARKETS_FILE, RESOLUTIONS_FILE } = require("./common.cjs");

const PM_AMM = PROGRAM_ID.toBase58();
const USDC = USDC_MINT.toBase58();
const OPERATOR = "4YGqQTpxoQc4huB1YRz87sCdKoES2NA5QzxoAzLHKWAQ";

function loadPool() {
  try {
    const pool = JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", "public", "burners.json"), "utf8"));
    return new Set(pool.map((p) => p.address));
  } catch {
    return new Set();
  }
}

function tokenDeltas(tx, mint) {
  const deltas = new Map();
  for (const side of ["preTokenBalances", "postTokenBalances"]) {
    for (const b of tx.meta?.[side] || []) {
      if (b.mint !== mint || !b.owner) continue;
      const amount = Number(b.uiTokenAmount?.amount ?? 0);
      deltas.set(b.owner, (deltas.get(b.owner) || 0) + (side === "postTokenBalances" ? amount : -amount));
    }
  }
  return deltas;
}

function signersOf(tx) {
  const keys = tx.transaction.message.accountKeys || [];
  const n = tx.transaction.message.header?.numRequiredSignatures ?? 0;
  return keys.slice(0, n).map((k) => (typeof k === "string" ? k : k.pubkey?.toBase58?.() ?? String(k)));
}

(async () => {
  const connection = new Connection(RPC, "confirmed");
  const markets = JSON.parse(fs.readFileSync(MARKETS_FILE, "utf8"));
  const pool = loadPool();
  const wallets = new Map();
  const seen = new Set();
  let swaps = 0;
  let volume = 0;

  for (const meta of markets) {
    let sigs = [];
    try {
      sigs = await connection.getSignaturesForAddress(new PublicKey(meta.pda), { limit: 500 });
    } catch (err) {
      console.error("signatures", meta.pda, err.message);
      continue;
    }
    for (const s of sigs) {
      if (seen.has(s.signature)) continue;
      seen.add(s.signature);
      let tx;
      try {
        tx = await connection.getTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
      } catch {
        continue;
      }
      if (!tx || tx.meta?.err) continue;
      const logs = tx.meta?.logMessages || [];
      if (!logs.some((l) => l.includes("Instruction: Swap")) || !logs.some((l) => l.includes(PM_AMM))) continue;
      const signers = signersOf(tx).filter((w) => w !== OPERATOR && !pool.has(w));
      if (signers.length === 0) continue;
      const deltas = tokenDeltas(tx, USDC);
      let txVolume = 0;
      for (const w of signers) {
        const d = Math.abs(deltas.get(w) || 0);
        if (d <= 0) continue;
        txVolume += d;
        const row = wallets.get(w) || { wallet: w, swaps: 0, volumeUsdc: 0 };
        row.swaps += 1;
        row.volumeUsdc += d;
        wallets.set(w, row);
      }
      if (txVolume > 0) {
        swaps += 1;
        volume += txVolume;
      }
    }
  }

  const resolutions = JSON.parse(fs.readFileSync(RESOLUTIONS_FILE, "utf8"));
  const timed = resolutions
    .filter((r) => r.resolvedAt && r.endTs)
    .map((r) => ({
      resolveLag: r.resolvedAt - r.endTs,
      publishLag: r.publishTime != null ? r.publishTime - r.endTs : null,
    }));
  const median = (values) => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const recent = timed.slice(0, 5);
  const top = Array.from(wallets.values())
    .sort((a, b) => b.volumeUsdc - a.volumeUsdc)
    .slice(0, 10)
    .map((w) => ({ ...w, volumeUsdc: Number((w.volumeUsdc / 1e6).toFixed(6)) }));

  const out = {
    generatedAt: new Date().toISOString(),
    slot: await connection.getSlot(),
    source: "solana-devnet (pm-AMM swap logs + token deltas)",
    markets: markets.length,
    swaps,
    externalWallets: wallets.size,
    volumeUsdc: Number((volume / 1e6).toFixed(6)),
    feesUsdc: Number(((volume * 0.02) / 1e6).toFixed(6)),
    feeNote: "2% of the USDC leg, estimated from token deltas",
    settlements: resolutions.length,
    medianSettleLagSecs: median(timed.map((x) => x.resolveLag)),
    medianPublishLagSecs: median(timed.map((x) => x.publishLag).filter((x) => x != null)),
    recentMedianSettleLagSecs: median(recent.map((x) => x.resolveLag)),
    recentMedianPublishLagSecs: median(recent.map((x) => x.publishLag).filter((x) => x != null)),
    topWallets: top,
    exclusion: "operator and public demo-burner pool addresses excluded",
  };
  fs.writeFileSync(path.resolve(__dirname, "..", "public", "stats.json"), JSON.stringify(out, null, 2) + "\n");
  console.log(
    `stats: ${out.markets} markets, ${out.swaps} swaps, ${out.externalWallets} non-operator wallets, ${out.volumeUsdc} mUSDC volume, ${out.feesUsdc} est. fees`,
  );
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
