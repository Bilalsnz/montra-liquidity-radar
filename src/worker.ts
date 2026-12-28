import "dotenv/config";
import {client} from "./chain.js";
import {ensureSchema,sql,setState,state} from "./db.js";
import {runMonitorOnce} from "./monitor.js";
import {flushNotifications} from "./telegram.js";
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
let lastHeartbeat=0;
let lastError="";
async function heartbeat(){
  if(Date.now()-lastHeartbeat<60000)return;
  try{await setState("worker_heartbeat",String(Date.now()));lastHeartbeat=Date.now();}
  catch(e){console.error("[worker] heartbeat write failed:",e);}
}
async function main(){
  console.log("[worker] booting",{region:process.env.VERCEL_REGION??"local"});
  await ensureSchema();
  lastError=(await state("worker_last_error"))??"";
  console.log("[worker] database ready; checking Elysium RPC");
  const id=await client.getChainId();
  if(id!==Number(process.env.CHAIN_ID??99901))throw new Error("Wrong RPC chain ID: "+id);
  await setState("worker_heartbeat",String(Date.now()));
  lastHeartbeat=Date.now();
  console.log("📡 Montra Liquidity Radar worker online · Elysium",id);
  while(true){
    try{
      await flushNotifications();
      const r=await runMonitorOnce();
      if(r.processed && lastError){await setState("worker_last_error","");lastError="";}
      if(r.processed)console.log("[monitor] scanned",r.from,"→",r.to);
    }catch(e){
      console.error("[monitor] scan failed; cursor retained:",e);
      const message=String(e).slice(0,400);
      if(message!==lastError){try{await setState("worker_last_error",message);lastError=message;}catch(writeError){console.error("[worker] error state write failed:",writeError);}}
    }
    await heartbeat();
    await sleep(Number(process.env.POLL_INTERVAL_MS??4000));
  }
}
main().catch(e=>{console.error("[fatal]",e);process.exit(1);});
for(const signal of ["SIGINT","SIGTERM"] as const)process.on(signal,async()=>{await sql.end({timeout:5});process.exit(0);});