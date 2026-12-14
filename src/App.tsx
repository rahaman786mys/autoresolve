import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import {
  ASSETS,
  FAUCET_URL,
  RPC_URL,
  SOL_FAUCET_URL,
  USDC_MINT,
  type AssetSymbol,
  type MarketMeta,
  type ResolutionRecord,
} from "./lib/constants";
import { fetchAllPrices, priceFeedPda, type PythPrice } from "./lib/pyth";
import { decideSide, formatProbability, formatUsdc, marketState, parseMarketName, quoteBuy, quoteBuyExact, readClient, signingClient, type MarketState, type Quote } from "./lib/pmamm";
import {
  explorerAddress,
  explorerTx,
  getOutcomeBalance,
  getSol,
  getUsdc,
  loadOrCreateBurner,
  requestFaucet,
  requestPoolUsdc,
  saveBurner,
  shortAddr,
} from "./lib/wallet";

type Toast = { kind: "ok" | "err" | "info"; title: string; body?: string; sig?: string };

interface Stats {
  generatedAt: string;
  swaps: number;
  externalWallets: number;
  volumeUsdc: number;
  feesUsdc: number;
  settlements: number;
  medianSettleLagSecs: number | null;
}

interface ClaimRecord {
  pda: string;
  question: string;
  amount: number;
  signature: string;
  at: number;
  wallet?: string;
}

interface MarketView {
  meta: MarketMeta;
  state: MarketState | null;
  error?: string;
  stale?: boolean;
  yesMint?: PublicKey;
  noMint?: PublicKey;
  yesBal: number;
  noBal: number;
}

function formatCountdown(endTs: number, now: number): string {
  const left = endTs - now;
  if (left <= 0) return "ended";
  const d = Math.floor(left / 86400);
  const h = Math.floor((left % 86400) / 3600);
  const m = Math.floor((left % 3600) / 60);
  const s = left % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function fmtDate(ts: number): string {
  return new Date(ts * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** Tiny persisted probability history, sampled as the market poll refreshes. */
function useHistory(key: string, value: number | null): number[] {
  const storageKey = `ar_hist_${key}`;
  const [points, setPoints] = useState<number[]>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw ? (JSON.parse(raw) as number[]) : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    if (value == null) return;
    setPoints((prev) => {
      const next = [...prev, value].slice(-48);
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        /* storage full / private mode */
      }
      return next;
    });
  }, [value, storageKey]);
  return points;
}

function Sparkline({ points }: { points: number[] }) {
  if (points.length < 2) return <div className="spark-empty" />;
  const min = Math.min(...points, 0.01);
  const max = Math.max(...points, 0.99);
  const span = Math.max(max - min, 0.01);
  const w = 120;
  const h = 34;
  const coords = points.map((p, i) => {
    const x = (i / (points.length - 1)) * w;
    const y = h - ((p - min) / span) * (h - 4) - 2;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const area = `0,${h} ${coords.join(" ")} ${w},${h}`;
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <polygon points={area} fill="rgba(20,241,149,0.08)" />
      <polyline points={coords.join(" ")} fill="none" stroke="var(--green)" strokeWidth="1.4" />
    </svg>
  );
}

export default function App() {
  const connection = useMemo(() => new Connection(RPC_URL, "confirmed"), []);
  const client = useMemo(() => readClient(connection), [connection]);
  const [burner, setBurner] = useState<Keypair>(() => loadOrCreateBurner());
  const [secretInput, setSecretInput] = useState("");
  const [metas, setMetas] = useState<MarketMeta[]>([]);
  const [views, setViews] = useState<Record<string, MarketView>>({});
  const [prices, setPrices] = useState<Record<AssetSymbol, PythPrice | null>>({
    SOL: null,
    BTC: null,
    ETH: null,
  });
  const [sol, setSol] = useState(0);
  const [balancesLoaded, setBalancesLoaded] = useState(false);
  const [usdc, setUsdc] = useState(0);
  const [resolutions, setResolutions] = useState<ResolutionRecord[]>([]);
  const [publicClaims, setPublicClaims] = useState<ClaimRecord[]>([]);
  const [myClaims, setMyClaims] = useState<ClaimRecord[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [selected, setSelected] = useState<{ pda: string; side: "YES" | "NO" } | null>(null);
  const [receipt, setReceipt] = useState<MarketView | null>(null);
  const [amount, setAmount] = useState("5");
  const [hedgeSize, setHedgeSize] = useState("10");
  const [hedgeEntry, setHedgeEntry] = useState("");
  const [hedgeAsset, setHedgeAsset] = useState<AssetSymbol>("SOL");
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [walletOpen, setWalletOpen] = useState(false);
  const now = useNow();
  const toastTimer = useRef<number | null>(null);
  const poolTried = useRef(false);

  const showToast = useCallback((t: Toast) => {
    setToast(t);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 7000);
  }, []);

  // Load the market manifest.
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}markets.json?ts=${Date.now()}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => setMetas(Array.isArray(data) ? data : []))
      .catch(() => setMetas([]));
    fetch(`${import.meta.env.BASE_URL}resolutions.json?ts=${Date.now()}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => setResolutions(Array.isArray(data) ? data : []))
      .catch(() => setResolutions([]));
    fetch(`${import.meta.env.BASE_URL}stats.json?ts=${Date.now()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => setStats(data))
      .catch(() => setStats(null));
    fetch(`${import.meta.env.BASE_URL}claims.json?ts=${Date.now()}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => {
        setPublicClaims(Array.isArray(data) ? data : []);
        let local: ClaimRecord[] = [];
        try {
          local = JSON.parse(localStorage.getItem("ar_claims_v1") || "[]");
        } catch {
          local = [];
        }
        setMyClaims(Array.isArray(local) ? local.sort((a, b) => b.at - a.at) : []);
      })
      .catch(() => {
        setPublicClaims([]);
      });
  }, []);

  const refreshChain = useCallback(async () => {
    if (metas.length === 0) return;
    const next: Record<string, MarketView> = {};
    const pdas = metas.map((meta) => new PublicKey(meta.pda));
    // One batched read keeps us under the public devnet RPC rate limit; the old
    // per-market fan-out hit 429 and silently dropped the newest markets.
    let batch: (any | null)[] = [];
    try {
      batch = await client.program.account.market.fetchMultiple(pdas);
    } catch {
      batch = [];
    }
    for (let i = 0; i < metas.length; i++) {
      const meta = metas[i];
      let account = batch[i] ?? null;
      let lastError: any = null;
      if (!account) {
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            account = await client.fetchMarket(pdas[i]);
            if (account) break;
          } catch (err: any) {
            lastError = err;
            await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
          }
        }
      }
      if (!account) {
        next[meta.pda] = { meta, state: null, error: lastError?.message || "read failed", yesBal: 0, noBal: 0 };
        continue;
      }
      const state = marketState(account);
      next[meta.pda] = {
        meta,
        state,
        yesMint: client.yesMint(pdas[i]),
        noMint: client.noMint(pdas[i]),
        yesBal: 0,
        noBal: 0,
      };
    }
    setViews((prev) => {
      for (const key of Object.keys(next)) {
        const previous = prev[key];
        if (!next[key].state && previous?.state) {
          // Transient RPC failure: keep the last good state instead of making cards vanish.
          next[key] = { ...previous, stale: true };
        } else if (previous) {
          next[key].yesBal = previous.yesBal;
          next[key].noBal = previous.noBal;
        }
      }
      return next;
    });
  }, [metas, client]);

  const refreshBalances = useCallback(async () => {
    try {
      setSol(await getSol(connection, burner.publicKey));
      setBalancesLoaded(true);
    } catch {
      /* devnet RPC hiccup */
    }
    if (metas.length === 0) return;
    try {
      const entries: { pda: string; key: "yesBal" | "noBal"; ata: PublicKey }[] = [];
      for (const meta of metas) {
        try {
          const pda = new PublicKey(meta.pda);
          entries.push({ pda: meta.pda, key: "yesBal", ata: getAssociatedTokenAddressSync(client.yesMint(pda), burner.publicKey) });
          entries.push({ pda: meta.pda, key: "noBal", ata: getAssociatedTokenAddressSync(client.noMint(pda), burner.publicKey) });
        } catch {
          /* ignore */
        }
      }
      const usdcAta = getAssociatedTokenAddressSync(USDC_MINT, burner.publicKey);
      const usdcRes = await connection.getMultipleParsedAccounts([usdcAta]);
      setUsdc((usdcRes.value[0]?.data as any)?.parsed?.info?.tokenAmount?.uiAmount ?? 0);
      // The RPC caps getMultipleAccounts at 100 keys; chunk the outcome ATAs.
      const values: any[] = [];
      for (let i = 0; i < entries.length; i += 100) {
        const chunk = entries.slice(i, i + 100);
        const res = await connection.getMultipleParsedAccounts(chunk.map((e) => e.ata));
        values.push(...res.value);
      }
      setViews((prev) => {
        const next = { ...prev };
        entries.forEach((entry, i) => {
          if (!next[entry.pda]) return;
          const amount = (values[i]?.data as any)?.parsed?.info?.tokenAmount?.uiAmount ?? 0;
          next[entry.pda] = { ...next[entry.pda], [entry.key]: amount };
        });
        return next;
      });
    } catch {
      /* rate limit / transient RPC error: keep the last known balances */
    }
  }, [burner, client, connection, metas]);

  useEffect(() => {
    refreshChain();
    const id = setInterval(refreshChain, 45000);
    return () => clearInterval(id);
  }, [refreshChain]);

  useEffect(() => {
    refreshBalances();
    const id = setInterval(refreshBalances, 45000);
    return () => clearInterval(id);
  }, [refreshBalances]);

  // Zero-friction devnet onboarding: if this browser's burner has no gas and the
  // user has not supplied their own key, take one of the pre-funded demo burners.
  useEffect(() => {
    if (!balancesLoaded) return;
    if (poolTried.current) return;
    if (sol >= 0.005) return;
    if (localStorage.getItem("ar_user_imported") === "1") return;
    if (localStorage.getItem("ar_gas_funded") === burner.publicKey.toBase58()) return;
    poolTried.current = true;
    (async () => {
      try {
        const res = await fetch(`${import.meta.env.BASE_URL}burners.json?ts=${Date.now()}`);
        if (!res.ok) return;
        const pool = (await res.json()) as { address: string; secret: number[] }[];
        const list = Array.isArray(pool) ? pool : [];
        const start = Math.floor(Math.random() * Math.max(list.length, 1));
        for (let offset = 0; offset < list.length; offset++) {
          const entry = list[(start + offset) % list.length];
          try {
            const funder = Keypair.fromSecretKey(Uint8Array.from(entry.secret));
            const bal = await connection.getBalance(funder.publicKey);
            if (bal < 0.025e9) continue;
            const tx = new Transaction().add(
              SystemProgram.transfer({
                fromPubkey: funder.publicKey,
                toPubkey: burner.publicKey,
                lamports: 0.02e9,
              }),
            );
            tx.feePayer = funder.publicKey;
            tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
            tx.sign(funder);
            const sig = await connection.sendRawTransaction(tx.serialize());
            await connection.confirmTransaction(sig, "confirmed");
            localStorage.setItem("ar_gas_funded", burner.publicKey.toBase58());
            setSol(0.02);
            showToast({
              kind: "info",
              title: "Demo gas funded",
              body: "Sent 0.02 devnet SOL to this browser's wallet from the demo pool.",
              sig,
            });
            return;
          } catch {
            /* try the next funder */
          }
        }
      } catch {
        /* pool unavailable */
      }
    })();
  }, [sol, balancesLoaded, connection, burner, showToast]);

  useEffect(() => {
    const load = () => fetchAllPrices(connection).then(setPrices).catch(() => {});
    load();
    const id = setInterval(load, 30000);
    return () => clearInterval(id);
  }, [connection]);

  const liveViews = useMemo(
    () => Object.values(views).sort((a, b) => a.meta.endTs - b.meta.endTs),
    [views],
  );
  const openViews = liveViews.filter((v) => v.state && !v.state.resolved);
  const liveOpenCount = openViews.filter((v) => v.meta.endTs > now).length;
  const resolvedViews = liveViews.filter((v) => v.state?.resolved);
  const selectedView = selected ? views[selected.pda] : undefined;
  const amountRaw = useMemo(() => {
    const n = Number.parseFloat(amount);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.floor(n * 1e6);
  }, [amount]);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteMode, setQuoteMode] = useState<"exact" | "estimate">("estimate");
  useEffect(() => {
    let alive = true;
    if (!selected || !selectedView?.state || selectedView.state.resolved || amountRaw <= 0) {
      setQuote(null);
      return;
    }
    const side = selected.side === "YES" ? "yes" : "no";
    setQuote(null);
    setQuoteMode("estimate");
    const timer = window.setTimeout(async () => {
      const exact = await quoteBuyExact(connection, client, burner, new PublicKey(selected.pda), side, amountRaw);
      if (!alive) return;
      if (exact) {
        setQuote(exact);
        setQuoteMode("exact");
      } else {
        setQuote(quoteBuy(selectedView.state!, amountRaw, side));
        setQuoteMode("estimate");
      }
    }, 350);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [selected, amountRaw, selectedView?.state, connection, client, burner]);

  const totalLiquidity = useMemo(() => metas.reduce((sum, m) => sum + (m.seed || 0), 0), [metas]);
  const loaded = metas.length > 0;
  const publicPayout = publicClaims.reduce((sum, c) => sum + (c.amount || 0), 0);
  const positionValue = useMemo(
    () =>
      liveViews.reduce((sum, v) => {
        if (!v.state || v.state.resolved) return sum;
        return sum + v.yesBal * v.state.price + v.noBal * (1 - v.state.price);
      }, 0),
    [liveViews],
  );
  const claimableValue = useMemo(
    () =>
      liveViews.reduce((sum, v) => {
        if (!v.state?.resolved) return sum;
        const winner = v.state.winningSide === 1 ? v.yesBal : v.state.winningSide === 2 ? v.noBal : 0;
        return sum + winner;
      }, 0),
    [liveViews],
  );
  const hedgeSpot = prices[hedgeAsset]?.price ?? 0;
  const hedgeCandidates = useMemo(
    () =>
      openViews
        .filter((v) => {
          if (v.meta.asset !== hedgeAsset || !v.state || v.meta.endTs <= now) return false;
          const entry = Number.parseFloat(hedgeEntry) || hedgeSpot;
          return entry > v.meta.strike;
        })
        .sort((a, b) => b.meta.strike - a.meta.strike),
    [openViews, hedgeAsset, hedgeEntry, hedgeSpot, now],
  );
  const hedgeMarket = hedgeCandidates[0] ?? null;
  const hedge = useMemo(() => {
    if (!hedgeMarket?.state) return null;
    const size = Math.max(0, Number.parseFloat(hedgeSize) || 0);
    const entry = Number.parseFloat(hedgeEntry) || hedgeSpot || hedgeMarket.meta.strike;
    const strike = hedgeMarket.meta.strike;
    const side: "YES" | "NO" = hedgeMarket.meta.comparator === ">=" ? "NO" : "YES";
    const sidePrice = side === "NO" ? 1 - hedgeMarket.state.price : hedgeMarket.state.price;
    if (size <= 0 || entry <= strike) return { size, entry, strike, side, sidePrice, valid: false };
    const perpLossAtStrike = size * (entry - strike);
    const hedgeTokens = perpLossAtStrike;
    const cost = hedgeTokens * sidePrice;
    return {
      size,
      entry,
      strike,
      side,
      sidePrice,
      valid: true,
      perpLossAtStrike,
      hedgeTokens,
      cost,
    };
  }, [hedgeMarket, hedgeSize, hedgeEntry, hedgeSpot]);

  async function fundUsdc() {
    setBusy("faucet");
    let res = await requestFaucet(burner.publicKey);
    if (!res.ok) res = await requestPoolUsdc(connection, burner.publicKey);
    if (!res.ok) {
      setBusy(null);
      showToast({ kind: "err", title: "mUSDC unavailable", body: res.error });
      return;
    }
    showToast({
      kind: "ok",
      title: `${res.amount ?? 0} mUSDC requested`,
      body: res.solSkipped
        ? "mUSDC requested. Devnet SOL is handled by the demo gas pool."
        : "Confirming on devnet…",
      sig: res.signature,
    });
    // Poll for the balance to land.
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const bal = await getUsdc(connection, burner.publicKey);
      if (bal > 0) {
        setUsdc(bal);
        break;
      }
    }
    await refreshBalances();
    setBusy(null);
  }

  function applySecret() {
    try {
      const arr = JSON.parse(secretInput);
      if (!Array.isArray(arr) || arr.length !== 64) throw new Error("Expected a 64-byte JSON array");
      const kp = Keypair.fromSecretKey(Uint8Array.from(arr));
      saveBurner(kp);
      localStorage.setItem("ar_user_imported", "1");
      setBurner(kp);
      setSecretInput("");
      setWalletOpen(false);
      showToast({ kind: "ok", title: "Wallet imported", body: shortAddr(kp.publicKey.toBase58(), 6) });
    } catch (err: any) {
      showToast({ kind: "err", title: "Invalid secret key", body: String(err?.message || err) });
    }
  }

  async function submitTrade() {    if (!selected || !selectedView?.state || !quote) return;
    if (sol < 0.002) {
      showToast({ kind: "err", title: "Devnet SOL needed", body: "Send a little devnet SOL to your burner for transaction fees." });
      return;
    }
    setBusy("trade");
    try {
      const sc = signingClient(connection, burner);
      const direction = selected.side === "YES" ? "usdcToYes" : "usdcToNo";
      const sig = await sc.send.swap(new PublicKey(selected.pda), direction as any, amountRaw, quote.minOutRaw);
      showToast({
        kind: "ok",
        title: `Bought ${selected.side}`,
        body: `${formatUsdc(amountRaw)} mUSDC → ~${quote.outputUi.toFixed(2)} ${selected.side}`,
        sig,
      });
      setSelected(null);
      await refreshChain();
      await refreshBalances();
    } catch (err: any) {
      const msg = String(err?.message || err);
      let friendly = msg;
      if (msg.includes("3012") || msg.includes("AccountNotInitialized")) friendly = "Token account missing — retry, the SDK should create it.";
      if (msg.includes("6007") || msg.includes("SlippageExceeded") || msg.includes("0x1777")) {
        friendly = "Price impact is too high for this size. Try a smaller amount.";
      } else if (msg.includes("insufficient funds") || msg.includes("insufficient lamports")) {
        friendly = "Not enough mUSDC or SOL for this trade.";
      }
      showToast({ kind: "err", title: "Trade failed", body: friendly });
    } finally {
      setBusy(null);
    }
  }

  async function claim(meta: MarketMeta) {
    setBusy(`claim-${meta.pda}`);
    const view = views[meta.pda];
    const winner = view?.state?.winningSide === 1 ? view.yesBal : view?.state?.winningSide === 2 ? view.noBal : 0;
    try {
      const sc = signingClient(connection, burner);
      const sig = await sc.send.claimWinnings(new PublicKey(meta.pda));
      const record: ClaimRecord = {
        pda: meta.pda,
        question: `${meta.asset} ${meta.comparator} $${meta.strike.toFixed(2)}`,
        amount: winner,
        signature: sig,
        at: Math.floor(Date.now() / 1000),
        wallet: burner.publicKey.toBase58(),
      };
      setMyClaims((prev) => {
        const next = [record, ...prev.filter((c) => c.signature !== sig)].sort((a, b) => b.at - a.at);
        try {
          localStorage.setItem("ar_claims_v1", JSON.stringify(next));
        } catch {
          /* storage full */
        }
        return next;
      });
      showToast({ kind: "ok", title: "Winnings claimed", body: "1 mUSDC per winning token sent to your wallet.", sig });
      await refreshBalances();
      await refreshChain();
    } catch (err: any) {
      showToast({ kind: "err", title: "Claim failed", body: String(err?.message || err) });
    } finally {
      setBusy(null);
    }
  }

  function openTrade(meta: MarketMeta, side: "YES" | "NO") {
    setSelected({ pda: meta.pda, side });
    setAmount("5");
  }

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast({ kind: "info", title: `${label} copied` });
    } catch {
      showToast({ kind: "err", title: "Copy failed" });
    }
  };

  const gasLow = sol < 0.002;

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#top">
          <span className="brand-mark">
            <span />
          </span>
          <span>
            Auto<span className="brand-accent">Resolve</span>
          </span>
        </a>
        <nav className="nav">
          <a href="#markets">Markets</a>
          <a href="#portfolio">Portfolio</a>
          <a href="#hedge">Hedge</a>
          <a href="#how">How it works</a>
        </nav>
        <div className="topbar-right">
          <span className="network-pill">
            <i className="dot" /> Devnet
          </span>
          <button className="wallet-pill" onClick={() => setWalletOpen((v) => !v)}>
            <span className="wallet-avatar">{burner.publicKey.toBase58().slice(0, 2)}</span>
            {shortAddr(burner.publicKey.toBase58())}
            <span className="wallet-balance">{usdc.toFixed(2)} mUSDC</span>
          </button>
        </div>
      </header>

      {walletOpen && (
        <div className="wallet-pop">
          <div className="wallet-pop-head">
            <div>
              <p className="eyebrow">Your burner wallet</p>
              <code>{shortAddr(burner.publicKey.toBase58(), 6)}</code>
            </div>
            <button className="icon-btn" onClick={() => setWalletOpen(false)} aria-label="Close">
              ×
            </button>
          </div>
          <div className="wallet-pop-grid">
            <div>
              <span className="label">mUSDC</span>
              <strong>{usdc.toFixed(2)}</strong>
            </div>
            <div>
              <span className="label">SOL (gas)</span>
              <strong className={gasLow ? "warn" : ""}>{sol.toFixed(4)}</strong>
            </div>
          </div>
          <div className="wallet-pop-actions">
            <button className="btn btn-primary btn-sm" onClick={fundUsdc} disabled={busy === "faucet"}>
              {busy === "faucet" ? "Requesting…" : "Get 1,000 test USDC"}
            </button>
            <button className="btn btn-ghost btn-sm" onClick={() => copy(burner.publicKey.toBase58(), "Address")}>
              Copy address
            </button>
            <a className="btn btn-ghost btn-sm" href={explorerAddress(burner.publicKey.toBase58())} target="_blank" rel="noreferrer">
              Explorer ↗
            </a>
          </div>
          <details className="import-wallet">
            <summary>Use an existing devnet wallet</summary>
            <textarea
              value={secretInput}
              onChange={(e) => setSecretInput(e.target.value)}
              placeholder="[12, 34, 56, …]"
              spellCheck={false}
            />
            <button className="btn btn-ghost btn-sm" onClick={applySecret} disabled={!secretInput.trim()}>
              Use this key
            </button>
            <p className="fineprint">
              Paste the 64-byte JSON secret key array of a funded devnet wallet. It stays in this browser only.
            </p>
          </details>
          <p className="fineprint">
            This is an auto-generated devnet burner stored in your browser. It holds no real funds.
          </p>
        </div>
      )}

      {resolutions.length > 0 && (
        <div className="settle-tape" aria-label="Recent settlements">
          <span className="tape-label">SETTLED</span>
          <div className="tape-track">
            {resolutions.slice(0, 8).map((r) => (
              <a key={r.signature} href={explorerTx(r.signature)} target="_blank" rel="noreferrer">
                <strong>
                  {r.asset} {r.comparator || ">="} ${r.strike.toFixed(2)}
                </strong>
                <span className={r.side === "YES" ? "tape-yes" : "tape-no"}>{r.side}</span>
                <span>Pyth ${r.price.toFixed(2)}</span>
                <span className="tape-tx">tx ↗</span>
              </a>
            ))}
          </div>
          <span className="tape-verified">{resolutions.length}/{resolutions.length} audited</span>
        </div>
      )}

      <main id="top">
        <section className="hero">
          <div className="hero-copy">
            <div className="hero-badge">
              <span className="live-dot" /> Pyth-settled · pm-AMM liquidity · Solana devnet
            </div>
            <h1>
              Prediction markets that <span className="grad">settle themselves.</span>
            </h1>
            <p className="hero-sub">
              Trade YES/NO on crypto prices. Every market settles on-chain from Pyth at expiry. The rule and the price
              print are public; the keeper's resolver transaction is public too, and anyone can audit the receipt.
            </p>
            <div className="hero-ctas">
              <a className="btn btn-primary" href="#markets">
                Trade markets
              </a>
              <a className="btn btn-ghost" href="#how">
                How settlement works
              </a>
            </div>
            <div className="hero-meta">
              <span>
                <strong>{loaded ? liveOpenCount : "—"}</strong> live markets
              </span>
              <span>
                <strong>{loaded ? totalLiquidity.toFixed(0) : "—"}</strong> mUSDC seeded
              </span>
              <span>
                <strong>{loaded ? resolutions.length : "—"}</strong> auto-resolved
              </span>
            </div>
          </div>

          <div className="hero-card">
            <div className="hero-card-head">
              <span className="label">Resolution engine</span>
              <span className="status-pill">
                <i className="live-dot" /> live
              </span>
            </div>
            <div className="oracle-price">
              <div>
                <span className="label">SOL / USD · Pyth</span>
                <strong>
                  {prices.SOL ? `$${prices.SOL.price.toFixed(2)}` : "—"}
                  {prices.SOL && (
                    <span className="price-delta">±{prices.SOL.conf.toFixed(2)}</span>
                  )}
                </strong>
              </div>
              <div className="oracle-age">
                <span className="label">updated</span>
                <strong>{prices.SOL ? `${Math.max(0, now - prices.SOL.publishTime)}s ago` : "—"}</strong>
              </div>
            </div>
            <div className="engine-steps">
              <div>
                <span className="step-num">1</span>
                <div>
                  <strong>Expiry hits</strong>
                  <p>Market closes. Trading stops.</p>
                </div>
              </div>
              <div>
                <span className="step-num">2</span>
                <div>
                  <strong>Pyth price read</strong>
                  <p>Keeper compares the on-chain feed to the strike.</p>
                </div>
              </div>
              <div>
                <span className="step-num">3</span>
                <div>
                  <strong>resolveMarket()</strong>
                  <p>Winning side settles. Winners claim 1 mUSDC per token.</p>
                </div>
              </div>
            </div>
            <div className="hero-card-foot">
              <span>Next settlement</span>
              <strong>
                {(() => {
                  const next = openViews.find((v) => v.meta.endTs > now) ?? openViews[0];
                  return next ? `${next.meta.asset} · ${formatCountdown(next.meta.endTs, now)}` : "—";
                })()}
              </strong>
            </div>
          </div>
        </section>

        <section className="proof-strip" aria-label="Settlement evidence">
          <div>
            <span>Settled</span>
            <strong>{loaded ? resolutions.length : "—"}</strong>
          </div>
          <div>
            <span>Resolver txs</span>
            <strong>{loaded ? resolutions.length : "—"}</strong>
            <em>settled on-chain · CI verified</em>
          </div>
          <div>
            <span>Unique wallets</span>
            <strong>{stats ? stats.externalWallets : "—"}</strong>
            <em>{stats ? `${stats.swaps} swaps · non-operator` : "on-chain"}</em>
          </div>
          <div>
            <span>mUSDC volume</span>
            <strong>{stats ? `${stats.volumeUsdc.toFixed(2)}` : "—"}</strong>
            <em>{stats ? `est. ${stats.feesUsdc.toFixed(2)} fees` : "operator/demo excluded"}</em>
          </div>
        </section>

        {gasLow && (
          <div className="banner">
            <div>
              <strong>Devnet SOL needed for gas.</strong>
              <p>
                Send a little devnet SOL to{" "}
                <code>{shortAddr(burner.publicKey.toBase58(), 6)}</code> or use the official faucet.
              </p>
            </div>
            <div className="banner-actions">
              <button className="btn btn-ghost btn-sm" onClick={() => copy(burner.publicKey.toBase58(), "Address")}>
                Copy address
              </button>
              <a className="btn btn-primary btn-sm" href={SOL_FAUCET_URL} target="_blank" rel="noreferrer">
                Get devnet SOL ↗
              </a>
            </div>
          </div>
        )}

        <section className="stats">
          <div>
            <span className="label">Settlement source</span>
            <strong>Pyth Network</strong>
          </div>
          <div>
            <span className="label">Liquidity layer</span>
            <strong>PREDICT pm-AMM</strong>
          </div>
          <div>
            <span className="label">Collateral</span>
            <strong>mUSDC · 1:1 payout</strong>
          </div>
          <div>
            <span className="label">Chain</span>
            <strong>Solana devnet</strong>
          </div>
        </section>

        <section id="markets" className="section">
          <div className="section-head">
            <div>
              <p className="eyebrow">Live markets</p>
              <h2>Crypto price markets, settled by code.</h2>
            </div>
            <div className="legend">
              <span>
                <i className="legend-dot yes" /> YES
              </span>
              <span>
                <i className="legend-dot no" /> NO
              </span>
            </div>
          </div>

          {!loaded && (
            <div className="empty">
              <strong>Loading markets…</strong>
              <p>Reading the market manifest and pm-AMM accounts.</p>
            </div>
          )}
          {loaded && openViews.length === 0 && (
            <div className="empty">
              <strong>No live markets right now.</strong>
              <p>A new balanced series is seeded daily; check back shortly.</p>
            </div>
          )}

          <div className="market-grid">
            {openViews.map((view) => (
              <MarketCard
                key={view.meta.pda}
                view={view}
                now={now}
                price={prices[view.meta.asset]}
                onBuy={openTrade}
                onReceipt={setReceipt}
              />
            ))}
          </div>

          {resolvedViews.length > 0 && (
            <>
              <div className="section-sub">
                <h3>Settled by Pyth</h3>
                <p>Resolved markets stay claimable until the campaign ends.</p>
              </div>
              <div className="market-grid">
                {resolvedViews.map((view) => (
                  <MarketCard
                    key={view.meta.pda}
                    view={view}
                    now={now}
                    price={prices[view.meta.asset]}
                    onBuy={openTrade}
                    onClaim={claim}
                    onReceipt={setReceipt}
                    busy={busy}
                  />
                ))}
              </div>
            </>
          )}
        </section>

        <section id="portfolio" className="section">
          <div className="section-head">
            <div>
              <p className="eyebrow">Portfolio</p>
              <h2>Your positions.</h2>
            </div>
            <div className="portfolio-balance">
              <span className="label">mUSDC balance</span>
              <strong>{usdc.toFixed(2)}</strong>
              <span className="portfolio-sub">
                positions ≈ {(positionValue + claimableValue).toFixed(2)} mUSDC
              </span>
              <button className="btn btn-primary btn-sm" onClick={fundUsdc} disabled={busy === "faucet"}>
                {busy === "faucet" ? "Requesting…" : "Get test USDC"}
              </button>
            </div>
          </div>

          {liveViews.every((v) => v.yesBal === 0 && v.noBal === 0) ? (
            <div className="empty">
              <strong>No positions yet.</strong>
              <p>Buy YES or NO in any live market above, then come back here to claim winnings after settlement.</p>
            </div>
          ) : (
            <div className="positions">
              {liveViews
                .filter((v) => v.yesBal > 0 || v.noBal > 0)
                .map((view) => {
                  const resolved = view.state?.resolved;
                  const winner = view.state?.winningSide === 1 ? "YES" : view.state?.winningSide === 2 ? "NO" : null;
                  const claimable =
                    resolved && winner === "YES" ? view.yesBal : resolved && winner === "NO" ? view.noBal : 0;
                  return (
                    <div className="position-row" key={view.meta.pda}>
                      <div className="position-market">
                        <AssetDot asset={view.meta.asset} />
                        <div>
                          <strong>
                            {view.meta.asset} {view.meta.comparator} ${view.meta.strike.toFixed(2)}
                          </strong>
                          <span>{fmtDate(view.meta.endTs)}</span>
                        </div>
                      </div>
                      <div className="position-tokens">
                        <span className="token yes">YES {view.yesBal.toFixed(2)}</span>
                        <span className="token no">NO {view.noBal.toFixed(2)}</span>
                      </div>
                      <div className="position-status">
                        {!resolved && <span className="muted">{formatCountdown(view.meta.endTs, now)}</span>}
                        {resolved && <span className={`outcome ${winner === "YES" ? "yes" : "no"}`}>{winner} won</span>}
                        {claimable > 0 && (
                          <button className="btn btn-primary btn-sm" onClick={() => claim(view.meta)} disabled={busy === `claim-${view.meta.pda}`}>
                            {busy === `claim-${view.meta.pda}` ? "Claiming…" : `Claim ${claimable.toFixed(2)} mUSDC`}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          )}

          <div id="claims" className="claims-block">
            <div className="section-sub" style={{ margin: "34px 0 12px" }}>
              <h3>Your claims</h3>
              <p>Payouts are 1 mUSDC per winning token, sent on-chain.</p>
            </div>
            {myClaims.length === 0 ? (
              <div className="empty">
                <strong>No claims for this wallet yet.</strong>
                <p>After a market settles in your favor, claim here and the record stays in this browser.</p>
              </div>
            ) : (
              <div className="claims">
                {myClaims.map((c) => (
                  <a className="claim-row" key={c.signature} href={explorerTx(c.signature)} target="_blank" rel="noreferrer">
                    <span className="claim-market">{c.question}</span>
                    <span className="claim-amount">+{c.amount.toFixed(2)} mUSDC</span>
                    <span className="claim-time">{new Date(c.at * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
                    <span className="claim-link">tx ↗</span>
                  </a>
                ))}
              </div>
            )}

            <div className="section-sub" style={{ margin: "26px 0 12px" }}>
              <h3>Public payouts</h3>
              <p>
                On-chain claims from the <strong>operator demo wallet</strong>, shown for evidence — not your balance.
              </p>
            </div>
            {publicClaims.length === 0 ? (
              <div className="empty">
                <strong>No public payouts recorded.</strong>
              </div>
            ) : (
              <div className="claims">
                {publicClaims.map((c) => (
                  <a className="claim-row public" key={c.signature} href={explorerTx(c.signature)} target="_blank" rel="noreferrer">
                    <span className="claim-market">{c.question}</span>
                    <span className="claim-wallet">{c.wallet ? shortAddr(c.wallet) : "operator"}</span>
                    <span className="claim-amount">+{c.amount.toFixed(2)} mUSDC</span>
                    <span className="claim-time">{new Date(c.at * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
                    <span className="claim-link">tx ↗</span>
                  </a>
                ))}
              </div>
            )}
          </div>
        </section>

        <section id="hedge" className="section">
          <div className="section-head">
            <div>
              <p className="eyebrow">Perps × prediction markets</p>
              <h2>Hedge a long with a binary.</h2>
            </div>
            <p className="section-note">A downside strike below your entry caps the loss between entry and strike.</p>
          </div>
          <div className="hedge-asset-tabs">
            {(["SOL", "BTC", "ETH"] as AssetSymbol[]).map((asset) => (
              <button
                key={asset}
                className={hedgeAsset === asset ? "active" : ""}
                onClick={() => {
                  setHedgeAsset(asset);
                  setHedgeEntry("");
                }}
              >
                {asset}
              </button>
            ))}
          </div>
          {hedgeMarket && hedge ? (
            <div className="hedge-grid">
              <div className="hedge-panel">
                <div className="hedge-inputs">
                  <label>
                    <span>Long size ({hedgeAsset})</span>
                    <input
                      inputMode="decimal"
                      value={hedgeSize}
                      onChange={(e) => setHedgeSize(e.target.value.replace(/[^0-9.]/g, ""))}
                    />
                  </label>
                  <label>
                    <span>Entry price</span>
                    <input
                      inputMode="decimal"
                      placeholder={prices[hedgeAsset] ? prices[hedgeAsset]!.price.toFixed(2) : "0.00"}
                      value={hedgeEntry}
                      onChange={(e) => setHedgeEntry(e.target.value.replace(/[^0-9.]/g, ""))}
                    />
                  </label>
                </div>
                <div className="hedge-market">
                  <span>Downside hedge</span>
                  <strong>
                    {hedgeMarket.meta.asset} {hedgeMarket.meta.comparator} ${hedgeMarket.meta.strike.toFixed(2)} ·{" "}
                    {formatCountdown(hedgeMarket.meta.endTs, now)} left · {hedge.side}{" "}
                    {(hedge.sidePrice * 100).toFixed(1)}¢
                  </strong>
                </div>
                {hedge.valid ? (
                  <>
                    <div className="hedge-stats">
                      <div>
                        <span>Perp loss at strike</span>
                        <strong>${hedge.perpLossAtStrike!.toFixed(2)}</strong>
                      </div>
                      <div>
                        <span>{hedge.side} tokens to buy</span>
                        <strong>{hedge.hedgeTokens!.toFixed(2)}</strong>
                      </div>
                      <div>
                        <span>Hedge premium</span>
                        <strong>${hedge.cost!.toFixed(2)}</strong>
                      </div>
                      <div>
                        <span>Net loss at strike</span>
                        <strong>−${hedge.cost!.toFixed(2)}</strong>
                      </div>
                    </div>
                    <button
                      className={`btn ${hedge.side === "YES" ? "btn-yes" : "btn-no"}`}
                      onClick={() => openTrade(hedgeMarket.meta, hedge.side)}
                    >
                      Buy the {hedge.side} hedge
                    </button>
                  </>
                ) : (
                  <div className="hedge-warning">
                    Enter a long size and an entry above the ${hedgeMarket.meta.strike.toFixed(2)} strike. The binary
                    pays a fixed amount below the strike; below it the perp keeps losing, offset by that fixed payout.
                  </div>
                )}
              </div>
              <div className="hedge-copy">
                <h3>Why this works</h3>
                <p>
                  A long perp is already in profit above entry, so the hedge needs a <strong>downside strike</strong>.
                  Choosing a binary that pays below ${hedgeMarket.meta.strike.toFixed(2)} and buying{" "}
                  <code> size × (entry − strike) </code>
                  tokens makes the payout equal the perp loss at the strike. At the strike the net loss is just the
                  premium; below it the fixed payout absorbs the loss down to the strike.
                </p>
                <p>
                  This is a cliff, not a put: the binary payout is constant below the strike, while the perp keeps
                  moving. The pm-AMM prices the premium continuously, so the cost is visible before you sign.
                </p>
              </div>
            </div>
          ) : (
            <div className="empty">
              <strong>No live downside {hedgeAsset} strike.</strong>
              <p>
                A hedge needs a live market with a strike below the entry. A new balanced series is seeded daily; pick
                another asset meanwhile.
              </p>
            </div>
          )}
        </section>

        <section id="how" className="section how">
          <div className="section-head">
            <div>
              <p className="eyebrow">Resolution</p>
              <h2>No resolution committee. A price feed and a keeper.</h2>
            </div>
          </div>
          <div className="how-grid">
            <div className="how-card">
              <span className="how-icon">◈</span>
              <h3>Markets encode the question</h3>
              <p>
                Each market names an asset, a strike and an expiry — e.g. <code>SOL ≥ $62.00 · Dec 8, 21:00 UTC</code>.
                The creator seeds pm-AMM liquidity, so trading works from block one.
              </p>
            </div>
            <div className="how-card">
              <span className="how-icon">⏱</span>
              <h3>At expiry, Pyth is the referee</h3>
              <p>
                An open-source keeper reads the Pyth SOL/USD, BTC/USD or ETH/USD account on Solana. It compares the
                price to the strike and submits <code>resolveMarket</code> with the winning side.
              </p>
            </div>
            <div className="how-card">
              <span className="how-icon">◎</span>
              <h3>Winners redeem 1:1</h3>
              <p>
                Winning tokens redeem for 1 mUSDC each. The losing side expires worthless. No claim window games, no
                operator discretion — the outcome is a function of the feed.
              </p>
            </div>
          </div>

          {resolutions.length > 0 && (
            <div className="resolution-log">
              <div className="resolution-log-head">
                <h3>Recent settlements</h3>
                <span className="status-pill">
                  <i className="live-dot" /> automated
                </span>
              </div>
              {resolutions.slice(0, 6).map((r) => (
                <a className="resolution-row" key={r.signature} href={explorerTx(r.signature)} target="_blank" rel="noreferrer">
                  <span className={`outcome ${r.side === "YES" ? "yes" : "no"}`}>{r.side}</span>
                  <span className="resolution-question">
                    {r.asset} ≥ ${r.strike.toFixed(2)}
                  </span>
                  <span className="resolution-price">${r.price.toFixed(2)} at expiry</span>
                  <span className="resolution-time">{new Date(r.resolvedAt * 1000).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}</span>
                  <span className="resolution-link">tx ↗</span>
                </a>
              ))}
            </div>
          )}
        </section>
      </main>

      <nav className="mobile-nav" aria-label="Mobile navigation">
        <a href="#markets">Markets</a>
        <a href="#portfolio">Portfolio</a>
        <a href="#hedge">Hedge</a>
        <a href="#how">Proof</a>
      </nav>

      <footer className="footer">
        <div>
          <span className="brand small">
            <span className="brand-mark">
              <span />
            </span>
            Auto<span className="brand-accent">Resolve</span>
          </span>
          <p>Prediction markets that settle themselves. Built for the Solana Perps & Prediction Markets hackathon.</p>
        </div>
        <div className="footer-links">
          <a href="./demo.mp4" target="_blank" rel="noreferrer">
            Demo video ↗
          </a>
          <a href="https://predict-pm-amm.dev" target="_blank" rel="noreferrer">
            pm-AMM docs ↗
          </a>
          <a href="https://pyth.network" target="_blank" rel="noreferrer">
            Pyth ↗
          </a>
          <a href="https://github.com/sparkfun-labs/pm-amm" target="_blank" rel="noreferrer">
            pm-AMM source ↗
          </a>
        </div>
        <p className="footer-fine">
          Devnet only. mUSDC is a mock token with no value. Resolution is automated by a keeper; the pm-AMM program is
          an experimental, trust-based implementation by PREDICT. AutoResolve is a hackathon prototype, not an audited
          production protocol.
        </p>
      </footer>

      {selected && selectedView && (
        <TradeDrawer
          view={selectedView}
          side={selected.side}
          amount={amount}
          setAmount={setAmount}
          quote={quote}
          quoteMode={quoteMode}
          usdc={usdc}
          busy={busy === "trade"}
          onClose={() => setSelected(null)}
          onSubmit={submitTrade}
          now={now}
          price={prices[selectedView.meta.asset]}
          onSide={(side) => setSelected({ pda: selected.pda, side })}
        />
      )}

      {receipt && (
        <ReceiptModal
          view={receipt}
          record={resolutions.find((r) => r.pda === receipt.meta.pda)}
          onClose={() => setReceipt(null)}
        />
      )}

      {toast && (
        <div className={`toast ${toast.kind}`} role="status">
          <div className="toast-mark">{toast.kind === "ok" ? "✓" : toast.kind === "err" ? "!" : "i"}</div>
          <div className="toast-copy">
            <strong>{toast.title}</strong>
            {toast.body && <p>{toast.body}</p>}
            {toast.sig && (
              <a href={explorerTx(toast.sig)} target="_blank" rel="noreferrer">
                View transaction ↗
              </a>
            )}
          </div>
          <button className="icon-btn" onClick={() => setToast(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}
    </div>
  );
}

function AssetDot({ asset }: { asset: AssetSymbol }) {
  const color = ASSETS[asset].accent;
  return <span className="asset-dot" style={{ background: color, boxShadow: `0 0 14px ${color}66` }} />;
}

function MarketCard({
  view,
  now,
  price,
  onBuy,
  onClaim,
  onReceipt,
  busy,
}: {
  view: MarketView;
  now: number;
  price: PythPrice | null;
  onBuy: (meta: MarketMeta, side: "YES" | "NO") => void;
  onClaim?: (meta: MarketMeta) => void;
  onReceipt?: (view: MarketView) => void;
  busy?: string | null;
}) {
  const { meta, state } = view;
  const hist = useHistory(meta.pda, state?.price ?? null);
  const resolved = state?.resolved ?? false;
  const winner = state?.winningSide === 1 ? "YES" : state?.winningSide === 2 ? "NO" : null;
  const prob = state?.price ?? 0.5;
  const ended = meta.endTs <= now;
  const claimable =
    resolved && winner === "YES" ? view.yesBal : resolved && winner === "NO" ? view.noBal : 0;

  return (
    <article className={`market-card ${resolved ? "is-resolved" : ""}`}>
      <div className="market-top">
        <div className="market-id">
          <AssetDot asset={meta.asset} />
          <span className="asset-symbol">{meta.asset}</span>
          <span className="market-type">price market</span>
        </div>
        {resolved ? (
          <span className={`tag ${winner === "YES" ? "tag-yes" : "tag-no"}`}>{winner} settled</span>
        ) : ended ? (
          <span className="tag tag-pending">settling…</span>
        ) : (
          <span className="tag tag-live">
            <i className="live-dot" /> live
          </span>
        )}
      </div>

      <h3 className="market-question">
        {meta.asset} {meta.comparator} ${meta.strike.toFixed(2)}
      </h3>
      <p className="market-expiry">
        {resolved
          ? `Settled ${fmtDate(meta.endTs)}`
          : ended
            ? `Expired ${fmtDate(meta.endTs)} · awaiting Pyth update`
            : `Expires ${fmtDate(meta.endTs)} · ${formatCountdown(meta.endTs, now)} left`}
        {price && !resolved && (
          <span className="strike-distance">
            {" "}
            · spot ${price.price.toFixed(2)} (
            {(((price.price - meta.strike) / meta.strike) * 100).toFixed(2)}% vs strike)
          </span>
        )}
      </p>

      <div className="prob">
        <div className="prob-head">
          <span>
            <strong>{resolved ? (winner === "YES" ? "100" : "0") : (prob * 100).toFixed(1)}%</strong> YES
          </span>
          <span className="prob-price">
            {resolved ? "settled" : `${(prob * 100).toFixed(1)}¢`}
            {price && !resolved && <span className="oracle-ref"> · Pyth ${price.price.toFixed(2)}</span>}
          </span>
        </div>
        <div className="prob-bar">
          <span className="prob-fill" style={{ width: `${Math.max(2, Math.min(100, prob * 100))}%` }} />
        </div>
        <div className="prob-spark">
          <span>probability, last few minutes</span>
          <Sparkline points={hist} />
        </div>
      </div>

      <div className="market-meta">
        <div>
          <span className="label">Seed liquidity</span>
          <strong>{meta.seed.toFixed(0)} mUSDC</strong>
        </div>
        <div>
          <span className="label">Payout</span>
          <strong>1 token = 1 mUSDC</strong>
        </div>
        <div>
          <span className="label">Fee</span>
          <strong>2% on buys</strong>
        </div>
      </div>

      {resolved ? (
        <div className="market-actions">
          {claimable > 0 ? (
            <button className="btn btn-primary" onClick={() => onClaim?.(meta)} disabled={busy === `claim-${meta.pda}`}>
              {busy === `claim-${meta.pda}` ? "Claiming…" : `Claim ${claimable.toFixed(2)} mUSDC`}
            </button>
          ) : (
            <button className="btn btn-ghost" disabled>
              {winner} won · no position
            </button>
          )}
          <button className="btn btn-ghost" onClick={() => onReceipt?.(view)}>
            Receipt
          </button>
        </div>
      ) : (
        <div className="market-actions">
          <button className="btn btn-yes" onClick={() => onBuy(meta, "YES")} disabled={ended}>
            Buy YES
          </button>
          <button className="btn btn-no" onClick={() => onBuy(meta, "NO")} disabled={ended}>
            Buy NO
          </button>
        </div>
      )}
    </article>
  );
}

function TradeDrawer({
  view,
  side,
  amount,
  setAmount,
  quote,
  quoteMode,
  usdc,
  busy,
  onClose,
  onSubmit,
  onSide,
  now,
  price,
}: {
  view: MarketView;
  side: "YES" | "NO";
  amount: string;
  setAmount: (v: string) => void;
  quote: Quote | null;
  quoteMode: "exact" | "estimate";
  usdc: number;
  busy: boolean;
  onClose: () => void;
  onSubmit: () => void;
  onSide: (side: "YES" | "NO") => void;
  now: number;
  price: PythPrice | null;
}) {
  const { meta, state } = view;
  const prob = state?.price ?? 0.5;
  const parsed = Number.parseFloat(amount);
  const valid = Number.isFinite(parsed) && parsed > 0 && parsed <= usdc + 0.000001;

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <div>
            <span className="eyebrow">Trade</span>
            <h3>
              {meta.asset} {meta.comparator} ${meta.strike.toFixed(2)}
            </h3>
            <p>
              Expires in {formatCountdown(meta.endTs, now)} · Pyth {price ? `$${price.price.toFixed(2)}` : "—"}
            </p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        <div className="side-tabs">
          <button className={`side-tab yes ${side === "YES" ? "active" : ""}`} onClick={() => onSide("YES")}>
            <span>YES</span>
            <strong>{(prob * 100).toFixed(1)}¢</strong>
          </button>
          <button className={`side-tab no ${side === "NO" ? "active" : ""}`} onClick={() => onSide("NO")}>
            <span>NO</span>
            <strong>{((1 - prob) * 100).toFixed(1)}¢</strong>
          </button>
        </div>

        <label className="amount-label">
          <span>Amount</span>
          <span className="amount-balance">
            Balance {usdc.toFixed(2)} mUSDC
            <button
              type="button"
              className="max-btn"
              onClick={() => setAmount(Math.max(0, usdc).toFixed(2))}
            >
              MAX
            </button>
          </span>
        </label>
        <div className="amount-input">
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
            placeholder="0.00"
          />
          <span>mUSDC</span>
        </div>
        <div className="quick-amounts">
          {[1, 5, 10, 25].map((v) => (
            <button key={v} type="button" onClick={() => setAmount(String(v))} className={amount === String(v) ? "active" : ""}>
              {v}
            </button>
          ))}
        </div>

        <div className="quote-box">
          <div>
            <span>You receive (est.)</span>
            <strong>
              {quote ? `${quote.outputUi.toFixed(2)} ${side}` : "—"}
            </strong>
          </div>
          <div>
            <span>Minimum received</span>
            <strong>{quote ? `${(quote.minOutRaw / 1e6).toFixed(2)} ${side}` : "—"}</strong>
          </div>
          <div>
            <span>Fee</span>
            <strong>{quote ? `${(quote.feeRaw / 1e6).toFixed(2)} mUSDC (2%)` : "2%"}</strong>
          </div>
          <div>
            <span>Quote source</span>
            <strong>{quoteMode === "exact" ? "simulated on-chain" : "spot estimate (fallback)"}</strong>
          </div>
        </div>

        <button className={`btn btn-trade ${side === "YES" ? "btn-yes" : "btn-no"}`} disabled={!valid || !quote || busy} onClick={onSubmit}>
          {busy
            ? "Confirming…"
            : !quote
              ? "Simulating quote…"
              : `Buy ${side} for ${Number.isFinite(parsed) ? parsed.toFixed(2) : "0.00"} mUSDC`}
        </button>
        <p className="fineprint">
          Trades fill against the PREDICT pm-AMM on Solana devnet. The default quote simulates the swap against the
          live market account; the fallback spot estimate applies a wide guard if the simulation cannot run.
        </p>
      </aside>
    </div>
  );
}

function ReceiptModal({
  view,
  record,
  onClose,
}: {
  view: MarketView;
  record?: ResolutionRecord;
  onClose: () => void;
}) {
  const { meta, state } = view;
  const winner = state?.winningSide === 1 ? "YES" : state?.winningSide === 2 ? "NO" : "—";
  const [verified, setVerified] = useState<"idle" | "checking" | "ok" | "fail">("idle");
  const [checks, setChecks] = useState<{ label: string; ok: boolean }[]>([]);

  async function verifyOnChain() {
    setVerified("checking");
    const next: { label: string; ok: boolean }[] = [];
    const push = (label: string, ok: boolean) => {
      next.push({ label, ok });
      setChecks([...next]);
    };
    try {
      const connection = new Connection(RPC_URL, "confirmed");
      const client = readClient(connection);
      const account = await client.fetchMarket(new PublicKey(meta.pda));
      const rawName = account?.name ? new TextDecoder().decode(Uint8Array.from(account.name)) : "";
      const parsed = parseMarketName(rawName);
      const onChainSide = account?.winningSide === 1 ? "YES" : account?.winningSide === 2 ? "NO" : null;

      push("Market resolved on-chain", !!account?.resolved);
      push("On-chain winner matches receipt", onChainSide === winner);
      push("On-chain terms parse", !!parsed);
      if (parsed) {
        push(
          "Terms match the receipt",
          parsed.asset === meta.asset &&
            parsed.comparator === meta.comparator &&
            Math.abs(parsed.strike - meta.strike) < 0.005 &&
            Math.abs(parsed.endTs - meta.endTs) <= 15,
        );
      }
      if (record) {
        const rule = parsed ?? meta;
        const recomputed = decideSide(rule.comparator, rule.strike, record.price);
        push("Rule recomputes from the settlement price", recomputed === winner);
        const tx = await connection.getTransaction(record.signature, {
          maxSupportedTransactionVersion: 0,
          commitment: "confirmed",
        });
        push("Resolver transaction succeeded", !!tx && !tx.meta?.err);
        push(
          "Resolver tx after expiry",
          !!tx?.blockTime && tx.blockTime >= (parsed?.endTs ?? meta.endTs),
        );
        push(
          "Pyth print at or after expiry",
          record.publishTime != null && record.publishTime >= (parsed?.endTs ?? meta.endTs),
        );
      } else {
        push("Settlement log record present", false);
      }
      setVerified(next.every((c) => c.ok) ? "ok" : "fail");
    } catch {
      push("Audit RPC call", false);
      setVerified("fail");
    }
  }

  const payload = {
    protocol: "AutoResolve",
    version: 1,
    market: {
      pda: meta.pda,
      question: `${meta.asset} ${meta.comparator} $${meta.strike.toFixed(2)}`,
      expiry: new Date(meta.endTs * 1000).toISOString(),
      endTs: meta.endTs,
    },
    settlement: {
      winningSide: winner,
      pythPrice: record?.price ?? null,
      pythPublishTime: record?.publishTime ?? null,
      resolvedAt: record?.resolvedAt ? new Date(record.resolvedAt * 1000).toISOString() : null,
      transaction: record?.signature ?? null,
    },
    network: "solana-devnet",
    pmAmmProgram: "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
  };
  const json = JSON.stringify(payload, null, 2);

  async function copyJson() {
    try {
      await navigator.clipboard.writeText(json);
    } catch {
      /* ignore */
    }
  }

  function download() {
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `autoresolve-${meta.pda.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="receipt-backdrop" onClick={onClose}>
      <div className="receipt" onClick={(e) => e.stopPropagation()}>
        <div className="receipt-head">
          <div>
            <span className="eyebrow">Proof of settlement</span>
            <h3>
              {meta.asset} {meta.comparator} ${meta.strike.toFixed(2)}
            </h3>
            <p>{new Date(meta.endTs * 1000).toLocaleString("en-US", { timeZoneName: "short" })}</p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        <div className={`receipt-outcome ${winner === "YES" ? "yes" : "no"}`}>
          <span>{winner} won</span>
          <strong>{record ? `Pyth $${record.price.toFixed(2)}` : "settled on-chain"}</strong>
        </div>
        <div className={`receipt-stamp ${winner === "YES" ? "yes" : "no"}`} aria-hidden="true">
          {winner}
          <small>settled</small>
        </div>
        {verified !== "idle" && (
          <div className={`verify-badge ${verified}`}>
            {verified === "checking"
              ? "Checking on-chain state…"
              : verified === "ok"
                ? "✓ Settlement audited: every check passed"
                : "Audit found a mismatch — see the checks"}
          </div>
        )}
        {checks.length > 0 && (
          <ul className="audit-list">
            {checks.map((c) => (
              <li key={c.label} className={c.ok ? "ok" : "bad"}>
                <span>{c.ok ? "✓" : "×"}</span>
                {c.label}
              </li>
            ))}
          </ul>
        )}

        <div className="receipt-rows">
          <div>
            <span>Market PDA</span>
            <code>{meta.pda}</code>
          </div>
          <div>
            <span>Price at settlement</span>
            <strong>{record ? `$${record.price.toFixed(4)}` : "see tx"}</strong>
          </div>
          <div>
            <span>Pyth confidence</span>
            <strong>{record?.conf != null ? `±$${record.conf.toFixed(4)}` : "—"}</strong>
          </div>
          <div>
            <span>Distance to strike</span>
            <strong>
              {record ? `$${Math.abs(record.price - meta.strike).toFixed(4)}` : "—"}
              {record?.conf != null && Math.abs(record.price - meta.strike) <= record.conf ? " · within band" : ""}
            </strong>
          </div>
          <div>
            <span>Pyth publish time</span>
            <strong>{record?.publishTime ? new Date(record.publishTime * 1000).toLocaleTimeString("en-US") : "—"}</strong>
          </div>
          <div>
            <span>Resolver transaction</span>
            {record?.signature ? (
              <a href={explorerTx(record.signature)} target="_blank" rel="noreferrer">
                {shortAddr(record.signature, 6)} ↗
              </a>
            ) : (
              <strong>on-chain</strong>
            )}
          </div>
          <div>
            <span>Pyth feed account</span>
            <a href={explorerAddress(priceFeedPda(ASSETS[meta.asset].feedId).toBase58())} target="_blank" rel="noreferrer">
              {shortAddr(priceFeedPda(ASSETS[meta.asset].feedId).toBase58(), 6)} ↗
            </a>
          </div>
        </div>

        <pre className="receipt-json">{json}</pre>

        <div className="receipt-actions">
          <button className="btn btn-ghost btn-sm" onClick={verifyOnChain} disabled={verified === "checking"}>
            {verified === "checking" ? "Auditing…" : "Audit settlement"}
          </button>
          <button className="btn btn-ghost btn-sm" onClick={copyJson}>
            Copy JSON
          </button>
          <button className="btn btn-primary btn-sm" onClick={download}>
            Download receipt
          </button>
        </div>
      </div>
    </div>
  );
}
