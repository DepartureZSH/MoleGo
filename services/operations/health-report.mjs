import {DatabaseSync} from 'node:sqlite';
import {statfsSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

export function healthReport(env=process.env){
  const files=env.AIGO_DB?[['core',env.AIGO_DB]]:[['accounts',env.OWNWE_ACCOUNT_DB]];if(env.AIGO_C2_DB)files.push(['directory',env.AIGO_C2_DB]);
  const result={role:env.AIGO_DB?'community':'accounts',smtpConfigured:!!env.OWNWE_SMTP_CONFIG,databases:[],queues:{},operational:true,attention:!env.AIGO_DB&&!env.OWNWE_SMTP_CONFIG};
  for(const [kind,file]of files){
    if(!file)throw Error('缺少持久数据库配置');const db=new DatabaseSync(file,{readOnly:true});
    try{
      const tables=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name)),checks=db.prepare('PRAGMA quick_check').all(),ok=checks.every(r=>Object.values(r)[0]==='ok');result.operational&&=ok;
      const disk=statfsSync(path.dirname(file)),freeBytes=Number(disk.bavail)*Number(disk.bsize);result.attention||=freeBytes<512*1024*1024;result.databases.push({kind,integrity:ok?'ok':'failed',freeBytes,lowSpace:freeBytes<512*1024*1024,schemaVersions:tables.has('schema_versions')?db.prepare('SELECT name,version FROM schema_versions ORDER BY name').all():[]});
      for(const table of ['notify_jobs','account_jobs','account_mail','intents'])if(tables.has(table)){
        const counts=Object.fromEntries(db.prepare('SELECT status,count(*) AS count FROM '+table+' GROUP BY status').all().map(r=>[r.status,r.count]));result.queues[table]=counts;
        if(['failed','dead','uncertain'].some(s=>counts[s]>0))result.attention=true;
      }
      if(tables.has('collab_todos'))result.pendingTodos=db.prepare("SELECT count(*) AS n FROM collab_todos WHERE status='pending'").get().n;
    }finally{db.close()}
  }
  return result;
}
export async function verifyEndpoints(origin,issuer,accountOrigin=origin){
  const result=[];
  for(const [route,target,field,expected]of [['/molego/health',origin+'/molego/health',null,null],['/molego/account/health',accountOrigin+'/molego/account/health',null,null],['/identity/.well-known/openid-configuration',issuer.replace(/\/$/,'')+'/.well-known/openid-configuration','issuer',issuer],['/molego/v1/communities/self',origin+'/molego/v1/communities/self','domain',origin]]){
    try{const response=await fetch(target,{redirect:'error',signal:AbortSignal.timeout(8000)}),data=await response.json();result.push({route,target,ok:response.ok&&(!field||data[field]===expected),status:response.status})}
    catch{result.push({route,ok:false,error:'ENDPOINT_UNAVAILABLE'})}
  }
  return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{const report=healthReport();if(process.env.AIGO_DB){report.endpoints=await verifyEndpoints(process.env.AIGO_ORIGIN,process.env.AIGO_ISSUER,process.env.OWNWE_ACCOUNT_ORIGIN);report.operational&&=report.endpoints.every(r=>r.ok)}process.stdout.write(JSON.stringify(report));if(!report.operational)process.exitCode=1}
  catch{console.error('运行检查无法读取服务数据库或配置');process.exitCode=1}
}
