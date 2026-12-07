# AutoResolve

**Prediction markets that settle themselves.**

AutoResolve is a crypto-price prediction market on Solana where every market resolves on-chain from [Pyth](https://pyth.network) at expiry — no resolution committee, no manual settlement, no operator discretion. Liquidity and trading come from [PREDICT's pm-AMM](https://predict-pm-amm.dev), the paradigm-derived prediction-market AMM.

Built for the **Solana Perps & Prediction Markets Hackathon** (Dec 2026).

- **App (devnet):** https://rahaman786mys.github.io/autoresolve/
- **Repo:** https://github.com/rahaman786mys/autoresolve
- **Settlement log:** https://rahaman786mys.github.io/autoresolve/resolutions.json
- **Demo video:** [34-second product tour](docs/demo.mp4) ([WebM](docs/demo.webm))
- **Program:** pm-AMM `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (devnet)
- **Settlement source:** Pyth SOL/USD, BTC/USD, ETH/USD price accounts on Solana

![AutoResolve hero](docs/hero.png)

## The wedge

Prediction markets live or die on resolution. The pm-AMM is a strong liquidity primitive, but its own docs are explicit: resolution is manual, the market creator is the authority, and there is “no oracle, timelock or dispute process yet.”

AutoResolve turns that weakness into the product:

1. **A market series, not a one-off.** The operator seeds a rolling set of `ASSET ≥/≤ STRIKE @ EXPIRY` markets at 10 minutes, 1 hour, 24 hours and multi-day horizons.
2. **Pyth is the referee.** At expiry, an open-source keeper reads the Pyth price account on Solana and calls `resolveMarket(yes|no)` with the winning side.
3. **The app closes the loop.** Anyone can trade YES/NO with a one-click burner, watch the probability move, and claim 1 mUSDC per winning token after settlement.

The result is a market that behaves like a product, not a demo: it opens, trades, settles and pays out without a human deciding the outcome.

![Markets](docs/markets.png)

## What was built during the hackathon

Everything in this repo was written during the hackathon:

- **Consumer app** (React + Vite): live market cards, probability bars, trade drawer with pm-AMM quotes and slippage bounds, portfolio, claims, Pyth price card, settlement log.
- **Burner wallet UX**: an auto-generated devnet wallet stored in the browser, one-click mUSDC faucet, optional import of an existing devnet key. No wallet extension required to try it.
- **Settlement keeper** (`keeper/resolve.cjs`): reads `public/markets.json`, checks expiry, reads the Pyth price account, resolves the market on-chain, appends the settlement record.
- **Settlement receipts**: every resolved market exposes a JSON receipt (winning side, Pyth price, confidence, publish time, resolver tx) and a one-click **Verify on-chain** check that re-reads the market account and confirms the outcome matches.
- **Market creator** (`keeper/create-markets.cjs`): idempotent seeding of the market series from the operator wallet.
- **GitHub Actions**: Pages deployment + a five-minute settlement cron. The keeper commits `public/resolutions.json`, so the site’s settlement log is the on-chain history.
- **Pyth decoder** (`src/lib/pyth.ts`): reads the on-chain `PriceUpdateV2` account directly (no API key, no off-chain oracle dependency).

## How it works

```
                 createMarket(name, duration, seed)
  operator ────────────────────────────────────────────► pm-AMM market
                                                          │
  trader ────── buy YES/NO (mUSDC) ──────────────────────►│  price = P(YES)
                                                          │
  expiry ──► keeper reads Pyth PriceUpdateV2 ─────────────┤
             price ≥ strike ? YES : NO                    │
             resolveMarket(side) ────────────────────────►│
                                                          ▼
  winner ──── claimWinnings() ◄──────── 1 winning token = 1 mUSDC
```

### Market encoding

On-chain names are compact and self-describing:

```
AR:SOL>=62.34@1796600000
```

`AR:` namespace, asset, comparator, strike, expiry. The frontend reads the richer metadata from `public/markets.json`; the keeper cross-checks it against the on-chain `endTs` and `resolved` fields.

### Why Pyth on-chain, not an HTTP API

The keeper derives the Pyth push-oracle price-feed PDA from the feed ID and reads `PriceUpdateV2` directly from Solana. Settlement therefore depends on the same on-chain data every Solana consumer can verify — not on an API key or a private price feed.

## Live automation

Three markets have already been auto-settled by Pyth (all NO), including one resolved entirely by the GitHub Actions keeper:

- `SOL ≥ $61.68` → NO, Pyth $61.31
- `SOL ≥ $61.27` → NO, Pyth $61.05
- `SOL ≥ $62.29` → NO, Pyth $61.02 — [settlement tx](https://explorer.solana.com/tx/2zYFhKxD6y7ZBQPQDnP7AzF8tRnia2yAP9oe5V11NKNgSpCw9bKpfA1PuGas4X1KYbGtMGcSWGNAkZHVh4zghe8n?cluster=devnet)

The full log is at [`public/resolutions.json`](public/resolutions.json).

## Run it locally

```bash
npm install
npm run dev          # http://localhost:5173
```

Create the devnet market series (needs a funded devnet keypair at `./builder.json`):

```bash
node keeper/create-markets.cjs
```

Settle expired markets:

```bash
node keeper/resolve.cjs
```

Build:

```bash
npm run build        # static dist/
```

Environment variables for CI:

| Variable | Purpose |
| --- | --- |
| `BUILDER_SECRET` | JSON array secret key of the market authority (GitHub Actions secret) |
| `RPC_URL` | Optional Solana RPC override (defaults to `https://devnet.rpcpool.com`) |

## Settlement policy (MVP)

- The market creator is the pm-AMM resolution authority. AutoResolve runs that authority as an automated keeper.
- At expiry the keeper reads the **latest** Pyth price and resolves within the next cron tick (≤5 minutes in CI; ≤1 minute when run locally).
- The market card and settlement log show the exact Pyth price and tx used.
- Trades use a 1% slippage bound on the pm-AMM quote. The 2% pm-AMM fee on the USDC leg is disclosed in the trade drawer.

### Limitations / roadmap

AutoResolve is a hackathon prototype on devnet. The honest limitations:

- **Keeper trust:** the operator key is still the resolver. Roadmap: a Pyth program-derived resolution path, an optimistic dispute window, and a multisig/DAO authority.
- **Latest-price settlement:** the MVP resolves with the price at keeper execution, not a historical benchmark at the exact expiry second. Roadmap: Pyth benchmark/EMA settlement and a published tolerance.
- **Asset coverage:** SOL, BTC and ETH price markets only. Roadmap: more Pyth feeds, multi-outcome groups, and user-created markets with a resolution bond.
- **pm-AMM assumptions:** the underlying AMM is an experimental, trust-based implementation by PREDICT; AutoResolve does not modify it.
- **Devnet only:** mUSDC is a mock token. Nothing here is audited or production-ready.

## Stack

- **pm-AMM SDK** `@pm-amm/sdk` for market creation, quotes, swaps and resolution.
- **Pyth** push-oracle accounts on Solana (manual `PriceUpdateV2` decoder).
- **React 19 + Vite + TypeScript**, no wallet-adapter dependency for the burner flow.
- **GitHub Pages** for hosting, **GitHub Actions** for settlement.

## License

MIT. The pm-AMM program and SDK are MIT-licensed by PREDICT/Spark; see https://github.com/sparkfun-labs/pm-amm.
