const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { Pool } = require("pg");
const live = require("./live-data");
const { domains } = require("./independent-databases");

async function backupIndependent() {
  const node = await live.primary();
  if (!node) throw new Error("LIVE_PRIMARY_REQUIRED");
  const dir=path.join(live.root,"database/backups","independent-active-"+Date.now());
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const manifest={createdAt:new Date().toISOString(),consistency:"Per-database repeatable-read snapshots; cross-domain recovery uses durable saga/outbox identities, not a global MVCC snapshot.",databases:[]};
  for(const domain of domains){
    const name="cinema_"+domain,pool=new Pool({connectionString:live.hostUrl(name)}),db=await pool.connect();
    try{
      await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const snapshot=(await db.query("SELECT pg_export_snapshot() id")).rows[0].id;
      const tables=(await db.query("SELECT table_schema,table_name,array_agg(column_name::text ORDER BY ordinal_position) columns FROM information_schema.columns WHERE table_schema=ANY($1) GROUP BY table_schema,table_name ORDER BY table_schema,table_name",[[domain,"deployment_admin"]])).rows;
      const digests=await live.digests(db,tables),file=path.join(dir,name+".dump");
      await live.pipeDocker(["exec","-i",node.container,"pg_dump","-h","/tmp","-U","postgres","-d",name,"-Fc","--no-owner","--snapshot="+snapshot],{output:file+".partial"});
      fs.renameSync(file+".partial",file);await db.query("COMMIT");
      manifest.databases.push({domain,database:name,file:path.basename(file),sha256:crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),tables:digests});
    }catch(error){await db.query("ROLLBACK").catch(()=>{});throw error;}
    finally{db.release();await pool.end();}
  }
  fs.copyFileSync(path.join(live.root,"infra/live/.env"),path.join(dir,"secrets.env"));fs.chmodSync(path.join(dir,"secrets.env"),0o600);
  fs.writeFileSync(path.join(dir,"manifest.json"),JSON.stringify(manifest,null,2)+"\n",{mode:0o600});
  return {directory:dir,databases:manifest.databases.length,tables:manifest.databases.reduce((n,d)=>n+d.tables.length,0)};
}
module.exports={backupIndependent};
