import { PublicKey } from "@solana/web3.js";

// The Pages build injects a domain-restricted Helius devnet key via VITE_RPC_URL.
export const RPC_URL = import.meta.env.VITE_RPC_URL || "https://devnet.rpcpool.com";
export const PM_AMM_PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
export const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"); // devnet mUSDC
export const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";
export const SOL_FAUCET_URL = "https://faucet.solana.com";
export const PYTH_PUSH_PROGRAM_ID = new PublicKey("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");

export type AssetSymbol = "SOL" | "BTC" | "ETH";

export interface Asset {
  symbol: AssetSymbol;
  name: string;
  feedId: string;
  accent: string;
}

export const ASSETS: Record<AssetSymbol, Asset> = {
  SOL: {
    symbol: "SOL",
    name: "Solana",
    feedId: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
    accent: "#14f195",
  },
  BTC: {
    symbol: "BTC",
    name: "Bitcoin",
    feedId: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
    accent: "#f7931a",
  },
  ETH: {
    symbol: "ETH",
    name: "Ethereum",
    feedId: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
    accent: "#8a9cff",
  },
};

export interface MarketMeta {
  id: number;
  pda: string;
  asset: AssetSymbol;
  strike: number;
  comparator: ">=" | "<=";
  endTs: number;
  seed: number;
  name: string;
}

export interface ResolutionRecord {
  pda: string;
  asset: AssetSymbol;
  strike: number;
  comparator?: ">=" | "<=";
  endTs: number;
  side: "YES" | "NO";
  price: number;
  conf?: number;
  publishTime?: number;
  resolvedAt: number;
  signature: string;
}
