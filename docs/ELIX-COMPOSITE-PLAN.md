# ELIX Composite: selection and launch plan

Status: research specification only. No ELIX Composite has been deployed. Do not publish a constituent list, weights, NAV or returns until each item below is verified.

## 1. What the on-chain product actually is

Montra Composites are fixed-recipe ERC-20 baskets. A recipe contains 1–16 tokens and is immutable for the life of that Composite. The recipe fixes the amount of each underlying token held by the first share, not permanent percentage weights. Market prices therefore change the basket's percentage exposures; the contract does not rebalance.

Creation has no protocol creation fee, but it is not costless: the creator must supply the first share. The documented site default values that first share at $100 and refuses a value below $1. At least one million base units of each underlying token are required. One-thousandth of the first share is sent to a dead address, with the maker receiving the remainder. Gas and the cost of acquiring the underlying tokens still apply.

The factory sorts token addresses in ascending order. Creation requires the token addresses, initial amounts and reward-collection marks. A holder-reward token can only have rewards collected if it is marked at creation and its reward token is also included in the recipe. That choice is permanent.

Sources:
- https://montralaunch.com/docs/composites
- https://montralaunch.com/docs/api

## 2. ELIX product thesis

ELIX should be an independently selected, transparent Elysium ecosystem basket with a Telegram intelligence layer. The Composite is the asset; the bot is the monitoring and reporting product. The bot must never imply that it can alter the Composite recipe or automatically rebalance it.

The initial recipe should be deliberately small (target 4–6 assets, never more than the protocol maximum of 16). A smaller basket is easier to explain, fund, verify and monitor.

## 3. Candidate universe and evidence

Use Montra Launch Elysium's public, read-only indexer as the primary source for Montra-launched tokens:
- Token cards: `GET https://montralaunch.com/api/api/tokens?sort=volume&limit=100`
- Full token record: `GET https://montralaunch.com/api/api/tokens/{token}`
- Pool liquidity history: `GET https://montralaunch.com/api/api/tokens/{token}/liquidity`
- Holders: `GET https://montralaunch.com/api/api/tokens/{token}/holders?limit=20`
- Elysium-wide deepest pools: `GET https://montralaunch.com/api/api/directory/deepest?limit=50`

The API documents volume, dollar volume, holders, swaps, launch time, last trade time, price source and token metadata. The liquidity route reports hourly volume/liquidity and positions outside the seed. Capture the retrieval timestamp and source response for every screening run. Do not use third-party token rankings as the source of truth.

The API's volume figures are pool-side quote volume and exclude the hook fee. They are not the same as the total amount a trader paid. Do not label them as trader spend.

## 4. Proposed screening rules (initial research thresholds)

These are proposed ELIX eligibility rules, not Montra rules:
- Elysium token with a verified contract address and readable ERC-20 metadata.
- At least 30 days since launch, to avoid selecting only fresh launch volatility.
- At least $25,000 of currently verifiable pool liquidity, with the liquidity source and timestamp recorded.
- At least $10,000 of 24-hour dollar volume on a current, priceable quote route.
- At least 100 holders and evidence of recurring trades rather than one isolated print.
- Exclude unofficial tokens impersonating MONTRA, obvious duplicate/meme ticker impersonations, tokens with stale/unpriced quotes, and assets whose transfer behaviour is not compatible with exact-amount ERC-20 transfers.
- Review holder concentration, creator concentration, pool depth, quote-asset route, issuer controls and freeze/pause/upgrade risk before approval.

Thresholds should be reviewed against the live distribution before final selection. If fewer than four assets pass, do not lower standards just to fill the basket; publish a smaller basket or wait.

## 5. Proposed scoring model

For assets that pass every hard gate, rank by a transparent 100-point score:
- 35 points: current pool liquidity (log-scaled; measured in USD, source timestamp required).
- 30 points: 30-day activity consistency, using daily volume/trade data rather than a single 24-hour snapshot.
- 20 points: holder breadth and concentration (reward breadth; penalize extreme top-holder concentration).
- 10 points: market maturity (age and continuity of trading).
- 5 points: ecosystem relevance, supported by verifiable project/product evidence.

The score is a screening aid, not a prediction or investment recommendation. Publish the raw metrics beside the score. Do not use 24-hour price change as a positive score input; that would encourage momentum chasing.

## 6. Initial weighting proposal

If the final basket has five or fewer eligible assets, start with equal initial dollar contributions (equal starting NAV weights). If more than five pass, use capped score-based weights:
- minimum 10% per constituent;
- maximum 30% per constituent;
- normalize all weights to exactly 100%.

These are initial contribution targets only. The Composite contract fixes token amounts, so realized weights drift as prices move. ELIX must display both original starting weights and current NAV weights, and must never call the original weights current weights after price drift.

## 7. Pre-deployment verification checklist

Before creating the Composite:
1. Re-run the screen and save timestamped API evidence for all finalists.
2. Confirm token address, decimals, exact-transfer behaviour, current quote route and price freshness.
3. Read holder distribution and issuer controls for each asset.
4. Verify each token's current reward mechanism; decide reward collection marks only after confirming the reward token is in the basket.
5. Calculate exact first-share token amounts and verify the site preview is at least $1 (default target $100).
6. Confirm the creator wallet has every required underlying amount plus gas. No wallet should be funded or transaction signed by the bot.
7. Sort addresses ascending and independently verify the recipe and amounts before the creator signs.
8. After creation, verify the factory's CompositeCreated event, contract address, `assets`, balances, share supply and redemption preview on-chain.
9. Only then change the bot from “proposed/not published” to “live” and publish the verified address.

## 8. Bot and dashboard responsibilities

After the Composite exists, ELIX can report:
- underlying holdings and current NAV weights;
- 24-hour and 7-day changes, with source and timestamp;
- liquidity/volume changes for each constituent;
- verified Composite mint, redeem and harvest activity where the deployed factory/ABI and event source are confirmed;
- fixed-recipe warning and drift from initial weights.

Do not claim automatic rebalancing, guaranteed liquidity, guaranteed zap routes, risk-free arbitrage or verified performance without the corresponding on-chain/API evidence. The Composite contract has no owner, admin, pause or upgrade; an erroneous recipe cannot be patched.

## 9. Current state

- ELIX bot foundation and aggregate usage tracking: in PR #5.
- Montra Composite Radar dashboard: separate PR #4.
- Actual ELIX Composite: not created.
- Final constituents and weights: not selected; live data evidence must be collected first.
- Capital required: no creation fee, but the initial share requires the underlying tokens. The documented default is approximately $100 of initial basket value plus gas; actual token amounts depend on prices and the site preview.
