import {readFileSync,copyFileSync,existsSync,constants} from 'node:fs';
import {randomBytes,createHash} from 'node:crypto';
import bcrypt from 'bcryptjs';
import {DatabaseSync} from 'node:sqlite';
import {dexAdmin} from '../services/identity/dex-admin.mjs';
import {check} from '../core/shared/protocol.mjs';

const [operation]=process.argv.slice(2),env=process.env;
if(operation==='accounts'){
  const users=JSON.parse(readFileSync(0));
  const db=new DatabaseSync(env.OWNWE_ACCOUNT_DB);
  const dex=dexAdmin({address:env.OWNWE_DEX_GRPC,ca:env.OWNWE_DEX_CA,cert:env.OWNWE_DEX_CERT,key:env.OWNWE_DEX_KEY});
  try{
    for(const u of users){
      const prior=db.prepare('SELECT user_id FROM account_users WHERE email=?').get(u.email);
      const existing=await dex.findPassword(u.email);
      check(!prior||prior.user_id===u.user_id,'本地用户冲突');
      check(!existing||existing.user_id===u.user_id,'身份用户冲突');
      if(!existing)await dex.createPassword({email:u.email,user_id:u.user_id,username:u.name,hash:await bcrypt.hash(randomBytes(40).toString('base64url'),12)});
      db.prepare('INSERT OR IGNORE INTO account_users VALUES(?,?,?,?,?)').run(u.email,u.user_id,u.name,u.status,u.created);
      if(u.email===env.AIGO_OPERATOR_EMAIL)db.prepare('UPDATE account_users SET created=? WHERE user_id=?').run(u.created,u.user_id);
    }
    check(db.prepare('SELECT count(*) AS n FROM account_users').get().n===users.length,'账号数量不一致');
    console.log('待激活账号已核对',users.length);
  }finally{dex.close();db.close()}
}else{
  const copy=(file,path)=>{
    const digest=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
    if(!existsSync(path))copyFileSync('/seed/'+file,path,constants.COPYFILE_EXCL);
    check(digest(path)===digest('/seed/'+file),'拒绝覆盖已使用的数据库');
  };
  if(operation==='receipts')copy('receipts.sqlite',env.MOCK_DB);
  else if(operation==='core'){
    copy('directory.sqlite',env.AIGO_C2_DB);
    if(env.MOLEGO_KIND==='community')copy('exchange.sqlite',env.AIGO_DB);
  }else throw Error('无效的导入操作');
}
