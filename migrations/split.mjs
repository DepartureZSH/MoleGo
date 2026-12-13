// Inputs are offline cold snapshots, never live paths. Do not open Dex or copy credentials.
import {DatabaseSync} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,renameSync,statSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {fenceRestoredDatabase} from '../scripts/operations/restore-fence.mjs';
import {check,site} from '../core/shared/protocol.mjs';

const sha=data=>createHash('sha256').update(data).digest('hex');
const save=(path,data)=>writeFileSync(path,JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600});
const scalar=(db,sql,...args)=>Object.values(db.prepare(sql).get(...args))[0];
const rows=(db,table)=>db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all();
const count=(db,table)=>scalar(db,'SELECT count(*) FROM '+table);
function integrity(db){
  check(scalar(db,'PRAGMA integrity_check')==='ok'&&!db.prepare('PRAGMA foreign_key_check').get(),'数据库不完整');
}
function open(file){
  check(!existsSync(file+'-wal')||!statSync(file+'-wal').size,'必须使用已停止写入、完成检查点的副本');
  check(!existsSync(file+'-journal'),'发现未完成事务');
  const db=new DatabaseSync(pathToFileURL(file).href+'?immutable=1',{readOnly:true});
  integrity(db);return db;
}
function clone(source,target){
  source.prepare('VACUUM INTO ?').run(target);
  fenceRestoredDatabase(target);
  const db=new DatabaseSync(target);
  db.exec('PRAGMA secure_delete=ON');
  return db;
}
function clear(db,list){
  for(const name of list.split(' '))if(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name))db.exec('DELETE FROM '+name);
}
function close(db){integrity(db);db.exec('VACUUM');db.close()}
function localSub(id){
  const b=Buffer.from(id);check(b.length<128);
  return Buffer.concat([Buffer.from([10,b.length]),b,Buffer.from([18,5]),Buffer.from('local')]).toString('base64').replace(/=+$/,'');
}
function auditCore(db){
  for(const [table,key,parent] of [['collab_workspaces','demand','orders'],['collab_revisions','workspace','collab_workspaces'],['collab_issues','workspace','collab_workspaces'],['collab_todos','demand','orders'],['intents','demand','orders']]){
    check(!scalar(db,'SELECT count(*) FROM '+table+' a LEFT JOIN '+parent+' b ON b.id=a.'+key+' WHERE a.'+key+' IS NOT NULL AND b.id IS NULL'),'孤立记录 '+table);
  }
  check(!scalar(db,"SELECT count(*) FROM intents WHERE status!='executed'"),'发现未完成的支付意图');
  return Object.fromEntries(['orders','collab_workspaces','collab_issues','collab_issue_history','collab_revisions','collab_comments','collab_todos','collab_events','intents','commands','showcases','community_profile','community_appearance'].map(name=>{
    const data=rows(db,name);return [name,{count:data.length,sha256:sha(JSON.stringify(data))}];
  }));
}
export function split(source,mapping,output){
  const inputs={},dirs=new Map();
  function get(name,file){
    const path=join(source,name,file+'.sqlite');
    inputs[name]=sha(readFileSync(path));
    const db=open(path);dirs.set(name,db);return db;
  }
  try{
    const directory=get('directory','directory'),accounts=get('accounts','accounts');
    const users=rows(accounts,'account_users'),principals=rows(directory,'accounts');
    check(users.length===principals.length&&users.every(u=>principals.some(a=>a.sub===localSub(u.user_id)&&a.email.toLowerCase()===u.email)),'身份关联不一致');
    const alliances=rows(directory,'alliances');
    const targets=Object.keys(mapping.sites);
    check(targets.every(key=>/^[a-z][a-z0-9-]{0,24}$/.test(key)),'目标目录名无效');
    const list=Object.values(mapping.sites),communities=list.filter(s=>s.from);
    const links=Object.fromEntries(communities.map(s=>[site(s.from),site(s.to)]));
    check(new Set(list.map(s=>site(s.to))).size===list.length&&list.every(s=>!links[s.to]),'目标与来源冲突');
    check(alliances.every(a=>list.filter(s=>s.alliance===a.id).length===1)&&list.length===alliances.length+communities.length);
    check(rows(directory,'alliance_communities').every(r=>links[r.domain]),'缺少社区映射');
    const report={accounts:users.length,alliances:alliances.length,sites:{},links};
    for(const [key,s] of Object.entries(mapping.sites)){
      const result=report.sites[key]={origin:s.to};
      if(!s.from){check(alliances.some(a=>a.id===s.alliance));continue}
      check(['a','b'].includes(key));
      const db=get(key,'exchange'),receipts=get(key+'r','receipts');
      check(!scalar(receipts,'SELECT count(*) FROM receipts WHERE delivered=0'),'发现未确认支付回执');
      result.data=auditCore(db);result.receipts=count(receipts,'receipts');
      result.active=scalar(db,"SELECT count(*) FROM orders WHERE json_extract(body,'$.state')='in_fulfillment'");
    }
    report.snapshot=sha(JSON.stringify({inputs,mapping}));
    if(!output)return report;
    check(!resolve(output).startsWith(resolve(source)),'目标须独立于来源');
    if(existsSync(output)){
      const saved=JSON.parse(readFileSync(join(output,'report.json')));
      check(saved.snapshot===report.snapshot,'目标已有不同快照');
      for(const [path,hash] of Object.entries(saved.files))check(sha(readFileSync(join(output,path)))===hash,'目标副本已变化，拒绝覆盖');
      return saved;
    }
    const stage=resolve(output)+'.partial-'+randomUUID();
    mkdirSync(stage,{recursive:true,mode:0o700});report.files={};
    for(const [key,s] of Object.entries(mapping.sites)){
      const root=join(stage,key);mkdirSync(root,{mode:0o700});
      const result=report.sites[key],community=Boolean(s.from);
      const d=clone(directory,join(root,'directory.sqlite'));
      clear(d,'account_security_ops session_scopes session_info session_versions sessions sso_handoffs deployment_bootstrap directory_visits community_provisioning provisioning_commands admin_commands directory_imports alliance');
      for(const table of ['members','community_admins','membership_versions','first_memberships','reputation_totals','account_notices']){
        const col=table==='account_notices'?'community':'domain';
        d.prepare('DELETE FROM '+table+' WHERE '+col+' IS NOT ?').run(s.from||'');
        if(community)d.prepare('UPDATE '+table+' SET '+col+'=?').run(s.to);
      }
      if(community){
        clear(d,'alliances alliance_admins alliance_audit alliance_communities community_instances community_requests provisioning_audit');
        d.prepare('DELETE FROM admin_audit WHERE domain IS NOT ?').run(s.from);
        d.prepare('UPDATE admin_audit SET domain=?').run(s.to);
        d.prepare("DELETE FROM installs WHERE scope='community' AND owner<>?").run(s.from);
        d.prepare("UPDATE installs SET owner=? WHERE scope='community'").run(s.to);
      }else{
        for(const table of ['alliance_communities','alliance_admins','alliance_audit'])d.prepare('DELETE FROM '+table+' WHERE alliance_id IS NOT ?').run(s.alliance);
        d.prepare('DELETE FROM alliances WHERE id<>?').run(s.alliance);
        if(!count(d,'alliance_communities'))clear(d,'community_instances community_requests provisioning_audit admin_audit');
        for(const [from,to] of Object.entries(links)){
          for(const table of ['alliance_communities','community_instances','community_requests','admin_audit'])d.prepare('UPDATE '+table+' SET domain=? WHERE domain=?').run(to,from);
        }
      }
      d.exec('CREATE TABLE migration_origins(original TEXT PRIMARY KEY,current TEXT UNIQUE)');
      for(const [from,to] of Object.entries(links))d.prepare('INSERT INTO migration_origins VALUES(?,?)').run(from,to);
      result.members=count(d,'members');result.admins=count(d,community?'community_admins':'alliance_admins');
      check(!count(d,'sessions')&&count(d,'accounts')===users.length);
      const actual=rows(d,'members').map(r=>JSON.stringify({...r,domain:s.from})).sort();
      const wanted=rows(directory,'members').filter(r=>r.domain===s.from).map(r=>JSON.stringify(r)).sort();
      check(JSON.stringify(actual)===JSON.stringify(wanted),'授权对账失败');
      close(d);
      save(join(root,'users.json'),users.map(({email,user_id,name,status,created})=>({email,user_id,name,status,created})));
      const paths=['directory.sqlite','users.json'];
      if(community){
        const c=clone(dirs.get(key),join(root,'exchange.sqlite'));
        clear(c,'mastodon_accounts mastodon_app collab_consumers confirmations notify_bindings referral_jobs');
        c.prepare('UPDATE reputation SET domain=? WHERE domain=?').run(s.to,s.from);
        for(const [from,to] of Object.entries(links))c.prepare('UPDATE friends SET domain=? WHERE domain=?').run(to,from);
        check(JSON.stringify(auditCore(c))===JSON.stringify(result.data),'业务正文或关联关系不一致');
        close(c);
        const receipts=clone(dirs.get(key+'r'),join(root,'receipts.sqlite'));
        check(JSON.stringify(rows(receipts,'receipts'))===JSON.stringify(rows(dirs.get(key+'r'),'receipts')),'支付回执不一致');
        close(receipts);
        paths.push('exchange.sqlite','receipts.sqlite');
      }
      for(const path of paths)report.files[key+'/'+path]=sha(readFileSync(join(root,path)));
    }
    save(join(stage,'report.json'),report);renameSync(stage,resolve(output));return report;
  }finally{for(const db of dirs.values())db.close()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [source,mapFile,output]=process.argv.slice(2);
  const r=split(source,JSON.parse(readFileSync(mapFile)),output);
  console.log(JSON.stringify({snapshot:r.snapshot,users:r.accounts,sites:Object.fromEntries(Object.entries(r.sites).map(([id,x])=>[id,[x.data?.orders.count,x.data?.collab_workspaces.count,x.active,x.receipts,x.members,x.admins]]))}));
}
