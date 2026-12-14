import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction } from "@solana/web3.js";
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

/** Amount of devnet mUSDC sent when the public faucet deployment is unavailable. */
const POOL_USDC_AMOUNT = 200;

/**
 * Fallback mUSDC onboarding from the same public demo pool that funds gas.
 * The pool keys are already published in `public/burners.json` by design;
 * this only spends devnet test tokens and never touches mainnet.
 */
export async function requestPoolUsdc(connection: Connection, owner: PublicKey): Promise<FaucetResult> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}burners.json?ts=${Date.now()}`);
    if (!res.ok) return { ok: false, error: "demo pool unavailable" };
    const pool = (await res.json()) as { address: string; secret: number[] }[];
    if (!Array.isArray(pool) || pool.length === 0) return { ok: false, error: "demo pool empty" };

    const ownerAta = getAssociatedTokenAddressSync(USDC_MINT, owner);
    const start = Math.floor(Math.random() * pool.length);
    for (let offset = 0; offset < pool.length; offset++) {
      const entry = pool[(start + offset) % pool.length];
      try {
        const funder = Keypair.fromSecretKey(Uint8Array.from(entry.secret));
        const funderAta = getAssociatedTokenAddressSync(USDC_MINT, funder.publicKey);
        const bal = await connection.getTokenAccountBalance(funderAta);
        if ((bal.value.uiAmount ?? 0) < POOL_USDC_AMOUNT) continue;
        const tx = new Transaction().add(
          createAssociatedTokenAccountIdempotentInstruction(funder.publicKey, ownerAta, owner, USDC_MINT),
          createTransferInstruction(funderAta, ownerAta, funder.publicKey, POOL_USDC_AMOUNT * 1_000_000),
        );
        tx.feePayer = funder.publicKey;
        tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
        tx.sign(funder);
        const sig = await connection.sendRawTransaction(tx.serialize());
        try {
          await connection.confirmTransaction(sig, "confirmed");
        } catch {
          /* the UI polls the balance; keep the signature for the explorer link */
        }
        return { ok: true, signature: sig, amount: POOL_USDC_AMOUNT };
      } catch {
        /* try the next funder */
      }
    }
    return { ok: false, error: "demo pool has no mUSDC" };
  } catch (err: any) {
    return { ok: false, error: err?.message || "demo pool unreachable" };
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
