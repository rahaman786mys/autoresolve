import { Connection, PublicKey } from "@solana/web3.js";
import { PYTH_PUSH_PROGRAM_ID, ASSETS, type AssetSymbol } from "./constants";

export interface PythPrice {
  price: number;
  conf: number;
  publishTime: number;
  raw: bigint;
  expo: number;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function priceFeedPda(feedId: string): PublicKey {
  const shard = new Uint8Array([0, 0]); // shard 0, little-endian u16
  return PublicKey.findProgramAddressSync([shard, hexToBytes(feedId)], PYTH_PUSH_PROGRAM_ID)[0];
}

/** Decode a Pyth PriceUpdateV2 account without pulling the full receiver SDK into the bundle. */
export function decodePriceUpdate(data: Uint8Array): PythPrice | null {
  if (!data || data.length < 125) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const price = view.getBigInt64(73, true);
  const conf = view.getBigUint64(81, true);
  const expo = view.getInt32(89, true);
  const publishTime = Number(view.getBigInt64(93, true));
  const factor = Math.pow(10, expo);
  return {
    price: Number(price) * factor,
    conf: Number(conf) * factor,
    publishTime,
    raw: price,
    expo,
  };
}

export async function fetchPythPrice(connection: Connection, feedId: string): Promise<PythPrice> {
  const pda = priceFeedPda(feedId);
  const info = await connection.getAccountInfo(pda, "confirmed");
  if (!info) throw new Error(`No Pyth account for feed ${feedId.slice(0, 8)}`);
  const decoded = decodePriceUpdate(info.data);
  if (!decoded) throw new Error("Could not decode Pyth price");
  return decoded;
}

export async function fetchAllPrices(connection: Connection): Promise<Record<AssetSymbol, PythPrice | null>> {
  const entries = Object.entries(ASSETS) as [AssetSymbol, (typeof ASSETS)[AssetSymbol]][];
  const results = await Promise.all(
    entries.map(async ([symbol, asset]) => {
      try {
        return [symbol, await fetchPythPrice(connection, asset.feedId)] as const;
      } catch {
        return [symbol, null] as const;
      }
    }),
  );
  return Object.fromEntries(results) as Record<AssetSymbol, PythPrice | null>;
}
