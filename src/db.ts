import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
const path = resolve(process.env.DATABASE_PATH ?? "./data/montra-radar.sqlite");
mkdirSync(dirname(path), {recursive:true});
export const db = new Database(path);
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS state(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS launches(pool_id TEXT PRIMARY KEY,token TEXT NOT NULL,creator TEXT NOT NULL,name TEXT NOT NULL,symbol TEXT NOT NULL,tx_hash TEXT NOT NULL,block_number INTEGER NOT NULL,seed_liquidity TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS processed(event_key TEXT PRIMARY KEY,tx_hash TEXT NOT NULL,block_number INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS subscribers(chat_id TEXT PRIMARY KEY);
`);
export const state = (k:string) => (db.prepare("SELECT value FROM state WHERE key=?").get(k) as {value:string}|undefined)?.value;
export const setState = (k:string,v:string) => db.prepare("INSERT INTO state VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(k,v);
export const seen = (k:string) => Boolean(db.prepare("SELECT 1 FROM processed WHERE event_key=?").get(k));
export const mark = (k:string,tx:string,b:bigint) => db.prepare("INSERT OR IGNORE INTO processed VALUES(?,?,?)").run(k,tx,Number(b));
export function saveLaunch(x:{poolId:string;token:string;creator:string;name:string;symbol:string;txHash:string;blockNumber:bigint;seedLiquidity:string}) {
 db.prepare("INSERT OR IGNORE INTO launches VALUES(@poolId,@token,@creator,@name,@symbol,@txHash,@blockNumber,@seedLiquidity)").run({...x,blockNumber:Number(x.blockNumber)});
}
export const launches = () => db.prepare("SELECT pool_id as poolId,token,creator,name,symbol,tx_hash as txHash,block_number as blockNumber FROM launches ORDER BY block_number DESC").all() as Array<{poolId:string;token:string;creator:string;name:string;symbol:string;txHash:string;blockNumber:number}>;
export const launchForPool = (id:string) => db.prepare("SELECT pool_id as poolId,token,creator,name,symbol,tx_hash as txHash FROM launches WHERE lower(pool_id)=lower(?)").get(id) as {poolId:string;token:string;creator:string;name:string;symbol:string;txHash:string}|undefined;
export const subscribe = (id:string) => db.prepare("INSERT OR IGNORE INTO subscribers VALUES(?)").run(id);
export const unsubscribe = (id:string) => db.prepare("DELETE FROM subscribers WHERE chat_id=?").run(id);
export const subscribers = () => (db.prepare("SELECT chat_id FROM subscribers").all() as Array<{chat_id:string}>).map(x=>x.chat_id);
export const counts = () => ({launches:(db.prepare("SELECT COUNT(*) n FROM launches").get() as {n:number}).n,subscribers:(db.prepare("SELECT COUNT(*) n FROM subscribers").get() as {n:number}).n});
