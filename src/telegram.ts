import {counts,launches,subscribe,unsubscribe,forgetUser,setAlertPreference,trackUser,claimFirstStart,state,enqueueNotifications,pendingNotifications,markNotificationDelivered,markNotificationFailed,notificationStats} from "./db.js";
import {basketAssets,basketStatus} from "./elix.js";
const token=process.env.TELEGRAM_BOT_TOKEN;
if(!token) throw new Error("TELEGRAM_BOT_TOKEN is required");
const api="https://api.telegram.org/bot"+token;
const admins=new Set((process.env.TELEGRAM_ADMIN_IDS??"").split(",").map(x=>x.trim()).filter(Boolean));
const tradeUrl=(address:string)=>"https://montramarkets.xyz/token/"+encodeURIComponent(address.toLowerCase());
const esc=(s:string)=>s.replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]!));
export async function sendMessage(chatId:string|number,text:string,replyMarkup?:Record<string,unknown>){
 const r=await fetch(api+"/sendMessage",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:chatId,text,parse_mode:"HTML",disable_web_page_preview:true,...(replyMarkup?{reply_markup:replyMarkup}:{})})});
 const j=await r.json() as {ok:boolean;description?:string};
 if(!r.ok||!j.ok) throw new Error(j.description??"Telegram sendMessage failed");
}
let flushing=false;
export async function flushNotifications(){
 if(flushing)return;
 flushing=true;
 try{
  const rows=await pendingNotifications(50);
  for(const row of rows){
   try{await sendMessage(row.chatId,row.message);await markNotificationDelivered(row.eventKey,row.chatId);}
   catch(error){const message=String(error);console.error("[telegram] delivery failed; queued for retry",row.chatId,message);await markNotificationFailed(row.eventKey,row.chatId,message);}
  }
 }finally{flushing=false;}
}
export async function broadcast(eventKey:string,message:string,kind:"launch"|"liquidity"){
 const queued=await enqueueNotifications(eventKey,kind,message);
 console.log("[telegram] notification queued",kind,eventKey,"recipients",queued);
 await flushNotifications();
 return queued;
}
export function launchAlert(x:{name:string;symbol:string;token:string;creator:string;poolId:string;seed:string;tx:string;liquidityUsd:number|null;minimumUsd:number}){
 const tokenUrl=process.env.MONTRA_TOKEN_URL_TEMPLATE?.replaceAll("{address}",x.token);
 const txUrl=process.env.ELYSIUM_TX_URL_TEMPLATE?.replaceAll("{hash}",x.tx);
 return ["🧭 <b>ELIX · NEW MONTRA TOKEN DETECTED</b>","","🪙 <b>"+esc(x.name)+"</b> ($"+esc(x.symbol)+")","📄 Contract: <code>"+esc(x.token)+"</code>","👤 Creator: <code>"+esc(x.creator)+"</code>","💧 Pool liquidity: <b>"+(x.liquidityUsd===null?"not available yet":"$"+x.liquidityUsd.toFixed(2))+"</b>","🧩 Pool: <code>"+esc(x.poolId)+"</code>","","🛒 <a href=\""+tradeUrl(x.token)+"\">Trade on Montra</a>",tokenUrl?"🔎 <a href=\""+esc(tokenUrl)+"\">View token</a>":"",txUrl?"🔗 <a href=\""+esc(txUrl)+"\">View transaction</a>":"","📋 TX: <code>"+esc(x.tx)+"</code>"].filter(Boolean).join("\n");
}
export function liquidityAlert(x:{name:string;symbol:string;token:string;poolId:string;sender:string;delta:string;tx:string;liquidityUsd:number;minimumUsd:number}){
 const txUrl=process.env.ELYSIUM_TX_URL_TEMPLATE?.replaceAll("{hash}",x.tx);
 return ["💧 <b>ELIX · LIQUIDITY THRESHOLD MET</b>","","🪙 <b>"+esc(x.name)+"</b> ($"+esc(x.symbol)+")","📄 Contract: <code>"+esc(x.token)+"</code>","📊 Current pool liquidity: <b>$"+x.liquidityUsd.toFixed(2)+"</b> (minimum $"+x.minimumUsd.toFixed(0)+")","➕ Liquidity delta: <b>"+esc(x.delta)+" raw units</b>","📨 Position caller: <code>"+esc(x.sender)+"</code>","🧩 Pool: <code>"+esc(x.poolId)+"</code>","","🛒 <a href=\""+tradeUrl(x.token)+"\">Trade on Montra</a>",txUrl?"🔗 <a href=\""+esc(txUrl)+"\">View transaction</a>":"📋 TX: <code>"+esc(x.tx)+"</code>"].join("\n");
}
export const notifyLaunch=(eventKey:string,x:Parameters<typeof launchAlert>[0])=>broadcast(eventKey,launchAlert(x),"launch");
export const notifyLiquidity=(eventKey:string,x:Parameters<typeof liquidityAlert>[0])=>broadcast(eventKey,liquidityAlert(x),"liquidity");
function formatIndex():string{
 const assets=basketAssets();
 if(!assets.length)return "🧭 <b>ELIX · Elysium Liquidity Index</b>\n\nThe Composite basket has not been published yet. We will show verified holdings and weights here once the Montra Composite is created and its configuration is confirmed.\n\nNo token constituents or performance figures are being assumed.";
 return "🧭 <b>ELIX · Elysium Liquidity Index</b>\n<i>Configured basket preview · not proof of an on-chain Composite</i>\n\n"+assets.map(a=>"• <b>"+esc(a.name)+" ($"+esc(a.symbol)+")</b> — "+a.weight.toFixed(2)+"%\n<code>"+esc(a.address)+"</code>").join("\n\n")+"\n\nWeights total 100%. Verify the published Montra Composite before treating this as the live basket.";
}
export async function handleTelegramUpdate(update:any){
 const m=update?.message;
 if(!m?.chat?.id||typeof m.text!=="string") return;
 const id=String(m.chat.id);
 await trackUser(id);
 const parts=m.text.trim().split(/\s+/);
 const cmd=parts[0].split("@")[0].toLowerCase();
 if(cmd==="/start"){
  await subscribe(id);
  const firstStart=await claimFirstStart(id);
  if(firstStart){
   await sendMessage(id,"🧩 <b>Welcome to Montra Liquidity Radar</b>\n\n<b>Start with Composites.</b> Explore how Montra fixed-basket assets work, inspect our transparent ELIX research basket, and see what is verified versus still proposed.\n\nThis bot also monitors new Montra token launches and liquidity events on Elysium.\n\n<b>1.</b> Explore the Composites app.\n<b>2.</b> Send /composites for the basket guide and project status.\n<b>3.</b> Use /alerts to manage launch and liquidity notifications.\n\n<i>Transparency note: ELIX Core 4 is a research proposal, not a deployed Composite. We never present estimated NAV, returns or on-chain holdings as live without verification.</i>\n\n/status — worker and delivery health\n/latest — recent token launches\n/help — all commands",{inline_keyboard:[[{text:"🧩 Explore Montra Composites",url:"https://composites.montramarkets.xyz"}],[{text:"📊 Open ELIX Composite guide",url:"https://t.me/MontraLiquidityRadarBot?start=composites"}]]});
  }else if(parts[1]?.toLowerCase()==="composites"){
   await sendMessage(id,formatIndex()+"\\n\\n🧩 <b>Explore Montra Composites</b>\\n<a href=\\"https://composites.montramarkets.xyz\\">Open the official Composites app</a>\\n\\nA share is minted/redeemed in kind from its fixed recipe. Secondary-pool prices can diverge from basket value; compare the pool price with the underlying value before acting.");
  }else{
   await sendMessage(id,"🧭 <b>Welcome back to Montra Liquidity Radar</b>\\n\\nYour launch and liquidity alerts are active. Use /composites to explore the Composite tracker, /alerts to manage notifications, or /status to check worker health.\\n\\n/latest — recent launches\\n/help — all commands");
  }
 }
 } else if(cmd==="/stop"){
  await unsubscribe(id);
  await sendMessage(id,"You are unsubscribed from ELIX alerts. Your Telegram chat ID remains in a usage record so aggregate unique-chat statistics stay accurate; message text is not stored. Send /start to subscribe again.");
 } else if(cmd==="/alerts"&&parts.length===3){
  const kind=parts[1],value=parts[2].toLowerCase();
  if((kind!=="launches"&&kind!=="liquidity")||(value!=="on"&&value!=="off")){
   await sendMessage(id,"Use /alerts launches on|off or /alerts liquidity on|off.");
  } else {
   await setAlertPreference(id,kind==="launches"?"launch":"liquidity",value==="on");
   await sendMessage(id,"✅ "+kind+" alerts turned "+value+".");
  }
 } else if(cmd==="/alerts"){
  await sendMessage(id,"🔔 <b>ELIX alert controls</b>\n/alerts launches on — new launches + initial seed\n/alerts launches off — mute launch alerts\n/alerts liquidity on — added-liquidity alerts\n/alerts liquidity off — mute added-liquidity alerts");
 } else if(cmd==="/forgetme"){
  await forgetUser(id);
  await sendMessage(id,"Your ELIX subscription and usage record have been deleted. Send /start if you want to use the bot again.");
 } else if(cmd==="/status"){
  const heartbeat=await state("worker_heartbeat");
  const lastError=await state("worker_last_error");
  const lastScan=await state("last_successful_scan");
  const lastBlock=await state("last_scanned_block");
  const activeRpc=await state("rpc_configured");
  const delivery=await notificationStats();
  const blockRange=await state("current_block_range");
  const stamp=heartbeat?Number(heartbeat):NaN;
  const age=Number.isFinite(stamp)?Math.max(0,Math.floor((Date.now()-stamp)/1000)):null;
  const online=age!==null&&age<120;
  await sendMessage(id,"🛰️ <b>ELIX worker status</b>\\nWorker: <b>"+(online?"ONLINE":"NOT CONFIRMED")+"</b>\\nLast heartbeat: "+(age===null?"not recorded":age+" seconds ago")+"\\nLast successful scan: "+esc(lastScan??"NONE")+"\\nLast scanned block: "+esc(lastBlock??"UNKNOWN")+"\\nConfigured RPC: "+esc(activeRpc??"UNKNOWN")+"\\nBlock range: "+esc(blockRange??"UNKNOWN")+(lastError?"\\nLast scan error: <code>"+esc(lastError)+"</code>":"\\nLast scan error: none recorded")+"\\n\\n📨 <b>Telegram delivery</b>\\nPending/retrying: "+delivery.pending+"\\nDelivered: "+delivery.sent+"\\nRetry attempts: "+delivery.attempts);
 } else if(cmd==="/nav"||cmd==="/premium"){
  await sendMessage(id,cmd==="/nav"?"<b>Composite NAV — UNAVAILABLE</b>\nVerified on-chain weights and current constituent prices are not connected. No NAV is estimated.\nhttps://composites.montramarkets.xyz":"<b>Composite premium/discount — UNAVAILABLE</b>\nRequires verified NAV and a fresh secondary-pool quote.\nhttps://composites.montramarkets.xyz");
 } else if(cmd==="/mint"||cmd==="/redeem"){
  await sendMessage(id,(cmd==="/mint"?"<b>In-kind minting</b>\nDeposit the fixed recipe's underlying assets to mint shares.":"<b>In-kind redemption</b>\nRedeem shares for the underlying assets according to the fixed recipe.")+"\nOfficial app: https://composites.montramarkets.xyz");
 } else if(cmd==="/index"||cmd==="/basket"||cmd==="/composites"){
  await sendMessage(id,formatIndex()+"\n\n🧩 <b>Explore Montra Composites</b>\n<a href=\"https://composites.montramarkets.xyz\">Open the official Composites app</a>\n\nA share is minted/redeemed in kind from its fixed recipe. Secondary-pool prices can diverge from basket value; compare the pool price with the underlying value before acting.");
 } else if(cmd==="/methodology"){
  await sendMessage(id,"📐 <b>ELIX basket methodology</b>\n\nThe proposed index screens Elysium ecosystem assets using observable liquidity, trading activity, holder activity and ecosystem relevance. The initial target is a transparent fixed basket with published weights totaling 100%.\n\nConstituents and weights will only be called live after the Montra Composite is actually created and verified. No automatic rebalancing is claimed.");
 } else if(cmd==="/performance"){
  await sendMessage(id,basketStatus()==="CONFIGURED"?"📊 Basket configuration is present, but verified Composite NAV and historical performance are not yet connected. We will not invent returns.":"📊 ELIX performance tracking starts after the Montra Composite is published and a reliable price/NAV source is connected. No returns are being fabricated.");
 } else if(cmd==="/latest"){
  const rows=(await launches()).slice(0,8);
  await sendMessage(id,rows.length?rows.map((x,i)=>(i+1)+". "+esc(x.name)+" ($"+esc(x.symbol)+")\n<code>"+esc(x.token)+"</code>").join("\n\n"):"No launches recorded yet.");
 } else if(cmd==="/summary"){
  const s=await counts(),rows=(await launches()).slice(0,5);
  await sendMessage(id,"📊 <b>ELIX network summary</b>\nTracked launches: "+s.launches+"\nActive subscribers: "+s.subscribers+"\n\n<b>Latest launches</b>\n"+(rows.length?rows.map((x,i)=>(i+1)+". "+esc(x.name)+" ($"+esc(x.symbol)+")").join("\n"):"No launches yet."));
 } else if(cmd==="/stats"){
  const s=await counts();
  await sendMessage(id,"📡 <b>ELIX usage</b>\nUnique chats seen: "+s.users+"\nActive in last 30 days: "+s.active30d+"\nCurrently subscribed: "+s.subscribers+"\nLaunches tracked: "+s.launches);
 } else if(cmd==="/help"){
  await sendMessage(id,"🧭 <b>ELIX commands</b>\n/start — subscribe\n/stop — unsubscribe\n/alerts — notification settings\n/composites — Composite publication status\n/basket — configured basket preview (not on-chain verification)\n/nav — verified NAV status\n/premium — pool premium/discount status\n/mint — minting guide\n/redeem — redemption guide\n/index — index status\n/status — monitor worker health\n/forgetme — delete your usage and subscription records\n/methodology — selection rules\n/performance — verified performance status\n/summary — network activity\n/latest — recent launches\n/stats — aggregate usage stats\n/help — commands");
 } else if(cmd==="/broadcast_test"&&admins.has(String(m.from?.id))){
  await sendMessage(id,"✅ ELIX Telegram webhook is online.");
 }
}
