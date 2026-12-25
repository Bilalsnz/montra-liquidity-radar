#!/usr/bin/env node
/**
 * Read-only ELIX screening snapshot across Montra Launch and the wider
 * Elysium directory. Shortlists are discovery inputs, not basket decisions.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const API_PROXY_URL = process.env.MONTRA_API_PROXY || "https://montra-radar.vercel.app/api/montra";

export function proxyRequestUrl(path) {
  const [route, queryString = ""] = path.split("?");
  const url = new URL(API_PROXY_URL);
  url.searchParams.set("path", "/api" + route);
  for (const [key, value] of new URLSearchParams(queryString)) url.searchParams.set(key, value);
  return url.toString();
}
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
  const detail = evidence.detail?.data ?? null;
  const detailObject = detail?.token ?? detail?.data?.token ?? detail?.data ?? detail ?? {};
  const isLaunchToken = token.sources?.includes("montra_launch");
  const missing = [];
  if (!evidence.detail || evidence.detail.error) missing.push("detail");
  if (isLaunchToken && (!evidence.liquidity || evidence.liquidity.error)) missing.push("liquidity");
  if (isLaunchToken && (!evidence.holders || evidence.holders.error)) missing.push("holders");
  if (!isLaunchToken) missing.push("liquidity_endpoint_not_available_for_directory_asset", "holders_endpoint_not_available_for_directory_asset");
  return {
    address: token.address,
    name: token.name ?? null,
    symbol: token.symbol ?? null,
    sources: token.sources ?? [],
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
    directoryLiquidityHint: token.directoryCard?.liquidity ?? token.directoryCard?.hypeLiquidity ?? token.directoryCard?.liquidityUsd ?? token.directoryCard?.hypeLiquidityUsd ?? token.liquidity ?? token.hypeLiquidity ?? token.liquidityUsd ?? null,
    poolSummary: detailObject.pool ?? detailObject.pools ?? null,
    statsSummary: detailObject.stats ?? null,
    rawEvidence: {
      detail: evidence.detail?.data ?? null,
      liquidity: evidence.liquidity?.data ?? null,
      holders: evidence.holders?.data ?? null,
    },
    fetchErrors: Object.fromEntries(["detail", "liquidity", "holders"]
      .filter((key) => evidence[key]?.error)
      .map((key) => [key, evidence[key].error])),
    evidenceStatus: missing.length === 0 ? "COMPLETE_FETCH" : "PARTIAL_OR_INCOMPLETE",
    missingEvidence: missing,
    screeningNote: "Discovery shortlist only. No eligibility score, token endorsement or investment recommendation.",
  };
}

async function getJson(path, attempt = 0) {
  const response = await fetch(proxyRequestUrl(path), {
    headers: {
      accept: "application/json",
      "user-agent": "Mozilla/5.0 (compatible; ELIX-research/2.1; +https://github.com/Bilalsnz/montra-liquidity-radar)",
      referer: "https://montralaunch.com/",
    },
    signal: AbortSignal.timeout(20000),
  });
  if ((response.status === 429 || response.status === 503) && attempt < 4) {
    const header = Number(response.headers.get("retry-after"));
    const wait = Number.isFinite(header) && header > 0 ? header : 2 ** attempt;
    await new Promise((resolve) => setTimeout(resolve, Math.min(30000, wait * 1000)));
    return getJson(path, attempt + 1);
  }
  if (!response.ok) {
    const body = (await response.text()).slice(0, 500);
    throw new Error(`${path}: HTTP ${response.status}; response=${body || "(empty)"}`);
  }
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
  const launchCards = [];
  let pagesRead = 0;
  for (let page = 1; page <= PAGES; page += 1) {
    const payload = await getJson(`/tokens?sort=volume&page=${page}&limit=${LIMIT}`);
    const pageTokens = unwrapList(payload);
    pagesRead += 1;
    launchCards.push(...pageTokens);
    const pageCount = toNumber(payload?.pages ?? payload?.data?.pages);
    if (!pageTokens.length || (pageCount && page >= pageCount)) break;
  }
  let directoryCards = [];
  let directoryFetchError = null;
  try {
    const directoryPayload = await getJson("/directory/deepest?limit=50");
    directoryCards = unwrapList(directoryPayload, ["tokens", "items", "results"]);
  } catch (error) {
    directoryFetchError = String(error);
    console.warn("[ELIX] Wider Elysium directory unavailable; continuing with Montra Launch token cards:", directoryFetchError);
  }

  const byAddress = new Map();
  for (const card of launchCards.filter((x) => x?.address)) {
    const key = String(card.address).toLowerCase();
    byAddress.set(key, { ...card, sources: ["montra_launch"] });
  }
  for (const card of directoryCards.filter((x) => x?.address)) {
    const key = String(card.address).toLowerCase();
    const previous = byAddress.get(key);
    byAddress.set(key, previous
      ? { ...card, ...previous, directoryCard: card, sources: ["montra_launch", "elysium_directory"] }
      : { ...card, directoryCard: card, sources: ["elysium_directory"] });
  }

  const launchPrefilter = [...byAddress.values()]
    .filter((x) => x.sources.includes("montra_launch") && x.montra !== "unofficial")
    .sort((a, b) => (toNumber(b.volume24hUsd) ?? -1) - (toNumber(a.volume24hUsd) ?? -1))
    .slice(0, 12);
  // /directory/deepest is already ordered by HYPE liquidity; preserve that order.
  const directoryPrefilter = [...new Map(directoryCards
    .filter((x) => x?.address)
    .map((x) => [String(x.address).toLowerCase(), byAddress.get(String(x.address).toLowerCase())]))
    .values()].filter(Boolean).slice(0, 13);
  const shortlist = [...new Map([...launchPrefilter, ...directoryPrefilter]
    .map((x) => [String(x.address).toLowerCase(), x])).values()].slice(0, ENRICH_LIMIT);

  const enriched = await mapLimit(shortlist, CONCURRENCY, async (token) => {
    const address = encodeURIComponent(token.address);
    const endpoints = token.sources.includes("montra_launch")
      ? [["detail", `/tokens/${address}`], ["liquidity", `/tokens/${address}/liquidity`], ["holders", `/tokens/${address}/holders?limit=20`]]
      : [["detail", `/directory/tokens/${address}`]];
    const pairs = await Promise.all(endpoints.map(async ([key, path]) => {
      try { return [key, { data: await getJson(path) }]; }
      catch (error) { return [key, { error: String(error) }]; }
    }));
    return Object.fromEntries(pairs);
  });

  const candidates = shortlist.map((token, index) => evidenceRow(token, enriched[index]));
  const complete = candidates.filter((row) => row.evidenceStatus === "COMPLETE_FETCH").length;
  const result = {
    schemaVersion: 4,
    collectedAt,
    source: "https://montralaunch.com/docs/api",
    network: "Elysium (chainId 99901)",
    method: {
      launchTokenRoute: "/api/tokens?sort=volume&page=N&limit=100",
      ecosystemDirectoryRoute: "/api/directory/deepest?limit=50",
      launchDetailRoute: "/api/tokens/{token}",
      ecosystemDetailRoute: "/api/directory/tokens/{token}",
      liquidityRoute: "/api/tokens/{token}/liquidity",
      holdersRoute: "/api/tokens/{token}/holders?limit=20",
      launchPagesRead: pagesRead,
      launchCardsSeen: launchCards.length,
      directoryCardsSeen: directoryCards.length,
      directoryFetchError,\n      directoryFetchError,
      uniqueAssetsSeen: byAddress.size,
      shortlistSize: candidates.length,
      completeEvidenceFetches: complete,
      qualificationScore: null,
      note: "The shortlist combines Montra Launch volume leaders with the wider Elysium directory's deepest-liquidity assets. Directory assets do not expose the same liquidity/holder routes as Montra Launch tokens, so those limitations are explicit. No qualification score or final basket is produced.",
    },
    candidates,
  };

  const output = resolve(process.cwd(), `data/elix-candidates-${collectedAt.slice(0, 10)}.json`);
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(result, null, 2) + "\n");
  console.log(`Saved ${candidates.length} candidate records (${complete} complete fetches) to ${output}`);
  for (const row of candidates) {
    console.log([row.symbol ?? "—", row.address, `vol24h=$${row.volume24hUsd ?? "n/a"}`,
      `holders=${row.holders ?? "n/a"}`, row.evidenceStatus,
      row.missingEvidence.length ? `missing=${row.missingEvidence.join(",")}` : "all-endpoints-fetched"].join(" | "));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(async (error) => {
    const collectedAt = new Date().toISOString();
    const output = resolve(process.cwd(), `data/elix-screen-error-${collectedAt.slice(0, 19).replaceAll(":", "-")}.json`);
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, JSON.stringify({
      schemaVersion: 1, collectedAt, status: "API_COLLECTION_FAILED",
      apiProxy: API_PROXY_URL, error: String(error),
      note: "No candidate snapshot was produced. Do not treat this diagnostic as market evidence.",
    }, null, 2) + "\n");
    console.error("[ELIX screening failed]", error);
    process.exitCode = 1;
  });
}
