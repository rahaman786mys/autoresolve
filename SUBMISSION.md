> **STATUS: SUBMITTED** to the Solana Perps and Prediction Markets hackathon on 2026-12-07 (site timestamp 4:08 PM). Project page: https://hackathons.solana.com/hackathons/perps-and-prediction-markets/projects/d484bab8-3326-496c-aa56-820524d6ea25

# AutoResolve — hackathon submission

**Tagline:** Prediction markets that settle themselves.

**Live app:** https://rahaman786mys.github.io/autoresolve/
**Repo:** https://github.com/rahaman786mys/autoresolve
**Submitted project:** https://hackathons.solana.com/hackathons/perps-and-prediction-markets/projects/d484bab8-3326-496c-aa56-820524d6ea25
**Settlement log:** https://rahaman786mys.github.io/autoresolve/resolutions.json
**Demo video:** https://github.com/rahaman786mys/autoresolve/releases/download/demo-2026-12-07/demo.mp4
**Prepared at commit:** https://github.com/rahaman786mys/autoresolve/commit/fd4e5e9 (app code; the keeper continues to append settlements)
**Screenshots:** `docs/hero.png`, `docs/markets.png`, `docs/trade.png`, `docs/receipt.png`, `docs/hedge.png`

## One-paragraph pitch

AutoResolve is a crypto-price prediction market on Solana where every market resolves on-chain from Pyth at expiry. Liquidity, trading and payouts use PREDICT's pm-AMM; settlement uses the Pyth SOL/USD, BTC/USD and ETH/USD price accounts read directly from Solana. No committee and no discretionary call: an open-source keeper applies the market's fixed rule to the on-chain Pyth print and submits `resolveMarket`, so anyone can recompute the outcome from the market rule and the price recorded in the receipt, and verify the resolver transaction on-chain. Winners redeem 1 mUSDC per token. The app ships a one-click burner, exact swap quotes, live probability sparklines, settlement receipts with a **Verify on-chain** check, and a rolling market series.

## What it does

- **Markets**: `ASSET ≥/≤ STRIKE @ EXPIRY` at 15-minute, 1-hour, 24-hour and 72-hour horizons, seeded with pm-AMM liquidity.
- **Trading**: buy YES/NO with mUSDC through the pm-AMM; the app simulates the exact swap against the live market, then shows the fill, 2% fee, minimum received and expiry.
- **Settlement**: a continuous GitHub Actions keeper polls Pyth every 30 seconds, reads the `PriceUpdateV2` account, and resolves expired markets. The settlement log is committed to the repo and served by the app.
- **Payouts**: winning tokens claim 1:1 for mUSDC. Losing tokens expire worthless.
- **Receipts**: every settled market exposes a JSON receipt (winning side, Pyth price, confidence, publish time, resolver tx) plus an **on-chain verification** button that re-reads the market account and checks the receipt. `npm run verify` re-checks the whole log in CI.
- **Onboarding**: a pre-funded devnet gas pool plus the mUSDC faucet, so a judge can trade without a wallet extension or faucet hunt.
- **Perp hedge**: a calculator sizes a NO position that offsets a long perp loss at the strike, using the live pm-AMM premium.
- **Automation**: the daily workflow creates a fresh market series; the settlement workflow resolves it; Pages redeploys the app.

## Why pm-AMM is core, not a side feature

pm-AMM is the entire market layer:

- `createMarket` creates the binary market and seeds liquidity.
- `swap` is the only trading path (YES/NO, buy side).
- `depositLiquidity` / LP accounting provides the counterparty.
- `resolveMarket` settles the winning side.
- `claimWinnings` pays 1 mUSDC per winning token.

AutoResolve adds the missing piece — automated, oracle-driven resolution — and a consumer product around it.

## Why Pyth

Resolution reads the Pyth push-oracle `PriceUpdateV2` account **on Solana**, derived from the feed ID with the same PDA every Solana program uses. No API key, no private price service, no off-chain trust beyond the keeper's transaction. The receipt exposes the Pyth price, confidence interval, publish time and the feed account link so anyone can audit the settlement inputs.

**Trust model:** the market creator is the pm-AMM resolution authority; AutoResolve runs that key as an automated keeper. The keeper, the rule and every transaction are public, so the outcome can be recomputed without trusting a private spreadsheet. Moving the authority to a multisig or an optimistic dispute window is on the roadmap.

## What was built during the hackathon

- React/Vite consumer app with burner wallet, faucet, trading, portfolio, claims, sparklines, receipts.
- Pyth on-chain decoder (manual `PriceUpdateV2` parsing, no receiver SDK in the bundle).
- Market creator and settlement keeper (Node, CommonJS).
- GitHub Actions: Pages deploy, continuous settlement keeper, daily market series.
- Settlement receipt format + on-chain verification.
- This repo, the devnet market series, the live trades and the auto-settlements.

## Traction (devnet)

- 29 markets created; 14 live at the time of writing.
- 890 mUSDC seeded across the series.
- Real trades executed through the app: 6 unique non-operator wallets (includes app QA wallets), 6 swaps, 30 mUSDC volume, 0.60 mUSDC estimated pm-AMM fees (operator and demo pool excluded).
- 15 markets auto-settled by Pyth (10 NO, 5 YES), all re-checked by `npm run verify`; recent median latency: **22 s Pyth print, 35 s resolver tx**:
  - `BTC ≤ $46897.72` → NO, Pyth $46957.78 ([tx](https://explorer.solana.com/tx/gxQdVy6wRPWpGLsd14Z1NQXd6H2rKkEkY8VJAhYAENP9VE9ppc4PXprWdX8kthPXabXFPhCtHzNcCLyUhs7znav?cluster=devnet)) — settled 18 s after expiry.
  - `SOL ≥ $61.91` → NO, Pyth $61.4924 ([tx](https://explorer.solana.com/tx/5WFMiBNkdtb6ceidAcQRgWWM2tCRPFwwdaUErVv5rVHMWxx2X1hFyrsqQasPYqn63LA4ZV5f57XRmEm76WAgJtiM?cluster=devnet)) — settled 20 s after expiry.
  - `ETH ≥ $1457.96` → NO, Pyth $1454.48 ([tx](https://explorer.solana.com/tx/4RhNhir65KWqz9B9gvJiSoNbKMf7BLFR39idiK6HJywZhX6rkPgPPrvgB3UdUpQ4JjCNopYcqRLHk67zAimncayd?cluster=devnet)) — the ETH feed published 268 s late; the keeper waited instead of using a pre-expiry print.
  - The full log, including the earlier SOL series and the ETH/BTC/SOL 15-minute settlements, is in `public/resolutions.json`.
- A winning NO position claimed 10.97 mUSDC on-chain ([tx](https://explorer.solana.com/tx/43MM7jeepGNkrewiwoKUqEG23e8GTLCKnRr3PYqP4w2x5mHf3ifaiuCNJMNK2PgzTYhg44c38jzpFn5iiydn9NP8?cluster=devnet)).

## Demo script (video)

1. Open the app; show the live Pyth price and the resolution engine card.
2. Scroll to markets; point out the live probabilities and Pyth reference price.
3. Buy 5 mUSDC of YES on the 1-hour SOL market; show the quote, 2% fee and fill.
4. Open Portfolio; show the position and mark-to-market value.
5. Open a settled market's **Receipt**; show the winning side, Pyth price/confidence, resolver tx and **Verify on-chain**.
6. Close on the settlement log: "no committee, a price feed and a keeper".

## Judge instructions (devnet)

- The app auto-creates a burner and funds it from a pre-funded devnet gas pool on first load; no wallet extension needed.
- Click **Get 1,000 test USDC** for mUSDC.
- Buy YES or NO, watch the quote, then open a settled market's **Receipt** and hit **Verify on-chain**.
- If the gas pool is empty, get devnet SOL at https://faucet.solana.com and send ~0.02 SOL to the burner, or paste a funded devnet key under **Use an existing devnet wallet**.

## Roadmap

- **Resolution hardening**: optimistic dispute window, multisig/DAO resolver, Pyth benchmark/EMA price at the exact expiry second (the MVP uses the first Pyth update observed at/after expiry with a stale-price guard; the continuous keeper polls every 30 seconds).
- **Quotes**: exact swap simulation is live; keep a fallback estimate only when simulation cannot run.
- **Permissionless market creation**: user-proposed markets with a resolution bond; AutoResolve as a resolution layer for third-party pm-AMM markets.
- **More assets and structures**: multi-outcome crypto ranges, more Pyth feeds, perps-hedged binaries.
- **Liquidity**: auto-roll LP from resolved markets into the next series; LP analytics.
- **Mobile/PWA + Phantom connect**.

## Team

Solo build. Open-source components: PREDICT pm-AMM (MIT), Pyth on-chain feeds, Solana web3.js, React/Vite.
