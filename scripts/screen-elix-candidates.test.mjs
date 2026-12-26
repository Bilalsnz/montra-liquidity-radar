import test from "node:test";
import assert from "node:assert/strict";
import { addScreeningScores, applyHardGates, evidenceRow, proxyRequestUrl, toNumber, unwrapList } from "./screen-elix-candidates.mjs";

test("numeric conversion rejects missing and non-finite values", () => {
  assert.equal(toNumber("12.5"), 12.5);
  assert.equal(toNumber(null), null);
  assert.equal(toNumber("n/a"), null);
});

test("direct Montra API URL preserves path and query parameters", () => {
  const url = new URL(proxyRequestUrl("/tokens?sort=volume&page=2&limit=100"));
  assert.equal(url.origin, "https://api.montraxyz.com");
  assert.equal(url.pathname, "/api/tokens");
  assert.equal(url.searchParams.get("sort"), "volume");
  assert.equal(url.searchParams.get("page"), "2");
  assert.equal(url.searchParams.get("limit"), "100");
});

test("API-prefixed internal routes are not double-prefixed", () => {
  const url = new URL(proxyRequestUrl("/api/tokens?sort=volume&page=1&limit=100"));
  assert.equal(url.pathname, "/api/tokens");
  assert.equal(url.searchParams.get("sort"), "volume");
});

test("list extraction handles direct and nested API envelopes", () => {
  assert.deepEqual(unwrapList({ tokens: [{ address: "0x1" }] }), [{ address: "0x1" }]);
  assert.deepEqual(unwrapList({ data: { items: [1, 2] } }), [1, 2]);
  assert.deepEqual(unwrapList({ results: [] }), []);
});

test("partial endpoint failures remain visible and do not masquerade as complete", () => {
  const row = evidenceRow(
    { address: "0xabc", symbol: "ABC", volume24hUsd: "100", sources: ["montra_launch"] },
    {
      detail: { data: { data: {} } },
      directory: { data: { data: { token: { depthWei: "1000000000000000000", decimals: 18 }, pools: [] } } },
      liquidity: { error: "HTTP 503" },
      holders: { data: { data: { count: 100, top10Pct: 20 } } },
    },
  );
  assert.equal(row.evidenceStatus, "PARTIAL_OR_INCOMPLETE");
  assert.deepEqual(row.missingEvidence, ["liquidity_history"]);
  assert.equal(row.fetchErrors.liquidity, "HTTP 503");
  assert.equal(row.volume24hUsd, 100);
  assert.equal(row.directoryDepthHype, 1);
});

test("complete launch-token evidence includes holder and directory depth metrics", () => {
  const row = evidenceRow(
    { address: "0xdef", symbol: "DEF", sources: ["montra_launch"], volume24hUsd: 200 },
    {
      detail: { data: { data: { quote: { symbol: "HYPE", usd: 70 }, traders1h: 4, graduation: { stage: "graduated" } } } },
      directory: { data: { data: { token: { depthWei: "2000000000000000000", decimals: 18 }, pools: [{ swaps: "12", lastSwapAt: 123 }] } } },
      liquidity: { data: { data: { lpActiveAt: 123, positions: [] } } },
      holders: { data: { data: { count: 500, top10Pct: 22, creatorPct: 1, inPoolPct: 10 } } },
    },
  );
  assert.equal(row.evidenceStatus, "COMPLETE_FETCH");
  assert.equal(row.holders, 500);
  assert.equal(row.top10Pct, 22);
  assert.equal(row.directoryDepthHype, 2);
  assert.equal(row.directoryPoolCount, 1);
  assert.equal(row.directorySwaps, 12);
});

test("directory-only assets disclose missing holder distribution", () => {
  const row = evidenceRow(
    { address: "0x123", symbol: "EXT", sources: ["elysium_directory"] },
    { directory: { data: { data: { token: { depthWei: "3000000000000000000", decimals: 6 }, pools: [] } } } },
  );
  assert.equal(row.evidenceStatus, "PARTIAL_OR_INCOMPLETE");
  assert.equal(row.missingEvidence.includes("holder_distribution"), true);
  assert.equal(row.directoryDepthHype, 3);
});

test("relative score is computed only when all three evidence groups exist", () => {
  const rows = [
    { sources: ["montra_launch"], directoryDepthUsd: 1000, volume24hUsd: 100, traders1h: 2, holders: 100, top10Pct: 40 },
    { sources: ["montra_launch"], directoryDepthUsd: 5000, volume24hUsd: 500, traders1h: 10, holders: 1000, top10Pct: 20 },
    { sources: ["elysium_directory"], directoryDepthUsd: 10000, volume24hUsd: null, traders1h: null, holders: null, top10Pct: null },
  ];
  addScreeningScores(rows);
  assert.equal(rows[0].scores.overall, 0);
  assert.equal(rows[1].scores.overall, 100);
  assert.equal(rows[2].scores, null);
});

test("preliminary eligibility applies every published hard gate", () => {
  const now = "2026-12-25T22:00:00.000Z";
  const recentLaunch = Date.parse("2026-11-20T22:00:00.000Z");
  const rows = [
    {
      launchedAt: recentLaunch, graduationStage: "graduated",
      directoryDepthUsd: 20000, volume24hUsd: 15000, holders: 1200,
      top10Pct: 25, traders1h: 4, lpActive: true, activeLiquidityPositions: 3,
    },
    {
      launchedAt: recentLaunch, graduationStage: "graduated",
      directoryDepthUsd: 12000, volume24hUsd: 15000, holders: 1200,
      top10Pct: 25, traders1h: 4, lpActive: true, activeLiquidityPositions: 3,
    },
    {
      launchedAt: null, graduationStage: "graduated",
      directoryDepthUsd: 20000, volume24hUsd: 15000, holders: 1200,
      top10Pct: 25, traders1h: 4, lpActive: true, activeLiquidityPositions: 3,
    },
  ];
  const result = applyHardGates(rows, now);
  assert.equal(result.thresholds.minimumAgeDays, 21);
  assert.equal(rows[0].preliminaryEligible, true);
  assert.equal(rows[1].preliminaryEligible, false);
  assert.deepEqual(rows[1].gateFailures, ["liquidity"]); 
  assert.equal(rows[2].gates.age, false); 
  assert.equal(rows[2].gateFailures.includes("age"), true);
});
