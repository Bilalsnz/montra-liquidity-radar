const token=process.env.TELEGRAM_BOT_TOKEN;
export default async function handler(req:any,res:any){
  if(req.method!=="POST")return res.status(405).send("Method not allowed");
  const secret=process.env.CRON_SECRET;
  if(!secret||req.headers.authorization!=="Bearer "+secret)return res.status(401).send("Unauthorized");
  const webhookSecret=process.env.TELEGRAM_WEBHOOK_SECRET;
  const productionHost=process.env.VERCEL_PROJECT_PRODUCTION_URL||"montra-liquidity-radar.vercel.app";
  if(!token||!webhookSecret)return res.status(500).json({ok:false,error:"Missing required environment variables"});
  const webhookUrl="https://"+productionHost+"/api/telegram";
  const r=await fetch("https://api.telegram.org/bot"+token+"/setWebhook",{
    method:"POST",
    headers:{"content-type":"application/json"},
    body:JSON.stringify({url:webhookUrl,secret_token:webhookSecret,allowed_updates:["message"],drop_pending_updates:false})
  });
  const result=await r.json();
  return res.status(r.ok?200:502).json({webhookUrl,result});
}