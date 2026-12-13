// Trusted deployment entry point. It is deliberately not exposed as an HTTP route.
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,createHmac,timingSafeEqual} from 'node:crypto';
import {authority} from './authority.mjs';
import {provisioning} from './provisioning.mjs';
import {dexAdmin} from './dex-admin.mjs';

const [action,id,attempt]=process.argv.slice(2);
if(!/^[a-f0-9-]{36}$/.test(id||''))throw Error('需要有效的申请号');
const db=new DatabaseSync(process.env.AIGO_C2_DB);db.exec('PRAGMA busy_timeout=5000');
const origin=process.env.OWNWE_ACCOUNT_ORIGIN,auth=authority(db,{origin,operator:process.env.AIGO_OPERATOR_EMAIL}),store=provisioning({db,auth});
let dex;
async function clients(allowReady=false){
  const r=allowReady&&store.record(id).status==='ready'?store.record(id):store.lease(id,attempt),legacy=r.mode==='connect'&&r.domain===origin,prefix=legacy?'aigo-':'ownwe-'+id.replaceAll('-','').slice(0,16)+'-';
  dex=dexAdmin({address:process.env.OWNWE_DEX_GRPC,ca:process.env.OWNWE_DEX_CA,cert:process.env.OWNWE_DEX_CERT,key:process.env.OWNWE_DEX_KEY});
  const roles=['publisher','fulfiller','cli','admin'],existing=[];
  for(const role of roles)existing.push(await dex.getClient(prefix+role));
  const secret=existing.find(Boolean)?.secret||randomBytes(32).toString('base64url');
  async function ensure(client){
    const old=await dex.getClient(client.id);
    if(old){if(old.secret!==client.secret||old.public||old.trusted_peers.length||JSON.stringify(old.redirect_uris)!==JSON.stringify(client.redirect_uris))throw Object.assign(Error('已有登录配置与申请不符'),{code:'CLIENT_BINDING_CHANGED'});return}
    const made=await dex.createClient(client);if(made.already_exists)throw Error('登录配置并发变化，请重试');
  }
  for(const role of roles)await ensure({id:prefix+role,secret,redirect_uris:[r.domain+'/ownwe/auth/callback/'+role],name:r.name+' '+role});
  return {request:r,clientPrefix:prefix,exchangeSecret:secret,
    issuer:process.env.AIGO_ISSUER,accountOrigin:origin,operator:process.env.AIGO_OPERATOR_EMAIL,
    provisionKey:createHmac('sha256',secret).update('OWNWE provisioning '+id).digest('base64url')};
}
try{
  let result;
  if(action==='inspect')result=store.record(id);
  else if(action==='claim')result=store.claim(id);
  else if(action==='clients')result=await clients();
  else if(action==='heartbeat'){store.heartbeat(id,attempt);result={ok:true}}
  else if(action==='fail')result=store.failed(id,attempt,'DEPLOYMENT_FAILED');
  else if(action==='verify'||action==='probe'){
    const credentials=await clients(action==='probe'),r=credentials.request,nonce=randomBytes(32).toString('base64url');
    const get=async suffix=>{const res=await fetch(r.domain+suffix,{redirect:'error',signal:AbortSignal.timeout(15000)});if(!res.ok)throw Error('实际服务尚未就绪');return res.json()};
    const {proof,signature}=await get('/ownwe/provisioning-proof?nonce='+nonce);
    const expected=createHmac('sha256',credentials.provisionKey).update(JSON.stringify(proof)).digest('base64url');
    if(typeof signature!=='string'||signature.length!==expected.length||!timingSafeEqual(Buffer.from(signature),Buffer.from(expected))||proof.protocol!==1||proof.request!==id||proof.origin!==r.domain||proof.nonce!==nonce||proof.issuer!==credentials.issuer||proof.client_prefix!==credentials.clientPrefix||!db.prepare('SELECT 1 FROM community_instances WHERE request=?').get(id)&&proof.name!==r.name)throw Error('社区身份与初始化申请不匹配');
    const oidc=await fetch(credentials.issuer+'/.well-known/openid-configuration',{redirect:'error',signal:AbortSignal.timeout(8000)});if(!oidc.ok||(await oidc.json()).issuer!==credentials.issuer)throw Error('登录服务未就绪');
    result=action==='probe'?{domain:r.domain,status:r.status,verified:true}:store.complete(id,attempt);
  }else throw Error('部署命令无效');
  process.stdout.write(JSON.stringify(result));
}catch(error){console.error(JSON.stringify({code:error.code||'PROVISIONING_FAILED',message:error.message}));process.exitCode=1}
finally{dex?.close();db.close()}
