import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { i80f48ToNumber, priceFromReserves } from "@pm-amm/sdk/math";
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { Buffer } from "buffer";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PM_AMM_PROGRAM_ID, USDC_MINT } from "./constants";

export interface MarketState {
  price: number; // probability YES, 0..1
  lEff: number;
  reserveYes: number;
  reserveNo: number;
  endTs: number;
  resolved: boolean;
  winningSide: number;
}

export function readClient(connection: Connection): PmAmmClient {
  return PmAmmClient.readOnly(connection, PM_AMM_PROGRAM_ID, USDC_MINT);
}

export function signingClient(connection: Connection, keypair: Keypair): PmAmmClient {
  const provider = new AnchorProvider(connection, new Wallet(keypair), { commitment: "confirmed" });
  return PmAmmClient.fromProvider(provider, PM_AMM_PROGRAM_ID, USDC_MINT);
}

export function marketState(m: any, now = Math.floor(Date.now() / 1000)): MarketState {
  const endTs = Number(m.endTs.toString());
  const lZero = i80f48ToNumber(m.lZero);
  const lEff = lZero * Math.sqrt(Math.max(endTs - now, 1));
  const reserveYes = i80f48ToNumber(m.reserveYes);
  const reserveNo = i80f48ToNumber(m.reserveNo);
  let price = priceFromReserves(reserveYes, reserveNo, lEff);
  if (!Number.isFinite(price)) price = 0.5;
  price = Math.min(0.999, Math.max(0.001, price));
  return {
    price,
    lEff,
    reserveYes,
    reserveNo,
    endTs,
    resolved: Boolean(m.resolved),
    winningSide: Number(m.winningSide ?? 0),
  };
}

export interface Quote {
  outputRaw: number;
  minOutRaw: number;
  feeRaw: number;
  outputUi: number;
}

/** Quote a USDC -> YES/NO buy.
 *
 * The SDK's estimateSwapOutput mixes reserve and USDC scales on these markets, so the
 * UI quotes from the live probability instead: tokens = USD * 0.98 / price, with a
 * conservative haircut. The on-chain minOut is a wide devnet sanity floor; production
 * would simulate the exact fill or use a tighter bound.
 */
export function quoteBuy(state: MarketState, amountRaw: number, side: "yes" | "no"): Quote {
  const price = side === "yes" ? state.price : 1 - state.price;
  const expected = price > 0.001 && price < 0.999 ? (amountRaw * 0.98) / price : 0;
  const conservative = Math.max(0, Math.floor(expected * 0.9));
  return {
    outputRaw: conservative,
    minOutRaw: Math.floor(conservative * 0.5),
    feeRaw: Math.floor(amountRaw * 0.02),
    outputUi: conservative / 1e6,
  };
}

export function pdaOf(meta: { pda: string }): PublicKey {
  return new PublicKey(meta.pda);
}

export function formatProbability(price: number): string {
  return `${(price * 100).toFixed(1)}%`;
}

export function formatUsdc(raw: number): string {
  return (raw / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

/**
 * Exact quote by simulating the swap against the live pm-AMM account.
 * Returns null when the simulation cannot run (no funds / RPC), so callers can fall back.
 */
export async function quoteBuyExact(
  connection: Connection,
  client: PmAmmClient,
  signer: Keypair,
  market: PublicKey,
  side: "yes" | "no",
  amountRaw: number,
): Promise<Quote | null> {
  try {
    const yesMint = client.yesMint(market);
    const noMint = client.noMint(market);
    const yesAta = getAssociatedTokenAddressSync(yesMint, signer.publicKey);
    const noAta = getAssociatedTokenAddressSync(noMint, signer.publicKey);
    const direction = side === "yes" ? "usdcToYes" : "usdcToNo";
    const swapIx = await client.ix.swap({
      signer: signer.publicKey,
      market,
      direction: direction as any,
      amountIn: amountRaw,
      minOutput: 1,
    });
    const tx = new Transaction().add(
      ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
      createAssociatedTokenAccountIdempotentInstruction(signer.publicKey, yesAta, signer.publicKey, yesMint),
      createAssociatedTokenAccountIdempotentInstruction(signer.publicKey, noAta, signer.publicKey, noMint),
      swapIx,
    );
    tx.feePayer = signer.publicKey;

    const pre = await connection.getMultipleParsedAccounts([yesAta, noAta]);
    const preOut = Number((pre.value[side === "yes" ? 0 : 1]?.data as any)?.parsed?.info?.tokenAmount?.amount ?? 0);

    const sim = await connection.simulateTransaction(tx);
    const value = (sim as any).value;
    if (value?.err) {
      console.error("[quoteBuyExact] sim err", value.err, value.logs);
      return null;
    }
    const wantMint = (side === "yes" ? yesMint : noMint).toBase58();
    const balance = (value?.postTokenBalances || []).find(
      (b: any) => b.mint === wantMint && b.owner === signer.publicKey.toBase58(),
    );
    const postOut = Number(balance?.uiTokenAmount?.amount ?? 0);
    const outputRaw = Math.max(0, postOut - preOut);
    if (outputRaw <= 0) return null;
    return {
      outputRaw,
      minOutRaw: Math.floor(outputRaw * 0.99),
      feeRaw: Math.floor(amountRaw * 0.02),
      outputUi: outputRaw / 1e6,
    };
  } catch (err) {
    console.error("[quoteBuyExact]", err);
    return null;
  }
}

/** Parse the on-chain market name: AR:SOL>=62.34@1796600000 */
export function parseMarketName(raw: string): {
  asset: "SOL" | "BTC" | "ETH";
  comparator: ">=" | "<=";
  strike: number;
  endTs: number;
} | null {
  const m = /^AR:([A-Z]+)(>=|<=)([0-9.]+)@(\d+)$/.exec(String(raw || "").replace(/\0+$/g, "").trim());
  if (!m) return null;
  const asset = m[1];
  if (asset !== "SOL" && asset !== "BTC" && asset !== "ETH") return null;
  return { asset, comparator: m[2] as ">=" | "<=", strike: Number(m[3]), endTs: Number(m[4]) };
}

export function decideSide(comparator: string, strike: number, price: number): "YES" | "NO" | null {
  if (comparator === ">=") return price >= strike ? "YES" : "NO";
  if (comparator === "<=") return price <= strike ? "YES" : "NO";
  return null;
}
