#!/usr/bin/env node
/**
 * Collect a timestamped, read-only ELIX candidate snapshot from Montra's
 * documented public API. This intentionally does not choose or publish a
 * basket: liquidity response schemas are preserved verbatim for review.
 *
 * Run: node scripts/screen-elix-candidates.mjs
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const BASE = "https://montralaunch.com/api/api";
const LIMIT = 100;
const ENRICH_LIMIT = 30;
const CONCURRENCY = 3;

async function getJson(path, attempt = 0) {
  const response = await fetch(BASE + path, {
    headers: { accept: "application/json", "user-agent": "ELIX-candidate-screen/1.0" },
    signal: AbortSignal.timeout(15000),
  });
  if ((response.status === 429 || response.status === 503) && attempt < 4) {
    const retryAfter = Number(response.headers.get("retry-after")) || (2 ** attempt);
    await new Promise((resolve) => setTimeout(resolve, Math.min(30000, retryAfter * 1000)));
    return getJson(path, attempt + 1);
  }
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

function number(value) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

async function mapLimit(items, limit, fn) {
  const output = new Array(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      try { output[index] = await fn(items[index]); }
      catch (error) { output[index] = { error: String(error) }; }
      await new Promise((resolve) => setTimeout(resolve, 180));
    }
  }));
  return output;
}

const collectedAt = new Date().toISOString();
const cards = [];
for (let page = 1; page <= 3; page += 1) {
  const data = await getJson(`/tokens?sort=volume&page=${page}&limit=${LIMIT}`);
  const pageTokens = Array.isArray(data.tokens) ? data.tokens : [];
  cards.push(...pageTokens);
  if (!pageTokens.length || (data.pages && page >= Number(data.pages))) break;
}

const unique = [...new Map(cards.map((token) => [String(token.address).toLowerCase(), token])).values()];
const candidates = unique
  .filter((token) => token.address && token.montra !== "unofficial")
  .sort((a, b) => (number(b.volume24hUsd) ?? -1) - (number(a.volume24hUsd) ?? -1))
  .slice(0, ENRICH_LIMIT);

const liquidity = await mapLimit(candidates, CONCURRENCY, (token) =>
  getJson(`/tokens/${encodeURIComponent(token.address)}/liquidity`)
);

const rows = candidates.map((token, index) => ({
  address: token.address,
  name: token.name,
  symbol: token.symbol,
  montra: token.montra ?? null,
  quote: token.quote ?? null,
  priceUsd: number(token.priceUsd),
  marketCapUsd: number(token.marketCapUsd),
  volume24hUsd: number(token.volume24hUsd),
  volume1hUsd: number(token.volume1hUsd),
  holders: number(token.holders),
  swaps: number(token.swaps),
  launchedAt: token.launchedAt ?? null,
  lastTradeAt: token.lastTradeAt ?? null,
  change24hPct: number(token.change24hPct),
  graduation: token.graduation ?? null,
  liquidityEvidence: liquidity[index],
}));

const result = {
  schemaVersion: 1,
  collectedAt,
  source: "https://montralaunch.com/docs/api",
  network: "Elysium (chainId 99901)",
  method: {
    tokenRoute: "/api/tokens?sort=volume&page=N&limit=100",
    liquidityRoute: "/api/tokens/{token}/liquidity",
    pagesRead: 3,
    liquidityEnriched: rows.length,
    note: "Raw liquidity payloads are preserved. Review their timestamps, quote units and pool scope before scoring. This snapshot is research evidence, not an investment recommendation or a final ELIX basket.",
  },
  tokenCount: unique.length,
  candidates: rows,
};

const day = collectedAt.slice(0, 10);
const output = resolve(process.cwd(), `data/elix-candidates-${day}.json`);
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(result, null, 2) + "\n");
console.log(`Saved ${rows.length} candidate records to ${output}`);
console.log("Top candidates by 24h USD volume (liquidity still requires human review):");
for (const row of rows.slice(0, 15)) {
  console.log([
    row.symbol || "—",
    row.address,
    `vol24h=$${row.volume24hUsd ?? "n/a"}`,
    `holders=${row.holders ?? "n/a"}`,
    `swaps=${row.swaps ?? "n/a"}`,
  ].join(" | "));
}
