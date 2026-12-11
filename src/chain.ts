import { defineChain, http, createPublicClient, parseAbiItem } from "viem";

export const chain = defineChain({
  id: Number(process.env.CHAIN_ID ?? 99901),
  name: "Elysium",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: [process.env.RPC_URL ?? "https://montralaunch.com/api/rpc"] } },
});
export const client = createPublicClient({
  chain,
  transport: http(process.env.RPC_URL ?? "https://montralaunch.com/api/rpc", { timeout: 20000, retryCount: 2 }),
});
export const FACTORY = (process.env.FACTORY_ADDRESS ?? "0x38D3ef3A06D18fA3286Fb5dEAfe611be725fcD15") as `0x${string}`;
export const HOOK = (process.env.LAUNCH_HOOK_ADDRESS ?? "0x6b1216A40B65c83e9c9e18a562C446697B8cf8EC") as `0x${string}`;
export const POOL_MANAGER = (process.env.POOL_MANAGER_ADDRESS ?? "0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1") as `0x${string}`;
export const launched = parseAbiItem("event TokenLaunched(address indexed token,address indexed creator,bytes32 indexed poolId,uint256 configId,address quote,bool quoteIsCurrency0,uint256 supply,int24 startTick,address feeRecipient,bool feeLocked,uint256 firstBuyIn,uint256 firstBuyOut)");
export const seeded = parseAbiItem("event PoolSeeded(bytes32 indexed poolId,int24 tickLower,int24 tickUpper,uint128 liquidity,uint256 dustBurned)");
export const modified = parseAbiItem("event ModifyLiquidity(bytes32 indexed id,address indexed sender,int24 tickLower,int24 tickUpper,int256 liquidityDelta,bytes32 salt)");
export const erc20 = [
 {type:"function",name:"name",stateMutability:"view",inputs:[],outputs:[{type:"string"}]},
 {type:"function",name:"symbol",stateMutability:"view",inputs:[],outputs:[{type:"string"}]}
] as const;
