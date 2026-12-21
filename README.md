# Montra Liquidity Radar

Private Telegram DM alerts for tokens launched directly through Montra on Elysium (Chain ID 99901).

## Architecture
- api/telegram.ts receives Telegram webhooks and handles private commands.
- api/monitor.ts performs one bounded blockchain scan per authenticated HTTP request.
- api/setup-webhook.ts securely registers the Telegram webhook.
- src/worker.ts is the continuous worker for a host that supports long-running processes.
- PostgreSQL/Neon stores subscribers, launches, processed events, and the scan cursor. SQLite is no longer used.

## Hosting limitation
Vercel Functions can host the webhook and scan endpoint, but they do not stay alive as a 24/7 worker. Vercel Sandbox supports sessions up to 45 minutes on Hobby and has a limited free monthly allowance. It is suitable for testing or short sessions, not dependable free always-on monitoring. The worker remains portable to an always-on host.

## Detection
- New Montra launches, confirmed by Factory TokenLaunched.
- Initial liquidity only after a matching Launch Hook PoolSeeded event in the same transaction receipt.
- Positive Uniswap v4 ModifyLiquidity deltas for pools discovered from Montra launches.
- External tokens excluded; launch transaction liquidity events suppressed.

ModifyLiquidity reports liquidity-unit deltas, not token amounts or HYPE/USD value. The event sender is the position caller and may be a position manager. The scanner uses HTTP eth_getLogs polling because Montra RPC does not support WebSocket subscriptions or filters.

## Setup
1. Create a PostgreSQL database (Neon is a suitable option) and copy its connection string into DATABASE_URL.
2. Import this repository as a Vercel project. Set TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, CRON_SECRET, and DATABASE_URL in Production environment variables.
3. Deploy the project.
4. Register the webhook with an authenticated POST to https://YOUR-DEPLOYMENT/api/setup-webhook using Authorization: Bearer YOUR_CRON_SECRET.
5. Open the bot in Telegram and send /start.
6. POST to /api/monitor with the same Authorization header for a one-off scan.
7. For continuous monitoring on a long-running host, run npm run worker.

Never commit the bot token or database credentials.

## Environment
TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, CRON_SECRET, and DATABASE_URL are required. RPC_URL defaults to Montra Elysium RPC. START_BLOCK optionally enables historical backfill; empty means live-only. CONFIRMATIONS defaults to 2, BLOCK_RANGE to 500, and POLL_INTERVAL_MS to 4000 for the worker. TELEGRAM_ADMIN_IDS is an optional comma-separated list. Optional URL templates use {address} and {hash}.

## Commands
/start subscribe · /stop unsubscribe · /latest recent launches · /stats counts · /help commands.

## Known hardening work
Add reorg rollback/replay, a durable notification outbox, retry/backoff, and live integration tests before production use.

## Official technical references
https://montralaunch.com/docs/events
https://montralaunch.com/docs/contracts
https://montralaunch.com/docs/rpc

Factory: 0x38D3ef3A06D18fA3286Fb5dEAfe611be725fcD15
Launch Hook: 0x6b1216A40B65c83e9c9e18a562C446697B8cf8EC
Uniswap v4 PoolManager: 0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1