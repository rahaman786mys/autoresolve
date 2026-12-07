# AutoResolve

**Prediction markets that settle themselves.**

AutoResolve is a crypto-price prediction market on Solana where every market settles on-chain from [Pyth](https://pyth.network) at expiry. The outcome is a deterministic function of the market rule and the Pyth print the keeper records, so anyone can recompute and audit it; the keeper holds the resolver key and its transaction is public. Liquidity and trading come from [PREDICT's pm-AMM](https://predict-pm-amm.dev), the paradigm-derived prediction-market AMM.

Built for the **Solana Perps & Prediction Markets Hackathon** (Dec 2026). CI and the keeper use Helius devnet RPC (hackathon sponsor).

- **Hackathon submission:** [AutoResolve project page](https://hackathons.solana.com/hackathons/perps-and-prediction-markets/projects/d484bab8-3326-496c-aa56-820524d6ea25) — submitted 2026-12-07, PREDICT pm-AMM track
- **App (devnet):** https://rahaman786mys.github.io/autoresolve/
- **Repo:** https://github.com/rahaman786mys/autoresolve
- **Settlement log:** https://rahaman786mys.github.io/autoresolve/resolutions.json
- **Demo video:** [37-second product tour](https://github.com/rahaman786mys/autoresolve/releases/download/demo-2026-12-07/demo.mp4) · [inline on the app](https://rahaman786mys.github.io/autoresolve/demo.mp4)
- **Settlements verified against chain:** every receipt is re-checked by `npm run verify` in CI
- **Program:** pm-AMM `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (devnet)
- **Settlement source:** Pyth SOL/USD, BTC/USD, ETH/USD price accounts on Solana

![AutoResolve hero](docs/hero.png)

## Try it in 60 seconds

1. Open https://rahaman786mys.github.io/autoresolve/. The app auto-creates a fresh burner and funds it from the pre-funded **demo gas pool** (`public/burners.json`, devnet only) on first use.
2. Click **Get 1,000 test USDC** (mUSDC faucet).
3. Pick a live `SOL/BTC/ETH ≥ or ≤ strike` market and buy YES or NO. The quote is **simulated against the live pm-AMM account**; the on-chain `minOut` is 1% below the simulated fill.
4. At expiry, the continuous GitHub Actions keeper polls Pyth every 30 seconds and calls `resolveMarket`. Winners claim 1 mUSDC per token; every settlement has a receipt with **Verify on-chain**.

If the demo burner pool is empty, get devnet SOL at https://faucet.solana.com and send ~0.02 SOL to the address in the app, or import a funded devnet key under **Use an existing devnet wallet**. The pool is refilled daily by `.github/workflows/refill.yml`.

## The wedge

Prediction markets live or die on resolution. The pm-AMM is a strong liquidity primitive, but its own docs are explicit: resolution is manual, the market creator is the authority, and there is “no oracle, timelock or dispute process yet.”

AutoResolve turns that weakness into the product:

1. **A market series, not a one-off.** The operator seeds a rolling set of `ASSET ≥/≤ STRIKE @ EXPIRY` markets at 15 minutes, 1 hour, 24 hours and 72-hour horizons.
2. **Pyth is the referee.** At expiry, an open-source keeper reads the Pyth price account on Solana and calls `resolveMarket(yes|no)` with the winning side.
3. **The app closes the loop.** Anyone can trade YES/NO with a one-click burner, watch the probability move, and claim 1 mUSDC per winning token after settlement.

The result is a market that behaves like a product, not a demo: it opens, trades, settles and pays out, and the settlement can be checked without trusting a private spreadsheet. The keeper is still an operator key — the trust model is documented below.

![Markets](docs/markets.png)

## What was built during the hackathon

Everything in this repo was written during the hackathon:

- **Consumer app** (React + Vite): live market cards, probability sparklines, a trade drawer with **on-chain simulated pm-AMM quotes** and a 1% minimum, portfolio, claim history, Pyth price card, settlement log and perp-hedge calculator.
- **Zero-friction onboarding**: an auto-generated browser burner, a **20-wallet pre-funded devnet gas pool** (`public/burners.json`) with a daily refill workflow, one-click mUSDC faucet, optional import of an existing devnet key. No wallet extension required.
- **Settlement keeper** (`keeper/resolve.cjs`): reads `public/markets.json`, checks expiry, reads the Pyth price account, resolves the market on-chain, appends the settlement record.
- **Settlement receipts**: every resolved market exposes a JSON receipt (winning side, Pyth price, confidence, publish time, resolver tx) and a one-click **Verify on-chain** check that re-reads the market account and confirms the outcome matches.
- **Market creator** (`keeper/create-markets.cjs`): idempotent seeding of the market series from the operator wallet.
- **GitHub Actions**: Pages deployment, a **continuous 30-second settlement keeper** with a stale-price guard, a settlement verifier (`npm run verify`), and a daily market-series creator. The keeper commits `public/resolutions.json`, mirroring every settlement tx for the app.
- **Pyth decoder** (`src/lib/pyth.ts`): reads the on-chain `PriceUpdateV2` account directly (no API key, no off-chain oracle dependency).

### Why pm-AMM

Paradigm's dynamic pm-AMM is built for exactly this market shape: its effective liquidity scales as `L_eff = L_0 · √(T − t)`, so the curve tightens as expiry approaches instead of leaving LPs exposed to a late drain. A binary market has one YES/NO pair and a continuous counterparty; there is no resting seller requirement, and the 2% USDC-leg fee is visible on every ticket. The market creator (AutoResolve) earns half of that fee, which funds the keeper and the seed budget.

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

**29 markets created, 14 live at the time of writing, 890 mUSDC seeded, 15 auto-settled by Pyth (10 NO, 5 YES).** On-chain traction at the last stats refresh: **6 unique non-operator wallets** (operator and demo pool excluded; includes app QA wallets), **6 swaps**, **30 mUSDC volume**, **0.60 mUSDC estimated pm-AMM fees**; every settlement is re-checked by `npm run verify`. The continuous keeper settled the latest BTC and SOL 15-minute and 1-hour markets **18–34 s after expiry** (recent median: **22 s Pyth print, 35 s resolver tx**); ETH waited 268 s for a late devnet feed update, and the keeper refuses a pre-expiry print. Every settlement was produced by the operator keeper (local during bring-up, GitHub Actions afterward):

| Market | Outcome | Pyth at settlement | Resolver tx |
| --- | --- | --- | --- |
| `BTC <= $46897.72` | NO | $46957.78 | [`gxQdVy6wRP…`](https://explorer.solana.com/tx/gxQdVy6wRPWpGLsd14Z1NQXd6H2rKkEkY8VJAhYAENP9VE9ppc4PXprWdX8kthPXabXFPhCtHzNcCLyUhs7znav?cluster=devnet) |
| `SOL >= $61.91` | NO | $61.4924 | [`5WFMiBNkdt…`](https://explorer.solana.com/tx/5WFMiBNkdtb6ceidAcQRgWWM2tCRPFwwdaUErVv5rVHMWxx2X1hFyrsqQasPYqn63LA4ZV5f57XRmEm76WAgJtiM?cluster=devnet) |
| `BTC >= $45903.25` | YES | $46174.04 | [`28YMGV6cZH…`](https://explorer.solana.com/tx/28YMGV6cZH1vW8Estv4DAtJJfmE1TinTNaXrrNxBiir8hzA9TRnTR84gz6mL6iNpN5BvSvy2w2Y1LeMgomhr6xx2?cluster=devnet) |
| `SOL >= $60.32` | YES | $60.67 | [`4V8hbPVG9i…`](https://explorer.solana.com/tx/4V8hbPVG9iuGjvT5nymBx5in1WWzkHDezJpF5qfJKn837aaYRxgZ5RqJQmVbnkYKa3T8gJjME61xR7u2grM4EXZT?cluster=devnet) |
| `SOL >= $61.92` | NO | $61.1977 | [`2Y2EVcf882…`](https://explorer.solana.com/tx/2Y2EVcf882BU8xQ72Um6ARsJMfwKDwqyk9jW3neXvRvBFk6xEsNSz5TdjmaHwXEiwBzx8JcNiu8J7mC71u3Cuek2?cluster=devnet) |
| `SOL >= $61.31` | NO | $61.0527 | [`3DPyk3Lu9F…`](https://explorer.solana.com/tx/3DPyk3Lu9FjudTLb43iQBxpiUp73DjXiR9Cj9xRMSiPiKvXRRk5TEbmdqvx5UWDL145AgA9JGYzM1MRRKjk3DeoC?cluster=devnet) |
| `SOL >= $62.29` | NO | $61.0236 | [`2zYFhKxD6y…`](https://explorer.solana.com/tx/2zYFhKxD6y7ZBQPQDnP7AzF8tRnia2yAP9oe5V11NKNgSpCw9bKpfA1PuGas4X1KYbGtMGcSWGNAkZHVh4zghe8n?cluster=devnet) |
| `SOL >= $61.27` | NO | $61.0506 | [`28vQWoQ34f…`](https://explorer.solana.com/tx/28vQWoQ34fMmMmkkZPPeczyi375hvzrKNpApB2pP9zNULBmLr8Dwo5tA7qgjP8CtvYaGvjXgQ3uUDzvQm8Psa8wE?cluster=devnet) |
| `SOL >= $61.68` | NO | $61.3105 | [`58ycRAogro…`](https://explorer.solana.com/tx/58ycRAogroLJ3cjnS2VvExXbU99gTq53VKVe4aNTqh74UpBaQSBcQM4wi79kJeBqJ8ZuDtCiNknrvdVXLL8q22r4?cluster=devnet) |

The full log is at [`public/resolutions.json`](public/resolutions.json); exact explorer links are in the app's **Settlement log** and receipts.

## Run it locally

```bash
npm install
cp .env.example .env   # optional: RPC / local keeper settings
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
| `HELIUS_API_KEY` | Helius devnet RPC for CI/keeper (also credits the hackathon RPC sponsor) |
| `VITE_RPC_URL` | Browser RPC; the Pages build uses a Helius key restricted to `rahaman786mys.github.io` |

## Addresses

| What | Devnet address |
| --- | --- |
| pm-AMM program | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` |
| mUSDC mint (6 dp) | `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` |
| Pyth push-oracle program | `pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT` |
| Pyth SOL/USD feed id | `ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d` |
| Pyth BTC/USD feed id | `e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43` |
| Pyth ETH/USD feed id | `ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace` |

## Settlement policy (MVP)

- The market creator is the pm-AMM resolution authority. AutoResolve runs that authority as an automated keeper.
- The keeper settles from the **first Pyth update observed at or after expiry**. A print that predates expiry, or a feed older than 10 minutes at execution, is rejected and retried on the next tick (`keeper/decide.cjs`, unit-tested).
- The keeper runs continuously in GitHub Actions (30-second poll, self-chaining job), so the post-expiry window is usually under a minute when the feed is current. The latest BTC and SOL 15-minute markets settled 22–34 s after expiry; ETH waited 268 s for a late devnet feed update. The first cron-era settlements took 45–845 s; every receipt records `publishTime` and `resolvedAt`. Exact-at-expiry benchmark/EMA settlement is on the roadmap.
- The receipt and settlement log show the exact Pyth price, confidence, publish time and resolver tx.
- `resolveMarket` carries only the winning side; the Pyth print is recorded in the receipt, not embedded in the tx. The tx proves who settled and when; the receipt records the inputs.
- Trades quote by **simulating the swap against the live pm-AMM account**; the on-chain `minOut` is 1% below the simulated output. If simulation cannot run, the UI falls back to a spot estimate with a wide guard and labels it.
- The 2% pm-AMM fee on the USDC leg is disclosed in the trade drawer.
- `npm run verify` re-reads every settlement from chain (market resolved, winning side, tx success, publish time ≥ expiry) and runs in CI on every push and settlement.

### Demo burners

`public/burners.json` contains 20 pre-funded devnet-only burner keypairs (0.05 SOL each) so judges can try the app without a wallet extension or faucet hunt. The keys are intentionally public and hold no real value; the pool is refilled daily from the builder wallet by `.github/workflows/refill.yml`. Never reuse these keys on mainnet.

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
