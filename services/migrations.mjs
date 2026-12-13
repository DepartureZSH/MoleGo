import {createHash} from 'node:crypto';

export const supportedSchemas={core:1,identity:1,'reputation-local':1,collaboration:1,notifications:1,'private-accounts':2,'account-codes':1,'sso-handoffs':1,'account-security-ops':1,'account-notices':1,administration:1,alliances:1,provisioning:1,'community-profile':1,'community-appearance':1,installation:1};
function checkVersions(db){
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_versions'").get())return;
  for(const row of db.prepare('SELECT * FROM schema_versions').all())if(row.name in supportedSchemas&&row.version>supportedSchemas[row.name])throw Error('数据库组件 '+row.name+' 版本较新，拒绝降级启动');
}
// Adopt legacy CREATE IF NOT EXISTS schemas only when their column layout agrees.
function verifyColumns(db,sql){
  for(const match of sql.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)\s*\(([^;]+)\)\s*;/gi)){
    const chunks=[];let depth=0,start=0;for(let i=0;i<match[2].length;i++){const c=match[2][i];if(c==='(')depth++;if(c===')')depth--;if(c===','&&depth===0){chunks.push(match[2].slice(start,i));start=i+1}}
    chunks.push(match[2].slice(start));const expected=chunks.map(s=>s.trim()).filter(s=>!/^(PRIMARY|UNIQUE|FOREIGN|CHECK|CONSTRAINT)\b/i.test(s)).map(s=>s.split(/\s+/)[0]);
    const actual=db.prepare('PRAGMA table_info('+match[1]+')').all().map(r=>r.name);
    if(expected.some(column=>!actual.includes(column)))throw Error('旧表 '+match[1]+' 缺少预期字段，需要显式迁移');
  }
}
export function migrateSchema(db,name,steps){
  if(supportedSchemas[name]!==steps.length)throw Error('迁移清单与支持版本不一致：'+name);
  checkVersions(db);db.exec('PRAGMA busy_timeout=5000');
  db.exec('BEGIN IMMEDIATE');
  try{
    // Recheck after obtaining the writer lock, as another service may have migrated it.
    checkVersions(db);
    db.exec('CREATE TABLE IF NOT EXISTS schema_versions(name TEXT PRIMARY KEY,version INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS schema_migrations(component TEXT NOT NULL,version INTEGER NOT NULL,checksum TEXT NOT NULL,applied TEXT NOT NULL,PRIMARY KEY(component,version));');
    for(let i=0;i<steps.length;i++){
      const sql=steps[i],checksum=createHash('sha256').update(sql.replace(/\r\n/g,'\n').trim()).digest('hex'),old=db.prepare('SELECT checksum FROM schema_migrations WHERE component=? AND version=?').get(name,i+1);
      if(old){if(old.checksum!==checksum)throw Error('已执行的迁移发生变化：'+name+'/'+(i+1));continue}
      db.exec(sql);verifyColumns(db,sql);
      db.prepare('INSERT INTO schema_migrations VALUES(?,?,?,?)').run(name,i+1,checksum,new Date().toISOString());
    }
    db.prepare('INSERT INTO schema_versions VALUES(?,?) ON CONFLICT(name) DO UPDATE SET version=excluded.version').run(name,steps.length);db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error}
}
