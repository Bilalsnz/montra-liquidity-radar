import { decodeEventLog, type Hex } from "viem";
import { client, FACTORY, HOOK, POOL_MANAGER, launched, seeded, modified, erc20 } from "./chain.js";
import { launchForPool, launches, mark, saveLaunch, seen, setState, state } from "./db.js";
import { notifyLaunch, notifyLiquidity } from "./telegram.js";
const confirmations=BigInt(process.env.CONFIRMATIONS??"2");
const range=BigInt(process.env.BLOCK_RANGE??"500");
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const key=(tx:Hex,index:number)=>tx.toLowerCase()+":"+index;
async function metadata(token: `0x${string}`) {
 const [name,symbol]=await Promise.all([
  client.readContract({address:token,abi:erc20,functionName:"name"}).catch(()=>"Unknown Token"),
  client.readContract({address:token,abi:erc20,functionName:"symbol"}).catch(()=>"UNKNOWN")
 ]);
 return {name:String(name),symbol:String(symbol)};
}
async function onLaunch(log:any) {
 const k=key(log.transactionHash,log.logIndex); if(seen(k)) return;
 const event=decodeEventLog({abi:[launched],data:log.data,topics:log.topics});
 if(event.eventName!=="TokenLaunched") return;
 const {token,creator,poolId}=event.args;
 const receipt=await client.getTransactionReceipt({hash:log.transactionHash});
 let seed=0n;
 for(const item of receipt.logs) if(item.address.toLowerCase()===HOOK.toLowerCase()) {
  try { const e=decodeEventLog({abi:[seeded],data:item.data,topics:item.topics}); if(e.eventName==="PoolSeeded"&&e.args.poolId.toLowerCase()===poolId.toLowerCase()) seed=e.args.liquidity; } catch {}
 }
 if(seed<=0n) { console.warn("[monitor] Launch without matching seed event:",token); mark(k,log.transactionHash,log.blockNumber); return; }
 const info=await metadata(token);
 saveLaunch({poolId,token,creator,...info,txHash:log.transactionHash,blockNumber:log.blockNumber,seedLiquidity:seed.toString()});
 await notifyLaunch({ ...info,token,creator,poolId,seed:seed.toString(),tx:log.transactionHash });
 mark(k,log.transactionHash,log.blockNumber);
 console.log("[launch]",info.symbol,token);
}
async function onLiquidity(log:any) {
 const k=key(log.transactionHash,log.logIndex); if(seen(k)) return;
 const e=decodeEventLog({abi:[modified],data:log.data,topics:log.topics});
 if(e.eventName!=="ModifyLiquidity") return;
 const {id,sender,liquidityDelta}=e.args;
 const token=launchForPool(id);
 if(!token) { mark(k,log.transactionHash,log.blockNumber??0n); return; }
 if(token.txHash.toLowerCase()===log.transactionHash.toLowerCase()) { mark(k,log.transactionHash,log.blockNumber??0n); return; }
 if(liquidityDelta>0n) {
  await notifyLiquidity({name:token.name,symbol:token.symbol,token:token.token,poolId:id,sender,delta:liquidityDelta.toString(),tx:log.transactionHash});
  console.log("[liquidity]",token.symbol,"+",liquidityDelta.toString());
 }
 mark(k,log.transactionHash,log.blockNumber??0n);
}
async function scan(from:bigint,to:bigint) {
 const newLaunches=await client.getLogs({address:FACTORY,event:launched,fromBlock:from,toBlock:to});
 for(const log of newLaunches) await onLaunch(log);
 const ids=launches().map(x=>x.poolId as Hex);
 for(let i=0;i<ids.length;i+=20) {
  const logs=await client.getLogs({address:POOL_MANAGER,event:modified,args:{id:ids.slice(i,i+20)},fromBlock:from,toBlock:to});
  for(const log of logs) await onLiquidity(log);
 }
}
export async function runMonitor():Promise<never> {
 const head=await client.getBlockNumber();
 if(!state("cursor")) { const start=process.env.START_BLOCK?.trim()?BigInt(process.env.START_BLOCK):head; setState("cursor",(start-1n).toString()); console.log("[monitor] start block",start.toString(),process.env.START_BLOCK?"backfill":"live-only"); }
 while(true) {
  try {
   const latest=await client.getBlockNumber(); const safe=latest>confirmations?latest-confirmations:0n;
   let from=BigInt(state("cursor")??"0")+1n;
   while(from<=safe) { const to=from+range-1n>safe?safe:from+range-1n; await scan(from,to); setState("cursor",to.toString()); from=to+1n; }
  } catch(e) { console.error("[monitor] scan failed; cursor retained:",e); }
  await sleep(Number(process.env.POLL_INTERVAL_MS??4000));
 }
}
