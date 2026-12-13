import {DatabaseSync} from 'node:sqlite';
import {readdirSync,statSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';

// Run only on restored copies, before any HTTP server or worker starts.
export function fenceRestoredDatabase(filename,at=Date.now()){
  const db=new DatabaseSync(filename),tables=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name));
  try{
    const integrity=db.prepare('PRAGMA integrity_check').all();if(integrity.some(r=>Object.values(r)[0]!=='ok'))throw Error('恢复库完整性检查失败');
    const kinds=[];db.exec('BEGIN IMMEDIATE');
    try{
      if(tables.has('accounts')&&tables.has('members')&&tables.has('sessions')){
        for(const table of ['session_scopes','session_versions','session_info','sessions'])if(tables.has(table))db.exec('DELETE FROM '+table);
        if(tables.has('account_notices'))db.exec('UPDATE account_notices SET mail_queued=1');
        kinds.push('directory');
      }
      if(tables.has('account_jobs')&&tables.has('account_mail')){
        for(const table of ['account_browsers','account_actions','account_commands'])if(tables.has(table))db.exec('DELETE FROM '+table);
        db.prepare('UPDATE account_tokens SET used=? WHERE used IS NULL').run(at);
        db.exec("UPDATE account_invites SET status='revoked' WHERE status='active'");
        db.prepare("UPDATE account_jobs SET status='failed',error='RESTORE_REVIEW_REQUIRED',lease=NULL,lease_until=NULL,updated=? WHERE status IN ('prepared','queued','running','retry')").run(at);
        db.prepare("UPDATE account_mail SET status=CASE WHEN ref_kind='account_notice' THEN 'uncertain' ELSE 'cancelled' END,payload=CASE WHEN ref_kind='account_notice' THEN payload ELSE NULL END,error='RESTORE_REVIEW_REQUIRED',lease=NULL,lease_until=NULL,updated=? WHERE status IN ('queued','retry','sending')").run(at);
        kinds.push('private-accounts');
      }
      if(tables.has('orders')){
        if(tables.has('collab_sync_state'))db.prepare('UPDATE collab_sync_state SET epoch=? WHERE id=1').run(randomUUID());
        if(tables.has('collab_consumers'))db.exec('DELETE FROM collab_consumers');
        if(tables.has('referral_jobs'))db.exec('UPDATE referral_jobs SET retry_at=9007199254740991,lease_until=9007199254740991');
        if(tables.has('notify_jobs'))db.prepare("UPDATE notify_jobs SET status='uncertain',error='RESTORE_REVIEW_REQUIRED',lease=NULL,lease_until=NULL,updated=? WHERE status IN ('queued','retry','sending')").run(new Date(at).toISOString());
        if(tables.has('notify_preferences'))for(const row of db.prepare('SELECT owner,role,body FROM notify_preferences').all()){
          const body=JSON.parse(row.body);body.enabled=false;db.prepare('UPDATE notify_preferences SET body=? WHERE owner=? AND role=?').run(JSON.stringify(body),row.owner,row.role);
        }
        if(tables.has('notify_state')&&tables.has('collab_events'))db.exec('UPDATE notify_state SET cursor=(SELECT coalesce(max(seq),0) FROM collab_events)');
        kinds.push('core');
      }
      if(kinds.length){
        db.exec('CREATE TABLE IF NOT EXISTS restore_audit(id INTEGER PRIMARY KEY,at INTEGER NOT NULL,policy TEXT NOT NULL)');
        db.prepare('INSERT INTO restore_audit(at,policy) VALUES(?,?)').run(at,'sessions-revoked;sync-epoch-renewed;security-links-cancelled;pending-effects-held;notification-preferences-disabled');
      }
      db.exec('COMMIT');return {kinds,integrity:'ok'};
    }catch(error){db.exec('ROLLBACK');throw error}
  }finally{db.close()}
}
export function fenceRestoredTree(root){
  const result=[];
  function walk(dir){for(const e of readdirSync(dir,{withFileTypes:true})){const full=path.join(dir,e.name);if(e.isDirectory())walk(full);else if(e.isFile()&&/\.(sqlite|sqlite3|db)$/.test(e.name)&&statSync(full).size)result.push({file:path.relative(root,full),...fenceRestoredDatabase(full)})}}
  walk(root);return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{process.stdout.write(JSON.stringify(fenceRestoredTree(process.argv[2])))}catch{console.error('恢复库检查或会话隔离未完成，未启动恢复服务');process.exitCode=1}
}
