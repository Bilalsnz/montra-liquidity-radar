# Montra Liquidity Radar

Telegram alerts for tokens launched directly through Montra on Elysium (Chain ID 99901).

## v1 scope
- New Montra launches, confirmed by Factory TokenLaunched.
- Initial liquidity only after a matching Launch Hook PoolSeeded event is found in the same transaction receipt.
- Positive Uniswap v4 ModifyLiquidity deltas for pools discovered from those Montra launches.
- One public Telegram channel plus private opt-in subscribers.
- External tokens are deliberately excluded.

## Important accuracy notes
ModifyLiquidity reports a liquidity-unit delta, not the token amounts or HYPE/USD value. Alerts label it as raw units. The event sender is the position caller and may be a position manager, not the beneficial liquidity provider. Initial seed liquidity is also shown as raw units. The initial launch transaction's ModifyLiquidity is suppressed to avoid duplicate alerts.

The scanner uses HTTP eth_getLogs polling because Montra's RPC gateway documentation says WebSocket subscriptions and filters are not supported. It waits for configurable confirmations and stores its cursor and processed log keys in SQLite.

## Setup
Requires Node.js 20+ and a Telegram bot token from @BotFather.

1. Clone this repository and run npm install.
2. Copy .env.example to .env and set TELEGRAM_BOT_TOKEN.
3. Add the bot as an administrator to your public channel and set TELEGRAM_CHANNEL_ID (optional).
4. Open the bot and send /start for private alerts.
5. Run npm run typecheck, npm run build, then npm start.

For development use npm run dev.

## Configuration
- TELEGRAM_BOT_TOKEN: required.
- TELEGRAM_CHANNEL_ID: optional channel username or chat ID.
- TELEGRAM_ADMIN_IDS: comma-separated Telegram IDs allowed to run /broadcast_test.
- RPC_URL: defaults to https://montralaunch.com/api/rpc.
- START_BLOCK: optional factory proxy deployment block for historical backfill. If empty, monitoring starts at the current chain head and avoids a historical alert flood.
- CONFIRMATIONS: default 2.
- POLL_INTERVAL_MS: default 4000.
- BLOCK_RANGE: default 500 (Montra RPC allows up to 10,000 blocks per query).
- DATABASE_PATH: defaults to ./data/montra-radar.sqlite.
- MONTRA_TOKEN_URL_TEMPLATE: optional URL containing {address}.
- ELYSIUM_TX_URL_TEMPLATE: optional explorer URL containing {hash}.

## Commands
/start subscribe · /stop unsubscribe · /latest recent launches · /stats counts · /help command guide.

## Known hardening work before production
- Add explicit block-hash ancestry/reorg rollback and replay. This first cut uses confirmation depth and persistent cursors.
- Add retry/backoff for RPC rate limits and Telegram delivery queues.
- Confirm exact liquidity event decoding against live launch/add-liquidity receipts and add integration tests.
- Consider provider-side log pagination if a range returns more than the RPC response cap.

## Official technical references
- Events: https://montralaunch.com/docs/events
- Contracts: https://montralaunch.com/docs/contracts
- RPC gateway: https://montralaunch.com/docs/rpc
- Build and ABIs: https://montralaunch.com/docs/build

Factory: 0x38D3ef3A06D18fA3286Fb5dEAfe611be725fcD15
Launch Hook: 0x6b1216A40B65c83e9c9e18a562C446697B8cf8EC
Uniswap v4 PoolManager: 0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1
