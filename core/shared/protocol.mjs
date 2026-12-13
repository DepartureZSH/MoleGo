import https from 'node:https';
import {lookup} from 'node:dns';
import {sign, verify, randomUUID, generateKeyPairSync, createPublicKey} from 'node:crypto';
export function keys(){
  const pair=generateKeyPairSync('ed25519');
  return {publicKey:pair.publicKey.export({type:'spki',format:'pem'}),privateKey:pair.privateKey.export({type:'pkcs8',format:'pem'})};
}
export function check(ok,msg='请求无效',http=400){
  if(!ok) throw Object.assign(Error(msg),{http,code:'MOLEGO_'+http});
}
export function site(value){
  const u=new URL(value);
  check(u.origin===value&&u.protocol==='https:'&&u.hostname.includes('.'),'需要 HTTPS 站点根地址');
  return value;
}
export function signed(key,body){
  return {body,signature:sign(null,Buffer.from(JSON.stringify(body)),key).toString('base64url')};
}
export function authenticate(key,envelope,purpose){
  try{
    const pub=createPublicKey(key);
    if(pub.asymmetricKeyType==='ed25519' && envelope?.body?.purpose===purpose &&
      verify(null,Buffer.from(JSON.stringify(envelope.body)),pub,Buffer.from(envelope.signature,'base64url')))return envelope.body;
  }catch{}
  check(false,'签名无效',403);
}
export async function remote(origin,route,body){
  const u=new URL(site(origin));
  if(process.env.MOLEGO_BRIDGE_HOST===u.hostname){
    return new Promise((resolve,reject)=>{
      const req=https.request(origin+'/molego/v1/alliance/'+route,{
        method:body?'POST':'GET',headers:{'Content-Type':'application/json'},
        lookup:(_,options,done)=>lookup('site-'+(u.port||443),options,done),
        signal:AbortSignal.timeout(6500)
      },res=>{
        let data='';
        res.setEncoding('utf8').on('data',part=>{data+=part;if(data.length>100000)res.destroy()});
        res.on('error',reject).on('end',()=>{
          try{check(res.statusCode===200,'站点拒绝请求',502);resolve(JSON.parse(data))}catch(e){reject(e)}
        });
      });
      req.on('error',reject);req.end(body?JSON.stringify(body):undefined);
    });
  }
  const r=await fetch(site(origin)+'/molego/v1/alliance/'+route,{
    ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),
    redirect:'error',signal:AbortSignal.timeout(6500)});
  check(r.ok,'对方站点暂时不可用或拒绝请求',502);
  return r.json();
}
export function state(db){
  db.exec(`CREATE TABLE IF NOT EXISTS kernel_state(k TEXT PRIMARY KEY,v TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS kernel_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,kind TEXT,at INTEGER,data TEXT);
   CREATE TABLE IF NOT EXISTS linked_users(local TEXT PRIMARY KEY,issuer TEXT,subject TEXT,UNIQUE(issuer,subject));
   CREATE TABLE IF NOT EXISTS binding_codes(id TEXT PRIMARY KEY,sub TEXT,site TEXT,expires INTEGER);`);
  return {
    read:k=>JSON.parse(db.prepare('SELECT v FROM kernel_state WHERE k=?').get(k)?.v||'null'),
    write(k,value,kind){
      db.exec('BEGIN IMMEDIATE');
      try{
        db.prepare('INSERT OR REPLACE INTO kernel_state VALUES(?,?)').run(k,JSON.stringify(value));
        if(kind)db.prepare('INSERT INTO kernel_events(kind,at,data) VALUES(?,?,?)').run(kind,Date.now(),JSON.stringify({key:k}));
        db.exec('COMMIT');
      }catch(e){db.exec('ROLLBACK');throw e}
    },
    id:randomUUID
  }
}
