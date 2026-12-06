const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");

const HELIUS_API_KEY = process.env.HELIUS_API_KEY;
const RPC =
  process.env.RPC_URL ||
  (HELIUS_API_KEY ? `https://devnet.helius-rpc.com/?api-key=${HELIUS_API_KEY}` : "https://devnet.rpcpool.com");
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const PYTH_PUSH_PROGRAM_ID = new PublicKey("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";

const FEEDS = {
  SOL: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
  BTC: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
  ETH: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
};

const ROOT = path.resolve(__dirname, "..");
const MARKETS_FILE = path.join(ROOT, "public", "markets.json");
const RESOLUTIONS_FILE = path.join(ROOT, "public", "resolutions.json");

function loadBuilder() {
  if (process.env.BUILDER_SECRET) {
    const parsed = JSON.parse(process.env.BUILDER_SECRET);
    return Keypair.fromSecretKey(Uint8Array.from(parsed));
  }
  const file = process.env.BUILDER_KEYPAIR || path.join(ROOT, "builder.json");
  if (!fs.existsSync(file)) throw new Error(`No builder keypair at ${file} and no BUILDER_SECRET env`);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
}

function getClient(connection, keypair) {
  const provider = new AnchorProvider(connection, new Wallet(keypair), { commitment: "confirmed" });
  return PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}

function hexToBytes(hex) {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  const out = Buffer.alloc(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function priceFeedPda(feedId) {
  const shard = Buffer.alloc(2);
  shard.writeUInt16LE(0, 0);
  return PublicKey.findProgramAddressSync([shard, hexToBytes(feedId)], PYTH_PUSH_PROGRAM_ID)[0];
}

async function fetchPythPrice(connection, symbol) {
  const pda = priceFeedPda(FEEDS[symbol]);
  const info = await connection.getAccountInfo(pda, "confirmed");
  if (!info || info.data.length < 125) throw new Error(`No Pyth account for ${symbol}`);
  const d = info.data;
  const price = d.readBigInt64LE(73);
  const conf = d.readBigUInt64LE(81);
  const expo = d.readInt32LE(89);
  const publishTime = Number(d.readBigInt64LE(93));
  const factor = Math.pow(10, expo);
  return { price: Number(price) * factor, conf: Number(conf) * factor, publishTime };
}

async function ensureUsdc(connection, pubkey, min = 50) {
  const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
  const ata = getAssociatedTokenAddressSync(USDC_MINT, pubkey);
  let bal = 0;
  try {
    bal = (await connection.getTokenAccountBalance(ata)).value.uiAmount || 0;
  } catch {}
  if (bal >= min) return bal;
  console.log(`claiming mUSDC for ${pubkey.toBase58()}…`);
  const res = await fetch(FAUCET_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: pubkey.toBase58() }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`faucet ${res.status}: ${body.error || "unknown"}`);
  if (body.signature) {
    try {
      await connection.confirmTransaction(body.signature, "confirmed");
    } catch {}
  }
  try {
    bal = (await connection.getTokenAccountBalance(ata)).value.uiAmount || 0;
  } catch {}
  return bal;
}

module.exports = {
  RPC,
  PROGRAM_ID,
  USDC_MINT,
  FEEDS,
  ROOT,
  MARKETS_FILE,
  RESOLUTIONS_FILE,
  loadBuilder,
  getClient,
  readJson,
  writeJson,
  fetchPythPrice,
  ensureUsdc,
};
