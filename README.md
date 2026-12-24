# Montra Liquidity Radar

Private Telegram DM alerts for tokens launched directly through Montra on Elysium (Chain ID 99901).

## Composite Radar (competition build)

A read-only Composite Radar page is available at `/composites.html`. It consumes Montra's documented public composites list API through `/api/composites` and provides:
- Composite list, search by name/symbol/address/underlying asset, and sorting/filtering.
- Underlying basket holdings and published weights.
- Per-share value, 24-hour value change, total value held, pool price and premium/discount.
- A one-minute refresh cadence and direct link to the Montra composites app.

The page does not execute trades. Pool premium/discount is a monitoring signal, not risk-free arbitrage. It does not yet index on-chain Minted/Redeemed events or generate push alerts; those require verified deployed factory addresses/event ABIs and the composite activity API contract before being added.

Official composite mechanics and data reference: https://montralaunch.com/docs/composites
Official app: https://composites.montramarkets.xyz/

## Architecture
- api/telegram.ts receives Telegram webhooks and handles private commands.
- api/monitor.ts performs one bounded blockchain scan per authenticated HTTP request (manual/testing endpoint).
- api/composites.ts proxies the documented public composites list endpoint.
- src/worker.ts is the continuous blockchain monitor.
- Vercel Daemon runs src/worker.ts continuously and Vercel Functions handle Telegram webhooks.
- PostgreSQL/Neon stores subscribers, launches, processed events, and the scan cursor.

## Vercel hosting
This repository is configured for Vercel Daemons (public beta), not Vercel Sandbox. Daemons run only from production deployments during the beta. Hobby limits apply; this is a useful free test/development path, not guaranteed uninterrupted hosting.

## Detection
- New Montra launches, confirmed by Factory TokenLaunched.
- Initial liquidity only after a matching Launch Hook PoolSeeded event in the same transaction receipt.
- Positive Uniswap v4 ModifyLiquidity deltas for pools discovered from Montra launches.
- External tokens excluded; launch transaction liquidity events suppressed.

## Setup
1. Create a PostgreSQL database and set DATABASE_URL.
2. Set TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, CRON_SECRET, and DATABASE_URL in Vercel Production environment variables.
3. Deploy to Production and register the Telegram webhook.
4. Open the bot and send /start.

Never commit the bot token or database credentials.
