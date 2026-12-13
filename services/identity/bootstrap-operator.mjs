import {readFileSync,writeFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {dexAdmin} from './dex-admin.mjs';
import {migrateSchema} from '../migrations.mjs';

// Trusted deployment command only. No HTTP route accepts bootstrap specifications.
export async function bootstrapOperator({db,directory,dex,spec,origin,email}){
  if(spec.email!==email||!spec.id||!spec.name||(!spec.completed&&!/^\$2[aby]\$12\$/.test(spec.hash||'')))throw Error('首次管理员配置不匹配');
  migrateSchema(directory,'installation',['CREATE TABLE IF NOT EXISTS deployment_bootstrap(name TEXT PRIMARY KEY,body TEXT NOT NULL,completed INTEGER NOT NULL);']);
  const expected={id:spec.id,email,origin},record=directory.prepare("SELECT body FROM deployment_bootstrap WHERE name='operator'").get();
  if(record&&JSON.stringify(JSON.parse(record.body))!==JSON.stringify(expected))throw Error('已有部署归属不同，拒绝覆盖首次管理员');
  let upstream=await dex.findPassword(email);
  if(!upstream){
    if(record||spec.completed)throw Error('已初始化的管理员身份缺失，请先按账户恢复流程处理');
    await dex.createPassword({email,user_id:spec.id,username:spec.name,hash:spec.hash});upstream=await dex.findPassword(email);
  }
  if(upstream?.user_id!==spec.id)throw Error('身份库中已有不同的同名账号，拒绝覆盖密码');
  const local=db.prepare('SELECT user_id FROM account_users WHERE email=?').get(email);if(local&&local.user_id!==spec.id)throw Error('账户归属不匹配');
  directory.exec('BEGIN IMMEDIATE');
  try{
    const existing=directory.prepare("SELECT body FROM deployment_bootstrap WHERE name='operator'").get();
    if(!existing){if(!process.env.MOLEGO_KIND)directory.prepare('INSERT OR IGNORE INTO alliance VALUES(?)').run(origin);directory.prepare("INSERT INTO deployment_bootstrap VALUES('operator',?,?)").run(JSON.stringify(expected),Date.now())}
    else if(existing.body!==JSON.stringify(expected))throw Error('部署归属已变化');
    directory.exec('COMMIT');
  }catch(error){directory.exec('ROLLBACK');throw error}
  db.prepare("INSERT OR IGNORE INTO account_users VALUES(?,?,?,'active',?)").run(email,spec.id,spec.name,Date.now());
  return {initialized:true,id:spec.id,email};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const file=process.env.OWNWE_BOOTSTRAP_FILE;let db,directory,dex;
  try{
    const spec=JSON.parse(readFileSync(file,'utf8'));db=new DatabaseSync(process.env.OWNWE_ACCOUNT_DB);directory=new DatabaseSync(process.env.AIGO_C2_DB);db.exec('PRAGMA busy_timeout=5000');directory.exec('PRAGMA busy_timeout=5000');
    dex=dexAdmin({address:process.env.OWNWE_DEX_GRPC,ca:process.env.OWNWE_DEX_CA,cert:process.env.OWNWE_DEX_CERT,key:process.env.OWNWE_DEX_KEY});
    await bootstrapOperator({db,directory,dex,spec,origin:process.env.OWNWE_ACCOUNT_ORIGIN,email:process.env.AIGO_OPERATOR_EMAIL});
    const complete={id:spec.id,email:spec.email,name:spec.name,completed:true};writeFileSync(file,JSON.stringify(complete)+'\n',{mode:0o600});console.log('首次管理员已就绪；已有账号和密码未覆盖');
  }catch(error){console.error(error.message);process.exitCode=1}finally{dex?.close();db?.close();directory?.close()}
}
