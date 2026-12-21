import postgres from "postgres";
const url=process.env.DATABASE_URL;
if(!url) throw new Error("DATABASE_URL is required (Postgres/Neon)");
export const sql=postgres(url,{max:1,idle_timeout:20,connect_timeout:15,ssl:"require"});
let schemaReady:Promise<void>|undefined;
export function ensureSchema(){
 schemaReady??=(async()=>{
  await sql.unsafe("CREATE TABLE IF NOT EXISTS radar_state (key TEXT PRIMARY KEY,value TEXT NOT NULL)");
  await sql.unsafe("CREATE TABLE IF NOT EXISTS radar_launches (pool_id TEXT PRIMARY KEY,token TEXT NOT NULL,creator TEXT NOT NULL,name TEXT NOT NULL,symbol TEXT NOT NULL,tx_hash TEXT NOT NULL,block_number NUMERIC(78,0) NOT NULL,seed_liquidity TEXT NOT NULL)");
  await sql.unsafe("CREATE TABLE IF NOT EXISTS radar_processed (event_key TEXT PRIMARY KEY,tx_hash TEXT NOT NULL,block_number NUMERIC(78,0) NOT NULL)");
  await sql.unsafe("CREATE TABLE IF NOT EXISTS radar_subscribers (chat_id TEXT PRIMARY KEY,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
 })(); return schemaReady;
}
export async function state(key:string){await ensureSchema();const r=await sql`SELECT value FROM radar_state WHERE key=${key}`;return r[0]?.value as string|undefined;}
export async function setState(key:string,value:string){await ensureSchema();await sql`INSERT INTO radar_state(key,value) VALUES(${key},${value}) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;}
export async function seen(key:string){await ensureSchema();const r=await sql`SELECT 1 FROM radar_processed WHERE event_key=${key} LIMIT 1`;return r.length>0;}
export async function mark(key:string,tx:string,block:bigint){await ensureSchema();await sql`INSERT INTO radar_processed(event_key,tx_hash,block_number) VALUES(${key},${tx},${block.toString()}) ON CONFLICT DO NOTHING`;}
export async function saveLaunch(x:{poolId:string;token:string;creator:string;name:string;symbol:string;txHash:string;blockNumber:bigint;seedLiquidity:string}){await ensureSchema();await sql`INSERT INTO radar_launches(pool_id,token,creator,name,symbol,tx_hash,block_number,seed_liquidity) VALUES(${x.poolId},${x.token},${x.creator},${x.name},${x.symbol},${x.txHash},${x.blockNumber.toString()},${x.seedLiquidity}) ON CONFLICT(pool_id) DO NOTHING`;}
export async function launches(){await ensureSchema();return await sql`SELECT pool_id AS "poolId",token,creator,name,symbol,tx_hash AS "txHash",block_number::text AS "blockNumber" FROM radar_launches ORDER BY block_number DESC` as unknown as Array<{poolId:string;token:string;creator:string;name:string;symbol:string;txHash:string;blockNumber:string}>;}
export async function launchForPool(id:string){await ensureSchema();const r=await sql`SELECT pool_id AS "poolId",token,creator,name,symbol,tx_hash AS "txHash" FROM radar_launches WHERE lower(pool_id)=lower(${id}) LIMIT 1`;return r[0] as {poolId:string;token:string;creator:string;name:string;symbol:string;txHash:string}|undefined;}
export async function subscribe(id:string){await ensureSchema();await sql`INSERT INTO radar_subscribers(chat_id) VALUES(${id}) ON CONFLICT DO NOTHING`;}
export async function unsubscribe(id:string){await ensureSchema();await sql`DELETE FROM radar_subscribers WHERE chat_id=${id}`;}
export async function subscribers(){await ensureSchema();const r=await sql`SELECT chat_id FROM radar_subscribers ORDER BY created_at`;return r.map(x=>String(x.chat_id));}
export async function counts(){await ensureSchema();const r=await sql`SELECT (SELECT COUNT(*) FROM radar_launches)::int AS launches,(SELECT COUNT(*) FROM radar_subscribers)::int AS subscribers`;return {launches:Number(r[0].launches),subscribers:Number(r[0].subscribers)};}