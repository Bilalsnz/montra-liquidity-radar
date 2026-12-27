# ELIX — Elysium Liquidity Index

Independent Elysium ecosystem intelligence: Montra launch/liquidity alerts today, with a proposed fixed-basket Montra Composite as the index layer.

> Status: the monitoring service is implemented in this repository. The actual Montra Composite has **not** been created or verified yet. Do not describe the basket as live until its official Composite ID, constituents, weights, and public page are confirmed.

## Product
- **ELIX Composite:** proposed fixed basket selected using observable liquidity, trading activity, holder activity, and ecosystem relevance. Initial target: transparent weights totaling 100%.
- **ELIX Telegram:** private direct-message alerts for Montra launches and liquidity events on Elysium, plus `/composites` for the fixed-recipe explainer, configured basket preview (if set), and official Composites app link.
- **ELIX Index page:** explains methodology and links to the Telegram bot and Montra Composites.

## Telegram commands
/start subscribe · /stop unsubscribe · /alerts settings · /composites Composite guide and configured basket preview · /index basket status · /methodology selection rules · /performance verified-performance status · /latest recent launches · /summary network activity · /stats aggregate usage · /help commands.

## Usage analytics
The database now keeps a minimal `radar_users` record with chat ID and first/last-seen timestamps. `/stats` reports aggregate unique chats seen, chats active in the last 30 days, currently subscribed chats, and launches tracked. It does not expose user IDs or names. `/stop` removes alert subscriptions but retains the chat ID for aggregate counts; `/forgetme` deletes both the subscription and usage record. Message text is not stored.

Existing subscribers are backfilled into the user table during schema initialization. Counts are only accurate from the point the tracking table is introduced, plus the backfilled current subscribers; users who stopped before this migration cannot be reconstructed if their records were deleted.

## Optional basket configuration
Set `ELIX_BASKET_JSON` to a JSON array with verified token entries, for example:

```json
[
  {"symbol":"TOKEN","name":"Example Token","address":"0x0000000000000000000000000000000000000001","weight":25}
]
```

Weights must be positive and total 100. This is only a display/configuration preview; it does not create a Montra Composite, verify ownership, calculate NAV, or rebalance the basket. Do not add constituents until the actual selection and Composite creation are confirmed.

## Architecture
- `api/telegram.ts` receives Telegram webhooks and handles private commands.
- `api/monitor.ts` performs one bounded blockchain scan per authenticated HTTP request (manual/testing endpoint).
- `api/setup-webhook.ts` securely registers the Telegram webhook.
- `src/worker.ts` is the continuous blockchain monitor.
- PostgreSQL/Neon stores subscribers, aggregate usage timestamps, launches, processed events, and the scan cursor.

## Vercel hosting
This repository is configured for Vercel Daemons (public beta), not Vercel Sandbox. The Hobby plan includes 5 Active CPU-hours and 420 GB-hours of provisioned memory each month, shared across the team. This project requests a 1 GiB worker, so its memory allowance covers about 420 running hours (17.5 days) per month; reaching either quota stops the team's daemons until the next month. It is a useful free test/development path, but it does not guarantee uninterrupted 24/7 monitoring for a full month; a paid plan or another always-on host is needed for that.

## Detection
- New Montra launches, confirmed by Factory TokenLaunched.
- Initial liquidity only after a matching Launch Hook PoolSeeded event in the same transaction receipt.
- Positive Uniswap v4 ModifyLiquidity deltas for pools discovered from Montra launches.
- External tokens excluded; launch transaction liquidity events suppressed.
- ModifyLiquidity reports liquidity-unit deltas, not token amounts or HYPE/USD value. The scanner uses HTTP eth_getLogs polling because Montra RPC does not support WebSocket subscriptions or filters.

## Setup
1. Create a PostgreSQL database and set `DATABASE_URL`.
2. Set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `CRON_SECRET`, and `DATABASE_URL` in Vercel Production environment variables.
3. Deploy to Production. The Vercel Daemon is configured in `vercel.json`.
4. Register the Telegram webhook with an authenticated POST to `https://YOUR-DEPLOYMENT/api/setup-webhook` using `Authorization: Bearer YOUR_CRON_SECRET`.
5. Open the Telegram bot and send `/start`.

Never commit bot tokens or database credentials.

## Environment
Required: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `CRON_SECRET`, `DATABASE_URL`.
Optional: `TELEGRAM_ADMIN_IDS`, `ELIX_BASKET_JSON`, `MONTRA_API_ORIGIN` (defaults to `https://api.montraxyz.com`; used only by the read-only ELIX candidate-screening workflow), `RPC_URLS`, `RPC_URL`, `CHAIN_ID`, `START_BLOCK`, `CONFIRMATIONS`, `BLOCK_RANGE`, `POLL_INTERVAL_MS`, `MONTRA_TOKEN_URL_TEMPLATE`, `ELYSIUM_TX_URL_TEMPLATE`.

## ELIX candidate screening
The read-only candidate-screening script is `scripts/screen-elix-candidates.mjs`. It queries Montra public API routes directly, collects separate market, directory, liquidity, and holder evidence, and writes a timestamped JSON artifact. Its shortlist and percentile scores are research aids only; incomplete evidence is labelled and no basket is automatically selected. Run locally with `node scripts/screen-elix-candidates.mjs`; validate helper behavior with `node --test scripts/screen-elix-candidates.test.mjs`.

## Official technical references
- https://montralaunch.com/docs/events
- https://montralaunch.com/docs/contracts
- https://montralaunch.com/docs/rpc

Factory: `0x38D3ef3A06D18fA3286Fb5dEAfe611be725fcD15`
Launch Hook: `0x6b1216A40B65c83e9c9e18a562C446697B8cf8EC`
Uniswap v4 PoolManager: `0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1`
