/** Generate a small pool of pre-funded devnet demo burners for zero-friction judging. */
const fs = require("node:fs");
const { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } = require("@solana/web3.js");
const { RPC, loadBuilder } = require("../keeper/common.cjs");

const COUNT = 20;
const FUND = 0.05 * LAMPORTS_PER_SOL;

(async () => {
  const builder = loadBuilder();
  const connection = new Connection(RPC, "confirmed");
  const burners = Array.from({ length: COUNT }, () => Keypair.generate());
  console.log("builder", builder.publicKey.toBase58(), "sol", (await connection.getBalance(builder.publicKey)) / LAMPORTS_PER_SOL);

  for (let offset = 0; offset < burners.length; offset += 10) {
    const batch = burners.slice(offset, offset + 10);
    const tx = new Transaction();
    for (const kp of batch) {
      tx.add(SystemProgram.transfer({ fromPubkey: builder.publicKey, toPubkey: kp.publicKey, lamports: FUND }));
    }
    tx.feePayer = builder.publicKey;
    tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
    tx.sign(builder);
    const sig = await connection.sendRawTransaction(tx.serialize());
    await connection.confirmTransaction(sig, "confirmed");
    console.log("funded batch", offset / 10 + 1, sig);
  }

  const out = burners.map((kp) => ({ address: kp.publicKey.toBase58(), secret: Array.from(kp.secretKey) }));
  fs.writeFileSync("public/burners.json", JSON.stringify(out, null, 2) + "\n");
  console.log("wrote public/burners.json", out.length, "burners");
  console.log("builder sol left", (await connection.getBalance(builder.publicKey)) / LAMPORTS_PER_SOL);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
