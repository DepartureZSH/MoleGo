import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,renameSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {check,site} from '../core/shared/protocol.mjs';
import {put,read} from './compose.mjs';

export function endpoint(kind,flags){
  check(['community','alliance'].includes(kind),'需要指定 community 或 alliance');
  check(!(flags.local&&flags.public),'--local 和 --public 只能选一个');
  check(Boolean(flags.cert)===Boolean(flags.key),'已有证书请同时提供 --cert 和 --key');
  const domain=flags.domain??(flags.local?(kind==='community'?'community.localhost:8443':'alliance.localhost:8444'):null);
  check(typeof domain==='string'&&/^[A-Za-z0-9.-]+(?::[0-9]+)?$/.test(domain),'请填写域名，例如 paper.example，不包含 https:// 或路径');
  const u=new URL('https://'+domain);
  site(u.origin);
  const host=u.hostname;
  check(host.length<=253&&host.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))&&/[a-z]/.test(host)&&u.port!=='0','域名或端口不合法');
  return {origin:u.origin,host,port:u.port,dir:u.host.replace(':','-')};
}
export function selectTls(u,flags){
  if(flags.cert)return 'custom';
  if(flags.local)return 'local';
  check(!u.port,'自动 HTTPS 使用 443 端口。如需自定义端口，请提供证书或使用 --local。');
  check(!/\.(localhost|local|example|test|invalid|internal|lan|ts\.net)$/.test(u.host),'内网域名请使用 --local 或提供已有证书。');
  return 'auto';
}

// A private certificate is used only for container-to-site traffic and loopback tests.
// The public certificate and its renewal belong to the shared HTTPS gateway.
export function privateTls(dir,host,run){
  const cert=join(dir,'internal.crt'),key=join(dir,'internal.key');
  if(!existsSync(cert)||!existsSync(key)){
    run('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes','-days','825',
      '-keyout',key+'.tmp','-out',cert+'.tmp','-subj','/CN=MoleGo internal TLS','-addext','subjectAltName=DNS:'+host]);
    renameSync(key+'.tmp',key);renameSync(cert+'.tmp',cert);
  }
  return {tlsCert:cert,tlsKey:key,trustedCaFile:cert};
}
export const edgeName=home=>'mg-edge-'+createHash('sha256').update(home).digest('hex').slice(0,12);

export function gatewayConfig(sites){
  return sites.map(({origin,project})=>{
    const {host}=endpoint('community',{domain:new URL(origin).hostname});
    check(origin==='https://'+host&&/^mg-[a-f0-9]{12}$/.test(project),'网关站点配置不合法');
    return host+' {\n\treverse_proxy '+project+'-entry:8080\n}\n';
  }).sort().join('\n');
}
export function gateway(home,run,siteConfig){
  const dir=join(home,'.gateway'),lock=join(dir,'.lock'),name=edgeName(home);
  mkdirSync(dir,{recursive:true});
  mkdirSync(lock);
  try{
    // A prepared site must not trigger public certificate issuance.
    const registry=join(dir,'domains.json');
    const registered=existsSync(registry)?read(registry):[];
    const sites=registered.filter(row=>row.origin!==siteConfig.origin);
    const folder=new URL(siteConfig.origin).hostname;
    sites.push({origin:siteConfig.origin,project:read(join(home,folder,'base.json')).name});
    const config=gatewayConfig(sites),caddyDir=join(dir,'config');
    mkdirSync(caddyDir,{recursive:true});
    const file=join(caddyDir,'Caddyfile'),prev=existsSync(file)?readFileSync(file,'utf8'):null;
    const image='caddy:2-alpine';
    const composeFile=join(dir,'compose.json');
    const compose=(...args)=>run('docker',['compose','-f',composeFile,...args]);
    put(composeFile,{name,services:{gateway:{image,restart:'unless-stopped',ports:['80:80','443:443'],
      volumes:[{type:'bind',source:caddyDir,target:'/etc/caddy',read_only:true},'certificates:/data','state:/config'],
      healthcheck:{test:['CMD','wget','-q','-O','/dev/null','http://127.0.0.1:2019/config/'],interval:'3s',timeout:'2s',retries:8},
      networks:{ingress:{aliases:[name]}}}},volumes:{certificates:{},state:{}},networks:{ingress:{name,external:true}}});
    if(config!==prev)put(file,config);
    try{
      compose('up','-d','--wait','--wait-timeout','30');
      if(prev!==null&&config!==prev)compose('exec','-T','gateway','caddy','reload','--config','/etc/caddy/Caddyfile','--adapter','caddyfile');
      put(registry,sites);
    }catch(e){
      if(prev!==null)put(file,prev);
      throw Error('HTTPS 网关未就绪。请检查 80、443 端口是否已被占用，再重试安装。');
    }
  }finally{rmSync(lock,{recursive:true})}
  const host=new URL(siteConfig.origin).hostname;
  console.log('正在验证 '+host+' 的公网 HTTPS，首次签发证书可能需要几分钟…');
  try{
    run('docker',['run','--rm','--network',name,siteConfig.image,'node','--input-type=module','-e',`
      import https from 'node:https';
      const [address,host]=process.argv.slice(1);
      const ready=()=>new Promise(resolve=>{
        const req=https.get({hostname:address,servername:host,headers:{Host:host},path:'/molego/v1/capabilities',signal:AbortSignal.timeout(4500)},res=>{
          let text='';res.setEncoding('utf8').on('data',part=>text+=part);
          res.on('error',()=>resolve(false)).on('end',()=>{try{resolve(res.statusCode===200&&JSON.parse(text).origin==='https://'+host)}catch{resolve(false)}});
        });req.on('error',()=>resolve(false));
      });
      const deadline=Date.now()+110000;
      while(!await ready()){
        if(Date.now()>deadline)process.exit(1);
        await new Promise(r=>setTimeout(r,2500));
      }`,name,host]);
  }catch{
    throw Error('公网证书尚未就绪。确认 '+host+' 解析到本机、80 和 443 端口可从公网访问后，重新执行原命令。已生成的站点数据会保留。');
  }
}
