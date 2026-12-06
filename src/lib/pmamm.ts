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

/** Quote a USDC -> YES/NO buy. The 2% fee is charged on the USDC leg.
 *
 * The SDK's estimateSwapOutput is fee-unaware and optimistic on thin seeds, so the
 * UI applies a conservative haircut before showing "you receive" and before setting
 * the on-chain minOut. This keeps fills reliable while still reverting on real moves.
 */
export function quoteBuy(state: MarketState, amountRaw: number, side: "yes" | "no"): Quote {
  const usable = amountRaw * 0.98;
  const { output } = estimateSwapOutput(state.reserveYes, state.reserveNo, state.lEff, usable, side);
  const rawEstimate = Math.max(0, Math.floor(output));
  const conservative = Math.floor(rawEstimate * 0.9);
  return {
    outputRaw: conservative,
    minOutRaw: Math.floor(conservative * 0.97),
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
