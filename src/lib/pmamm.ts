import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { estimateSwapOutput, i80f48ToNumber, priceFromReserves } from "@pm-amm/sdk/math";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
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
