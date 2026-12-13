import {authenticate,check,remote,signed,site,state} from '../shared/protocol.mjs';
export function alliance(db,cfg,get=remote){
  const {read,write}=state(db);
  function apply(envelope){
    const b=authenticate(envelope?.body?.key,envelope,'apply');
    site(b.community);
    check(b.issuer===cfg.origin&&/^[a-f0-9-]{36}$/.test(b.id)&&Math.abs(Date.now()-b.at)<300000,'申请失效');
    const prev=read('app/'+b.id);
    if(prev){
      check(prev.key===b.key&&prev.community===b.community,'申请编号冲突',409);
      return {id:b.id,status:prev.status};
    }
    const record={...b,status:'pending'};
    write('app/'+b.id,record,'application.created');
    return {id:b.id,status:'pending'};
  }
  function list(){return db.prepare("SELECT v FROM kernel_state WHERE k LIKE 'app/%'").all().map(r=>JSON.parse(r.v))}
  async function decide(id,status){
    const app=read('app/'+id);check(app,'找不到申请',404);
    if(app.status===status)return app;
    if(status==='active'){
      check(app.status==='pending','申请已处理',409);
      const identity=await get(app.community,'identity');
      check(identity.kind==='community'&&identity.publicKey===app.key&&identity.application===id&&identity.issuer===cfg.origin,'站点与申请不匹配',409);
      check(read('app/'+id)?.status==='pending','申请已变化',409);
      check(!list().some(a=>a.status==='active'&&a.community===app.community),'已有有效关联',409);
    }else check(status==='revoked'&&['pending','active'].includes(app.status),'状态无效',409);
    app.status=status;write('app/'+id,app,'application.'+status);
    return app;
  }
  function credential(id){
    const app=read('app/'+id);check(app,'找不到申请',404);
    return signed(cfg.privateKey,{purpose:'membership',id,status:app.status,community:app.community,key:app.key,
      issuer:cfg.origin,name:cfg.name,expires:Date.now()+900000});
  }
  async function leave(envelope){
    const app=read('app/'+envelope?.body?.id);check(app,'找不到申请',404);
    authenticate(app.key,envelope,'leave');return decide(app.id,'revoked');
  }
  return {apply,list,decide,credential,leave};
}
