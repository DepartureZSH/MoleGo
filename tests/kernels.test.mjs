import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createKernel} from '../core/shared/kernel.mjs';
import {keys, state, signed} from '../core/shared/protocol.mjs';
import {alliance} from '../core/alliance/index.mjs';
import {community} from '../core/community/index.mjs';
import {liveServer} from '../services/core/server.mjs';

test('Independent databases verify binding, expiry, revocation, leave and fresh application',async t=>{
  const a=new DatabaseSync(':memory:'),b=new DatabaseSync(':memory:');
  t.after(()=>{a.close();b.close()});
  const union={...keys(),origin:'https://union.example',name:'Test'},local={...keys(),origin:'https://paper.example'};
  let falseKey=false,forged=false;
  const A=alliance(a,union,async origin=>({kind:'community',publicKey:falseKey?'other':local.publicKey,
    application:C.status().id,issuer:union.origin,origin}));
  const C=community(b,local,async (target,op,body)=>{
    assert.equal(target,union.origin);
    if(op==='identity')return {kind:'alliance',origin:target,publicKey:union.publicKey};
    if(op==='applications')return A.apply(body);
    if(op==='leave')return A.leave(body);
    const cert=A.credential(op.split('/')[1]);
    if(forged)cert.body.community='https://another.example';
    return cert;
  });
  assert.equal(C.active(),false);
  const {id}=await C.apply(union.origin);assert.equal(C.status().status,'pending');
  falseKey=true;await assert.rejects(A.decide(id,'active'));falseKey=false;
  await A.decide(id,'active');forged=true;await assert.rejects(C.refresh());forged=false;
  assert.equal(C.active(),false);
  await C.refresh();assert.equal(C.active(),true);
  state(b).write('membership',{...C.status(),expires:1});
  assert.equal(C.active(),false);await C.refresh();assert.equal(C.active(),true);
  await A.decide(id,'revoked');await C.refresh();assert.equal(C.active(),false);
  const re=await C.apply(union.origin);assert.notEqual(re.id,id);
  await A.decide(re.id,'active');await C.refresh();await C.leave();
  assert.equal(C.status().status,'left');assert.equal(A.credential(re.id).body.status,'revoked');
  assert.equal(state(a).read('membership'),null);
});
for(const kind of ['community','alliance'])test('headless '+kind,async t=>{
  const origin='https://'+kind+'.example';
  const svc=liveServer({path:':memory:',origin,issuer:origin+'/identity',operator:'root@test.example',
    kernel:{kind,...keys(),control:'control',enabled:[],name:'test'}});
  await new Promise(resolve=>svc.listen(0,'127.0.0.1',resolve));t.after(()=>svc.shutdown());
  const req=(path,headers)=>fetch('http://127.0.0.1:'+svc.address().port+path,{headers,redirect:'manual'});
  const read=async path=>(await req('/molego/v1/'+path)).json();
  assert.deepEqual((await read('capabilities')).features,[]);
  assert.equal((await read('alliance/identity')).kind,kind);
  assert.equal((await req('/molego/health')).status,200);
  assert.equal((await req('/ownwe/community')).status,404);
  assert.equal((await req('/molego/v1/demands/search')).status,404);
  assert.equal((await req('/molego/v1/plugins')).status,401);
  assert.equal((await req('/molego/v1/plugins',{'x-molego-control':'control'})).status,200);
});

test('binding requires two independent sessions, single-use consent and an active community',async t=>{
  const a=new DatabaseSync(':memory:'),b=new DatabaseSync(':memory:');
  const union={kind:'alliance',enabled:[],origin:'https://union.example',...keys()};
  const local={kind:'community',enabled:[],origin:'https://paper.example',...keys()};
  const A=createKernel(union,a),C=createKernel(local,b);
  t.after(()=>{C.close();A.close();b.close();a.close()});
  const proof={id:'membership',purpose:'membership',community:local.origin,issuer:union.origin,key:local.publicKey,status:'active',expires:Date.now()+900000};
  state(a).write('app/membership',proof);
  state(b).write('membership',{...proof,key:union.publicKey,proof:signed(union.privateKey,proof)});
  const request=async(kernel,origin,op,user,payload)=>{
    let result;
    await kernel.handle({req:{socket:{},headers:{origin,'content-type':'application/json'}},method:payload?'POST':'GET',
      p:'/molego/v1/alliance/'+op,auth:{identity(){assert.ok(user);return {sub:user,email:'same@example.test'}}},
      body:async()=>payload,json:out=>{result=out}});
    return result;
  };
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    assert.equal(url,union.origin+'/molego/v1/alliance/redeem');
    return Response.json(await request(A,union.origin,'redeem',null,JSON.parse(opts.body)));
  });
  const issue=()=>request(A,union.origin,'link-code','union-user',{community:local.origin});
  const link=(user,payload)=>request(C,local.origin,'link',user,payload);
  assert.deepEqual(await link('local-user'),{});
  const grant=await issue();
  assert.equal((await link('local-user',grant)).linked,true);
  assert.equal((await link('local-user')).subject,'union-user');
  await assert.rejects(link('other-user',grant));
  await assert.rejects(link('other-user',await issue()));
  await link('local-user',{unlink:true});
  assert.deepEqual(await link('local-user'),{});
  const consent=await issue();state(b).write('membership',{status:'left'});
  await assert.rejects(link('local-user',consent));
});
