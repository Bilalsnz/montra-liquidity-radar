import {counts,launches,subscribe,subscribers,unsubscribe,setAlertPreference} from "./db.js";
const token=process.env.TELEGRAM_BOT_TOKEN;
if(!token) throw new Error("TELEGRAM_BOT_TOKEN is required");
const api="https://api.telegram.org/bot"+token;
const admins=new Set((process.env.TELEGRAM_ADMIN_IDS??"").split(",").map(x=>x.trim()).filter(Boolean));
const tradeUrl=(address:string)=>"https://montramarkets.xyz/token/"+encodeURIComponent(address.toLowerCase());
const esc=(s:string)=>s.replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]!));
export async function sendMessage(chatId:string|number,text:string){
 const r=await fetch(api+"/sendMessage",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:chatId,text,parse_mode:"HTML",disable_web_page_preview:true})});
 const j=await r.json() as {ok:boolean;description?:string};
 if(!r.ok||!j.ok) throw new Error(j.description??"Telegram sendMessage failed");
}
export async function broadcast(message:string,kind:"launch"|"liquidity"){
 const ids=await subscribers(kind);
 const results=await Promise.allSettled(ids.map(id=>sendMessage(id,message)));
 results.forEach((r,i)=>{if(r.status==="rejected") console.error("[telegram] delivery to",ids[i],r.reason);});
}
export function launchAlert(x:{name:string;symbol:string;token:string;creator:string;poolId:string;seed:string;tx:string;liquidityUsd:number;minimumUsd:number}){
 const tokenUrl=process.env.MONTRA_TOKEN_URL_TEMPLATE?.replaceAll("{address}",x.token);
 const txUrl=process.env.ELYSIUM_TX_URL_TEMPLATE?.replaceAll("{hash}",x.tx);
 return ["🚀 <b>NEW MONTRA TOKEN + LIQUIDITY</b>","","🪙 <b>"+esc(x.name)+"</b> ($"+esc(x.symbol)+")","📄 Contract: <code>"+esc(x.token)+"</code>","👤 Creator: <code>"+esc(x.creator)+"</code>","💧 Pool liquidity: <b>$"+x.liquidityUsd.toFixed(2)+"</b> (minimum $"+x.minimumUsd.toFixed(0)+")","🧩 Pool: <code>"+esc(x.poolId)+"</code>","", "🛒 <a href=\""+tradeUrl(x.token)+"\">Trade on Montra</a>",tokenUrl?"🔎 <a href=\""+esc(tokenUrl)+"\">View token</a>":"",txUrl?"🔗 <a href=\""+esc(txUrl)+"\">View transaction</a>":"","📋 TX: <code>"+esc(x.tx)+"</code>"].filter(Boolean).join("\n");
}
export function liquidityAlert(x:{name:string;symbol:string;token:string;poolId:string;sender:string;delta:string;tx:string;liquidityUsd:number;minimumUsd:number}){
 const txUrl=process.env.ELYSIUM_TX_URL_TEMPLATE?.replaceAll("{hash}",x.tx);
 return ["💧 <b>MONTRA LIQUIDITY THRESHOLD MET</b>","","🪙 <b>"+esc(x.name)+"</b> ($"+esc(x.symbol)+")","📄 Contract: <code>"+esc(x.token)+"</code>","📊 Current pool liquidity: <b>$"+x.liquidityUsd.toFixed(2)+"</b> (minimum $"+x.minimumUsd.toFixed(0)+")","➕ Liquidity delta: <b>"+esc(x.delta)+" raw units</b>","📨 Position caller: <code>"+esc(x.sender)+"</code>","🧩 Pool: <code>"+esc(x.poolId)+"</code>","","🛒 <a href=\""+tradeUrl(x.token)+"\">Trade on Montra</a>",txUrl?"🔗 <a href=\""+esc(txUrl)+"\">View transaction</a>":"📋 TX: <code>"+esc(x.tx)+"</code>"].join("\n");
}
export const notifyLaunch=(x:Parameters<typeof launchAlert>[0])=>broadcast(launchAlert(x),"launch");
export const notifyLiquidity=(x:Parameters<typeof liquidityAlert>[0])=>broadcast(liquidityAlert(x),"liquidity");
export async function handleTelegramUpdate(update:any){
 const m=update?.message;
 if(!m?.chat?.id||typeof m.text!=="string") return;
 const id=String(m.chat.id);
 const parts=m.text.trim().split(/\s+/);
 const cmd=parts[0].split("@")[0];
 if(cmd==="/start"){
  await subscribe(id);
  await sendMessage(id,"🚨 Subscribed to Montra Liquidity Radar.\n\nUse /alerts to manage notifications.\n/summary — recent activity\n/latest — recent launches\n/stats — tracker stats\n/stop — unsubscribe");
 } else if(cmd==="/stop"){
  await unsubscribe(id);
  await sendMessage(id,"Unsubscribed. Send /start to rejoin.");
 } else if(cmd==="/alerts"&&parts.length===3){
  const kind=parts[1],value=parts[2].toLowerCase();
  if((kind!=="launches"&&kind!=="liquidity")||(value!=="on"&&value!=="off")){
   await sendMessage(id,"Use /alerts launches on|off or /alerts liquidity on|off.");
  } else {
   await setAlertPreference(id,kind==="launches"?"launch":"liquidity",value==="on");
   await sendMessage(id,"✅ "+kind+" alerts turned "+value+".");
  }
 } else if(cmd==="/alerts"){
  await sendMessage(id,"🔔 Alert controls\n/alerts launches on — new launches + initial seed\n/alerts launches off — mute launch alerts\n/alerts liquidity on — added-liquidity alerts\n/alerts liquidity off — mute added-liquidity alerts");
 } else if(cmd==="/latest"){
  const rows=(await launches()).slice(0,8);
  await sendMessage(id,rows.length?rows.map((x,i)=>(i+1)+". "+esc(x.name)+" ($"+esc(x.symbol)+")\n<code>"+esc(x.token)+"</code>").join("\n\n"):"No launches recorded yet.");
 } else if(cmd==="/summary"){
  const s=await counts(),rows=(await launches()).slice(0,5);
  await sendMessage(id,"📊 <b>Radar summary</b>\nTracked launches: "+s.launches+"\nSubscribers: "+s.subscribers+"\n\n<b>Latest launches</b>\n"+(rows.length?rows.map((x,i)=>(i+1)+". "+esc(x.name)+" ($"+esc(x.symbol)+")").join("\n"):"No launches yet."));
 } else if(cmd==="/stats"){
  const s=await counts();
  await sendMessage(id,"📡 Montra Liquidity Radar\nLaunches tracked: "+s.launches+"\nPrivate subscribers: "+s.subscribers);
 } else if(cmd==="/help"){
  await sendMessage(id,"/start — subscribe\n/stop — unsubscribe\n/alerts — notification settings\n/summary — recent activity\n/latest — recent launches\n/stats — tracker stats\n/help — commands");
 } else if(cmd==="/broadcast_test"&&admins.has(String(m.from?.id))){
  await sendMessage(id,"✅ Telegram bot webhook is online.");
 }
}
