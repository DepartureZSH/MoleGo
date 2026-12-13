const tables=['accounts','alliance','members','membership_versions','account_notices','sessions','session_scopes','session_versions','session_info','account_security','account_profiles','account_security_ops','platform_admins','community_admins','admin_commands','admin_audit','applications','directory_visits','first_memberships','reputation_totals','listings','releases','installs','licenses'];

// One-time import of the former co-located C2 tables. C1 business tables remain community-local.
export function migrateDirectory(target,source,origin) {
  if(target===source)return;
  target.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS directory_imports(origin TEXT PRIMARY KEY,version INTEGER NOT NULL,imported TEXT NOT NULL)');
  const previous=target.prepare('SELECT version FROM directory_imports WHERE origin=?').get(origin);
  if(previous){if(previous.version!==1)throw Error('身份目录迁移版本不兼容');return}
  target.exec('BEGIN IMMEDIATE');
  try{
    for(const name of tables){
      const table=source.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(name);
      if(!table)continue;
      target.exec(table.sql.replace(/^CREATE TABLE /i,'CREATE TABLE IF NOT EXISTS '));
      const fields=source.prepare('PRAGMA table_info('+name+')').all().map(c=>c.name);
      const insert=name==='membership_versions'?target.prepare(`INSERT INTO membership_versions VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(sub,domain,role) DO UPDATE SET
        reason=CASE WHEN excluded.version>membership_versions.version THEN excluded.reason ELSE membership_versions.reason END,
        actor=CASE WHEN excluded.version>membership_versions.version THEN excluded.actor ELSE membership_versions.actor END,
        updated=max(membership_versions.updated,excluded.updated),version=max(membership_versions.version,excluded.version),auth_after=max(membership_versions.auth_after,excluded.auth_after)`):name==='account_security'?target.prepare(`INSERT INTO account_security(email,version,blocked,auth_after) VALUES(?,?,?,?)
        ON CONFLICT(email) DO UPDATE SET
        blocked=CASE WHEN excluded.version>account_security.version THEN excluded.blocked WHEN excluded.version<account_security.version THEN account_security.blocked ELSE max(account_security.blocked,excluded.blocked) END,
        version=max(account_security.version,excluded.version),auth_after=max(account_security.auth_after,excluded.auth_after)`):
        target.prepare('INSERT OR IGNORE INTO '+name+'('+fields.join(',')+') VALUES('+fields.map(()=>'?').join(',')+')');
      for(const row of source.prepare('SELECT * FROM '+name).all()){
        if(['members','membership_versions'].includes(name)&&target.prepare("SELECT 1 FROM sqlite_master WHERE name='membership_versions'").get()){
          const current=target.prepare('SELECT * FROM membership_versions WHERE sub=? AND domain=? AND role=?').get(row.sub,row.domain,row.role);
          const incoming=name==='membership_versions'?row:source.prepare("SELECT 1 FROM sqlite_master WHERE name='membership_versions'").get()?source.prepare('SELECT * FROM membership_versions WHERE sub=? AND domain=? AND role=?').get(row.sub,row.domain,row.role):null;
          if(current&&(incoming?.version||0)<current.version&&(incoming?.auth_after||0)>current.auth_after)throw Error('成员权限迁移存在分叉，请先人工核对');
          if(name==='members'){
            if(current&&(current.version>(incoming?.version||0)||current.auth_after>(incoming?.auth_after||0)))continue;
            const existing=target.prepare('SELECT status FROM members WHERE sub=? AND domain=? AND role=?').get(row.sub,row.domain,row.role);
            if(existing&&current?.version===(incoming?.version||0)&&existing.status!==row.status)throw Error('成员权限迁移状态冲突，请先人工核对');
            if(existing&&incoming?.version>(current?.version||0)){target.prepare('UPDATE members SET status=? WHERE sub=? AND domain=? AND role=?').run(row.status,row.sub,row.domain,row.role);continue}
          }else if(row.version>(current?.version||0)&&!source.prepare('SELECT 1 FROM members WHERE sub=? AND domain=? AND role=?').get(row.sub,row.domain,row.role))target.prepare('DELETE FROM members WHERE sub=? AND domain=? AND role=?').run(row.sub,row.domain,row.role);
        }
        insert.run(...fields.map(f=>row[f]));
      }
    }
    if(target.prepare("SELECT 1 FROM sqlite_master WHERE name='membership_versions'").get()&&target.prepare("SELECT 1 FROM sqlite_master WHERE name='session_info'").get())target.exec(`DELETE FROM sessions WHERE hash IN (
      SELECT s.hash FROM sessions s LEFT JOIN session_scopes p ON p.hash=s.hash LEFT JOIN session_info i ON i.hash=s.hash
      JOIN membership_versions v ON v.sub=s.sub AND v.domain=s.domain AND v.role=CASE WHEN s.client='cli' THEN coalesce(p.scope,'fulfiller') ELSE s.client END
      WHERE v.auth_after>0 AND coalesce(i.created,0)<=v.auth_after
    )`);
    // Importing another community must never revive sessions invalidated by a newer security epoch.
    if(target.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='account_security'").get()){
      target.exec(`DELETE FROM sessions WHERE hash IN (
        SELECT s.hash FROM sessions s JOIN accounts a ON a.sub=s.sub JOIN account_security q ON q.email=lower(a.email)
        LEFT JOIN session_versions v ON v.hash=s.hash WHERE q.blocked=1 OR coalesce(v.version,0)<>q.version
      ); DELETE FROM session_versions WHERE hash NOT IN (SELECT hash FROM sessions);
      DELETE FROM session_scopes WHERE hash NOT IN (SELECT hash FROM sessions);
      DELETE FROM session_info WHERE hash NOT IN (SELECT hash FROM sessions)`);
    }
    target.prepare('INSERT INTO directory_imports VALUES(?,1,?)').run(origin,new Date().toISOString());
    target.exec('COMMIT');
  }catch(error){target.exec('ROLLBACK');throw error}
}
