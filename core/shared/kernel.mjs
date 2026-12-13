import {commission} from '../../plugins/commission/index.mjs';
import {randomBytes,createHash} from 'node:crypto';
import {alliance} from '../alliance/index.mjs';
import {community} from '../community/index.mjs';
import {check,remote,state,site} from './protocol.mjs';

const hash=s=>createHash('sha256').update(s).digest('hex');
export function createKernel(cfg,db){
  const {origin,kind,publicKey}=cfg;
  const isUnion=kind==='alliance';
  const federation=isUnion?alliance(db,cfg):community(db,cfg);
  const membership=isUnion?{active:()=>false,name:()=>cfg.name}:federation;
  const enabled=name=>cfg.enabled.includes(name);
  const timer=isUnion?null:setInterval(()=>membership.refresh().catch(()=>console.error('Membership refresh unavailable')),60000);
  timer?.unref();
  if(!isUnion&&membership.status().status==='active')membership.refresh().catch(()=>{});
  const events=state(db);
  const plugins=()=>cfg.enabled.map(id=>({id,version:cfg.external?.[id]?.version||'1.0.0',enabled:true}));
  async function handle({req,res,p,method,url,auth,body,json}){
    const get=method==='GET',post=method==='POST';
    const local=req.socket.remoteAddress==='127.0.0.1'&&cfg.control&&req.headers['x-molego-control']===cfg.control;
    const admin=()=>{
      if(local)return;
      const u=auth.identity(req);auth.platform(u);
      if(post)check(req.headers.origin===origin,'无效来源',403);
    };
    const input=()=>{check(req.headers['content-type']?.startsWith('application/json'),'要求 JSON',415);return body(req)};
    const send=value=>{json(value);return true};
    const path=p.slice('/molego/v1/'.length);
    const ext=p.match(/^\/molego\/v1\/extensions\/([a-z0-9-]+)\/(profile|events|page)$/);
    if(get&&ext){
      const [,id,op]=ext,plugin=cfg.external?.[id];
      check(enabled(id)&&plugin,'插件不可用',404);
      if(op==='page'){
        check(plugin.html,'没有页面',404);
        const escaped=plugin.html.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;');
        res.setHeader('Content-Security-Policy',"default-src 'none'; frame-src 'self'; style-src 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'");
        res.setHeader('Content-Type','text/html; charset=utf-8');
        res.end('<!doctype html><meta charset="utf-8"><iframe title="'+id+'" sandbox="" style="border:none;width:100%;height:95vh" srcdoc="'+escaped+'"></iframe>');return true;
      }
      check(req.headers.authorization==='Bearer '+plugin.token&&plugin.permissions.includes(op+':read'),'插件权限不足',403);
      if(op==='profile')return send({name:cfg.name,origin,kind});
      return send({items:db.prepare('SELECT seq,kind,at FROM kernel_events WHERE seq>? ORDER BY seq LIMIT 100').all(Number(url.searchParams.get('after')||0))});
    }
    if(p.startsWith('/molego/v1/')){
      if(get&&path==='capabilities')return send({kind,origin,features:cfg.enabled,pages:Object.keys(cfg.external||{}).filter(id=>enabled(id)&&cfg.external[id].page)});
      if(get&&path==='plugins'){admin();return send({items:plugins()})}
      if(get&&path==='events'){
        const cursor=Number(url.searchParams.get('after')||0);
        check(Number.isSafeInteger(cursor)&&cursor>=0);
        admin();
        return send({items:db.prepare('SELECT * FROM kernel_events WHERE seq>? ORDER BY seq LIMIT 100').all(cursor)});
      }
      if(path.startsWith('alliance/')){
        const op=path.slice(9);
        if(get&&op==='identity'){
          const item=membership.status?.();
          return send({kind,origin,publicKey,application:item?.id,issuer:item?.issuer});
        }
        if(isUnion){
          if(post&&op==='applications')return send(federation.apply(await input()));
          if(post&&op==='leave')return send(await federation.leave(await input()));
          if(get&&op.startsWith('credentials/'))return send(federation.credential(op.slice(12)));
          if(get&&op==='applications'){admin();return send({items:federation.list()})}
          if(post&&op==='decision'){
            admin();const {id,status}=await input();return send(await federation.decide(id,status));
          }
          if(post&&op==='link-code'){
            check(req.headers.origin===origin,'来源无效',403);
            const u=auth.identity(req),{community}=await input();
            check(federation.list().some(a=>a.community===community&&a.status==='active'),'无效社区',403);
            const code=randomBytes(32).toString('base64url');
            db.prepare('INSERT INTO binding_codes VALUES(?,?,?,?)').run(hash(code),u.sub,community,Date.now()+120000);
            return send({code,community});
          }
          if(post&&op==='redeem'){
            const {code,community}=await input();
            const item=db.prepare('DELETE FROM binding_codes WHERE id=? AND site=? AND expires>? RETURNING sub').get(hash(String(code)),community,Date.now());
            check(item,'授权码过期或已使用',403);return send({subject:item.sub,issuer:origin});
          }
        }else{
          if(get&&op==='membership')return send(membership.status());
          if(post&&['apply','leave','refresh'].includes(op)){
            admin();
            if(op==='apply')return send(await membership.apply(site((await input()).issuer)));
            return send(await membership[op]());
          }
          if(op==='link'){
            const u=auth.identity(req);
            if(get)return send(db.prepare('SELECT issuer,subject FROM linked_users WHERE local=?').get(u.sub)||{});
            check(post&&req.headers.origin===origin,'来源无效',403);
            const b=await input();
            if(b.unlink===true){db.prepare('DELETE FROM linked_users WHERE local=?').run(u.sub);return send({linked:false})}
            const {issuer}=membership.status();
            check(membership.active(),'请先入盟',409);
            const binding=await remote(issuer,'redeem',{code:b.code,community:origin});
            check(binding.issuer===issuer&&binding.subject&&membership.active()&&membership.status().issuer===issuer,'绑定失败',403);
            const r=db.prepare('INSERT OR IGNORE INTO linked_users VALUES(?,?,?)').run(u.sub,issuer,binding.subject);
            check(r.changes,'账号已绑定，请先解绑',409);return send({linked:true});
          }
        }
        if(isUnion&&['admins','split'].includes(op))return false;
        check(false,'不可用的联盟操作',404);
      }
    }
    if(p.startsWith('/internal/payment/'))check(enabled('payment-mock'),'插件未启用',404);
    if(!p.startsWith('/molego/'))return false;
    const page=p.slice(8),resource=page.replace(/^v1\//,'');
    if(!enabled('market')&&url.searchParams.get('tab')==='market')check(false,'未启用市场',404);
    if(commission.owns(resource))
      check(enabled('commission'),'未启用委托',404);
    if(/^(admin\/)?market(\/|$)/.test(resource))check(enabled('market'),'未启用市场',404);
    if(/^(templates|admin\/market)(\/|$)/.test(resource))check(enabled('market'),'未启用市场',404);
    if(/^notifications(\/|$)/.test(resource))check(enabled('notify-email'),'未启用邮件',404);
    if(get&&!/^(v1|auth|health|ui|account|provisioning-proof)(\/|$)/.test(page))
      check(enabled(/^(admin|platform|alliance)(\/|$)/.test(page)?'admin':'web'),'网页未启用',404);
    return false;
  }
  return {handle,membership,enabled,record:events.write,close:()=>clearInterval(timer)};
}
