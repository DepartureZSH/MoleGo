import { randomUUID,randomBytes,randomInt,createCipheriv,createDecipheriv,createHmac,timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import {migrateSchema} from '../migrations.mjs';
import { opaque,digest } from './authority.mjs';
import { failure } from '@ownwe/schema';
import { reject } from '../../packages/sdk/lifecycle.mjs';

export const accountEmail=value=>{
  if(typeof value!=='string'||value.length>254||! /^[^\s<>@,;\r\n]+@[^\s<>@,;\r\n]+\.[^\s<>@,;\r\n]+$/.test(value.trim()))reject('请输入有效的邮箱');
  return value.trim().toLowerCase();
};
const nameOf=value=>{if(typeof value!=='string'||!value.trim()||value.trim().length>80||/[\x00-\x1f]/.test(value))reject('昵称需要 1 至 80 个字符');return value.trim()};
const passwordOf=(value,confirmation)=>{
  if(typeof value!=='string'||value.length<12||Buffer.byteLength(value)>72)reject('密码至少 12 个字符，UTF-8 编码不超过 72 字节');
  if(value!==confirmation)reject('两次输入的密码不一致');return value;
};
const publicMessage='如果该邮箱可以办理，邮件将发送到该邮箱。请查看邮箱并按链接继续。';

// Private account jobs and encrypted mail are deliberately separate from the C1-readable directory.
export function accountStore({db,directory,auth,dex,mailer=null,origin,key,registration='invite',clock=Date.now,autoStart=true,intervalMs=500}) {
  if(!Buffer.isBuffer(key)||key.length!==32)throw Error('账户服务需要独立的 32 字节数据密钥');
  if(!['invite','open'].includes(registration))throw Error('开户策略无效');
  const version=db.prepare('PRAGMA user_version').get().user_version;
  if(version>1)throw Error('账户数据版本需要兼容的软件');
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000');
  migrateSchema(db,'private-accounts',[`
    CREATE TABLE IF NOT EXISTS account_meta(name TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS account_browsers(id TEXT PRIMARY KEY,csrf TEXT NOT NULL,expires INTEGER NOT NULL,return_to TEXT);
    CREATE TABLE IF NOT EXISTS account_actions(id TEXT PRIMARY KEY,browser TEXT NOT NULL,kind TEXT NOT NULL,token TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS account_invites(hash TEXT PRIMARY KEY,email TEXT NOT NULL,creator TEXT NOT NULL,status TEXT NOT NULL,expires INTEGER NOT NULL,created INTEGER NOT NULL,return_to TEXT);
    CREATE TABLE IF NOT EXISTS account_users(email TEXT PRIMARY KEY,user_id TEXT NOT NULL UNIQUE,name TEXT NOT NULL,status TEXT NOT NULL,created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS account_tokens(hash TEXT PRIMARY KEY,kind TEXT NOT NULL,email TEXT NOT NULL,invite TEXT,expires INTEGER NOT NULL,used INTEGER,operation TEXT);
    CREATE TABLE IF NOT EXISTS account_commands(browser TEXT NOT NULL,key TEXT NOT NULL,fingerprint TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(browser,key));
    CREATE TABLE IF NOT EXISTS account_jobs(id TEXT PRIMARY KEY,browser TEXT NOT NULL,email TEXT NOT NULL,kind TEXT NOT NULL,payload TEXT NOT NULL,
      status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next_attempt INTEGER NOT NULL,lease TEXT,lease_until INTEGER,error TEXT,created INTEGER NOT NULL,updated INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS account_jobs_due ON account_jobs(status,next_attempt);
    CREATE TABLE IF NOT EXISTS account_mail(id TEXT PRIMARY KEY,email TEXT NOT NULL,payload TEXT,ref_kind TEXT NOT NULL,ref TEXT,status TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,next_attempt INTEGER NOT NULL,lease TEXT,lease_until INTEGER,error TEXT,provider_id TEXT,created INTEGER NOT NULL,updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS account_limits(key TEXT PRIMARY KEY,window INTEGER NOT NULL,hits INTEGER NOT NULL);
    PRAGMA user_version=1;
  `,"CREATE UNIQUE INDEX IF NOT EXISTS account_mail_notice ON account_mail(ref_kind,ref) WHERE ref_kind='account_notice';"]);
  migrateSchema(db,'account-codes',['CREATE TABLE IF NOT EXISTS account_codes(email TEXT PRIMARY KEY,kind TEXT NOT NULL,code_hash TEXT NOT NULL,invite TEXT,attempts INTEGER NOT NULL DEFAULT 0,expires INTEGER NOT NULL,used INTEGER,operation TEXT);']);
  migrateSchema(directory,'account-security-ops',['CREATE TABLE IF NOT EXISTS account_security_ops(id TEXT PRIMARY KEY,email TEXT NOT NULL,version INTEGER NOT NULL,status TEXT NOT NULL);']);
  const notices=auth.notices;
  const now=()=>clock();
  const seal=value=>{const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv),body=Buffer.concat([cipher.update(JSON.stringify(value)),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64url')};
  const open=value=>{const bytes=Buffer.from(value,'base64url'),cipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));cipher.setAuthTag(bytes.subarray(12,28));return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]))};
  const sentinel=db.prepare("SELECT value FROM account_meta WHERE name='key-check'").get();
  if(sentinel){try{if(open(sentinel.value).service!=='ownwe-accounts')throw Error()}catch{throw Error('账户数据密钥不匹配')}}
  else db.prepare("INSERT INTO account_meta VALUES('key-check',?)").run(seal({service:'ownwe-accounts'}));
  const tx=(connection,fn)=>{connection.exec('BEGIN IMMEDIATE');try{const result=fn();connection.exec('COMMIT');return result}catch(e){connection.exec('ROLLBACK');throw e}};
  let running,closed=false,timer;
  function limit(scope,max,period) {
    const id=digest(scope),at=now();
    const row=db.prepare(`INSERT INTO account_limits VALUES(?,?,1) ON CONFLICT(key) DO UPDATE SET
      hits=CASE WHEN account_limits.window+?>? THEN account_limits.hits+1 ELSE 1 END,
      window=CASE WHEN account_limits.window+?>? THEN account_limits.window ELSE excluded.window END RETURNING *`).get(id,at,period,at,period,at);
    if(row.hits>max)throw Object.assign(failure('RATE_LIMITED'),{retry_after:Math.max(1,Math.ceil((row.window+period-at)/1000))});
  }
  function safeReturn(value) {
    if(!value)return null;
    try{const url=new URL(value);if(url.username||url.password||url.search||url.hash||!directory.prepare('SELECT 1 FROM alliance WHERE domain=?').get(url.origin)||!/^\/(?:molego|ownwe)\/(?:publisher|fulfiller|community|login|todos|me|demands\/[\w-]+|workspaces\/[\w-]+)$/.test(url.pathname))throw Error();return url.href}catch{reject('返回目标不在获准社区的有效页面中')}
  }
  function browser(token,ip='local') {
    let row=token&&db.prepare('SELECT * FROM account_browsers WHERE id=? AND expires>?').get(digest(token),now());
    if(!row){
      limit('browser:'+ip,60,60000);token=opaque();row={id:digest(token),csrf:opaque(),expires:now()+43200000,return_to:null};
      db.prepare('DELETE FROM account_browsers WHERE expires<?').run(now());
      db.prepare('DELETE FROM account_actions WHERE expires<? OR browser NOT IN (SELECT id FROM account_browsers)').run(now());
      db.prepare('DELETE FROM account_commands WHERE browser NOT IN (SELECT id FROM account_browsers)').run();
      db.prepare('DELETE FROM account_limits WHERE window<?').run(now()-86400000);
      db.prepare('INSERT INTO account_browsers VALUES(?,?,?,NULL)').run(row.id,row.csrf,row.expires);
    }
    return {...row,token};
  }
  function returnTo(session,value) {const target=safeReturn(value);db.prepare('UPDATE account_browsers SET return_to=? WHERE id=?').run(target,session.id);session.return_to=target;return target}
  function action(session,id,kind) {
    if(typeof id!=='string'||!id)reject('链接已失效或不属于当前浏览器，请重新打开邮件链接',410);
    const flow=db.prepare('SELECT * FROM account_actions WHERE id=? AND browser=? AND kind=? AND expires>?').get(id,session.id,kind,now());
    if(!flow)reject('链接已失效或不属于当前浏览器，请重新打开邮件链接',410);
    if(kind==='invite'){
      const invite=db.prepare("SELECT * FROM account_invites WHERE hash=? AND status='active' AND expires>?").get(flow.token,now());
      if(!invite)reject('邀请已使用、撤销或过期',410);return {...flow,...invite,token:flow.token};
    }
    const token=db.prepare('SELECT * FROM account_tokens WHERE hash=? AND kind=? AND used IS NULL AND expires>?').get(flow.token,kind,now());
    if(!token)reject('链接已使用或过期，请重新申请邮件',410);
    return {...flow,...token,token:flow.token};
  }
  function capture(session,kind,raw) {
    if(typeof raw!=='string'||!/^[-\w]{43}$/.test(raw))reject('链接无效',410);
    const hash=digest(raw),row=kind==='invite'?db.prepare("SELECT * FROM account_invites WHERE hash=? AND status='active' AND expires>?").get(hash,now()):
      db.prepare('SELECT * FROM account_tokens WHERE hash=? AND kind=? AND used IS NULL AND expires>?').get(hash,kind,now());
    if(!row)reject('链接已使用、撤销或过期',410);
    const id=randomUUID();db.prepare('INSERT INTO account_actions VALUES(?,?,?,?,?)').run(id,session.id,kind,hash,row.expires);
    const target=row.return_to||(row.invite&&db.prepare('SELECT return_to FROM account_invites WHERE hash=?').get(row.invite)?.return_to);
    if(target)returnTo(session,target);
    return id;
  }
  const fingerprint=(kind,values)=>createHmac('sha256',key).update(JSON.stringify([kind,values])).digest('hex');
  function previous(session,b,kind,values) {
    if(typeof b.key!=='string'||!b.key||b.key.length>100)reject('需要本次操作标识');
    const fp=fingerprint(kind,values),row=db.prepare('SELECT * FROM account_commands WHERE browser=? AND key=?').get(session.id,b.key);
    if(row&&row.fingerprint!==fp)throw failure('CONFLICT');return row?JSON.parse(row.result):null;
  }
  function commit(session,b,kind,values,fn) {
    return tx(db,()=>{const existing=previous(session,b,kind,values);if(existing)return existing;
      const result=fn();db.prepare('INSERT INTO account_commands VALUES(?,?,?,?)').run(session.id,b.key,fingerprint(kind,values),JSON.stringify(result));return result});
  }
  function mail(email,subject,text,refKind,ref) {
    const id=randomUUID();db.prepare("INSERT INTO account_mail(id,email,payload,ref_kind,ref,status,next_attempt,created,updated) VALUES(?,?,?,?,?,'queued',?,?,?)")
      .run(id,email,seal({subject,text}),refKind,ref,now(),now(),now());return id;
  }
  function dexLocalSub(userId) {
    const idBuf=Buffer.from(String(userId),'utf8'),connBuf=Buffer.from('local','utf8');
    return Buffer.concat([Buffer.from([0x0a,idBuf.length]),idBuf,Buffer.from([0x12,connBuf.length]),connBuf]).toString('base64').replace(/=+$/,'');
  }
  function sendCode(email,kind,invite=null) {
    const code=String(randomInt(0,1000000)).padStart(6,'0'),hash=digest(email+':'+kind+':'+code);
    db.prepare('INSERT INTO account_codes(email,kind,code_hash,invite,attempts,expires,used,operation) VALUES(?,?,?,?,0,?,NULL,NULL) ON CONFLICT(email) DO UPDATE SET kind=excluded.kind,code_hash=excluded.code_hash,invite=excluded.invite,attempts=0,expires=excluded.expires,used=NULL,operation=NULL')
      .run(email,kind,hash,invite,now()+600000);
    const subject=kind==='verify'?'MoleGo 注册验证码':kind==='login'?'MoleGo 登录验证码':'MoleGo 重设密码验证码';
    const text=kind==='verify'
      ? '您的 MoleGo 注册验证码为：'+code+'\n\n请在注册页面输入该 6 位验证码完成开户与密码设置。\n验证码 10 分钟内有效，仅可使用一次。若非本人申请，可忽略此邮件。'
      : kind==='login'
        ? '您的 MoleGo 登录验证码为：'+code+'\n\n请在登录页面输入该 6 位验证码完成登录。\n验证码 10 分钟内有效，仅可使用一次。若非本人操作，请及时修改密码。'
        : '您的 MoleGo 重设密码验证码为：'+code+'\n\n请在找回密码页面输入该 6 位验证码并设置新密码。\n验证码 10 分钟内有效，仅可使用一次。若非本人申请，可忽略此邮件。';
    mail(email,subject,text,'verify_code',hash);
  }
  function token(email,kind,invite=null) {
    const raw=opaque(),hash=digest(raw);
    db.prepare('UPDATE account_tokens SET used=? WHERE email=? AND kind=? AND used IS NULL').run(now(),email,kind);
    db.prepare('INSERT INTO account_tokens VALUES(?,?,?,?,?,NULL,NULL)').run(hash,kind,email,invite,now()+1800000);
    const link=origin+'/molego/account/link/'+kind+'?token='+raw;
    mail(email,kind==='verify'?'MoleGo 完成邮箱验证与开户':'MoleGo 重设密码',
      (kind==='verify'?'请打开以下链接，确认邮箱后由您本人设置密码。':'若您申请重设密码，请打开以下链接设置新密码。')+'\n'+link+'\n\n链接 30 分钟内有效，且只能完成一次。若非本人申请，可忽略此邮件。',kind,hash);
  }
  function admin(u){if(!u||u.client!=='account'||!u.admin)throw failure('ROLE_NOT_GRANTED')}
  function owner(u){if(!u||u.client!=='account')throw failure('UNAUTHENTICATED');return accountEmail(u.email)}
  function requireMail(){if(!mailer)reject('账户邮件服务尚未配置，请稍后再试',503)}
  function invite(u,session,b) {
    admin(u);requireMail();const email=accountEmail(b.email),target=safeReturn(b.return_to);
    return commit(session,b,'invite',[u.sub,email,target],()=>{
      limit('invite:'+u.sub,30,3600000);
      if(directory.prepare('SELECT 1 FROM accounts WHERE lower(email)=?').get(email)||db.prepare("SELECT 1 FROM account_users WHERE email=? AND status='active'").get(email))reject('该邮箱已有账号，可直接登录',409);
      db.prepare("UPDATE account_invites SET status='revoked' WHERE email=? AND status='active'").run(email);
      const raw=opaque(),hash=digest(raw);db.prepare("INSERT INTO account_invites VALUES(?,?,?,'active',?,?,?)").run(hash,email,u.sub,now()+172800000,now(),target);
      const id=mail(email,'MoleGo 账号邀请','您收到 MoleGo 账号邀请。注册账号后，社区资格仍需单独申请。\n'+origin+'/molego/account/link/invite?token='+raw+'\n\n邀请 48 小时内有效。','invite',hash);
      return {id,status:'queued'};
    });
  }
  function register(session,b,ip) {
    requireMail();const flow=registration==='invite'?action(session,b.flow,'invite'):null,email=flow?.email||accountEmail(b.email);
    const useCode=b.mode==='code'||(registration==='open'&&b.mode!=='link');
    return commit(session,b,'register',[b.flow||null,email,useCode?'code':'link'],()=>{
      limit('register-ip:'+ip,20,3600000);limit('register-mail:'+email,1,60000);
      const active=db.prepare("SELECT 1 FROM account_users WHERE email=? AND status IN ('active','provisioning')").get(email)||directory.prepare('SELECT 1 FROM accounts WHERE lower(email)=?').get(email);
      if(!active){
        if(useCode)sendCode(email,'verify',flow?.token||null);
        else token(email,'verify',flow?.token||null);
      }
      return {message:useCode?'如果该邮箱可以注册，6 位验证码已发送至该邮箱，请在 10 分钟内输入。':publicMessage,mode:useCode?'code':'link'};
    });
  }
  async function knownUser(email) {
    const existing=db.prepare('SELECT * FROM account_users WHERE email=?').get(email);
    if(existing)return existing;
    const upstream=await dex.findPassword(email);if(!upstream)return null;
    db.prepare("INSERT OR IGNORE INTO account_users VALUES(?,?,?,'active',?)").run(email,upstream.user_id,upstream.username||email,now());
    return db.prepare('SELECT * FROM account_users WHERE email=?').get(email);
  }
  async function resetRequest(session,b,ip) {
    requireMail();const email=accountEmail(b.email),useCode=b.mode==='code'||(registration==='open'&&b.mode!=='link');
    const existing=previous(session,b,'reset-request',[email,useCode?'code':'link']);if(existing)return existing;
    limit('reset-ip:'+ip,20,3600000);limit('reset-mail:'+email,1,60000);
    const user=await knownUser(email);
    return commit(session,b,'reset-request',[email,useCode?'code':'link'],()=>{
      if(user?.status==='active'){
        if(useCode)sendCode(email,'reset');
        else token(email,'reset');
      }
      return {message:useCode?'如果该邮箱存在有效账号，6 位验证码已发送至该邮箱，请在 10 分钟内输入。':publicMessage,mode:useCode?'code':'link'};
    });
  }
  function queue(session,email,kind,payload) {
    if(kind!=='profile'&&db.prepare("SELECT 1 FROM account_jobs WHERE email=? AND kind<>'profile' AND status IN ('prepared','queued','running','retry')").get(email))reject('另一项账户安全操作正在处理，请先查看操作结果',409);
    const id=randomUUID();db.prepare("INSERT INTO account_jobs(id,browser,email,kind,payload,status,next_attempt,created,updated) VALUES(?,?,?,?,?,'prepared',?,?,?)")
      .run(id,session.id,email,kind,seal(payload),now(),now(),now());return {id,status:'prepared'};
  }
  async function activate(session,b) {
    const name=nameOf(b.name),password=passwordOf(b.password,b.confirmation),values=[b.flow,name,password];
    const old=previous(session,b,'activate',values);if(old)return old;
    const flow=action(session,b.flow,'verify');
    if(await dex.findPassword(flow.email))reject('账号已存在，请登录或使用找回密码',409);
    const hash=await bcrypt.hash(password,12);
    return commit(session,b,'activate',values,()=>{
      const current=action(session,b.flow,'verify');
      if(current.invite&&!db.prepare("SELECT 1 FROM account_invites WHERE hash=? AND status='active' AND expires>?").get(current.invite,now()))reject('邀请已失效',410);
      const id=randomUUID();db.prepare("INSERT INTO account_users VALUES(?,?,?,'provisioning',?)").run(current.email,id,name,now());
      const result=queue(session,current.email,'activate',{user_id:id,name,hash});
      db.prepare('UPDATE account_tokens SET used=?,operation=? WHERE hash=?').run(now(),result.id,current.token);
      if(current.invite)db.prepare("UPDATE account_invites SET status='used' WHERE hash=?").run(current.invite);
      return result;
    });
  }
  async function activateWithCode(session,b,ip='local') {
    const email=accountEmail(b.email),code=String(b.code||'').trim(),name=nameOf(b.name),password=passwordOf(b.password,b.confirmation);
    if(!/^\d{6}$/.test(code))reject('请输入 6 位数字验证码',400);
    const values=[email,code,name,password],old=previous(session,b,'activate-code',values);if(old)return old;
    limit('verify-code-ip:'+ip,30,3600000);
    const row=db.prepare("SELECT * FROM account_codes WHERE email=? AND kind='verify' AND used IS NULL AND expires>?").get(email,now());
    if(!row||row.attempts>=5)reject('验证码无效或已过期，请重新获取',410);
    const got=Buffer.from(digest(email+':verify:'+code)),exp=Buffer.from(row.code_hash);
    if(got.length!==exp.length||!timingSafeEqual(got,exp)){
      db.prepare('UPDATE account_codes SET attempts=attempts+1 WHERE email=?').run(email);
      reject('验证码不正确，请核对后重试',400);
    }
    if(await dex.findPassword(email))reject('账号已存在，请直接登录或使用找回密码',409);
    const hash=await bcrypt.hash(password,12);
    return commit(session,b,'activate-code',values,()=>{
      const current=db.prepare("SELECT * FROM account_codes WHERE email=? AND kind='verify' AND used IS NULL AND expires>?").get(email,now());
      if(!current||current.attempts>=5)reject('验证码无效或已过期，请重新获取',410);
      const curGot=Buffer.from(digest(email+':verify:'+code)),curExp=Buffer.from(current.code_hash);
      if(curGot.length!==curExp.length||!timingSafeEqual(curGot,curExp))reject('验证码不正确，请核对后重试',400);
      if(current.invite&&!db.prepare("SELECT 1 FROM account_invites WHERE hash=? AND status='active' AND expires>?").get(current.invite,now()))reject('邀请已失效',410);
      if(db.prepare("SELECT 1 FROM account_users WHERE email=? AND status IN ('active','provisioning')").get(email))reject('账号已存在，请直接登录或使用找回密码',409);
      const id=randomUUID();db.prepare("INSERT INTO account_users VALUES(?,?,?,'provisioning',?)").run(email,id,name,now());
      const result=queue(session,email,'activate',{user_id:id,name,hash});
      db.prepare('UPDATE account_codes SET used=?,operation=? WHERE email=?').run(now(),result.id,email);
      if(current.invite)db.prepare("UPDATE account_invites SET status='used' WHERE hash=?").run(current.invite);
      return result;
    });
  }
  async function loginCodeRequest(session,b,ip) {
    requireMail();const email=accountEmail(b.email),existing=previous(session,b,'login-code-request',[email]);if(existing)return existing;
    limit('login-code-ip:'+ip,30,3600000);limit('login-code-mail:'+email,1,60000);
    const user=await knownUser(email);
    const security=directory.prepare('SELECT blocked FROM account_security WHERE email=?').get(email);
    return commit(session,b,'login-code-request',[email],()=>{
      if(user?.status==='active'&&!security?.blocked)sendCode(email,'login');
      return {message:'如果该邮箱存在有效账号，6 位登录验证码已发送至该邮箱，请在 10 分钟内输入。',mode:'code'};
    });
  }
  async function verifyLoginCode(session,b,ip='local') {
    const email=accountEmail(b.email),code=String(b.code||'').trim();
    if(!/^\d{6}$/.test(code))reject('请输入 6 位数字验证码',400);
    limit('login-verify-ip:'+ip,30,3600000);
    const row=db.prepare("SELECT * FROM account_codes WHERE email=? AND kind='login' AND used IS NULL AND expires>?").get(email,now());
    if(!row||row.attempts>=5)reject('验证码无效或已过期，请重新获取',410);
    const got=Buffer.from(digest(email+':login:'+code)),exp=Buffer.from(row.code_hash);
    if(got.length!==exp.length||!timingSafeEqual(got,exp)){
      db.prepare('UPDATE account_codes SET attempts=attempts+1 WHERE email=?').run(email);
      reject('验证码不正确，请核对后重试',400);
    }
    const user=await knownUser(email);if(!user||user.status!=='active')reject('验证码无效或已过期，请重新获取',410);
    const security=directory.prepare('SELECT blocked FROM account_security WHERE email=?').get(email);
    if(security?.blocked)throw failure('UNAUTHENTICATED');
    const consumed=tx(db,()=>{
      const cur=db.prepare("SELECT * FROM account_codes WHERE email=? AND kind='login' AND used IS NULL AND expires>?").get(email,now());
      if(!cur||cur.attempts>=5)reject('验证码无效或已过期，请重新获取',410);
      const curGot=Buffer.from(digest(email+':login:'+code)),curExp=Buffer.from(cur.code_hash);
      if(curGot.length!==curExp.length||!timingSafeEqual(curGot,curExp))reject('验证码不正确，请核对后重试',400);
      db.prepare('UPDATE account_codes SET used=? WHERE email=?').run(now(),email);
      return true;
    });
    if(!consumed)throw failure('UNAUTHENTICATED');
    const existingAccount=directory.prepare('SELECT sub,name FROM accounts WHERE lower(email)=?').get(email);
    const profile=directory.prepare('SELECT name FROM account_profiles WHERE email=?').get(email);
    return {
      sub:existingAccount?.sub||dexLocalSub(user.user_id),
      email,
      name:profile?.name||existingAccount?.name||user.name||email,
    };
  }
  async function resetWithCode(session,b,ip='local') {
    const email=accountEmail(b.email),code=String(b.code||'').trim(),password=passwordOf(b.password,b.confirmation);
    if(!/^\d{6}$/.test(code))reject('请输入 6 位数字验证码',400);
    const values=[email,code,password],old=previous(session,b,'reset-code',values);if(old)return old;
    limit('reset-code-ip:'+ip,30,3600000);
    const row=db.prepare("SELECT * FROM account_codes WHERE email=? AND kind='reset' AND used IS NULL AND expires>?").get(email,now());
    if(!row||row.attempts>=5)reject('验证码无效或已过期，请重新获取',410);
    const got=Buffer.from(digest(email+':reset:'+code)),exp=Buffer.from(row.code_hash);
    if(got.length!==exp.length||!timingSafeEqual(got,exp)){
      db.prepare('UPDATE account_codes SET attempts=attempts+1 WHERE email=?').run(email);
      reject('验证码不正确，请核对后重试',400);
    }
    const user=await knownUser(email);if(!user||user.status!=='active')reject('验证码无效或已过期，请重新获取',410);
    const hash=await bcrypt.hash(password,12);
    return commit(session,b,'reset-code',values,()=>{
      const current=db.prepare("SELECT * FROM account_codes WHERE email=? AND kind='reset' AND used IS NULL AND expires>?").get(email,now());
      if(!current||current.attempts>=5)reject('验证码无效或已过期，请重新获取',410);
      const curGot=Buffer.from(digest(email+':reset:'+code)),curExp=Buffer.from(current.code_hash);
      if(curGot.length!==curExp.length||!timingSafeEqual(curGot,curExp))reject('验证码不正确，请核对后重试',400);
      const result=queue(session,email,'password',{user_id:user.user_id,hash});
      db.prepare('UPDATE account_codes SET used=?,operation=? WHERE email=?').run(now(),result.id,email);
      return result;
    });
  }
  async function reset(session,b) {
    const password=passwordOf(b.password,b.confirmation),values=[b.flow,password],old=previous(session,b,'reset',values);if(old)return old;
    const flow=action(session,b.flow,'reset'),user=await knownUser(flow.email);if(!user||user.status!=='active')reject('该链接当前不可使用',410);
    const hash=await bcrypt.hash(password,12);
    return commit(session,b,'reset',values,()=>{
      const current=action(session,b.flow,'reset'),result=queue(session,current.email,'password',{user_id:user.user_id,hash});
      db.prepare('UPDATE account_tokens SET used=?,operation=? WHERE hash=?').run(now(),result.id,current.token);return result;
    });
  }
  function fresh(u,recheck){const current=recheck();if(current.sub!==u.sub||owner(current)!==owner(u))throw failure('UNAUTHENTICATED');return current}
  async function profile(u,session,b,recheck) {
    const email=owner(u),name=nameOf(b.name),values=[u.sub,name],old=previous(session,b,'profile',values);if(old)return old;
    const user=await knownUser(email);fresh(u,recheck);if(!user)reject('当前身份源不支持本地资料修改',409);
    return commit(session,b,'profile',values,()=>{fresh(u,recheck);return queue(session,email,'profile',{user_id:user.user_id,name})});
  }
  async function password(u,session,b,recheck) {
    const email=owner(u),password=passwordOf(b.password,b.confirmation),values=[u.sub,password],old=previous(session,b,'password',values);if(old)return old;
    limit('password-check:'+email,6,600000);
    if(typeof b.current_password!=='string'||!await dex.verify(email,b.current_password))reject('当前密码不正确',403);
    const user=await knownUser(email),hash=await bcrypt.hash(password,12);fresh(u,recheck);
    return commit(session,b,'password',values,()=>{fresh(u,recheck);return queue(session,email,'password',{user_id:user.user_id,hash})});
  }
  function sessions(u,currentHash) {
    owner(u);const rows=directory.prepare('SELECT * FROM sessions WHERE sub=? AND expires>? ORDER BY expires DESC').all(u.sub,now());
    return rows.map(row=>{
      directory.prepare('INSERT OR IGNORE INTO session_info VALUES(?,?,NULL)').run(row.hash,opaque());
      const info=directory.prepare('SELECT * FROM session_info WHERE hash=?').get(row.hash);
      return {id:info.id,community:row.domain,client:row.client,scope:directory.prepare('SELECT scope FROM session_scopes WHERE hash=?').get(row.hash)?.scope||row.client,expires:row.expires,created:info.created,current:row.hash===currentHash};
    });
  }
  function revokeSession(u,id) {
    owner(u);const row=directory.prepare('SELECT s.hash FROM sessions s JOIN session_info i ON i.hash=s.hash WHERE i.id=? AND s.sub=?').get(id,u.sub);
    if(!row)throw failure('NOT_FOUND');
    tx(directory,()=>{for(const table of ['session_versions','session_scopes','session_info'])directory.prepare('DELETE FROM '+table+' WHERE hash=?').run(row.hash);directory.prepare('DELETE FROM sessions WHERE hash=?').run(row.hash)});
    return {revoked:true};
  }
  async function revokeOthers(u,session,b,currentHash,recheck) {
    const email=owner(u),values=[u.sub,currentHash],old=previous(session,b,'revoke-others',values);if(old)return old;
    limit('password-check:'+email,6,600000);if(typeof b.current_password!=='string'||!await dex.verify(email,b.current_password))reject('当前密码不正确',403);
    fresh(u,recheck);return commit(session,b,'revoke-others',values,()=>queue(session,email,'sessions',{preserve:currentHash}));
  }
  function fence(job) {
    if(job.kind==='profile')return;
    tx(directory,()=>{
      if(directory.prepare('SELECT 1 FROM account_security_ops WHERE id=?').get(job.id))return;
      const version=(directory.prepare('SELECT version FROM account_security WHERE email=?').get(job.email)?.version||0)+1;
      directory.prepare('INSERT INTO account_security VALUES(?,?,1,?) ON CONFLICT(email) DO UPDATE SET version=excluded.version,blocked=1,auth_after=excluded.auth_after').run(job.email,version,now());
      directory.prepare("INSERT INTO account_security_ops VALUES(?,?,?,'pending')").run(job.id,job.email,version);
      const preserve=job.kind==='sessions'?open(job.payload).preserve:null;
      const hashes=directory.prepare('SELECT hash FROM sessions WHERE sub IN (SELECT sub FROM accounts WHERE lower(email)=?)').all(job.email);
      for(const {hash} of hashes){
        if(hash===preserve){directory.prepare('INSERT INTO session_versions VALUES(?,?) ON CONFLICT(hash) DO UPDATE SET version=excluded.version').run(hash,version);continue}
        for(const table of ['session_versions','session_scopes','session_info'])directory.prepare('DELETE FROM '+table+' WHERE hash=?').run(hash);
        directory.prepare('DELETE FROM sessions WHERE hash=?').run(hash);
      }
    });
  }
  function ready(id) {
    const job=db.prepare('SELECT * FROM account_jobs WHERE id=?').get(id);if(!job||job.status!=='prepared')return;
    fence(job);db.prepare("UPDATE account_jobs SET status='queued',updated=? WHERE id=? AND status='prepared'").run(now(),id);
  }
  function jobView(row){return row?{id:row.id,kind:row.kind,status:row.status,created:row.created,updated:row.updated,error:row.error}:null}
  function operation(session,id) {const row=db.prepare('SELECT * FROM account_jobs WHERE id=? AND browser=?').get(id,session.id);if(!row)throw failure('NOT_FOUND');return jobView(row)}
  const recent=session=>db.prepare('SELECT * FROM account_jobs WHERE browser=? ORDER BY created DESC LIMIT 30').all(session.id).map(jobView);
  const invited=u=>{admin(u);return db.prepare('SELECT hash AS id,email,status,created,expires FROM account_invites ORDER BY created DESC LIMIT 100').all()};
  function revokeInvite(u,session,id,b) {
    admin(u);return commit(session,b,'revoke-invite',[u.sub,id],()=>{
      const result=db.prepare("UPDATE account_invites SET status='revoked' WHERE hash=? AND status='active'").run(id);
      if(!result.changes)throw failure('NOT_FOUND');
      db.prepare('UPDATE account_tokens SET used=? WHERE invite=? AND used IS NULL').run(now(),id);return {revoked:true};
    });
  }
  function retryOperation(u,session,id,b) {
    return commit(session,b,'retry-operation',[u?.sub||null,id],()=>{
      const job=db.prepare('SELECT * FROM account_jobs WHERE id=?').get(id);
      if(!job||job.browser!==session.id&&!u?.admin)throw failure('NOT_FOUND');
      if(job.status!=='failed')reject('此操作无需人工重试',409);
      const security=directory.prepare('SELECT version FROM account_security_ops WHERE id=?').get(id);
      if(security&&directory.prepare('SELECT version FROM account_security WHERE email=?').get(job.email)?.version!==security.version)reject('已有更新的账户安全操作，不能重做旧操作',409);
      db.prepare("UPDATE account_jobs SET status='prepared',attempts=0,next_attempt=?,lease=NULL,lease_until=NULL,error=NULL,updated=? WHERE id=?").run(now(),now(),id);
      return {id,status:'prepared'};
    });
  }
  const failures=u=>{admin(u);return db.prepare("SELECT id,email,kind,status,error,created,updated FROM account_jobs WHERE status='failed' ORDER BY created DESC LIMIT 100").all()};
  function claimJob() {
    return tx(db,()=>{
      const job=db.prepare("SELECT * FROM account_jobs j WHERE status IN ('prepared','queued','retry','running') AND next_attempt<=? AND (status<>'running' OR lease_until<?) AND NOT EXISTS(SELECT 1 FROM account_jobs active WHERE active.email=j.email AND active.status='running' AND active.lease_until>? AND active.id<>j.id) ORDER BY created,id LIMIT 1").get(now(),now(),now());
      if(!job)return null;const lease=randomUUID();
      db.prepare("UPDATE account_jobs SET status='running',lease=?,lease_until=?,attempts=attempts+1,updated=? WHERE id=?").run(lease,now()+90000,now(),job.id);
      return {...job,lease,attempts:job.attempts+1};
    });
  }
  async function workIdentity() {
    const job=claimJob();if(!job)return;
    try{
      fence(job);const payload=open(job.payload),security=directory.prepare('SELECT version FROM account_security_ops WHERE id=?').get(job.id);
      if(security&&directory.prepare('SELECT version FROM account_security WHERE email=?').get(job.email)?.version!==security.version){
        db.prepare("UPDATE account_jobs SET status='superseded',updated=? WHERE id=? AND lease=?").run(now(),job.id,job.lease);return;
      }
      if(job.kind==='activate'){
        const result=await dex.createPassword({email:job.email,user_id:payload.user_id,username:payload.name,hash:payload.hash});
        if(result.already_exists&&(await dex.findPassword(job.email))?.user_id!==payload.user_id)throw Object.assign(Error('账号已存在'),{code:'ACCOUNT_EXISTS',permanent:true});
      }else if(job.kind==='profile'||job.kind==='password'){
        if((await dex.findPassword(job.email))?.user_id!==payload.user_id)throw Object.assign(Error('身份记录已变化'),{code:'IDENTITY_CHANGED',permanent:true});
        const updated=await dex.updatePassword({email:job.email,hash:payload.hash,name:payload.name});
        if(updated.not_found)throw Object.assign(Error('身份记录不存在'),{code:'IDENTITY_NOT_FOUND',permanent:true});
      }
      if(['password','sessions'].includes(job.kind))for(const row of directory.prepare('SELECT sub FROM accounts WHERE lower(email)=?').all(job.email))await dex.revokeRefresh(row.sub);
      if(!db.prepare("SELECT 1 FROM account_jobs WHERE id=? AND lease=? AND status='running'").get(job.id,job.lease))return;
      tx(directory,()=>{
        if(payload.name){
          directory.prepare('INSERT INTO account_profiles VALUES(?,?) ON CONFLICT(email) DO UPDATE SET name=excluded.name').run(job.email,payload.name);
          directory.prepare('UPDATE accounts SET name=? WHERE lower(email)=?').run(payload.name,job.email);
        }
        if(security){directory.prepare('UPDATE account_security SET blocked=0,auth_after=? WHERE email=? AND version=?').run(now(),job.email,security.version);
          directory.prepare("UPDATE account_security_ops SET status='done' WHERE id=?").run(job.id)}
      });
      tx(db,()=>{
        if(payload.name)db.prepare('UPDATE account_users SET name=? WHERE email=?').run(payload.name,job.email);
        if(job.kind==='activate')db.prepare("UPDATE account_users SET status='active' WHERE email=?").run(job.email);
        const scrubbed={...payload};delete scrubbed.hash;
        db.prepare("UPDATE account_jobs SET status='done',payload=?,lease=NULL,lease_until=NULL,error=NULL,updated=? WHERE id=? AND lease=?").run(seal(scrubbed),now(),job.id,job.lease);
        if(job.kind==='password'&&mailer)mail(job.email,'MoleGo 密码已变更','您的 MoleGo 密码已变更，已有 MoleGo 会话已撤销。若非本人操作，请使用账号找回并联系运营方。\n'+origin+'/molego/account/reset','notice',null);
      });
    }catch(error){
      const code=String(error.code||'IDENTITY_UNAVAILABLE').replace(/[^a-z0-9_]/gi,'').slice(0,80),status=error.permanent||job.attempts>=8?'failed':'retry';
      db.prepare('UPDATE account_jobs SET status=?,error=?,next_attempt=?,lease=NULL,lease_until=NULL,updated=? WHERE id=? AND lease=?')
        .run(status,code,now()+Math.min(300000,5000*2**(job.attempts-1)),now(),job.id,job.lease);
    }
  }
  function mailValid(job) {
    if(job.ref_kind==='account_notice'){
      const row=directory.prepare('SELECT n.*,a.email FROM account_notices n JOIN accounts a ON a.sub=n.owner WHERE n.id=?').get(job.ref);
      return !!row&&!row.superseded&&!row.read_at&&row.email.toLowerCase()===job.email;
    }
    if(job.ref_kind==='notice')return true;
    if(job.ref_kind==='invite')return !!db.prepare("SELECT 1 FROM account_invites WHERE hash=? AND status='active' AND expires>?").get(job.ref,now());
    if(job.ref_kind==='verify_code')return !!db.prepare('SELECT 1 FROM account_codes WHERE email=? AND code_hash=? AND used IS NULL AND expires>?').get(job.email,job.ref,now());
    return !!db.prepare('SELECT 1 FROM account_tokens WHERE hash=? AND used IS NULL AND expires>?').get(job.ref,now());
  }
  async function workMail() {
    if(!mailer)return;
    const job=tx(db,()=>{
      const row=db.prepare("SELECT * FROM account_mail WHERE status IN ('queued','retry','sending') AND next_attempt<=? AND (status<>'sending' OR lease_until<?) ORDER BY created,id LIMIT 1").get(now(),now());
      if(!row)return null;
      if(!mailValid(row)){db.prepare("UPDATE account_mail SET status='cancelled',payload=NULL,updated=? WHERE id=?").run(now(),row.id);return null}
      if(row.ref_kind==='account_notice'&&row.status==='sending'){db.prepare("UPDATE account_mail SET status='uncertain',error='DELIVERY_OUTCOME_UNKNOWN',lease=NULL,lease_until=NULL,updated=? WHERE id=?").run(now(),row.id);return null}
      const lease=randomUUID();db.prepare("UPDATE account_mail SET status='sending',lease=?,lease_until=?,attempts=attempts+1,updated=? WHERE id=?").run(lease,now()+90000,now(),row.id);
      return {...row,lease,attempts:row.attempts+1};
    });
    if(!job)return;
    try{
      const payload=open(job.payload),result=await mailer.send({id:job.id,to:job.email,...payload,community:origin});
      if(!result?.accepted)throw Error('MAIL_RESULT_UNKNOWN');
      db.prepare("UPDATE account_mail SET status='accepted',payload=NULL,provider_id=?,error=NULL,lease=NULL,lease_until=NULL,updated=? WHERE id=? AND lease=?").run(result.provider_id||null,now(),job.id,job.lease);
    }catch(error){
      const uncertain=job.ref_kind==='account_notice'&&error.ambiguous;
      db.prepare('UPDATE account_mail SET status=?,error=?,next_attempt=?,lease=NULL,lease_until=NULL,updated=? WHERE id=? AND lease=?')
        .run(uncertain?'uncertain':error.permanent||job.attempts>=8?'failed':'retry',String(error.code||'MAIL_UNAVAILABLE').replace(/[^a-z0-9_]/gi,'').slice(0,80),
          now()+Math.max(Number(error.retry_after||0)*1000,Math.min(300000,5000*2**(job.attempts-1))),now(),job.id,job.lease);
    }
  }
  function ingestNotices(){
    if(!mailer)return;
    const rows=directory.prepare('SELECT n.*,a.email FROM account_notices n JOIN accounts a ON a.sub=n.owner WHERE n.mail_queued=0 AND n.superseded=0 AND n.read_at IS NULL ORDER BY n.created,n.id LIMIT 50').all();
    for(const row of rows){
      tx(db,()=>{if(!db.prepare("SELECT 1 FROM account_mail WHERE ref_kind='account_notice' AND ref=?").get(row.id))mail(accountEmail(row.email),'MoleGo 账号与社区事项更新','您有一项账号或社区事项更新。请登录本人账号查看最新结果及处理入口。\n'+origin+'/molego/account/inbox\n\n邮件受理不代表该事项已阅读或已处理。','account_notice',row.id)});
      directory.prepare('UPDATE account_notices SET mail_queued=1 WHERE id=?').run(row.id);
    }
  }
  function inbox(u){owner(u);return notices.list(u.sub).map(row=>{const receipt=db.prepare("SELECT status,error,attempts FROM account_mail WHERE ref_kind='account_notice' AND ref=?").get(row.id);return {...row,mail:receipt||{status:mailer?'pending':'unavailable'}}})}
  function readNotice(u,id){owner(u);return notices.read(u.sub,id)}
  function retryNotice(u,session,id,b){
    owner(u);requireMail();const n=notices.get(u.sub,id);if(n.read_at||n.superseded)reject('这项通知已阅读或已有更新结果',409);
    return commit(session,b,'notice-retry',[u.sub,id],()=>{const job=db.prepare("SELECT id,status FROM account_mail WHERE ref_kind='account_notice' AND ref=?").get(id);if(!job||!['failed','uncertain'].includes(job.status))reject('这项邮件不需要人工重试',409);
      db.prepare("UPDATE account_mail SET status='queued',attempts=0,next_attempt=?,lease=NULL,lease_until=NULL,error=NULL,updated=? WHERE id=?").run(now(),now(),job.id);return {retried:true}});
  }
  const tick=()=>{if(closed)return Promise.resolve();if(running)return running;running=(async()=>{await workIdentity();ingestNotices();await workMail()})().finally(()=>{running=null});return running};
  if(autoStart){timer=setInterval(()=>tick().catch(error=>console.error('Account worker failed',error.code||error.name)),intervalMs);timer.unref();tick().catch(()=>{})}
  return {browser,returnTo,action,capture,invite,register,resetRequest,activate,activateWithCode,loginCodeRequest,verifyLoginCode,reset,resetWithCode,profile,password,sessions,revokeSession,revokeOthers,operation,recent,invited,revokeInvite,retryOperation,failures,ready,tick,
    forgetBrowser(session){db.prepare('DELETE FROM account_actions WHERE browser=?').run(session.id);db.prepare('DELETE FROM account_browsers WHERE id=?').run(session.id)},
    registration,mailAvailable:!!mailer,inbox,readNotice,retryNotice,
    async close(){closed=true;clearInterval(timer);await running?.catch(()=>{});await mailer?.close?.();dex.close?.()}};
}
