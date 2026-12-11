import "dotenv/config";
import { client } from "./chain.js";
import { bot } from "./telegram.js";
import { runMonitor } from "./monitor.js";
async function main() {
 const id=await client.getChainId();
 if(id!==Number(process.env.CHAIN_ID??99901)) throw new Error("Wrong RPC chain ID: "+id);
 const me=await bot.getMe();
 console.log("📡 Montra Liquidity Radar online · Elysium "+id+" · @"+me.username);
 await runMonitor();
}
main().catch(e=>{console.error("[fatal]",e);process.exit(1);});
process.on("SIGINT",()=>{bot.stopPolling();process.exit(0);});
process.on("SIGTERM",()=>{bot.stopPolling();process.exit(0);});
