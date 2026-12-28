import postgres from "postgres";
const url=process.env.DATABASE_URL;
if(!url) throw new Error("DATABASE_URL is required (Postgres/Neon)");
export const sql=postgres(url,{max:1,idle_timeout:20,connect_timeout:15,ssl:"require"});
let schemaReady:Promise<void>|undefined;
export function ensureSchema(){
 schemaReady??=(async()=>{
  await sql.unsafe("CREATE TABLE IF NOT EXISTS radar_state (key TEXT PRIMARY KEY,value TEXT NOT NULL)");
  await sql.unsafe("CREATE TABLE IF NOT EXISTS radar_launches (pool_id TEXT PRIMARY KEY,token TEXT NOT NULL,creator TEXT NOT NULL,name TEXT NOT NULL,symbol TEXT NOT NULL,tx_hash TEXT NOT NULL,block_number NUMERIC(78,0) NOT NULL,seed_liquidity TEXT NOT NULL,launch_alert_sent BOOLEAN NOT NULL DEFAULT FALSE)");
  await sql.unsafe("ALTER TABLE radar_launches ADD COLUMN IF NOT EXISTS launch_alert_sent BOOLEAN NOT NULL DEFAULT FALSE");
  await sql.unsafe("CREATE TABLE IF NOT EXISTS radar_processed (event_key TEXT PRIMARY KEY,tx_hash TEXT NOT NULL,block_number NUMERIC(78,0) NOT NULL)");
  await sql.unsafe("CREATE TABLE IF NOT EXISTS radar_subscribers (chat_id TEXT PRIMARY KEY,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),launch_alerts BOOLEAN NOT NULL DEFAULT TRUE,liquidity_alerts BOOLEAN NOT NULL DEFAULT TRUE)");
  await sql.unsafe("ALTER TABLE radar_subscribers ADD COLUMN IF NOT EXISTS launch_alerts BOOLEAN NOT NULL DEFAULT TRUE");
  await sql.unsafe("ALTER TABLE radar_subscribers ADD COLUMN IF NOT EXISTS liquidity_alerts BOOLEAN NOT NULL DEFAULT TRUE");
  await sql.unsafe("CREATE TABLE IF NOT EXISTS radar_users (chat_id TEXT PRIMARY KEY,first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
  await sql.unsafe("CREATE TABLE IF NOT EXISTS radar_onboarding (chat_id TEXT PRIMARY KEY,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
  await sql.unsafe("CREATE TABLE IF NOT EXISTS radar_notifications (event_key TEXT NOT NULL,chat_id TEXT NOT NULL,kind TEXT NOT NULL,message TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),last_error TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),sent_at TIMESTAMPTZ,PRIMARY KEY(event_key,chat_id))");
  await sql.unsafe("CREATE INDEX IF NOT EXISTS radar_notifications_pending_idx ON radar_notifications(status,next_attempt_at)");
  await sql.unsafe("INSERT INTO radar_users(chat_id,first_seen_at,last_seen_at) SELECT chat_id,created_at,created_at FROM radar_subscribers ON CONFLICT(chat_id) DO NOTHING");
 })(); return schemaReady;
}
export async function state(key:string){await ensureSchema();const r=await sql`SELECT value FROM radar_state WHERE key=${key}`;return r[0]?.value as string|undefined;}
export async function setState(key:string,value:string){await ensureSchema();await sql`INSERT INTO radar_state(key,value) VALUES(${key},${value}) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;}
export async function seen(key:string){await ensureSchema();const r=await sql`SELECT 1 FROM radar_processed WHERE event_key=${key} LIMIT 1`;return r.length>0;}
export async function mark(key:string,tx:string,block:bigint){await ensureSchema();await sql`INSERT INTO radar_processed(event_key,tx_hash,block_number) VALUES(${key},${tx},${block.toString()}) ON CONFLICT DO NOTHING`;}
export async function saveLaunch(x:{poolId:string;token:string;creator:string;name:string;symbol:string;txHash:string;blockNumber:bigint;seedLiquidity:string}){await ensureSchema();await sql`INSERT INTO radar_launches(pool_id,token,creator,name,symbol,tx_hash,block_number,seed_liquidity) VALUES(${x.poolId},${x.token},${x.creator},${x.name},${x.symbol},${x.txHash},${x.blockNumber.toString()},${x.seedLiquidity}) ON CONFLICT(pool_id) DO NOTHING`;}
export async function launches(){await ensureSchema();return await sql`SELECT pool_id AS "poolId",token,creator,name,symbol,tx_hash AS "txHash",block_number::text AS "blockNumber" FROM radar_launches ORDER BY block_number DESC` as unknown as Array<{poolId:string;token:string;creator:string;name:string;symbol:string;txHash:string;blockNumber:string}>;}
export async function launchForPool(id:string){await ensureSchema();const r=await sql`SELECT pool_id AS "poolId",token,creator,name,symbol,tx_hash AS "txHash",block_number::text AS "blockNumber",seed_liquidity AS "seedLiquidity" FROM radar_launches WHERE lower(pool_id)=lower(${id}) LIMIT 1`;return r[0] as {poolId:string;token:string;creator:string;name:string;symbol:string;txHash:string;blockNumber:string;seedLiquidity:string}|undefined;}
export async function launchAlertSent(id:string){await ensureSchema();const r=await sql`SELECT launch_alert_sent FROM radar_launches WHERE lower(pool_id)=lower(${id}) LIMIT 1`;return Boolean(r[0]?.launch_alert_sent);}
export async function markLaunchAlertSent(id:string){await ensureSchema();await sql`UPDATE radar_launches SET launch_alert_sent=TRUE WHERE lower(pool_id)=lower(${id})`;}
export async function trackUser(id:string){await ensureSchema();await sql`INSERT INTO radar_users(chat_id) VALUES(${id}) ON CONFLICT(chat_id) DO UPDATE SET last_seen_at=NOW()`;}
export async function subscribe(id:string){await ensureSchema();await sql`INSERT INTO radar_subscribers(chat_id) VALUES(${id}) ON CONFLICT(chat_id) DO NOTHING`;}
export async function unsubscribe(id:string){await ensureSchema();await sql`DELETE FROM radar_subscribers WHERE chat_id=${id}`;}
export async function forgetUser(id:string){await ensureSchema();await sql`DELETE FROM radar_subscribers WHERE chat_id=${id}`;await sql`DELETE FROM radar_users WHERE chat_id=${id}`;await sql`DELETE FROM radar_onboarding WHERE chat_id=${id}`;}
export async function claimFirstStart(id:string){await ensureSchema();const rows=await sql`INSERT INTO radar_onboarding(chat_id) VALUES(${id}) ON CONFLICT(chat_id) DO NOTHING RETURNING chat_id`;return rows.length>0;}
export async function setAlertPreference(id:string,kind:"launch"|"liquidity",enabled:boolean){await ensureSchema();const column=kind==="launch"?"launch_alerts":"liquidity_alerts";await sql.unsafe(`UPDATE radar_subscribers SET ${column}=$1 WHERE chat_id=$2`,[enabled,id]);}
export async function subscribers(kind?:"launch"|"liquidity"){await ensureSchema();const column=kind==="launch"?"launch_alerts":kind==="liquidity"?"liquidity_alerts":null;const r=column?await sql.unsafe(`SELECT chat_id FROM radar_subscribers WHERE ${column}=TRUE ORDER BY created_at`):await sql`SELECT chat_id FROM radar_subscribers ORDER BY created_at`;return r.map(x=>String(x.chat_id));}
export async function counts(){await ensureSchema();const r=await sql`SELECT (SELECT COUNT(*) FROM radar_launches)::int AS launches,(SELECT COUNT(*) FROM radar_subscribers)::int AS subscribers,(SELECT COUNT(*) FROM radar_users)::int AS users,(SELECT COUNT(*) FROM radar_users WHERE last_seen_at>=NOW()-INTERVAL '30 days')::int AS active_30d`;return {launches:Number(r[0].launches),subscribers:Number(r[0].subscribers),users:Number(r[0].users),active30d:Number(r[0].active_30d)};}

export async function enqueueNotifications(eventKey:string,kind:"launch"|"liquidity",message:string){
 await ensureSchema();
 const column=kind==="launch"?"launch_alerts":"liquidity_alerts";
 const rows=await sql.unsafe(`INSERT INTO radar_notifications(event_key,chat_id,kind,message) SELECT $1,chat_id,$2,$3 FROM radar_subscribers WHERE ${column}=TRUE ON CONFLICT(event_key,chat_id) DO NOTHING RETURNING chat_id`,[eventKey,kind,message]);
 return rows.length;
}
export async function pendingNotifications(limit=50){
 await ensureSchema();
 return await sql`SELECT event_key AS "eventKey",chat_id AS "chatId",message,attempts FROM radar_notifications WHERE status='pending' AND next_attempt_at<=NOW() ORDER BY created_at LIMIT ${limit}` as unknown as Array<{eventKey:string;chatId:string;message:string;attempts:number}>;
}
export async function markNotificationDelivered(eventKey:string,chatId:string){
 await ensureSchema();
 await sql`UPDATE radar_notifications SET status='sent',sent_at=NOW(),last_error=NULL WHERE event_key=${eventKey} AND chat_id=${chatId}`;
}
export async function markNotificationFailed(eventKey:string,chatId:string,error:string){
 await ensureSchema();
 await sql`UPDATE radar_notifications SET attempts=attempts+1,last_error=${error.slice(0,500)},next_attempt_at=NOW()+make_interval(secs=>LEAST(3600,(2 ^ LEAST(attempts,10))::int)) WHERE event_key=${eventKey} AND chat_id=${chatId} AND status='pending'`;
}
export async function notificationStats(){
 await ensureSchema();
 const r=await sql`SELECT COUNT(*) FILTER(WHERE status='pending')::int AS pending,COUNT(*) FILTER(WHERE status='sent')::int AS sent,COALESCE(SUM(attempts),0)::int AS attempts FROM radar_notifications`;
 return {pending:Number(r[0].pending),sent:Number(r[0].sent),attempts:Number(r[0].attempts)};
}
