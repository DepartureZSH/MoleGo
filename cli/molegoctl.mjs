import {endpoint,selectTls,privateTls,edgeName,gateway} from './https.mjs';
import {prepareSeed} from './seed.mjs';
import {randomBytes,createHash} from 'node:crypto';
import {existsSync,readFileSync,mkdirSync,readdirSync,copyFileSync,rmSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {prepareInstall,checkResources} from '../scripts/operations/install.mjs';
import {coldBackup,restoreIsolated} from '../scripts/operations/cold-backup.mjs';
import {keys,check,site} from '../core/shared/protocol.mjs';
import {compose,read,put} from './compose.mjs';
import {install,change} from '../packages/plugin-sdk/index.mjs';

process.umask(0o077);
const [cmd,...args]=process.argv.slice(2),flags={},pos=[];
for(let i=0;i<args.length;i++){
  if(!args[i].startsWith('--'))pos.push(args[i]);
  else flags[args[i].slice(2)]=!args[i+1]||args[i+1].startsWith('--')?true:args[++i];
}
const home=resolve(process.env.MOLEGO_HOME||'.molego/sites');
const secret=()=>randomBytes(32).toString('hex');
const log=v=>console.log(JSON.stringify(v,null,2));
function run(bin,args,pipe=false,input){
  const quiet=bin==='openssl'||(bin==='docker'&&args[0]==='compose'&&(args[3]==='up'||args.includes('services/identity/bootstrap-operator.mjs')||args.includes('reload')));
  const stdio=quiet?'pipe':input?['pipe','inherit','inherit']:pipe?['ignore','pipe','inherit']:'inherit';
  const r=spawnSync(bin,args,{input,stdio,encoding:'utf8',timeout:300000});
  if(r.status!==0){
    if(quiet&&r.stderr)console.error(r.stderr.trim().split('\n').slice(-4).join('\n'));
    throw Error(bin+' 执行失败');
  }
  return r.stdout;
}
const docker=(dir,args,pipe,input)=>run('docker',['compose','-f',join(dir,'runtime/compose.json'),...args],pipe,input);
function control(dir,path,payload){
  return JSON.parse(docker(dir,['exec','-T','exchange','node','cli/control.mjs',path,...(payload?[JSON.stringify(payload)]:[])],true));
}
function target(){
  const sites=readdirSync(home).filter(name=>existsSync(join(home,name,'site.json')));
  const found=sites.filter(name=>!flags.site||[name,read(join(home,name,'site.json')).origin].includes(flags.site));
  check(found.length===1,'请通过 --site 指定站点，已有 '+sites.join(', '));
  return join(home,found[0]);
}
async function lock(dir,fn){
  const name=join(dir,'.change-lock');mkdirSync(name);
  try{return await fn()}finally{rmSync(name,{recursive:true})}
}
function ensureBridge(s){
  if(s.edge)ensureBridge({bridge:s.edge});
  if(s.bridge&&spawnSync('docker',['network','inspect',s.bridge],{stdio:'ignore'}).status!==0){
    const r=spawnSync('docker',['network','create',s.bridge]);
    if(r.status!==0)run('docker',['network','inspect',s.bridge],true);
  }
}
function up(dir,s){
  put(join(dir,'site.json'),s);
  const c=compose(dir,s);
  if(flags.prepare)return;
  // Dex drops privileges. Grant only its UID read access to its own files.
  run('setfacl',['-m','u:1001:r',...c.services.identity.volumes.filter(v=>v.type==='bind').map(v=>v.source)]);
  ensureBridge(s);
  console.log('正在启动站点并检查 HTTPS 和登录服务…');
  docker(dir,['up','-d','--remove-orphans','--wait','--wait-timeout','100']);
  docker(dir,['exec','-T','accounts','node','services/identity/bootstrap-operator.mjs']);
  docker(dir,['exec','-T','exchange','node','--input-type=module','-e',`const o=process.env.AIGO_ORIGIN;
    for(const path of ['/molego/v1/capabilities','/identity/.well-known/openid-configuration','/molego/account/health']){
      let r;
      for(let retry=0;retry<15;retry++){
        try{r=await fetch(o+path,{signal:AbortSignal.timeout(4000)});if(r.ok)break}catch{}
        await new Promise(resolve=>setTimeout(resolve,500));
      }
      if(!r?.ok||path.endsWith('capabilities')&&(await r.json()).origin!==o)throw Error('HTTPS 服务验证失败 '+path);
    }`]);
  const pending=join(dir,'pending-users.json');
  if(existsSync(pending)){
    docker(dir,['exec','-T','accounts','node','migrations/seed.mjs','accounts'],false,readFileSync(pending));
    rmSync(pending);
  }
  const info=control(dir,'capabilities');
  check(info.origin===s.origin&&info.kind===s.kind&&JSON.stringify(info.features)===JSON.stringify(s.enabled),'内核状态不符');
  return info;
}
async function provision(kind){
  const spec=endpoint(kind,flags),origin=spec.origin,u=new URL(origin);
  const dir=join(home,spec.dir),runtime=join(dir,'runtime');
  function finish(s){
    up(dir,s);
    if(flags.prepare)return;
    if(s.edge)gateway(home,run,s);
    const cfg=read(join(dir,'config.json'));
    console.log('\n'+(s.kind==='alliance'?'联盟':'社区')+'已就绪  '+s.origin);
    if(s.tls==='local')console.log('仅本机访问，使用本地测试证书。浏览器可能显示信任提示。');
    console.log('管理员  '+cfg.operator.email);
    if(!s.snapshot&&existsSync(cfg.operator.passwordFile))console.log('初始密码文件  '+cfg.operator.passwordFile);
    if(!s.enabled.length)console.log('开启界面  ./molegoctl enable '+(kind==='alliance'?'admin':'web admin commission')+' --site '+spec.dir);
    else console.log('已启用  '+s.enabled.join('、'));
  }
  mkdirSync(dir,{recursive:true});
  return lock(dir,async()=>{
    const file=join(dir,'site.json');
    if(existsSync(file)){
      if(!flags.prepare)await checkResources(runtime);
      const s=read(file);check(s.origin===origin&&s.kind===kind,'已有不同实例');
      check(!flags.import||s.snapshot,'不允许向已有站点导入旧库');
      if(flags.local)check(!s.edge&&read(join(dir,'config.json')).listenAddress==='127.0.0.1','原站已对外开放，重复安装不会改变监听地址。');
      console.log('检测到已有站点，将保留账号、插件和数据。');
      finish(s);return;
    }
    const tls=selectTls(spec,flags);
    const certificate=tls==='custom'?{tlsCert:flags.cert,tlsKey:flags.key,trustedCaFile:flags.ca}:privateTls(dir,spec.host,run);
    const passwordFile=join(dir,'initial-password');
    if(!existsSync(passwordFile))put(passwordFile,secret());
    const project='mg-'+createHash('sha256').update(origin).digest('hex').slice(0,12);
    check(!flags.import||flags.inbox===true,'导入只允许使用隔离收件箱');
    if(flags.inbox){
      flags.smtp=join(dir,'inbox.json');
      put(flags.smtp,{host:'inbox',secure:true,port:465,from:'molego@ownwe.test',tls:{servername:u.hostname}});
    }
    const cfg={kernel:true,project,origin,communityName:flags.name||u.hostname,image:flags.image||process.env.MOLEGO_IMAGE||'molego:next',
      operator:{name:'站点管理员',email:flags.operator||'admin@'+u.hostname,passwordFile},
      ...certificate,smtpConfig:flags.smtp,listenAddress:flags.public?'0.0.0.0':'127.0.0.1'};
    const configFile=join(dir,'config.json');put(configFile,cfg);
    await prepareInstall({configFile,directory:runtime});
    if(!flags.prepare)await checkResources(runtime);
    for(const [from,to] of [['nginx.conf','base.conf'],['compose.json','base.json']])if(!existsSync(join(dir,to)))copyFileSync(join(runtime,from),join(dir,to));
    const s={kind,origin,tls,edge:tls==='auto'?edgeName(home):undefined,inbox:Boolean(flags.inbox),name:cfg.communityName,...keys(),control:secret(),viewKey:secret(),paymentKey:secret(),
      enabled:[],external:{},image:cfg.image,runnerImage:flags.runner||'node:24-alpine',bridge:flags.bridge};
    if(flags.import)ensureBridge(s);
    if(flags.import)prepareSeed(dir,flags.import,s,docker);
    finish(s);
    if(flags.import)rmSync(passwordFile,{force:true});
  });
}
async function main(){
  mkdirSync(home,{recursive:true});
  if(!cmd||cmd==='help'){console.log('install | status | inbox | community deploy | alliance apply/list/approve/revoke/leave/refresh | enable | disable | plugin install/remove | update | rollback | backup | restore');return}
  if(cmd==='install')return provision(pos[0]);
  if(cmd==='restore')return restoreIsolated({backup:resolve(flags.backup),output:resolve(flags.output),tag:flags.tag,confirmed:flags.confirm===true});
  const dir=target(),siteFile=join(dir,'site.json'),previous=join(dir,'previous.json');
  const s=read(siteFile),[op,id]=pos;
  if(cmd==='inbox'){
    check(s.inbox&&typeof flags.email==='string','仅测试站点可用，需要 --email');
    return docker(dir,['exec','-T','inbox','node','cli/inbox-read.mjs',flags.email]);
  }
  if(cmd==='status'){docker(dir,['ps']);return log(control(dir,'capabilities'))}
  if(cmd==='community'&&op==='deploy'){
    check(s.kind==='alliance','仅联盟端可用');
    const next=endpoint('community',flags).origin;
    check(next!==s.origin);
    await provision('community');
    const deps=join(dir,'deployments.json');
    const list=existsSync(deps)?read(deps):[];
    if(!list.includes(next))put(deps,[...list,next]);
    return;
  }
  if(cmd==='alliance'){
    if(op==='apply')return log(control(dir,'alliance/apply',{issuer:site(flags.url)}));
    if(op==='approve'||op==='revoke')return log(control(dir,'alliance/decision',{id,status:op==='approve'?'active':'revoked'}));
    if(op==='list')return log(control(dir,'alliance/applications'));
    if(op==='leave'||op==='refresh')return log(control(dir,'alliance/'+op,{}));
    if(op==='status')return log(control(dir,'alliance/membership'));
    throw Error('不支持的联盟命令');
  }
  return lock(dir,async()=>{
    if(!flags.prepare)await checkResources(join(dir,'runtime'));
    if(cmd==='backup')return coldBackup({configFile:join(dir,'runtime/operations.json'),output:resolve(flags.output),confirmed:flags.confirm===true});
    let next=structuredClone(s);
    if(cmd==='enable'||cmd==='disable'){
      check(pos.length);change(next,pos,cmd==='enable');
      if(next.enabled.includes('notify-email'))check(read(join(dir,'config.json')).smtpConfig,'需要先配置测试 SMTP');
    }else if(cmd==='plugin'&&op==='install'){
      const name=install(dir,next,read(id),readFileSync(flags.trust,'utf8'));
      change(next,[name],true);
    }else if(cmd==='plugin'&&op==='remove'){
      check(next.external[id]&&!next.enabled.includes(id),'须先停用第三方插件');delete next.external[id];
    }else if(cmd==='update'){
      check(typeof flags.image==='string','通过 --image 指定新镜像');
      if(op){check(['admin','web'].includes(op));next.versions??={};next.versions[op]=flags.image}
      else next.image=flags.image;
    }else if(cmd==='rollback')next=read(previous);
    else throw Error('未知命令');
    for(const name of next.enabled)if(next.external[name]&&(!s.enabled.includes(name)||s.external[name]?.digest!==next.external[name].digest)){
      const plugin=next.external[name];log({name,version:plugin.version,permissions:plugin.permissions,dependencies:plugin.depends,sha256:plugin.digest});
      check(flags.grant===plugin.digest,'授权时传入 --grant 加上已核对的完整摘要');
    }
    if(JSON.stringify(next)===JSON.stringify(s))return log({unchanged:true});
    check(next.origin===s.origin&&next.kind===s.kind);
    if(s.enabled.includes('payment-mock')&&!next.enabled.includes('payment-mock'))docker(dir,['exec','-T','exchange','node','cli/check-disable.mjs']);
    put(previous,s);
    try{log(up(dir,next))}catch(e){console.error('部署失败，恢复原配置');up(dir,s);throw e}
  });
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
