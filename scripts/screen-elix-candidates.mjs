#!/usr/bin/env node
/**
 * Collect a timestamped, read-only ELIX candidate snapshot from Montra's
 * documented public API. This intentionally does not choose or publish a
 * basket: raw detail, liquidity and holder responses are preserved for review.
 *
 * Run: node scripts/screen-elix-candidates.mjs
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const BASE = "https://montralaunch.com/api/api";
const LIMIT = 100;
const ENRICH_LIMIT = 15;
const CONCURRENCY = 2;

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
      await new Promise((resolve) => setTimeout(resolve, 300));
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

const enriched = await mapLimit(candidates, CONCURRENCY, async (token) => {
  const address = encodeURIComponent(token.address);
  const [detail, liquidity, holders] = await Promise.all([
    getJson(`/tokens/${address}`),
    getJson(`/tokens/${address}/liquidity`),
    getJson(`/tokens/${address}/holders?limit=20`),
  ]);
  return { detail, liquidity, holders };
});

const rows = candidates.map((token, index) => {
  const evidence = enriched[index] || {};
  const detail = evidence.detail || {};
  const card = detail.token || detail;
  return {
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
    pool: card.pool ?? null,
    stats: card.stats ?? null,
    holderDistribution: evidence.holders,
    liquidityEvidence: evidence.liquidity,
    fetchErrors: Object.fromEntries(["detail", "liquidity", "holders"]
      .filter((key) => evidence[key]?.error)
      .map((key) => [key, evidence[key].error])),
  };
});

const result = {
  schemaVersion: 2,
  collectedAt,
  source: "https://montralaunch.com/docs/api",
  network: "Elysium (chainId 99901)",
  method: {
    tokenRoute: "/api/tokens?sort=volume&page=N&limit=100",
    detailRoute: "/api/tokens/{token}",
    liquidityRoute: "/api/tokens/{token}/liquidity",
    holdersRoute: "/api/tokens/{token}/holders?limit=20",
    pagesRead: 3,
    enrichedCandidates: rows.length,
    note: "Raw liquidity and holder responses are preserved. Inspect their field names, timestamps, quote units and pool scope before scoring. This is a research snapshot, not an investment recommendation or a final ELIX basket.",
  },
  tokenCount: unique.length,
  candidates: rows,
};

const day = collectedAt.slice(0, 10);
const output = resolve(process.cwd(), `data/elix-candidates-${day}.json`);
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(result, null, 2) + "\n");
console.log(`Saved ${rows.length} enriched candidate records to ${output}`);
console.log("Top candidates by 24h USD volume; inspect the saved liquidity and holder evidence before selection:");
for (const row of rows) {
  console.log([
    row.symbol || "—",
    row.address,
    `vol24h=$${row.volume24hUsd ?? "n/a"}`,
    `holders=${row.holders ?? "n/a"}`,
    `swaps=${row.swaps ?? "n/a"}`,
    Object.keys(row.fetchErrors).length ? `FETCH_ERRORS=${JSON.stringify(row.fetchErrors)}` : "evidence=collected",
  ].join(" | "));
}
