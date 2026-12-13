import fs from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,randomUUID,createPrivateKey,createPublicKey,X509Certificate} from 'node:crypto';
import {rootCertificates} from 'node:tls';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {pathToFileURL} from 'node:url';
import bcrypt from 'bcryptjs';
import {emailPlugin} from '../../plugins/notify-email/index.mjs';

const exec=promisify(execFile),put=(file,data)=>fs.writeFile(file,typeof data==='string'||Buffer.isBuffer(data)?data:JSON.stringify(data,null,2)+'\n',{mode:0o600});
const field=(v,name,max=1200)=>{if(typeof v!=='string'||!v.trim()||v.trim().length>max||/[\x00-\x1f]/.test(v))throw Error('请检查安装配置 '+name);return v.trim()};
export function installConfig(raw,base){
  const project=field(raw.project,'project',50);if(!/^[a-z][a-z0-9-]{2,49}$/.test(project)||project.startsWith('aigo-acceptance')||project.startsWith('ownwe-restore-'))throw Error('请选择独立的项目名称');
  const url=new URL(field(raw.origin,'origin'));if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash||!/[a-z]/i.test(url.hostname)||!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(url.hostname))throw Error('origin 需要 HTTPS 域名根地址');
  const email=field(raw.operator?.email,'operator.email',254).toLowerCase();if(!/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(email))throw Error('管理员邮箱无效');
  const registration=raw.registration||'invite';if(!['invite','open'].includes(registration))throw Error('registration 仅支持 invite 或 open');
  const listenAddress=raw.listenAddress||'127.0.0.1';if(!['127.0.0.1','0.0.0.0'].includes(listenAddress))throw Error('listenAddress 仅支持 127.0.0.1 或 0.0.0.0');
  const image=raw.image||'ownwe:0.4.0';if(!/^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{0,200}$/.test(image))throw Error('运行镜像名无效');
  const file=k=>path.resolve(base,field(raw[k],k));
  return {project,origin:url.origin,host:url.hostname,port:Number(url.port)||443,communityName:field(raw.communityName,'communityName',80),description:field(raw.description||raw.communityName,'description'),
    operator:{email,name:field(raw.operator.name,'operator.name',80),passwordFile:path.resolve(base,field(raw.operator.passwordFile,'operator.passwordFile'))},
    tlsCert:file('tlsCert'),tlsKey:file('tlsKey'),smtpConfig:raw.smtpConfig===undefined&&raw.kernel===true?null:file('smtpConfig'),trustedCaFile:raw.trustedCaFile?file('trustedCaFile'):null,registration,listenAddress,image,
    proxyImage:field(raw.proxyImage||'nginx:1.30.8-alpine','proxyImage',200)};
}
async function locked(directory,fn){
  const target=path.resolve(directory)+'.install.lock';await fs.mkdir(path.dirname(target),{recursive:true,mode:0o700});let lock;
  try{lock=await fs.open(target,'wx',0o600)}catch(e){
    if(e.code!=='EEXIST')throw e;const previous=await fs.readFile(target,'utf8'),pid=Number(previous);if(!Number.isSafeInteger(pid)||pid<1)throw Error('安装锁无效，请核对原进程');let alive=true;
    try{process.kill(pid,0)}catch(e){if(e.code==='ESRCH')alive=false}if(alive)throw Error('该安装目录仍有操作进程运行');if(await fs.readFile(target,'utf8')!==previous)throw Error('安装锁已变化');await fs.unlink(target);lock=await fs.open(target,'wx',0o600);
  }
  await lock.writeFile(String(process.pid));try{return await fn()}finally{await lock.close();await fs.unlink(target)}
}
export const prepareInstall=options=>locked(options.directory,()=>prepare(options));
async function prepare({configFile,directory}){
  const cfg=installConfig(JSON.parse(await fs.readFile(configFile,'utf8')),path.dirname(path.resolve(configFile))),dir=path.resolve(directory);
  let state;try{state=JSON.parse(await fs.readFile(path.join(dir,'installation.json'),'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
  if(state){if(state.format!==1||state.origin!==cfg.origin||state.project!==cfg.project||state.operatorEmail!==cfg.operator.email)throw Error('已有安装目录的版本或归属不同，拒绝覆盖');return {directory:dir,reused:true,origin:cfg.origin}}
  const cert=new X509Certificate(await fs.readFile(cfg.tlsCert)),key=createPrivateKey(await fs.readFile(cfg.tlsKey));
  if(!cert.checkHost(cfg.host)||!cert.publicKey.equals(createPublicKey(key)))throw Error('HTTPS 证书、域名与私钥不匹配');
  if(Date.parse(cert.validTo)<=Date.now()||Date.parse(cert.validFrom)>Date.now())throw Error('HTTPS 证书不在有效期内');
  const smtp=cfg.smtpConfig?JSON.parse(await fs.readFile(cfg.smtpConfig,'utf8')):{};if(cfg.smtpConfig){smtp.port=Number(smtp.port||587);smtp.secure=smtp.secure??smtp.port===465;const mailer=emailPlugin(smtp);mailer.close();if(smtp.allowInsecureLoopback)throw Error('正式安装需要启用 TLS 的邮件配置')}
  const password=(await fs.readFile(cfg.operator.passwordFile,'utf8')).replace(/\r?\n$/,'');if(password.length<12||Buffer.byteLength(password)>72||/[\r\n\x00]/.test(password))throw Error('首次密码须为单行、12 个字符以上，UTF-8 最多 72 字节');
  await fs.mkdir(dir,{recursive:true,mode:0o700});
  const partialFile=path.join(dir,'installation.partial.json');let partial;
  try{partial=JSON.parse(await fs.readFile(partialFile,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e;const existing=await fs.readdir(dir);if(existing.length)throw Error('安装目录已有其他文件，请选独立私有目录');partial={id:randomUUID(),origin:cfg.origin,project:cfg.project,operatorEmail:cfg.operator.email};await put(partialFile,partial)}
  if(partial.origin!==cfg.origin||partial.project!==cfg.project||partial.operatorEmail!==cfg.operator.email)throw Error('未完成安装的归属不同');
  await fs.mkdir(path.join(dir,'credentials'),{recursive:true,mode:0o700});await fs.mkdir(path.join(dir,'bootstrap'),{recursive:true,mode:0o700});
  const secretsFile=path.join(dir,'secrets.json');let secrets;
  try{secrets=JSON.parse(await fs.readFile(secretsFile,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e;secrets=Object.fromEntries(['exchange','accounts'].map(k=>[k,randomBytes(32).toString('hex')]));await put(secretsFile,secrets)}
  for(const name of ['exchange','accounts'])if(!/^[a-f0-9]{64}$/.test(secrets[name]||''))throw Error('私有安装密钥不完整，请核对原目录');
  await fs.copyFile(cfg.tlsCert,path.join(dir,'tls.crt'));await fs.copyFile(cfg.tlsKey,path.join(dir,'tls.key'));await fs.chmod(path.join(dir,'tls.key'),0o600);
  const extra=cfg.trustedCaFile?await fs.readFile(cfg.trustedCaFile,'utf8'):'';await put(path.join(dir,'trust.pem'),rootCertificates.join('\n')+'\n'+extra+'\n'+(Array.isArray(smtp.tls?.ca)?smtp.tls.ca.join('\n'):smtp.tls?.ca||'')+'\n');
  await put(path.join(dir,'smtp.json'),smtp);
  const cred=path.join(dir,'credentials'),ssl=async(...a)=>exec('openssl',a,{cwd:cred,windowsHide:true,maxBuffer:100000,env:{...process.env,OPENSSL_CONF:path.join(cred,'openssl.cnf')}});
  await put(path.join(cred,'openssl.cnf'),'[req]\ndistinguished_name=dn\n[dn]\n');
  const exists=async f=>{try{await fs.access(path.join(cred,f));return true}catch(e){if(e.code!=='ENOENT')throw e;return false}};
  if(!await exists('ca.key'))await ssl('genpkey','-algorithm','RSA','-pkeyopt','rsa_keygen_bits:3072','-out','ca.key');
  if(!await exists('ca.crt'))await ssl('req','-x509','-new','-key','ca.key','-days','825','-subj','/CN=OWNWE Private Management CA','-addext','basicConstraints=critical,CA:TRUE','-out','ca.crt');
  await fs.chmod(path.join(cred,'ca.key'),0o600);
  for(const name of ['server','client']){
    if(!await exists(name+'.key'))await ssl('genpkey','-algorithm','RSA','-pkeyopt','rsa_keygen_bits:2048','-out',name+'.key');
    if(!await exists(name+'.crt')){
      await ssl('req','-new','-key',name+'.key','-subj','/CN='+name,'-out',name+'.csr');
      await put(path.join(cred,name+'.ext'),name==='server'?'subjectAltName=DNS:identity\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n':'extendedKeyUsage=clientAuth\nbasicConstraints=CA:FALSE\n');
      await ssl('x509','-req','-in',name+'.csr','-CA','ca.crt','-CAkey','ca.key','-CAcreateserial','-days','365','-extfile',name+'.ext','-out',name+'.crt');
    }
    await fs.chmod(path.join(cred,name+'.key'),0o600);
  }
  if(!await exists('data.key'))await put(path.join(cred,'data.key'),randomBytes(32));
  const bootstrapFile=path.join(dir,'bootstrap','operator.json');try{await fs.access(bootstrapFile)}catch(e){if(e.code!=='ENOENT')throw e;await put(bootstrapFile,{id:randomUUID(),email:cfg.operator.email,name:cfg.operator.name,hash:await bcrypt.hash(password,12)})}
  const issuer=cfg.origin+'/identity',dex={issuer,storage:{type:'sqlite3',config:{file:'/var/dex/dex.db'}},web:{http:'0.0.0.0:5556'},oauth2:{skipApprovalScreen:true},enablePasswordDB:true,
    frontend:{dir:'/srv/dex/web',issuer:'OWNWE'},grpc:{addr:'0.0.0.0:5557',tlsCert:'/management/server.crt',tlsKey:'/management/server.key',tlsClientCA:'/management/ca.crt',reflection:false},
    staticClients:[...['publisher','fulfiller','cli','admin'].map(r=>({id:'aigo-'+r,name:'OWNWE '+r,secret:secrets.exchange,redirectURIs:[cfg.origin+'/ownwe/auth/callback/'+r]})),{id:'aigo-account',name:'OWNWE Accounts',secret:secrets.accounts,redirectURIs:[cfg.origin+'/ownwe/account/auth/callback']}]};
  await put(path.join(dir,'dex.json'),dex);await fs.copyFile('deploy/identity/password.html',path.join(dir,'password.html'));
  const nginx=`log_format ownwe_safe '$remote_addr $request_method $uri $status';\nserver {\n listen ${cfg.port} ssl;\n http2 on;\n server_name ${cfg.host};\n ssl_certificate /cert/tls.crt; ssl_certificate_key /cert/tls.key;\n ssl_session_cache shared:SSL:10m; ssl_session_timeout 10m;\n gzip on; gzip_vary on; gzip_proxied any; gzip_comp_level 5; gzip_min_length 512;\n gzip_types text/plain text/css application/javascript application/json application/ld+json image/svg+xml;\n access_log /var/log/nginx/access.log ownwe_safe;\n client_max_body_size 2m;\n resolver 127.0.0.11 valid=5s ipv6=off;\n set $core exchange:4010; set $accounts accounts:4030; set $pub publisher:4000; set $ful fulfiller:4000; set $identity identity:5556;\n proxy_http_version 1.1; proxy_set_header Connection "";\n proxy_set_header Host $http_host; proxy_set_header X-Forwarded-Proto https; proxy_set_header X-Forwarded-For $remote_addr;\n location = / { return 302 /ownwe/community; }\n location = /favicon.ico { return 302 /ownwe/ui/favicon.svg; }\n location /identity/ { add_header Referrer-Policy no-referrer always; proxy_pass http://$identity; }\n location ^~ /ownwe/ui/ { proxy_buffering on; proxy_pass http://$core; }\n location = /ownwe/publisher { proxy_pass http://$pub; }\n location = /ownwe/fulfiller { proxy_pass http://$ful; }\n location = /ownwe/account { proxy_pass http://$accounts; }\n location ^~ /ownwe/account/ { proxy_pass http://$accounts; }\n location = /ownwe { proxy_pass http://$core; }\n location /ownwe/ { proxy_buffering off; proxy_read_timeout 90s; proxy_pass http://$core; }\n location / { return 404; }\n}\n`;
  await put(path.join(dir,'nginx.conf'),nginx);
  const mount=(source,target,read_only=true)=>({type:'bind',source:path.join(dir,source),target,read_only}),logging={driver:'json-file',options:{'max-size':'10m','max-file':'3'}},labels={'ownwe.installation':partial.id},common={restart:'unless-stopped',logging,labels};
  const health=(port,route)=>({test:['CMD','node','--input-type=module','-e',`const r=await fetch('http://127.0.0.1:${port}${route}',{signal:AbortSignal.timeout(4000)});if(!r.ok)process.exit(1);`],interval:'30s',timeout:'6s',retries:3,start_period:'20s'});
  const commonEnv={AIGO_ORIGIN:cfg.origin,AIGO_ISSUER:issuer,AIGO_OPERATOR_EMAIL:cfg.operator.email,AIGO_C2_DB:'/directory/directory.sqlite',OWNWE_ACCOUNT_ORIGIN:cfg.origin,NODE_EXTRA_CA_CERTS:'/trust/trust.pem'};
  const compose={name:cfg.project,services:{
    identity:{...common,image:'ghcr.io/dexidp/dex:v2.44.0',command:['dex','serve','/etc/dex/ownwe.json'],volumes:['dex:/var/dex',mount('dex.json','/etc/dex/ownwe.json'),mount('credentials/server.crt','/management/server.crt'),mount('credentials/server.key','/management/server.key'),mount('credentials/ca.crt','/management/ca.crt'),mount('password.html','/srv/dex/web/templates/password.html')]},
    exchange:{...common,image:cfg.image,command:['node','services/core/server.mjs'],stop_grace_period:'45s',environment:{...commonEnv,AIGO_DB:'/data/exchange.sqlite',AIGO_CLIENT_SECRET:secrets.exchange,OWNWE_COMMUNITY_NAME:cfg.communityName,OWNWE_COMMUNITY_DESCRIPTION:cfg.description,OWNWE_SMTP_CONFIG:'/mail/smtp.json'},volumes:['core:/data','directory:/directory',mount('trust.pem','/trust/trust.pem'),mount('smtp.json','/mail/smtp.json')],healthcheck:health(4010,'/ownwe/health')},
    accounts:{...common,image:cfg.image,command:['node','services/identity/accounts-server.mjs'],stop_grace_period:'45s',environment:{...commonEnv,OWNWE_ACCOUNT_DB:'/private/accounts.sqlite',OWNWE_ACCOUNT_CLIENT_SECRET:secrets.accounts,OWNWE_ACCOUNT_KEY:'/credentials/data.key',OWNWE_DEX_GRPC:'identity:5557',OWNWE_DEX_CA:'/credentials/ca.crt',OWNWE_DEX_CERT:'/credentials/client.crt',OWNWE_DEX_KEY:'/credentials/client.key',OWNWE_REGISTRATION:cfg.registration,OWNWE_SMTP_CONFIG:'/mail/smtp.json',OWNWE_BOOTSTRAP_FILE:'/bootstrap/operator.json'},depends_on:['identity'],volumes:['accounts:/private','directory:/directory',mount('credentials/data.key','/credentials/data.key'),mount('credentials/client.crt','/credentials/client.crt'),mount('credentials/client.key','/credentials/client.key'),mount('credentials/ca.crt','/credentials/ca.crt'),mount('trust.pem','/trust/trust.pem'),mount('smtp.json','/mail/smtp.json'),mount('bootstrap','/bootstrap',false)],healthcheck:health(4030,'/ownwe/account/health')},
    publisher:{...common,image:cfg.image,command:['node','apps/publisher/main.mjs'],environment:{CORE_INTERNAL_URL:'http://exchange:4010'},depends_on:{exchange:{condition:'service_healthy'}}},
    fulfiller:{...common,image:cfg.image,command:['node','apps/fulfiller/main.mjs'],environment:{CORE_INTERNAL_URL:'http://exchange:4010'},depends_on:{exchange:{condition:'service_healthy'}}},
    proxy:{...common,image:cfg.proxyImage,ports:[cfg.listenAddress+':'+cfg.port+':'+cfg.port],volumes:[mount('nginx.conf','/etc/nginx/conf.d/default.conf'),mount('tls.crt','/cert/tls.crt'),mount('tls.key','/cert/tls.key')],networks:{default:{aliases:[cfg.host]}},depends_on:['identity','exchange','accounts','publisher','fulfiller']}
  },volumes:Object.fromEntries(['dex','core','directory','accounts'].map(v=>[v,{labels}])),networks:{default:{labels}}};
  if(!cfg.smtpConfig)for(const service of [compose.services.exchange,compose.services.accounts])delete service.environment.OWNWE_SMTP_CONFIG;
  await put(path.join(dir,'compose.json'),compose);await put(path.join(dir,'operations.json'),{projects:[{composeFile:'compose.json'}]});
  state={format:1,id:partial.id,resourceOwner:partial.id,project:cfg.project,origin:cfg.origin,operatorEmail:cfg.operator.email,image:cfg.image,created:new Date().toISOString(),status:'prepared'};await put(path.join(dir,'installation.json'),state);
  return {directory:dir,reused:false,origin:cfg.origin};
}
async function docker(args,dir){try{return (await exec('docker',args,{windowsHide:true,timeout:900000,maxBuffer:4000000})).stdout}catch(e){await put(path.join(dir,'last-install-failure.log'),String(e.stderr||'')+'\n'+String(e.stdout||''));throw Error('安装步骤未完成，私有安装目录保留诊断与原数据，可从原目录重试')}}
export const startInstall=options=>locked(options.directory,()=>start(options));
export function ownsResources(state,composeFile,containers,volumes,networks){
  const expected=path.resolve(composeFile),legacy=!state.resourceOwner&&state.status==='running'&&!!state.checkedAt&&containers.length>0;
  const matches=c=>String(c.Config.Labels?.['com.docker.compose.project.config_files']||'').split(',').some(file=>path.resolve(file)===expected);
  for(const c of containers)if(!matches(c)||state.resourceOwner&&c.Config.Labels?.['ownwe.installation']!==state.resourceOwner)throw Error('该站点已被其他安装占用。请使用原安装用户和数据目录，或换一个域名。');
  for(const resource of [...volumes,...networks])if(state.resourceOwner?resource.Labels?.['ownwe.installation']!==state.resourceOwner:!legacy||resource.Labels?.['com.docker.compose.project']!==state.project)throw Error('同名数据卷或网络属于其他安装，拒绝接入或覆盖');
}
export async function checkResources(directory){
  const dir=path.resolve(directory),state=JSON.parse(await fs.readFile(path.join(dir,'installation.json'),'utf8')),composeFile=path.join(dir,'compose.json'),cfg=JSON.parse(await fs.readFile(composeFile,'utf8')),base=['compose','-f',composeFile];
  if(state.format!==1||cfg.name!==state.project)throw Error('安装元数据与编排归属不一致');
  const split=s=>s.trim().split(/\r?\n/).filter(Boolean),ids=split(await docker(['ps','--all','--filter','label=com.docker.compose.project='+state.project,'--quiet'],dir)),containers=ids.length?JSON.parse(await docker(['inspect',...ids],dir)):[];
  const volumeNames=new Set(split(await docker(['volume','ls','--format','{{.Name}}'],dir))),networkNames=new Set(split(await docker(['network','ls','--format','{{.Name}}'],dir)));
  const wantedVolumes=Object.entries(cfg.volumes||{}).map(([key,v])=>v.name||state.project+'_'+key).filter(n=>volumeNames.has(n)),wantedNetworks=[cfg.networks?.default?.name||state.project+'_default'].filter(n=>networkNames.has(n));
  ownsResources(state,composeFile,containers,wantedVolumes.length?JSON.parse(await docker(['volume','inspect',...wantedVolumes],dir)):[],wantedNetworks.length?JSON.parse(await docker(['network','inspect',...wantedNetworks],dir)):[]);
  return {dir,state,composeFile,cfg,base};
}
async function start({directory,confirmed=false}){
  if(!confirmed)throw Error('启动新社区需要 --confirm');
  const {dir,state,composeFile,cfg,base}=await checkResources(directory);
  console.log('启动独立身份服务');await docker([...base,'up','-d','--wait','--wait-timeout','120','identity'],dir);
  console.log('启动社区与独立账号、发布和对接入口');await docker([...base,'up','-d','--wait','--wait-timeout','180'],dir);
  await docker([...base,'exec','-T','accounts','node','services/identity/bootstrap-operator.mjs'],dir);
  const check=await docker([...base,'exec','-T','exchange','node','--input-type=module','-e',`const base=process.env.AIGO_ORIGIN;for(const [route,field,expected]of [['/ownwe/health','service',null],['/identity/.well-known/openid-configuration','issuer',process.env.AIGO_ISSUER],['/ownwe/v1/communities/self','domain',base]]){let ok=false;for(let i=0;i<30;i++){try{const r=await fetch(base+route,{signal:AbortSignal.timeout(5000)});if(r.ok){const data=await r.json();if(expected===null||data[field]===expected){ok=true;break}}}catch{}await new Promise(r=>setTimeout(r,1000))}if(!ok)throw Error('实际 HTTPS 服务尚未就绪')}console.log('HTTPS 与 OIDC 地址验证通过');`],dir);
  state.status='running';state.checkedAt=new Date().toISOString();await put(path.join(dir,'installation.json'),state);console.log(check.trim());console.log('社区已启动：'+state.origin+'/ownwe/community');return {origin:state.origin,status:'running'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const args=process.argv.slice(2),get=k=>{const i=args.indexOf(k);if(i<0||!args[i+1]||args[i+1].startsWith('--'))throw Error('缺少参数 '+k);return args[i+1]};
  try{if(args[0]==='prepare')console.log(JSON.stringify(await prepareInstall({configFile:get('--config'),directory:get('--directory')})));else if(args[0]==='up')await startInstall({directory:get('--directory'),confirmed:args.includes('--confirm')});else throw Error('使用 prepare 或 up 子命令')}
  catch(e){console.error(e.message);process.exitCode=1}
}
