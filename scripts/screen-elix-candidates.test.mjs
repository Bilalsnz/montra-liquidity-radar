import test from "node:test";
import assert from "node:assert/strict";
import { evidenceRow, toNumber, unwrapList } from "./screen-elix-candidates.mjs";

test("numeric conversion rejects missing and non-finite values", () => {
  assert.equal(toNumber("12.5"), 12.5);
  assert.equal(toNumber(null), null);
  assert.equal(toNumber("n/a"), null);
});

test("list extraction handles direct and nested API envelopes", () => {
  assert.deepEqual(unwrapList({ tokens: [{ address: "0x1" }] }), [{ address: "0x1" }]);
  assert.deepEqual(unwrapList({ data: { items: [1, 2] } }), [1, 2]);
  assert.deepEqual(unwrapList({ results: [] }), []);
});

test("partial endpoint failures remain visible and do not masquerade as complete", () => {
  const row = evidenceRow(
    { address: "0xabc", symbol: "ABC", volume24hUsd: "100", sources: ["montra_launch"] },
    { detail: { data: {} }, liquidity: { error: "HTTP 503" }, holders: { data: {} } },
  );
  assert.equal(row.evidenceStatus, "PARTIAL_OR_INCOMPLETE");
  assert.deepEqual(row.missingEvidence, ["liquidity"]);
  assert.equal(row.fetchErrors.liquidity, "HTTP 503");
  assert.equal(row.volume24hUsd, 100);
});

test("complete endpoint fetches are not described as basket qualification", () => {
  const row = evidenceRow(
    { address: "0xdef", symbol: "DEF", sources: ["montra_launch"] },
    { detail: { data: {} }, liquidity: { data: {} }, holders: { data: {} } },
  );
  assert.equal(row.evidenceStatus, "COMPLETE_FETCH");
  assert.equal(row.screeningNote.includes("No eligibility score"), true);
  assert.equal(row.rawEvidence.liquidity !== null, true);
});

test("directory-only assets explicitly disclose unsupported holder and liquidity routes", () => {
  const row = evidenceRow(
    { address: "0x123", symbol: "EXT", sources: ["elysium_directory"] },
    { detail: { data: { pools: [] } } },
  );
  assert.equal(row.evidenceStatus, "PARTIAL_OR_INCOMPLETE");
  assert.equal(row.missingEvidence.includes("liquidity_endpoint_not_available_for_directory_asset"), true);
  assert.equal(row.missingEvidence.includes("holders_endpoint_not_available_for_directory_asset"), true);
});
