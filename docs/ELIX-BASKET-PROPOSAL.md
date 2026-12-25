# ELIX Core 4 — Basket Proposal

**Status: proposed only. No on-chain Composite has been created.**

## Evidence snapshot

- Collected: 2026-12-25 21:57:22 UTC.
- Network: Elysium, chain ID 99901.
- Source: Montra public API through the Montra Radar read-only proxy.
- Discovery: 300 Montra Launch token cards and 50 deepest-liquidity Elysium directory cards; 319 unique assets.
- Enriched shortlist: 20 assets; 13 Montra Launch assets had complete detail, liquidity and holder evidence.
- Four assets passed every ELIX research gate.

Directory depth is denominated in HYPE and converted to USD using the same-snapshot HYPE quote of **$69.8785**. This is an indexed depth measure, not a guarantee of executable liquidation value.

## Research gates

| Gate | Threshold |
|---|---:|
| Token age | At least 21 days |
| Directory HYPE depth | At least $15,000 USD equivalent |
| 24-hour USD volume | At least $10,000 |
| Holders | At least 100 |
| Top-10 holder concentration | No more than 35% |
| Distinct traders in the preceding hour | At least 2 |
| Pool state | Graduated |
| Liquidity | LP active and at least one active liquidity position |

These are ELIX research rules, not Montra rules or guarantees of safety.

## Proposed constituents

All four passed the gates in the snapshot. Initial contribution weights are equal at 25%.

| Asset | Address | HYPE depth | Depth USD | 24h volume | Holders | Top 10 | Traders 1h | Age | Relative score |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| UNSEEN | `0x6d1523348ad84210ee51d08676618ff5dd2b2819` | 885.16 | $61,853.86 | $100,946.90 | 3,928 | 22.06% | 6 | 28.2d | 88.5 |
| LiquidV | `0xd12609ddb1cd18280c7c14fb2cb5091cfea37f2d` | 713.98 | $49,892.11 | $36,318.84 | 4,568 | 33.89% | 2 | 45.8d | 68.7 |
| YTR (Yutori) | `0x5ebd8efb0ff0387702365ec0baccda20621f54eb` | 308.69 | $21,570.74 | $34,100.71 | 2,809 | 25.12% | 19 | 27.9d | 58.5 |
| CORPUS | `0xa0d3c65d7de62931c1a0cf62fb9bbdac7af29215` | 251.45 | $17,571.02 | $14,831.16 | 1,717 | 24.94% | 8 | 25.3d | 44.3 |

The score is relative to the 13 fully enriched launch-token candidates: 40% directory HYPE depth, 30% activity (60% 24-hour volume and 40% one-hour traders), and 30% holder quality (50% holder count and 50% inverse top-10 concentration). It is a shortlist ranking, not a safety score.

### Watchlist, not selected

- **LEASH:** missed the recent-activity gate with one trader in the preceding hour.
- **MONTRA:** strong scale and activity, but top-10 concentration was approximately 59.7%, above the 35% gate.
- **EQTR:** too new and did not pass the holder-concentration/recent-activity gates.

Directory-only assets such as kHYPE, USDC and KNTQ showed substantial HYPE depth, but the current collector did not have comparable 24-hour volume and holder evidence for them. They remain unscored rather than being promoted on depth alone.

## Indicative first-share recipe

The Montra documentation's default first share is approximately **$100**. At the snapshot prices, an equal 25% split would allocate about **$25 per asset**:

| Asset | Indicative tokens for $25 | Indicative 18-decimal base units |
|---|---:|---:|
| UNSEEN | 17,819.985320369871664714 | `17819985320369871664714` |
| LiquidV | 26,448.127849269835111746 | `26448127849269835111746` |
| YTR | 122,779.976212743245170868 | `122779976212743245170868` |
| CORPUS | 175,416.284860550213116476 | `175416284860550213116476` |

**Do not use these as final transaction amounts.** They are snapshot calculations. Re-read prices, token decimals and balances immediately before creation and recalculate the recipe. Each amount is above the documented one-million-base-unit minimum, but that does not establish transfer compatibility.

## Composite mechanics and remaining checks

- A Composite holds fixed quantities of its underlying tokens. The 25% split describes the initial contribution only; market prices make actual weights drift.
- There is no automatic rebalancing.
- Montra's documentation describes no creation fee, but 0.1% of the first share is sent to the dead address. The creator still needs the underlying assets and HYPE for gas.
- The API metadata showed `montra: true` and `altered: false` for these four tokens. Those fields are not proof that each token performs exact, fee-free ERC-20 transfers.
- Before signing, verify each token's transfer behavior and check for transfer taxes, rebasing, blacklist/freeze controls, pausing or upgradeability.
- No Composite contract address, share supply, live NAV or historical Composite performance exists yet. Creation requires the user's wallet signature.

## Automation

- The Telegram bot's `/index` and `/basket` commands display this as a configured preview, explicitly not as a deployed Composite.
- `/methodology`, `/performance` and `/stats` report the current state without inventing on-chain results.
- The GitHub Actions screening workflow refreshes candidate evidence daily and uploads a timestamped artifact.
