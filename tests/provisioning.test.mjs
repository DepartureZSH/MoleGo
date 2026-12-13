import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {authority} from '../services/identity/authority.mjs';
import {provisioning} from '../services/identity/provisioning.mjs';
import {communityProfile} from '../services/core/community-profile.mjs';

function fixture(t){
  const db=new DatabaseSync(':memory:'),auth=authority(db,{origin:'https://central.example',operator:'root@example.test'});t.after(()=>db.close());
  for(const sub of ['root','owner','other'])db.prepare('INSERT INTO accounts VALUES(?,?,?,?)').run(sub,sub+'@example.test',sub,Number(sub==='root'));
  const user=sub=>({sub,client:'account'});let at=Date.now();
  return {db,auth,store:provisioning({db,auth,clock:()=>at}),user,advance(ms){at+=ms}};
}
const fields=()=>({domain:'https://new.example',name:'新社区',description:'负责维护成员和协作秩序',mode:'create'});
test('an owned community request becomes accessible only after actual deployment completion, with the first manager scoped to that community',t=>{
  const {db,auth,store,user}=fixture(t),owner=user('owner'),root=user('root'),key=randomUUID();
  const request=store.submit(owner,fields(),key);assert.deepEqual(store.submit(owner,fields(),key),request);
  assert.throws(()=>store.submit(owner,{...fields(),name:'变化'},key),e=>e.http===409);
  assert.throws(()=>store.view(user('other'),request.id),e=>e.http===404);
  assert.throws(()=>store.review(owner,request.id,{decision:'approve',version:1},randomUUID()),e=>e.http===403);
  const approved=store.review(root,request.id,{decision:'approve',version:1},randomUUID());
  assert.equal(approved.status,'approved');assert.equal(auth.isAllied(fields().domain),false);assert.equal(db.prepare('SELECT count(*) AS n FROM community_admins').get().n,0);
  const claimed=store.claim(request.id);assert.equal(claimed.request.status,'initializing');assert.throws(()=>store.claim(request.id),e=>e.http===409);
  assert.throws(()=>store.complete(request.id,randomUUID()),e=>e.http===409);
  const ready=store.complete(request.id,claimed.attempt);assert.equal(ready.status,'ready');assert.equal(auth.isAllied(fields().domain),true);
  assert.deepEqual(store.complete(request.id,claimed.attempt),ready);
  assert.equal(db.prepare('SELECT sub,domain,status FROM community_admins').get().sub,'owner');
  assert.equal(db.prepare('SELECT count(*) AS n FROM platform_admins').get().n,0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM members').get().n,0);
});
test('supplementing, stale review, failed deployment recovery, expired leases and revocation preserve the authoritative state',t=>{
  const f=fixture(t),{store,user,auth,db}=f,owner=user('owner'),root=user('root');
  const r=store.submit(owner,fields(),randomUUID());
  const changes=store.review(root,r.id,{decision:'needs_changes',note:'补充运营方案',version:r.version},randomUUID());
  const revised=store.revise(owner,r.id,{version:changes.version,name:r.name,description:'补充后明确成员审核和交付规范'},randomUUID());
  assert.throws(()=>store.review(root,r.id,{decision:'approve',version:r.version},randomUUID()),e=>e.http===409);
  store.review(root,r.id,{decision:'approve',version:revised.version},randomUUID());
  const first=store.claim(r.id);store.failed(r.id,first.attempt,'SMTP password must never appear');
  const next=store.claim(r.id);assert.notEqual(first.attempt,next.attempt);assert.throws(()=>store.complete(r.id,first.attempt),e=>e.http===409);
  f.advance(1800001);assert.throws(()=>store.complete(r.id,next.attempt),e=>e.http===409);
  const final=store.claim(r.id);store.complete(r.id,final.attempt);const ready=store.view(root,r.id);
  store.review(root,r.id,{decision:'revoke',version:ready.version,note:'停止该社区的联盟接入'},randomUUID());
  assert.equal(auth.isAllied(r.domain),false);assert.equal(db.prepare('SELECT status FROM community_admins').get().status,'revoked');
  assert.throws(()=>store.complete(r.id,final.attempt),e=>e.http===409);
});
test('community profile persists locally, rejects stale edits and requires that community manager rather than a claimed role',t=>{
  const {db,auth}=fixture(t),origin='https://central.example';
  const profile=communityProfile(db,auth,origin,{name:'初始社区'}),u={sub:'owner',client:'admin'};
  const b={name:'修改后社区',description:'介绍',charter:'公约',delivery:'交付约定',notice:'公告',expected_version:1};
  assert.throws(()=>profile.update(u,b,randomUUID()),e=>e.http===403);
  db.prepare("INSERT INTO community_admins VALUES(?,?,'active','root',?)").run(u.sub,origin,Date.now());
  const key=randomUUID(),result=profile.update(u,b,key);assert.equal(result.version,2);assert.deepEqual(profile.update(u,b,key),result);
  assert.throws(()=>profile.update(u,{...b,name:'覆盖新状态'},randomUUID()),e=>e.http===409);
  const reopened=communityProfile(db,auth,origin,{name:'不能覆盖已有配置'});assert.equal(reopened.get().name,'修改后社区');
});

test('an existing allied community can request an independently reviewed operator connection without gaining ownership from its contact address',t=>{
  const {db,auth,store,user}=fixture(t),domain='https://existing.example';db.prepare('INSERT INTO alliance VALUES(?)').run(domain);
  assert.throws(()=>store.submit(user('owner'),{...fields(),domain},randomUUID()),e=>e.http===409);
  const r=store.submit(user('owner'),{...fields(),domain,mode:'connect'},randomUUID());
  assert.equal(auth.isAllied(domain),true);assert.equal(db.prepare('SELECT count(*) AS n FROM community_admins').get().n,0);
  const reviewed=store.review(user('root'),r.id,{version:r.version,decision:'approve'},randomUUID());assert.equal(reviewed.status,'approved');
  assert.equal(db.prepare('SELECT count(*) AS n FROM community_admins').get().n,0);
  const claim=store.claim(r.id);store.complete(r.id,claim.attempt);assert.equal(db.prepare('SELECT sub FROM community_admins WHERE domain=?').get(domain).sub,'owner');
});

test('a revoked community needs a new approved deployment attempt; restoration preserves members and does not revive old sessions',t=>{
  const {store,auth,db,user,advance}=fixture(t),r=store.submit(user('owner'),fields(),randomUUID());store.review(user('root'),r.id,{decision:'approve',version:1},randomUUID());let claimed=store.claim(r.id);let ready=store.complete(r.id,claimed.attempt);
  db.prepare("INSERT INTO members VALUES('other',?,'fulfiller','granted')").run(r.domain);db.prepare("INSERT INTO sessions VALUES('old-session','other',?,'fulfiller',9999999999999)").run(r.domain);
  const paused=store.review(user('root'),r.id,{decision:'revoke',version:ready.version,note:'暂停维护'},randomUUID());assert.equal(auth.isAllied(r.domain),false);assert.equal(db.prepare('SELECT count(*) AS n FROM sessions').get().n,0);
  assert.throws(()=>store.claim(r.id),e=>e.http===409);advance(10);const restored=store.review(user('root'),r.id,{decision:'restore',version:paused.version,note:'维护完成，请验证恢复'},randomUUID());assert.equal(restored.status,'approved');assert.equal(auth.isAllied(r.domain),false);
  claimed=store.claim(r.id);ready=store.complete(r.id,claimed.attempt);assert.equal(ready.status,'ready');assert.equal(auth.isAllied(r.domain),true);assert.equal(db.prepare('SELECT status FROM members').get().status,'granted');assert.equal(db.prepare('SELECT count(*) AS n FROM sessions').get().n,0);assert.ok(auth.notices.list('other').some(n=>!n.superseded&&n.title.includes('恢复')));
});
