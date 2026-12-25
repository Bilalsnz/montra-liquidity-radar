import "dotenv/config";
import {client} from "./chain.js";
import {ensureSchema,sql} from "./db.js";
import {runMonitorOnce} from "./monitor.js";
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
async function main(){console.log("[worker] booting", {region:process.env.VERCEL_REGION??"local"});await ensureSchema();console.log("[worker] database ready; checking Elysium RPC");const id=await client.getChainId();if(id!==Number(process.env.CHAIN_ID??99901))throw new Error("Wrong RPC chain ID: "+id);console.log("📡 Montra Liquidity Radar worker online · Elysium",id);while(true){try{const r=await runMonitorOnce();if(r.processed)console.log("[monitor] scanned",r.from,"→",r.to);}catch(e){console.error("[monitor] scan failed; cursor retained:",e);}await sleep(Number(process.env.POLL_INTERVAL_MS??4000));}}
main().catch(e=>{console.error("[fatal]",e);process.exit(1);});
for(const signal of ["SIGINT","SIGTERM"] as const)process.on(signal,async()=>{await sql.end({timeout:5});process.exit(0);});