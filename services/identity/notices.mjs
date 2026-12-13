import {randomUUID} from 'node:crypto';
import {failure} from '@ownwe/schema';
import {migrateSchema} from '../migrations.mjs';

export function accountNotices(db){
  migrateSchema(db,'account-notices',[`CREATE TABLE IF NOT EXISTS account_notices(id TEXT PRIMARY KEY,owner TEXT NOT NULL,community TEXT NOT NULL,role TEXT NOT NULL,kind TEXT NOT NULL,
    object TEXT NOT NULL,object_version INTEGER NOT NULL,title TEXT NOT NULL,message TEXT NOT NULL,created INTEGER NOT NULL,read_at INTEGER,superseded INTEGER NOT NULL DEFAULT 0,mail_queued INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS account_notice_owner ON account_notices(owner,created);
    CREATE INDEX IF NOT EXISTS account_notice_mail ON account_notices(mail_queued,superseded,created);`]);
  function push({owner,community,role,kind,object,version,title,message}){
    db.prepare('UPDATE account_notices SET superseded=1 WHERE owner=? AND object=? AND superseded=0').run(owner,object);
    const id=randomUUID();db.prepare('INSERT INTO account_notices VALUES(?,?,?,?,?,?,?,?,?,?,NULL,0,0)').run(id,owner,community,role,kind,object,version,title,message,Date.now());return id;
  }
  function supersede(sub,object){db.prepare('UPDATE account_notices SET superseded=1 WHERE owner=? AND object=?').run(sub,object)}
  function list(sub,{community,role,unread=false,history=true}={}){
    const conditions=['owner=?'],args=[sub];
    if(community){conditions.push('community=?');args.push(community)}if(role){conditions.push('role=?');args.push(role)}
    if(unread)conditions.push('read_at IS NULL');if(!history)conditions.push('superseded=0');
    return db.prepare('SELECT * FROM account_notices WHERE '+conditions.join(' AND ')+' ORDER BY created DESC,rowid DESC LIMIT 100').all(...args).map(r=>({...r}));
  }
  function get(sub,id,scope={}){const row=db.prepare('SELECT * FROM account_notices WHERE id=? AND owner=?').get(id,sub);if(!row||scope.community&&row.community!==scope.community||scope.role&&row.role!==scope.role)throw failure('NOT_FOUND');return {...row}}
  function read(sub,id,scope={}){get(sub,id,scope);db.prepare('UPDATE account_notices SET read_at=coalesce(read_at,?) WHERE id=? AND owner=?').run(Date.now(),id,sub);return {read:true}}
  function readAll(sub,scope={}){
    const conditions=['owner=?','read_at IS NULL','superseded=0'],args=[Date.now(),sub];
    if(scope.community){conditions.push('community=?');args.push(scope.community)}
    if(scope.role){conditions.push('role=?');args.push(scope.role)}
    const info=db.prepare('UPDATE account_notices SET read_at=? WHERE '+conditions.join(' AND ')).run(...args);
    return {read:true,count:Number(info.changes||0)};
  }
  return {push,list,get,read,readAll,supersede};
}
