const API_BASE = (process.env.MONTRA_API_BASE_URL ?? "https://api.montraxyz.com").replace(/\/$/, "");
const MIN_LIQUIDITY_USD = Number(process.env.MIN_LIQUIDITY_USD ?? "1000");

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function latestLiquidityUsd(value: Json): number | null {
  let found: number | null = null;
  const visit = (node: Json): void => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (!node || typeof node !== "object") return;
    for (const [key, child] of Object.entries(node)) {
      if (key.toLowerCase() === "liquidityusd" || key.toLowerCase() === "liquidity_usd") {
        const amount = typeof child === "number" ? child : typeof child === "string" ? Number(child) : NaN;
        if (Number.isFinite(amount) && amount >= 0) found = amount;
      }
      if (child !== null && typeof child === "object") visit(child);
    }
  };
  visit(value);
  return found;
}

export async function getPoolLiquidityUsd(token: string): Promise<number | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await fetch(
      API_BASE + "/api/tokens/" + encodeURIComponent(token) + "/liquidity",
      { headers: { accept: "application/json" }, signal: controller.signal }
    );
    if (!response.ok) {
      console.warn("[market] Montra liquidity API returned", response.status, token);
      return null;
    }
    const body = await response.json() as Json;
    const amount = latestLiquidityUsd(body);
    if (amount === null) {
      console.warn("[market] No explicit liquidityUsd value in Montra response; failing closed for", token);
    }
    return amount;
  } catch (error) {
    console.warn("[market] Liquidity lookup failed; failing closed for", token, error);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export function meetsLiquidityThreshold(amount: number | null): amount is number {
  return amount !== null && Number.isFinite(MIN_LIQUIDITY_USD) && MIN_LIQUIDITY_USD >= 0 && amount >= MIN_LIQUIDITY_USD;
}

export function minimumLiquidityUsd(): number {
  return MIN_LIQUIDITY_USD;
}
