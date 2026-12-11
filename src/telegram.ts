import TelegramBot from "node-telegram-bot-api";
import { counts, launches, subscribe, subscribers, unsubscribe } from "./db.js";
const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) throw new Error("TELEGRAM_BOT_TOKEN is required");
export const bot = new TelegramBot(token,{polling:true});
const channel = process.env.TELEGRAM_CHANNEL_ID;
const admins = new Set((process.env.TELEGRAM_ADMIN_IDS ?? "").split(",").map(x=>x.trim()).filter(Boolean));
const esc = (s:string) => s.replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]!));
export async function broadcast(message:string) {
 if(channel) try { await bot.sendMessage(channel,message,{parse_mode:"HTML",disable_web_page_preview:true}); } catch(e) { console.error("[telegram] channel:",e); }
 for(const id of subscribers()) try { await bot.sendMessage(id,message,{parse_mode:"HTML",disable_web_page_preview:true}); } catch(e) { console.error("[telegram] DM "+id+":",e); }
}
export function launchAlert(x:{name:string;symbol:string;token:string;creator:string;poolId:string;seed:string;tx:string}) {
 const tokenUrl=process.env.MONTRA_TOKEN_URL_TEMPLATE?.replaceAll("{address}",x.token);
 const txUrl=process.env.ELYSIUM_TX_URL_TEMPLATE?.replaceAll("{hash}",x.tx);
 return ["🚀 <b>NEW MONTRA TOKEN + LIQUIDITY</b>","", "🪙 <b>"+esc(x.name)+"</b> ($"+esc(x.symbol)+")","📄 Contract: <code>"+esc(x.token)+"</code>","👤 Creator: <code>"+esc(x.creator)+"</code>","💧 Initial seed: <b>confirmed</b> · "+esc(x.seed)+" raw liquidity units","🧩 Pool: <code>"+esc(x.poolId)+"</code>","",tokenUrl?"🔎 <a href=\""+esc(tokenUrl)+"\">View token</a>":"🌐 Montra Launch",txUrl?"🔗 <a href=\""+esc(txUrl)+"\">View transaction</a>":"", "📋 TX: <code>"+esc(x.tx)+"</code>"].filter(Boolean).join("\n");
}
export function liquidityAlert(x:{name:string;symbol:string;token:string;poolId:string;sender:string;delta:string;tx:string}) {
 const txUrl=process.env.ELYSIUM_TX_URL_TEMPLATE?.replaceAll("{hash}",x.tx);
 return ["💧 <b>LIQUIDITY POSITION ADDED</b>","", "🪙 <b>"+esc(x.name)+"</b> ($"+esc(x.symbol)+")","📄 Contract: <code>"+esc(x.token)+"</code>","➕ Liquidity delta: <b>"+esc(x.delta)+" raw units</b>","📨 Position caller: <code>"+esc(x.sender)+"</code>","🧩 Pool: <code>"+esc(x.poolId)+"</code>","", "Note: liquidity units are not a HYPE/USD valuation.",txUrl?"🔗 <a href=\""+esc(txUrl)+"\">View transaction</a>":"📋 TX: <code>"+esc(x.tx)+"</code>"].join("\n");
}
export const notifyLaunch = (x:Parameters<typeof launchAlert>[0]) => broadcast(launchAlert(x));
export const notifyLiquidity = (x:Parameters<typeof liquidityAlert>[0]) => broadcast(liquidityAlert(x));
bot.onText(/^\/start(?:@\w+)?$/,async m=>{subscribe(String(m.chat.id));await bot.sendMessage(m.chat.id,"🚨 Subscribed to Montra Liquidity Radar. Use /latest, /stats, /stop or /help.");});
bot.onText(/^\/stop(?:@\w+)?$/,async m=>{unsubscribe(String(m.chat.id));await bot.sendMessage(m.chat.id,"Unsubscribed. Send /start to rejoin.");});
bot.onText(/^\/latest(?:@\w+)?$/,async m=>{const rows=launches().slice(0,8);await bot.sendMessage(m.chat.id,rows.length?rows.map((x,i)=>(i+1)+". "+x.name+" ($"+x.symbol+")\n"+x.token).join("\n\n"):"No launches recorded yet.");});
bot.onText(/^\/stats(?:@\w+)?$/,async m=>{const s=counts();await bot.sendMessage(m.chat.id,"📡 Montra Liquidity Radar\nLaunches tracked: "+s.launches+"\nPrivate subscribers: "+s.subscribers);});
bot.onText(/^\/help(?:@\w+)?$/,async m=>{await bot.sendMessage(m.chat.id,"/start — subscribe\n/stop — unsubscribe\n/latest — recent launches\n/stats — tracker stats\n/help — commands");});
bot.onText(/^\/broadcast_test(?:@\w+)?$/,async m=>{if(admins.has(String(m.from?.id))) await bot.sendMessage(m.chat.id,"✅ Telegram bot is online.");});
bot.on("polling_error",e=>console.error("[telegram] polling:",e.message));
