> **STATUS: SUBMITTED** to the Solana Perps and Prediction Markets hackathon on 2026-12-07 (site timestamp 4:08 PM). Project page: https://hackathons.solana.com/hackathons/perps-and-prediction-markets/projects/d484bab8-3326-496c-aa56-820524d6ea25

# Submission form — copy/paste

## Project name

AutoResolve

## Tagline

Prediction markets that settle themselves.

## One-liner

Crypto price prediction markets on Solana where every market resolves on-chain from Pyth at expiry, with liquidity and payouts on PREDICT's pm-AMM.

## Description (short)

AutoResolve is a prediction market for crypto prices that settles itself. Markets ask `SOL/BTC/ETH ≥ or ≤ strike at expiry`. Trading, liquidity and payouts run on PREDICT's pm-AMM; settlement reads the Pyth price account directly from Solana. An open-source keeper resolves expired markets on-chain, and winners redeem 1 mUSDC per token. The app includes a one-click burner, live probability sparklines, settlement receipts with on-chain verification, and a perp-hedge calculator.

## Description (long)

Prediction markets live or die on resolution. The pm-AMM gives Solana a strong prediction-market AMM, but its resolution is manual: the market creator decides the winner. AutoResolve turns that into a product.

Every market is a crypto-price question with a fixed expiry. Users buy YES/NO with mUSDC through the pm-AMM. At expiry, a GitHub Actions keeper reads the Pyth `PriceUpdateV2` account on Solana, compares the price to the strike, and calls `resolveMarket`. Winners claim 1 mUSDC per winning token. No committee and no discretionary call: the keeper applies the market's fixed rule, and anyone can recompute the outcome from the market rule, the Pyth print recorded in the receipt and the resolver transaction.

The consumer app makes it usable: a burner wallet is created on first load and funded from a pre-funded devnet gas pool, the mUSDC faucet is one click, markets show live probabilities and Pyth reference prices, and every settlement produces a JSON receipt with the Pyth price, confidence interval, publish time and resolver transaction. A **Verify on-chain** button re-reads the market account and confirms the receipt. A perp-hedge calculator sizes a NO position that offsets a long perp loss at the strike.

Built entirely during the hackathon: the app, Pyth decoder, market creator, settlement keeper, GitHub Actions deployment/settlement/daily-series automation, and the devnet market series with real trades and auto-settlements.

Trust model: the market creator is the pm-AMM resolution authority; AutoResolve runs that key as an automated keeper. The keeper, rule and transactions are public, so outcomes are recomputable; a multisig/optimistic dispute path is roadmap.

## Links

- Live app: https://rahaman786mys.github.io/autoresolve/
- GitHub: https://github.com/rahaman786mys/autoresolve
- Submitted project: https://hackathons.solana.com/hackathons/perps-and-prediction-markets/projects/d484bab8-3326-496c-aa56-820524d6ea25
- Settlement log: https://rahaman786mys.github.io/autoresolve/resolutions.json
- Demo video: https://github.com/rahaman786mys/autoresolve/releases/download/demo-2026-12-07/demo.mp4
- Prepared at commit: https://github.com/rahaman786mys/autoresolve/commit/fd4e5e9

## Bounty

Best use of the pm-AMM by PREDICT (Spark). pm-AMM is the core market layer: market creation, liquidity, swaps, resolution and claims.

## What was built during the hackathon

All of it. The repo was created during the hackathon and contains the full app, keeper, workflows and docs. Open-source components used: PREDICT pm-AMM SDK, Pyth on-chain feeds, Solana web3.js, React/Vite.

## Traction

- 29 markets created (14 live at the time of writing), 890 mUSDC seeded; 15 settlements (10 NO, 5 YES); 6 unique non-operator wallets (includes app QA wallets); 6 swaps; 30 mUSDC volume; 0.60 mUSDC estimated fees (operator/demo excluded).
- Real YES/NO trades through the app.
- The latest BTC and SOL 15-minute and 1-hour markets settled 18–34 s after expiry (recent median: 22 s Pyth print, 35 s resolver tx); ETH waited 268 s for a post-expiry feed update instead of using a pre-expiry print.
- A winning NO position claimed 10.97 mUSDC on-chain.
- Settlement txs are in `public/resolutions.json` and linked in the app.

## Judge test path

1. Open the live app. A fresh burner is created and funded from the pre-funded devnet gas pool.
2. Click **Get 1,000 test USDC**.
3. Buy YES or NO, watch the probability, then open a settled market's **Receipt** and hit **Verify on-chain**.
4. If the gas pool is empty, get devnet SOL at https://faucet.solana.com and send ~0.02 SOL to the burner, or paste a funded devnet key under **Use an existing devnet wallet**.

## Team

Solo build.
