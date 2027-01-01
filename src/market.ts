import { getEventSelector, getFunctionSelector, parseAbiItem } from "viem";
import { POOL_MANAGER } from "./chain.js";

const STATE_VIEW = "0x27eD73aE0652fdCf71d6793412A7525f32bE9dfE";
const MIN_LIQUIDITY_USD = 5;
const Q96 = 1n << 96n;
const MAX_UINT256 = (1n << 256n) - 1n;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

const rpcUrls = (process.env.RPC_URLS ?? process.env.RPC_URL ?? "https://rpc.elysium.kinetiq.xyz,https://montralaunch.com/api/rpc")
  .split(",").map((url) => url.trim()).filter(Boolean);

const initializeEvent = parseAbiItem("event Initialize(bytes32 indexed id,address indexed currency0,address indexed currency1,uint24 fee,int24 tickSpacing,address hooks,uint160 sqrtPriceX96,int24 tick)");
const modifyLiquidityEvent = parseAbiItem("event ModifyLiquidity(bytes32 indexed id,address indexed sender,int24 tickLower,int24 tickUpper,int256 liquidityDelta,bytes32 salt)");
const INITIALIZE_TOPIC = getEventSelector(initializeEvent);
const MODIFY_LIQUIDITY_TOPIC = getEventSelector(modifyLiquidityEvent);
const GET_POSITION_INFO = getFunctionSelector("getPositionInfo(bytes32,address,int24,int24,bytes32)");
const GET_SLOT0 = getFunctionSelector("getSlot0(bytes32)");

type RpcLog = { topics: string[]; data: string; blockNumber: string; transactionHash: string };
type PositionKey = { owner: string; tickLower: number; tickUpper: number; salt: string };

let hypePriceCache: { at: number; usd: number } | null = null;
const quotePriceCache = new Map<string, { at: number; usd: number; decimals: number }>();
const liquidityCache = new Map<string, { at: number; value: number | null }>();

async function rpcCall(method: string, params: unknown[]): Promise<any> {
  let lastError: unknown;
  for (const url of rpcUrls) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9000);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("RPC HTTP " + response.status);
      const body = await response.json() as { result?: unknown; error?: { message?: string; code?: number } };
      if (body.error) throw new Error("RPC " + body.error.code + ": " + body.error.message);
      return body.result;
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError ?? new Error("All Elysium RPC endpoints failed");
}

function word(data: string, index: number): bigint {
  const start = 2 + index * 64;
  const value = data.slice(start, start + 64);
  if (value.length !== 64) throw new Error("Malformed ABI response");
  return BigInt("0x" + value);
}

function addressFromTopic(topic: string): string {
  return "0x" + topic.slice(-40).toLowerCase();
}

function signedInt24(value: string): number {
  return Number(BigInt.asIntN(24, BigInt("0x" + value)));
}

function intWord(value: number): string {
  return BigInt.asUintN(256, BigInt(value)).toString(16).padStart(64, "0");
}

function sqrtRatioAtTick(tick: number): bigint {
  if (!Number.isInteger(tick) || tick < -887272 || tick > 887272) {
    throw new Error("Tick outside Uniswap v4 bounds: " + tick);
  }
  const absTick = Math.abs(tick);
  const factors = [
    0xfffcb933bd6fad37aa2d162d1a594001n,
    0xfff97272373d413259a46990580e213an,
    0xfff2e50f5f656932ef12357cf3c7fdccn,
    0xffe5caca7e10e4e61c3624eaa0941cd0n,
    0xffcb9843d60f6159c9db58835c926644n,
    0xff973b41fa98c081472e6896dfb254c0n,
    0xff2ea16466c96a3843ec78b326b52861n,
    0xfe5dee046a99a2a811c461f1969c3053n,
    0xfcbe86c7900a88aedcffc83b479aa3a4n,
    0xf987a7253ac413176f2b074cf7815e54n,
    0xf3392b0822b70005940c7a398e4b70f3n,
    0xe7159475a2c29b7443b29c7fa6e889d9n,
    0xd097f3bdfd2022b8845ad8f792aa5825n,
    0xa9f746462d870fdf8a65dc1f90e061e5n,
    0x70d869a156d2a1b890bb3df62baf32f7n,
    0x31be135f97d08fd981231505542fcfa6n,
    0x9aa508b5b7a84e1c677de54f3e99bc9n,
    0x5d6af8dedb81196699c329225ee604n,
    0x2216e584f5fa1ea926041bedfe98n,
    0x48a170391f7dc42444e8fa2n,
  ];
  let ratio = (absTick & 1) !== 0 ? factors[0] : 1n << 128n;
  for (let bit = 1; bit < factors.length; bit++) {
    if ((absTick & (1 << bit)) !== 0) ratio = (ratio * factors[bit]) >> 128n;
  }
  if (tick > 0) ratio = MAX_UINT256 / ratio;
  const remainder = ratio & ((1n << 32n) - 1n);
  return (ratio >> 32n) + (remainder === 0n ? 0n : 1n);
}

function quoteAmountForPosition(
  liquidity: bigint,
  sqrtPriceX96: bigint,
  tickLower: number,
  tickUpper: number,
  quoteIsCurrency0: boolean,
): bigint {
  if (liquidity <= 0n || tickLower >= tickUpper) return 0n;
  const sqrtA = sqrtRatioAtTick(tickLower);
  const sqrtB = sqrtRatioAtTick(tickUpper);

  if (sqrtPriceX96 <= sqrtA) {
    return quoteIsCurrency0
      ? (liquidity * (sqrtB - sqrtA) * Q96) / (sqrtA * sqrtB)
      : 0n;
  }
  if (sqrtPriceX96 < sqrtB) {
    return quoteIsCurrency0
      ? (liquidity * (sqrtB - sqrtPriceX96) * Q96) / (sqrtPriceX96 * sqrtB)
      : (liquidity * (sqrtPriceX96 - sqrtA)) / Q96;
  }
  return quoteIsCurrency0
    ? 0n
    : (liquidity * (sqrtB - sqrtA)) / Q96;
}

async function hypeUsdPrice(): Promise<number> {
  if (hypePriceCache && Date.now() - hypePriceCache.at < 30_000) return hypePriceCache.usd;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await fetch("https://api.hyperliquid.xyz/info", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "allMids" }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error("Hyperliquid price API returned " + response.status);
    const mids = await response.json() as Record<string, string>;
    const price = Number(mids.HYPE);
    if (!Number.isFinite(price) || price <= 0) throw new Error("HYPE USD mark is unavailable");
    hypePriceCache = { at: Date.now(), usd: price };
    return price;
  } finally {
    clearTimeout(timeout);
  }
}


async function quoteUsdAndDecimals(token: string, quoteAddress: string): Promise<{ usd: number; decimals: number } | null> {
  if (quoteAddress === ZERO_ADDRESS) {
    try {
      return { usd: await hypeUsdPrice(), decimals: 18 };
    } catch (error) {
      console.warn("[market] Hyperliquid HYPE price unavailable; trying Montra quote price", error);
    }
  }

  const cacheKey = token.toLowerCase();
  const cached = quotePriceCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 30_000) {
    return { usd: cached.usd, decimals: cached.decimals };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const proxyUrl = new URL(process.env.MONTRA_API_PROXY || "https://montra-radar.vercel.app/api/montra");
    proxyUrl.searchParams.set("path", "/api/tokens/" + token.toLowerCase());
    const response = await fetch(proxyUrl, {
      headers: { accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error("Montra Radar API proxy returned " + response.status);
    const envelope = await response.json() as {
      data?: { quote?: { address?: string; decimals?: number; usd?: string | number | null; usdAt?: number | null } };
      quote?: { address?: string; decimals?: number; usd?: string | number | null; usdAt?: number | null };
    };
    const card = envelope.data ?? envelope;
    const quote = card.quote;
    if (!quote || quote.address?.toLowerCase() !== quoteAddress.toLowerCase()) {
      throw new Error("Montra quote metadata did not match the on-chain pool");
    }
    const usd = Number(quote.usd);
    const decimals = Number(quote.decimals);
    if (!Number.isFinite(usd) || usd <= 0 || !Number.isInteger(decimals) || decimals < 6 || decimals > 18) {
      throw new Error("Montra quote USD price or decimals are unavailable");
    }
    if (quote.usdAt != null && Date.now() - Number(quote.usdAt) > 10 * 60_000) {
      throw new Error("Montra quote USD price is stale");
    }
    quotePriceCache.set(cacheKey, { at: Date.now(), usd, decimals });
    return { usd, decimals };
  } finally {
    clearTimeout(timeout);
  }
}

async function positionLiquidity(poolId: string, position: PositionKey, blockTag: string): Promise<bigint> {
  const data = GET_POSITION_INFO
    + poolId.slice(2)
    + position.owner.slice(2).toLowerCase().padStart(64, "0")
    + intWord(position.tickLower)
    + intWord(position.tickUpper)
    + position.salt.slice(2);
  const result = await rpcCall("eth_call", [{ to: STATE_VIEW, data }, blockTag]) as string;
  return word(result, 0);
}

async function calculatePoolLiquidityUsd(token: string, poolId: string, launchBlock: bigint, atBlock: bigint): Promise<number | null> {
  if (atBlock < launchBlock) return null;
  const fromBlock = "0x" + launchBlock.toString(16);
  const blockTag = "0x" + atBlock.toString(16);
  const initializeLogs = await rpcCall("eth_getLogs", [{
    address: POOL_MANAGER,
    topics: [INITIALIZE_TOPIC, poolId],
    fromBlock,
    toBlock: blockTag,
  }]) as RpcLog[];
  const initialized = initializeLogs[0];
  if (!initialized || initialized.topics.length < 4) {
    console.warn("[market] Pool Initialize event missing for", poolId);
    return null;
  }

  const currency0 = addressFromTopic(initialized.topics[2]);
  const currency1 = addressFromTopic(initialized.topics[3]);
  const tokenAddress = token.toLowerCase();
  const quoteAddress = currency0 === tokenAddress ? currency1 : currency0;
  if (currency0 !== tokenAddress && currency1 !== tokenAddress) {
    console.warn("[market] Token is not a currency in pool", poolId);
    return null;
  }
  const quoteIsCurrency0 = quoteAddress === currency0;
  const [slot0, modifyLogs] = await Promise.all([
    rpcCall("eth_call", [{ to: STATE_VIEW, data: GET_SLOT0 + poolId.slice(2) }, blockTag]) as Promise<string>,
    rpcCall("eth_getLogs", [{
      address: POOL_MANAGER,
      topics: [MODIFY_LIQUIDITY_TOPIC, poolId],
      fromBlock,
      toBlock: blockTag,
    }]) as Promise<RpcLog[]>,
  ]);
  const sqrtPriceX96 = word(slot0, 0);
  const positions = new Map<string, PositionKey>();

  for (const log of modifyLogs) {
    if (log.topics.length < 3) continue;
    const words = log.data.slice(2).match(/.{64}/g);
    if (!words || words.length < 4) continue;
    const position: PositionKey = {
      owner: addressFromTopic(log.topics[2]),
      tickLower: signedInt24(words[0]),
      tickUpper: signedInt24(words[1]),
      salt: "0x" + words[3],
    };
    if (position.tickLower >= position.tickUpper) continue;
    const key = position.owner + ":" + position.tickLower + ":" + position.tickUpper + ":" + position.salt;
    positions.set(key, position);
  }

  if (positions.size === 0) return 0;
  let quoteAmountRaw = 0n;
  for (const position of positions.values()) {
    const liquidity = await positionLiquidity(poolId, position, blockTag);
    if (liquidity === 0n) continue;
    quoteAmountRaw += quoteAmountForPosition(
      liquidity,
      sqrtPriceX96,
      position.tickLower,
      position.tickUpper,
      quoteIsCurrency0,
    );
  }

  const quotePrice = await quoteUsdAndDecimals(token, quoteAddress);
  if (!quotePrice) return null;
  const quoteAmount = Number(quoteAmountRaw) / (10 ** quotePrice.decimals);
  if (!Number.isFinite(quoteAmount)) return null;
  return quoteAmount * quotePrice.usd;
}

export async function getPoolLiquidityUsd(token: string, poolId: string, launchBlock: string | bigint, atBlock: string | bigint): Promise<number | null> {
  const cacheKey = poolId.toLowerCase() + ":" + BigInt(atBlock).toString();
  const cached = liquidityCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 2500) return cached.value;

  try {
    const amount = await calculatePoolLiquidityUsd(token, poolId, BigInt(launchBlock), BigInt(atBlock));
    liquidityCache.set(cacheKey, { at: Date.now(), value: amount });
    return amount;
  } catch (error) {
    console.warn("[market] On-chain quote liquidity lookup failed; failing closed for", token, error);
    return null;
  }
}

export function meetsLiquidityThreshold(amount: number | null): amount is number {
  return amount !== null && Number.isFinite(amount) && amount >= MIN_LIQUIDITY_USD;
}

export function minimumLiquidityUsd(): number {
  return MIN_LIQUIDITY_USD;
}
