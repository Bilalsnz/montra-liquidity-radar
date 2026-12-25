export type BasketAsset={symbol:string;name:string;address:string;weight:number};
const addressPattern=/^0x[a-fA-F0-9]{40}$/;
export function basketAssets():BasketAsset[]{
 const raw=process.env.ELIX_BASKET_JSON;
 if(!raw)return [];
 try{
  const parsed=JSON.parse(raw) as unknown;
  if(!Array.isArray(parsed))return [];
  const assets=parsed.map((item:any)=>({symbol:String(item.symbol??"").trim().toUpperCase(),name:String(item.name??item.symbol??"").trim(),address:String(item.address??"").trim(),weight:Number(item.weight)}));
  if(assets.length===0||assets.some(a=>!a.symbol||!a.name||!addressPattern.test(a.address)||!Number.isFinite(a.weight)||a.weight<=0))return [];
  const total=assets.reduce((sum,a)=>sum+a.weight,0);
  if(Math.abs(total-100)>0.01)return [];
  if(new Set(assets.map(a=>a.address.toLowerCase())).size!==assets.length)return [];
  return assets;
 }catch{return [];}
}
export function basketStatus(){return basketAssets().length?"CONFIGURED":"NOT_PUBLISHED";}
