# Hackathon changelog

Every line was built or verified during the event.

- Built the React/Vite market app: live cards, probability sparklines, trade drawer, portfolio, claims, receipts, hedge calculator.
- Wired PREDICT pm-AMM: market creation, liquidity seeding, swaps, resolution and claims on devnet.
- Added the Pyth `PriceUpdateV2` decoder (on-chain, no API key) and a GitHub Actions keeper.
- Created and maintained a rolling market series; 29 markets (14 live at the time of writing), 890 mUSDC seeded.
- Resolved 15 markets from Pyth (10 NO, 5 YES); every settlement passes `npm run verify` against devnet (market resolved, winner, on-chain terms, rule recompute, tx success, tx after expiry, Pyth print at/after expiry).
- Added an on-chain stale-price guard, on-chain term re-derivation before settling, and unit tests for the side rule, freshness and name parsing.
- Added exact swap quotes by simulating against the live pm-AMM account (1% minOut), with a labeled fallback.
- Added per-browser unique burner wallets funded from a public devnet gas pool, plus a daily refill workflow.
- Added settlement receipts with an Audit settlement checklist, claim history, and a public operator payout table.
- Added the balanced lognormal market series (15m Up/Down, 1h/24h/72h targets, both ≥ and ≤).
- Added CI: Pages deploy, continuous self-chaining settlement keeper (30s poll), settlement verify, keeper tests, rolling market creation, burner refill.
- Recorded a 37s demo and attached it as a GitHub Release asset and `public/demo.mp4`.

- Submitted AutoResolve to the Solana Perps and Prediction Markets hackathon on 2026-12-07 (PREDICT pm-AMM track): https://hackathons.solana.com/hackathons/perps-and-prediction-markets/projects/d484bab8-3326-496c-aa56-820524d6ea25
