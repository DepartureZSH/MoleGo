import {authenticate,check,remote,signed,site,state} from '../shared/protocol.mjs';
export function community(db,cfg,get=remote){
  const {read,write,id}=state(db);
  const current=()=>read('membership');
  function status(){
    const item=current();
    if(!item)return {status:'independent'};
    if(item.status==='active'){
      if(item.expires<=Date.now())return {...item,status:'expired'};
      try{
        const proof=authenticate(item.key,item.proof,'membership');
        check(proof.id===item.id&&proof.status==='active'&&proof.issuer===item.issuer&&proof.community===cfg.origin&&proof.key===cfg.publicKey&&proof.expires===item.expires);
      }catch{return {status:'invalid',issuer:item.issuer,id:item.id}}
    }
    return item;
  }
  async function apply(issuer){
    site(issuer);
    const before=current();
    if(before&&!['revoked','left'].includes(before.status)){
      check(before.issuer===issuer,'请先退出当前联盟',409);
      if(before.status!=='pending')return status();
    }
    const pub=await get(issuer,'identity');
    check(pub.kind==='alliance'&&pub.origin===issuer&&pub.publicKey,'联盟身份不匹配',403);
    const item=before?.status==='pending'?before:{issuer,id:id(),key:pub.publicKey,status:'pending'};
    check(item.key===pub.publicKey&&current()?.id===before?.id,'站点信息已变化',409);
    write('membership',item,'membership.applied');
    await get(issuer,'applications',signed(cfg.privateKey,{purpose:'apply',id:item.id,issuer,community:cfg.origin,key:cfg.publicKey,at:Date.now()}));
    return refresh();
  }
  async function refresh(){
    const item=current();
    if(!item||['revoked','left'].includes(item.status))return status();
    const proof=await get(item.issuer,'credentials/'+item.id);
    const b=authenticate(item.key,proof,'membership');
    check(b.issuer===item.issuer&&b.community===cfg.origin&&b.key===cfg.publicKey&&b.id===item.id&&b.expires>Date.now(),'凭证无效',403);
    const now=current();
    if(now?.id!==item.id||now.status!==item.status||now.expires>b.expires)return status();
    write('membership',{...item,status:b.status,name:b.name,expires:b.expires,proof},item.status!==b.status?'membership.'+b.status:null);
    return status();
  }
  async function leave(){
    const item=current();
    if(!item||item.status==='revoked')return status();
    write('membership',{...item,status:'left'},'membership.left');
    await get(item.issuer,'leave',signed(cfg.privateKey,{purpose:'leave',id:item.id}));
    return status();
  }
  return {apply,refresh,leave,status,active:()=>status().status==='active',name:()=>status().name};
}
