/**
 * Top up the devnet demo burner pool when a burner runs low on gas.
 * The pool keys are intentionally public (devnet only); this keeps the one-click
 * judge path working without exposing the builder key.
 */
const fs = require("node:fs");
const path = require("node:path");
const { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } = require("@solana/web3.js");
const { RPC, loadBuilder } = require("./common.cjs");

const FILE = path.resolve(__dirname, "..", "public", "burners.json");
const MIN = 0.02 * LAMPORTS_PER_SOL;
const TOPUP = 0.04 * LAMPORTS_PER_SOL;
const MAX_TOPUPS = 10;

(async () => {
  if (!fs.existsSync(FILE)) {
    console.log("no burner pool");
    return;
  }
  const builder = loadBuilder();
  const connection = new Connection(RPC, "confirmed");
  const pool = JSON.parse(fs.readFileSync(FILE, "utf8"));
  let topped = 0;
  for (const entry of pool) {
    if (topped >= MAX_TOPUPS) break;
    try {
      const address = new PublicKey(entry.address);
      const balance = await connection.getBalance(address);
      if (balance >= MIN) continue;
      const builderBalance = await connection.getBalance(builder.publicKey);
      if (builderBalance < 0.5 * LAMPORTS_PER_SOL) {
        console.log("builder reserve too low; stopping");
        break;
      }
      const tx = new Transaction().add(
        SystemProgram.transfer({ fromPubkey: builder.publicKey, toPubkey: address, lamports: TOPUP }),
      );
      tx.feePayer = builder.publicKey;
      tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
      tx.sign(builder);
      const sig = await connection.sendRawTransaction(tx.serialize());
      await connection.confirmTransaction(sig, "confirmed");
      topped++;
      console.log("topped", entry.address, sig);
    } catch (err) {
      console.error("refill", entry.address, err.message);
    }
  }
  console.log(`topped ${topped} burner(s)`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
