#!/usr/bin/env node
/**
 * Read-only ELIX screening snapshot. The volume-ranked list is only a prefilter;
 * this script does not claim that a candidate qualifies or create a basket.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const API_BASE = process.env.MONTRA_API_BASE || "https://montralaunch.com/api/api";
const LIMIT = 100;
const PAGES = 3;
const ENRICH_LIMIT = 25;
const CONCURRENCY = 2;

export function toNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function unwrapList(payload, keys = ["tokens", "items", "results"]) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return [];
  for (const key of keys) if (Array.isArray(payload[key])) return payload[key];
  if (payload.data && payload.data !== payload) return unwrapList(payload.data, keys);
  return [];
}

export function evidenceRow(token, evidence = {}) {
  const missing = ["detail", "liquidity", "holders"].filter((key) => evidence[key]?.error || evidence[key] == null);
  const detail = evidence.detail?.data ?? evidence.detail ?? null;
  const detailObject = detail?.token ?? detail?.data?.token ?? detail?.data ?? detail ?? {};
  return {
    address: token.address,
    name: token.name ?? null,
    symbol: token.symbol ?? null,
    montra: token.montra ?? null,
    quote: token.quote ?? null,
    priceUsd: toNumber(token.priceUsd),
    marketCapUsd: toNumber(token.marketCapUsd),
    volume24hUsd: toNumber(token.volume24hUsd),
    volume1hUsd: toNumber(token.volume1hUsd),
    holders: toNumber(token.holders),
    swaps: toNumber(token.swaps),
    launchedAt: token.launchedAt ?? null,
    lastTradeAt: token.lastTradeAt ?? null,
    change24hPct: toNumber(token.change24hPct),
    poolSummary: detailObject.pool ?? null,
    statsSummary: detailObject.stats ?? null,
    // Preserve complete endpoint responses. Do not guess field meanings or units.
    rawEvidence: {
      detail: evidence.detail?.data ?? null,
      liquidity: evidence.liquidity?.data ?? null,
      holders: evidence.holders?.data ?? null,
    },
    fetchErrors: Object.fromEntries(["detail", "liquidity", "holders"]
      .filter((key) => evidence[key]?.error)
      .map((key) => [key, evidence[key].error])),
    evidenceStatus: missing.length === 0 ? "COMPLETE_FETCH" : "INCOMPLETE",
    missingEvidence: missing,
    screeningNote: "Prefiltered by 24h USD volume only. Not a qualification score or investment recommendation.",
  };
}

async function getJson(path, attempt = 0) {
  const response = await fetch(API_BASE + path, {
    headers: { accept: "application/json", "user-agent": "ELIX-candidate-screen/2.0" },
    signal: AbortSignal.timeout(20000),
  });
  if ((response.status === 429 || response.status === 503) && attempt < 4) {
    const header = Number(response.headers.get("retry-after"));
    const wait = Number.isFinite(header) && header > 0 ? header : 2 ** attempt;
    await new Promise((resolve) => setTimeout(resolve, Math.min(30000, wait * 1000)));
    return getJson(path, attempt + 1);
  }
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

async function mapLimit(items, limit, fn) {
  const output = new Array(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      try { output[index] = await fn(items[index]); }
      catch (error) { output[index] = { error: String(error) }; }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }));
  return output;
}

async function main() {
  const collectedAt = new Date().toISOString();
  const cards = [];
  let pagesRead = 0;
  for (let page = 1; page <= PAGES; page += 1) {
    const payload = await getJson(`/tokens?sort=volume&page=${page}&limit=${LIMIT}`);
    const pageTokens = unwrapList(payload);
    pagesRead += 1;
    cards.push(...pageTokens);
    const pageCount = toNumber(payload?.pages ?? payload?.data?.pages);
    if (!pageTokens.length || (pageCount && page >= pageCount)) break;
  }

  const unique = [...new Map(cards
    .filter((token) => token?.address)
    .map((token) => [String(token.address).toLowerCase(), token])).values()];
  const prefilter = unique
    .filter((token) => token.montra !== "unofficial")
    .sort((a, b) => (toNumber(b.volume24hUsd) ?? -1) - (toNumber(a.volume24hUsd) ?? -1))
    .slice(0, ENRICH_LIMIT);

  const enriched = await mapLimit(prefilter, CONCURRENCY, async (token) => {
    const address = encodeURIComponent(token.address);
    const endpoints = [
      ["detail", `/tokens/${address}`],
      ["liquidity", `/tokens/${address}/liquidity`],
      ["holders", `/tokens/${address}/holders?limit=20`],
    ];
    // Independent requests: one endpoint failure must not discard the other evidence.
    const pairs = await Promise.all(endpoints.map(async ([key, path]) => {
      try { return [key, { data: await getJson(path) }]; }
      catch (error) { return [key, { error: String(error) }]; }
    }));
    return Object.fromEntries(pairs);
  });

  const candidates = prefilter.map((token, index) => evidenceRow(token, enriched[index]));
  const complete = candidates.filter((row) => row.evidenceStatus === "COMPLETE_FETCH").length;
  const result = {
    schemaVersion: 3,
    collectedAt,
    source: "https://montralaunch.com/docs/api",
    network: "Elysium (chainId 99901)",
    method: {
      tokenRoute: "/api/tokens?sort=volume&page=N&limit=100",
      detailRoute: "/api/tokens/{token}",
      liquidityRoute: "/api/tokens/{token}/liquidity",
      holdersRoute: "/api/tokens/{token}/holders?limit=20",
      pagesRead,
      uniqueTokensSeen: unique.length,
      prefilterLimit: ENRICH_LIMIT,
      candidatesEnriched: candidates.length,
      completeEvidenceFetches: complete,
      qualificationScore: null,
      note: "The shortlist is selected by 24h USD volume solely to bound API calls. Liquidity and holder responses are preserved verbatim because their exact live response schema and units must be inspected before any scoring. No basket selection is made.",
    },
    candidates,
  };

  const output = resolve(process.cwd(), `data/elix-candidates-${collectedAt.slice(0, 10)}.json`);
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(result, null, 2) + "\\n");
  console.log(`Saved ${candidates.length} candidate records (${complete} complete endpoint fetches) to ${output}`);
  for (const row of candidates) {
    console.log([
      row.symbol ?? "—", row.address,
      `vol24h=$${row.volume24hUsd ?? "n/a"}`,
      `holders=${row.holders ?? "n/a"}`,
      `swaps=${row.swaps ?? "n/a"}`,
      row.evidenceStatus,
      row.missingEvidence.length ? `missing=${row.missingEvidence.join(",")}` : "all-endpoints-fetched",
    ].join(" | "));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => { console.error("[ELIX screening failed]", error); process.exitCode = 1; });
}
