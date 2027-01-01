import {decodeEventLog,type Hex,parseAbiItem} from "viem";
import {client,FACTORY,HOOK,POOL_MANAGER,launched,seeded,modified,erc20} from "./chain.js";
import {launchForPool,launchAlertSent,launches,mark,markLaunchAlertSent,saveLaunch,seen,setState,state} from "./db.js";
import {notifyLaunch,notifyLiquidity} from "./telegram.js";
import {getPoolLiquidityUsd,meetsLiquidityThreshold,minimumLiquidityUsd} from "./market.js";

const confirmations=BigInt(process.env.CONFIRMATIONS??"2");
const DEFAULT_RANGE=BigInt(process.env.BLOCK_RANGE??"500");
const MIN_RANGE=BigInt(process.env.MIN_BLOCK_RANGE??"25");
let adaptiveRange=DEFAULT_RANGE;
function isTransientScanError(err:unknown){
 const m=String((err as any)?.shortMessage??(err as any)?.message??err).toLowerCase();
 return /429|403|rate.?limit|too many|timeout|timed out|response size|payload too large|block range|limit exceeded|502|503|504/.test(m);
}
const swapped=parseAbiItem("event Swap(bytes32 indexed id,address indexed sender,int128 amount0,int128 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick)");
const key=(tx:Hex,index:number)=>tx.toLowerCase()+":"+index;

async function metadata(token:`0x${string}`){
 const [name,symbol]=await Promise.all([
  client.readContract({address:token,abi:erc20,functionName:"name"}).catch(()=>"Unknown Token"),
  client.readContract({address:token,abi:erc20,functionName:"symbol"}).catch(()=>"UNKNOWN")
 ]);
 return {name:String(name),symbol:String(symbol)};
}

async function maybeNotifyLaunch(
 x:{name:string;symbol:string;token:string;creator:string;seedLiquidity:string},
 poolId:string,
 tx:Hex,
 liquidityUsd:number|null,
 eventKey:string
){
 if(await launchAlertSent(poolId))return;
 await notifyLaunch(eventKey,{
  name:x.name,symbol:x.symbol,token:x.token,creator:x.creator,poolId,
  seed:x.seedLiquidity,tx,liquidityUsd,minimumUsd:minimumLiquidityUsd()
 });
 await markLaunchAlertSent(poolId);
}

async function onLaunch(log:any){
 const k=key(log.transactionHash,log.logIndex);
 if(await seen(k))return;
 const event=decodeEventLog({abi:[launched],data:log.data,topics:log.topics});
 if(event.eventName!=="TokenLaunched")return;
 const {token,creator,poolId}=event.args;
 const receipt=await client.getTransactionReceipt({hash:log.transactionHash});
 let seed=0n;
 for(const item of receipt.logs){
  if(item.address.toLowerCase()!==HOOK.toLowerCase())continue;
  try{
   const e=decodeEventLog({abi:[seeded],data:item.data,topics:item.topics});
   if(e.eventName==="PoolSeeded"&&e.args.poolId.toLowerCase()===poolId.toLowerCase())seed=e.args.liquidity;
  }catch{}
 }
 if(seed<=0n) console.warn("[monitor] Launch without matching seed event; recording without alert until verified pool liquidity reaches the minimum:",token);
 const info=await metadata(token);
 await saveLaunch({poolId,token,creator,...info,txHash:log.transactionHash,blockNumber:log.blockNumber,seedLiquidity:seed.toString()});
 console.log("[launch] detected",info.symbol,"checking verified pool liquidity before alert",token);
 const liquidityUsd=await getPoolLiquidityUsd(token,poolId,log.blockNumber,log.blockNumber);
 if(meetsLiquidityThreshold(liquidityUsd)){
  await maybeNotifyLaunch({...info,token,creator,seedLiquidity:seed.toString()},poolId,log.transactionHash,liquidityUsd,k+":launch");
  console.log("[launch] alert sent; verified pool liquidity",info.symbol,"$"+liquidityUsd.toFixed(2));
 }else{
  console.log("[launch] alert withheld; pool liquidity below $"+minimumLiquidityUsd()+" or unavailable",info.symbol,liquidityUsd);
 }
 await mark(k,log.transactionHash,log.blockNumber);
}

async function onLiquidity(log:any){
 const k=key(log.transactionHash,log.logIndex);
 if(await seen(k))return;
 const e=decodeEventLog({abi:[modified],data:log.data,topics:log.topics});
 if(e.eventName!=="ModifyLiquidity")return;
 const {id,sender,liquidityDelta}=e.args;
 const t=await launchForPool(id);
 if(!t){await mark(k,log.transactionHash,log.blockNumber??0n);return;}
 if(t.txHash.toLowerCase()===log.transactionHash.toLowerCase()){
  await mark(k,log.transactionHash,log.blockNumber??0n);
  return;
 }
 if(liquidityDelta>0n){
  const liquidityUsd=await getPoolLiquidityUsd(t.token,id,t.blockNumber,log.blockNumber??BigInt(t.blockNumber));
  if(meetsLiquidityThreshold(liquidityUsd)){
   await maybeNotifyLaunch(t,id,log.transactionHash,liquidityUsd,k+":launch");
   await notifyLiquidity(k,{
    name:t.name,symbol:t.symbol,token:t.token,poolId:id,sender,
    delta:liquidityDelta.toString(),tx:log.transactionHash,
    liquidityUsd,minimumUsd:minimumLiquidityUsd()
   });
   console.log("[liquidity]",t.symbol,"$"+liquidityUsd.toFixed(2));
  }else{
   console.log("[liquidity] addition tracked; quote-side liquidity below threshold or unavailable",t.symbol,liquidityUsd);
  }
 }
 await mark(k,log.transactionHash,log.blockNumber??0n);
}

async function onSwap(log:any){
 const k=key(log.transactionHash,log.logIndex);
 if(await seen(k))return;
 const e=decodeEventLog({abi:[swapped],data:log.data,topics:log.topics});
 if(e.eventName!=="Swap"){await mark(k,log.transactionHash,log.blockNumber??0n);return;}
 const {id}=e.args;
 const t=await launchForPool(id);
 if(!t){await mark(k,log.transactionHash,log.blockNumber??0n);return;}
 const liquidityUsd=await getPoolLiquidityUsd(t.token,id,t.blockNumber,log.blockNumber??BigInt(t.blockNumber));
 if(meetsLiquidityThreshold(liquidityUsd)){
  await maybeNotifyLaunch(t,id,log.transactionHash,liquidityUsd,k+":launch");
  console.log("[launch] quote-side liquidity threshold reached after swap",t.symbol,"$"+liquidityUsd.toFixed(2));
 }
 await mark(k,log.transactionHash,log.blockNumber??0n);
}

async function scan(from:bigint,to:bigint){
 const ls=await client.getLogs({address:FACTORY,event:launched,fromBlock:from,toBlock:to});
 for(const l of ls)await onLaunch(l);
 const ids=(await launches()).map(x=>x.poolId as Hex);
 for(let i=0;i<ids.length;i+=20){
  const batch=ids.slice(i,i+20);
  const liquidityLogs=await client.getLogs({address:POOL_MANAGER,event:modified,args:{id:batch},fromBlock:from,toBlock:to});
  for(const l of liquidityLogs)await onLiquidity(l);
  const swapLogs=await client.getLogs({address:POOL_MANAGER,event:swapped,args:{id:batch},fromBlock:from,toBlock:to});
  for(const l of swapLogs)await onSwap(l);
 }
}

export async function runMonitorOnce(){
 const latest=await client.getBlockNumber(),safe=latest>confirmations?latest-confirmations:0n;
 await setState("rpc_configured", (process.env.RPC_URLS??process.env.RPC_URL??"https://rpc.elysium.kinetiq.xyz,https://triport.io/public/elysium,https://rpc.montraxyz.com").split(",")[0].trim());
 await setState("current_block_range",adaptiveRange.toString());
 let cursor=await state("cursor");
 if(!cursor){
  const start=process.env.START_BLOCK?.trim()?BigInt(process.env.START_BLOCK):latest;
  await setState("cursor",(start-1n).toString());
  cursor=(start-1n).toString();
  console.log("[monitor] initialized at",start.toString(),process.env.START_BLOCK?"backfill":"live-only");
 }
 const from=BigInt(cursor)+1n;
 if(from>safe)return {processed:false,from:from.toString(),safe:safe.toString()};
 const to=from+adaptiveRange-1n>safe?safe:from+adaptiveRange-1n;
 try{
  await scan(from,to);
  await setState("cursor",to.toString());
  await setState("last_scanned_block",to.toString());
  await setState("last_successful_scan",new Date().toISOString());
  await setState("worker_last_error","");
  if(adaptiveRange<DEFAULT_RANGE){
   const grown=adaptiveRange+adaptiveRange/2n;
   adaptiveRange=grown>DEFAULT_RANGE?DEFAULT_RANGE:grown;
  }
  await setState("current_block_range",adaptiveRange.toString());
  return {processed:true,from:from.toString(),to:to.toString()};
 }catch(err){
  if(isTransientScanError(err)&&adaptiveRange>MIN_RANGE){
   const smaller=adaptiveRange/2n;
   adaptiveRange=smaller<MIN_RANGE?MIN_RANGE:smaller;
   await setState("current_block_range",adaptiveRange.toString());
  }
  await setState("worker_last_error",String((err as any)?.shortMessage??(err as any)?.message??err).slice(0,400));
  throw err;
 }
}
