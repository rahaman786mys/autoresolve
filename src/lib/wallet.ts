import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { FAUCET_URL, USDC_MINT } from "./constants";

const STORAGE_KEY = "autoresolve_burner_v1";

export function loadOrCreateBurner(): Keypair {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const arr = JSON.parse(stored) as number[];
      if (Array.isArray(arr) && arr.length === 64) return Keypair.fromSecretKey(Uint8Array.from(arr));
    }
  } catch {
    /* fall through to a fresh burner */
  }
  const kp = Keypair.generate();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(kp.secretKey)));
  return kp;
}

export function resetBurner(): Keypair {
  localStorage.removeItem(STORAGE_KEY);
  return loadOrCreateBurner();
}

export function saveBurner(kp: Keypair): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(kp.secretKey)));
}

export async function getSol(connection: Connection, owner: PublicKey): Promise<number> {
  return (await connection.getBalance(owner)) / LAMPORTS_PER_SOL;
}

export async function getUsdc(connection: Connection, owner: PublicKey): Promise<number> {
  const ata = getAssociatedTokenAddressSync(USDC_MINT, owner);
  try {
    const bal = await connection.getTokenAccountBalance(ata);
    return bal.value.uiAmount ?? 0;
  } catch {
    return 0;
  }
}

export async function getOutcomeBalance(
  connection: Connection,
  mint: PublicKey,
  owner: PublicKey,
): Promise<number> {
  const ata = getAssociatedTokenAddressSync(mint, owner);
  try {
    const bal = await connection.getTokenAccountBalance(ata);
    return bal.value.uiAmount ?? 0;
  } catch {
    return 0;
  }
}

export interface FaucetResult {
  ok: boolean;
  signature?: string;
  amount?: number;
  sol?: number;
  solSkipped?: string;
  error?: string;
}

export async function requestFaucet(owner: PublicKey): Promise<FaucetResult> {
  try {
    const res = await fetch(FAUCET_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: owner.toBase58() }),
    });
    const body = await res.json();
    if (!res.ok) return { ok: false, error: body?.error || `faucet ${res.status}` };
    return {
      ok: true,
      signature: body.signature,
      amount: body.amount,
      sol: body.sol,
      solSkipped: body.solSkipped,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || "faucet unreachable" };
  }
}

export function shortAddr(addr: string, chars = 4): string {
  if (addr.length <= chars * 2 + 3) return addr;
  return `${addr.slice(0, chars)}…${addr.slice(-chars)}`;
}

export function explorerTx(sig: string): string {
  return `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
}

export function explorerAddress(addr: string): string {
  return `https://explorer.solana.com/address/${addr}?cluster=devnet`;
}
