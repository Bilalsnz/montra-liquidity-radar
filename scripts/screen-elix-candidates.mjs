#!/usr/bin/env node
/**
 * Read-only ELIX screening snapshot across Montra Launch and the wider
 * Elysium directory. Shortlists are discovery inputs, not basket decisions.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const API_PROXY_URL = process.env.MONTRA_API_ORIGIN || "https://api.montraxyz.com";

export function proxyRequestUrl(path) {
  const [route, queryString = ""] = path.split("?");
  const url = new URL(API_PROXY_URL);
  if (url.protocol !== "https:") throw new Error("MONTRA_API_ORIGIN must use HTTPS");
  url.pathname = route.startsWith("/api/") ? route : `/api${route}`;
  for (const [key, value] of new URLSearchParams(queryString)) url.searchParams.set(key, value);
  return url.toString();
}

const LIMIT = 100;
const PAGES = 3;
const LAUNCH_PREFILTER = 12;
const DIRECTORY_PREFILTER = 13;
const ENRICH_LIMIT = 25;
const CONCURRENCY = 2;

export function toNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function weiToUnits(value, decimals = 18) {
  try {
    if (value === null || value === undefined) return null;
    const raw = BigInt(value);
    const scale = 10n ** BigInt(decimals);
    const whole = raw / scale;
    const fraction = raw % scale;
    return Number(whole) + Number(fraction) / Number(scale);
  } catch {
    return null;
  }
}

export function unwrapList(payload, keys = ["tokens", "items", "results"]) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return [];
  for (const key of keys) if (Array.isArray(payload[key])) return payload[key];
  if (payload.data && payload.data !== payload) return unwrapList(payload.data, keys);
  return [];
}

export function evidenceRow(token, evidence = {}) {
  const isLaunchToken = token.sources?.includes("montra_launch");
  const detailEnvelope = evidence.detail?.data ?? null;
  const detail = detailEnvelope?.data ?? detailEnvelope ?? {};
  const directoryEnvelope = evidence.directory?.data ?? null;
  const directory = directoryEnvelope?.data ?? directoryEnvelope ?? {};
  const directoryToken = directory.token ?? {};
  const directoryPools = Array.isArray(directory.pools) ? directory.pools : [];
  const holderData = evidence.holders?.data?.data ?? evidence.holders?.data ?? {};
  const liquidityData = evidence.liquidity?.data?.data ?? evidence.liquidity?.data ?? {};
  const holderMissing = !evidence.holders || evidence.holders.error;
  const missing = [];
  if (!evidence.detail || evidence.detail.error) missing.push("market_detail");
  if (!evidence.directory || evidence.directory.error) missing.push("directory_depth");
  if (!evidence.liquidity || evidence.liquidity.error) missing.push("liquidity_history");
  if (holderMissing) missing.push("holder_distribution");
  return {
    address: token.address,
    name: token.name ?? directoryToken.name ?? null,
    symbol: token.symbol ?? directoryToken.symbol ?? null,
    sources: token.sources ?? [],
    montra: token.montra ?? detail.montra ?? directoryToken.montra ?? null,
    quoteSymbol: detail.quote?.symbol ?? null,
    quoteUsd: toNumber(detail.quote?.usd),
    priceUsd: toNumber(token.priceUsd ?? detail.priceUsd),
    marketCapUsd: toNumber(token.marketCapUsd ?? detail.marketCapUsd),
    volume24hUsd: toNumber(token.volume24hUsd ?? detail.volume24hUsd),
    volume1hUsd: toNumber(token.volume1hUsd ?? detail.volume1hUsd),
    traders1h: toNumber(detail.traders1h),
    holders: toNumber(holderData.count ?? token.holders ?? detail.holders),
    swaps: toNumber(token.swaps ?? detail.swaps),
    top10Pct: toNumber(holderData.top10Pct),
    creatorPct: toNumber(holderData.creatorPct),
    inPoolPct: toNumber(holderData.inPoolPct),
    launchedAt: token.launchedAt ?? detail.launchedAt ?? null,
    lastTradeAt: token.lastTradeAt ?? detail.lastTradeAt ?? null,
    change24hPct: toNumber(token.change24hPct ?? detail.change24hPct),
    directoryDepthHype: weiToUnits(directoryToken.depthWei, 18),
    directoryPoolCount: directoryPools.length,
    directorySwaps: directoryPools.reduce((sum, pool) => sum + (toNumber(pool.swaps) ?? 0), 0),
    directoryLastTradeAt: directoryPools.reduce((latest, pool) => Math.max(latest, toNumber(pool.lastSwapAt) ?? 0), 0) || null,
    graduationStage: detail.graduation?.stage ?? null,
    lpActive: detail.lpLine?.active ?? null,
    outsideShareBps: toNumber(detail.liquidity?.outsideShareBps),
    outsidePositions: toNumber(detail.liquidity?.outsidePositions),
    lpActiveAt: toNumber(liquidityData.lpActiveAt),
    liquidityPositionsSeen: Array.isArray(liquidityData.positions) ? liquidityData.positions.length : null,
    activeLiquidityPositions: Array.isArray(liquidityData.positions)
      ? liquidityData.positions.filter((p) => p.closedAt == null && BigInt(p.liquidity || "0") > 0n).length
      : null,
    rawEvidence: {
      detail: detailEnvelope,
      liquidity: evidence.liquidity?.data ?? null,
      holders: evidence.holders?.data ?? null,
      directory: directoryEnvelope,
    },
    fetchErrors: Object.fromEntries(["detail", "liquidity", "holders", "directory"]
      .filter((key) => evidence[key]?.error)
      .map((key) => [key, evidence[key].error])),
    evidenceStatus: missing.length === 0 ? "COMPLETE_FETCH" : "PARTIAL_OR_INCOMPLETE",
    missingEvidence: missing,
    screeningNote: "Relative screening data only. Directory depth is HYPE-denominated; USD depth is derived using the live HYPE quote observed in this same snapshot. Scores are not investment recommendations.",
  };
}

function percentileRanks(rows, valueOf) {
  const values = rows.map(valueOf).filter((v) => Number.isFinite(v));
  const sorted = [...values].sort((a, b) => a - b);
  return (value) => {
    if (!Number.isFinite(value) || !sorted.length) return null;
    if (sorted.length === 1) return 100;
    const first = sorted.indexOf(value);
    const last = sorted.lastIndexOf(value);
    return ((first + last) / 2 / (sorted.length - 1)) * 100;
  };
}

export function addScreeningScores(rows) {
  const eligible = rows.filter((r) =>
    r.directoryDepthUsd != null &&
    r.volume24hUsd != null &&
    r.traders1h != null &&
    r.holders != null &&
    r.top10Pct != null
  );
  const liqRank = percentileRanks(eligible, (r) => Math.log10(Math.max(r.directoryDepthUsd, 1)));
  const volumeRank = percentileRanks(eligible, (r) => Math.log10(Math.max(r.volume24hUsd, 1)));
  const traderRank = percentileRanks(eligible, (r) => Math.log10(Math.max(r.traders1h, 1)));
  const holderRank = percentileRanks(eligible, (r) => Math.log10(Math.max(r.holders, 1)));
  const concentrationRank = percentileRanks(eligible, (r) => -r.top10Pct);
  for (const row of rows) {
    if (!eligible.includes(row)) {
      row.scores = null;
      continue;
    }
    const liquidity = liqRank(Math.log10(Math.max(row.directoryDepthUsd, 1)));
    const activity = 0.6 * volumeRank(Math.log10(Math.max(row.volume24hUsd, 1))) +
      0.4 * traderRank(Math.log10(Math.max(row.traders1h, 1)));
    const holders = 0.5 * holderRank(Math.log10(Math.max(row.holders, 1))) +
      0.5 * concentrationRank(-row.top10Pct);
    row.scores = {
      liquidity: Number(liquidity.toFixed(1)),
      activity: Number(activity.toFixed(1)),
      holderQuality: Number(holders.toFixed(1)),
      overall: Number((0.4 * liquidity + 0.3 * activity + 0.3 * holders).toFixed(1)),
      sample: eligible.length,
      weights: { liquidity: 0.4, activity: 0.3, holderQuality: 0.3 },
    };
  }
  return rows;
}

export function applyHardGates(rows, collectedAt) {
  const now = Date.parse(collectedAt);
  const thresholds = {
    minimumAgeDays: 21,
    minimumDepthUsd: 15000,
    minimumVolume24hUsd: 10000,
    minimumHolders: 100,
    maximumTop10Pct: 35,
    minimumTraders1h: 2,
  };
  for (const row of rows) {
    const launchedAt = toNumber(row.launchedAt);
    const ageDays = launchedAt != null && launchedAt > 0
      ? (now - launchedAt) / 86400000
      : null;
    row.ageDays = ageDays == null ? null : Number(ageDays.toFixed(1));
    row.gates = {
      age: ageDays != null && ageDays >= thresholds.minimumAgeDays,
      graduated: row.graduationStage === "graduated",
      liquidity: row.directoryDepthUsd != null && row.directoryDepthUsd >= thresholds.minimumDepthUsd,
      volume: row.volume24hUsd != null && row.volume24hUsd >= thresholds.minimumVolume24hUsd,
      holders: row.holders != null && row.holders >= thresholds.minimumHolders,
      concentration: row.top10Pct != null && row.top10Pct <= thresholds.maximumTop10Pct,
      recentActivity: row.traders1h != null && row.traders1h >= thresholds.minimumTraders1h,
      lpActive: row.lpActive === true,
      activePosition: row.activeLiquidityPositions != null && row.activeLiquidityPositions > 0,
    };
    row.gateFailures = Object.entries(row.gates).filter(([, pass]) => !pass).map(([name]) => name);
    row.preliminaryEligible = row.gateFailures.length === 0;
  }
  return { rows, thresholds };
}

async function getJson(path, attempt = 0) {
  const response = await fetch(proxyRequestUrl(path), {
    headers: {
      accept: "application/json",
      "user-agent": "Mozilla/5.0 (compatible; ELIX-research/3.0; +https://github.com/Bilalsnz/montra-liquidity-radar)",
      referer: "https://montra-radar.vercel.app/",
    },
    signal: AbortSignal.timeout(20000),
  });
  if ((response.status === 429 && attempt < 3) || (response.status === 503 && attempt < 1)) {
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
    const payload = await getJson(`/api/tokens?sort=volume&page=${page}&limit=${LIMIT}`);
    const pageTokens = unwrapList(payload);
    pagesRead += 1;
    launchCards.push(...pageTokens);
    const pageCount = toNumber(payload?.data?.pages ?? payload?.pages);
    if (!pageTokens.length || (pageCount && page >= pageCount)) break;
  }

  let directoryCards = [];
  let directoryFetchError = null;
  try {
    const directoryPayload = await getJson("/api/directory/deepest?limit=50");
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
    .slice(0, LAUNCH_PREFILTER);
  // /directory/deepest is already ordered by HYPE liquidity; preserve that order.
  const directoryPrefilter = [...new Map(directoryCards
    .filter((x) => x?.address)
    .map((x) => [String(x.address).toLowerCase(), byAddress.get(String(x.address).toLowerCase())]))
    .values()].filter(Boolean).slice(0, DIRECTORY_PREFILTER);
  const shortlist = [...new Map([...launchPrefilter, ...directoryPrefilter]
    .map((x) => [String(x.address).toLowerCase(), x])).values()].slice(0, ENRICH_LIMIT);

  const enriched = await mapLimit(shortlist, CONCURRENCY, async (token) => {
    const address = encodeURIComponent(token.address);
    const endpoints = [
      ["directory", `/api/directory/tokens/${address}`],
      ...(token.sources.includes("montra_launch")
        ? [["detail", `/api/tokens/${address}`], ["liquidity", `/api/tokens/${address}/liquidity`], ["holders", `/api/tokens/${address}/holders?limit=20`]]
        : []),
    ];
    const pairs = await Promise.all(endpoints.map(async ([key, path]) => {
      try { return [key, { data: await getJson(path) }]; }
      catch (error) { return [key, { error: String(error) }]; }
    }));
    return Object.fromEntries(pairs);
  });

  const candidates = shortlist.map((token, index) => evidenceRow(token, enriched[index]));
  const hypeUsd = candidates.find((row) => row.quoteSymbol === "HYPE" && row.quoteUsd > 0)?.quoteUsd ?? null;
  for (const row of candidates) {
    row.hypeUsd = hypeUsd;
    row.directoryDepthUsd = row.directoryDepthHype != null && hypeUsd != null
      ? Number((row.directoryDepthHype * hypeUsd).toFixed(2))
      : null;
  }
  addScreeningScores(candidates);
  const gateReport = applyHardGates(candidates, collectedAt);
  const ranked = [...candidates].sort((a, b) => (b.scores?.overall ?? -1) - (a.scores?.overall ?? -1));
  const complete = candidates.filter((row) => row.evidenceStatus === "COMPLETE_FETCH").length;

  const result = {
    schemaVersion: 5,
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
      apiOrigin: API_PROXY_URL,
      launchPagesRead: pagesRead,
      launchCardsSeen: launchCards.length,
      directoryCardsSeen: directoryCards.length,
      directoryFetchError,
      uniqueAssetsSeen: byAddress.size,
      shortlistSize: candidates.length,
      completeEvidenceFetches: complete,
      hypeUsd,
      gates: gateReport.thresholds,
      preliminaryEligibleCount: candidates.filter((row) => row.preliminaryEligible).length,
      scoring: {
        formula: "40% directory HYPE depth (USD-converted), 30% market activity, 30% holder quality",
        activity: "60% 24h USD volume percentile + 40% 1h trader-count percentile",
        holderQuality: "50% holder-count percentile + 50% inverse top-10 concentration percentile",
        sampleSize: candidates.filter((row) => row.scores).length,
        note: "Scores are relative percentiles within this fetched sample, not absolute safety ratings. Directory-only assets without holder and 24h volume evidence are not given an overall score.",
      },
      note: "No basket is automatically selected. Review the raw source evidence, token contract behavior, holder concentration and liquidity depth before choosing constituents.",
    },
    rankedCandidates: ranked,
    candidates,
  };

  const output = resolve(process.cwd(), `data/elix-candidates-${collectedAt.slice(0, 10)}.json`);
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(result, null, 2) + "\n");
  console.log(`Saved ${candidates.length} candidate records (${complete} complete fetches) to ${output}`);
  for (const row of ranked) {
    console.log([
      row.symbol ?? "—", row.address,
      `depthUsd=${row.directoryDepthUsd ?? "n/a"}`,
      `vol24hUsd=${row.volume24hUsd ?? "n/a"}`,
      `holders=${row.holders ?? "n/a"}`,
      `top10=${row.top10Pct ?? "n/a"}`,
      `score=${row.scores?.overall ?? "not-scored"}`,
      row.preliminaryEligible ? "ELIGIBLE" : `gates-failed=${row.gateFailures.join(",")}`,
      row.evidenceStatus,
    ].join(" | "));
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
