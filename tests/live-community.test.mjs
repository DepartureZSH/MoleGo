import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {liveServer} from '../services/core/server.mjs';
import {digest} from '../services/identity/authority.mjs';

test('live community pages use their own persisted profile and only list published public orders',async t=>{
  for(const name of ['真实社区 A','真实社区 B']){
    const path='file:'+randomUUID()+'?mode=memory&cache=shared';
    const db=new DatabaseSync(path);
    const server=liveServer({path,origin:'https://'+(name.endsWith('A')?'a':'b')+'.example',initialProfile:{name,description:'本社区介绍 <script>alert(1)</script>'}});
    server.listen(0,'127.0.0.1');await once(server,'listening');
    t.after(async()=>{await server.shutdown();db.close()});
    db.prepare('INSERT INTO accounts VALUES(?,?,?,0)').run('writer','private@example.test','真实作者');
    const put=(id,state,visibility)=>db.prepare('INSERT INTO orders VALUES(?,?)').run(id,JSON.stringify({id,state,publisher:'writer',title:id,brief:'实际需求',mode:'fcfs',sidecar:{core:{visibility,budget:{amount:50,unit:'DEMO'}}}}));
    put('公开委托','open','public_community');put('尚未发布的草稿','draft','public_community');put('私密委托','open','private');
    const base='http://127.0.0.1:'+server.address().port;
    const home=await (await fetch(base+'/molego/community')).text();
    assert.ok(home.includes(name));assert.ok(home.includes('公开委托'));assert.ok(home.includes('真实作者'));
    for(const secret of ['尚未发布的草稿','私密委托','private@example.test','青石印坊','体验工具'])assert.ok(!home.includes(secret),secret);
    assert.ok(home.includes('&lt;script&gt;'));assert.ok(!home.includes('<script>alert(1)</script>'));
    const found=await (await fetch(base+'/molego/board?q='+encodeURIComponent('不存在'))).text();
    assert.ok(found.includes('没有符合条件的委托'));assert.ok(!found.includes('class="commission"'));
    const filtered=await (await fetch(base+'/molego/board?state=done')).text();assert.ok(!filtered.includes('class="commission"'));
    for(const route of ['friends','charter'])assert.equal((await fetch(base+'/molego/'+route)).status,200);
    for(const asset of ['community.css','live-community.css','live-community.js','atelier-cover.webp'])assert.equal((await fetch(base+'/molego/ui/'+asset)).status,200,asset);
  }
});

test('community appearance requires a real manager, is replay-safe, and preview cannot change public state',async t=>{
 const path='file:'+randomUUID()+'?mode=memory&cache=shared',db=new DatabaseSync(path);
 const server=liveServer({path,origin:'https://appearance.example'});server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(async()=>{await server.shutdown();db.close()});const base='http://127.0.0.1:'+server.address().port;
 for(const [sub,isAdmin]of [['operator',1],['member',0]]){
  db.prepare('INSERT INTO accounts VALUES(?,?,?,?)').run(sub,sub+'@example.test',sub,isAdmin);
  db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(digest(sub),sub,'https://appearance.example','admin',Date.now()+60000);
 }
 const data={template:'ui-ink',radius:'soft',font:'editorial',expected_version:1,key:randomUUID()};
 const post=(actor,body)=>fetch(base+'/molego/v1/admin/appearance',{method:'POST',headers:{Authorization:'Bearer '+actor,'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await post('member',data)).status,403);
 const anonymous=await (await fetch(base+'/molego/community?preview_tpl=ui-ink')).text();assert.match(anonymous,/data-community-theme="atelier"/);
 const preview=await (await fetch(base+'/molego/community?preview_tpl=ui-ink',{headers:{Authorization:'Bearer operator'}})).text();assert.match(preview,/data-community-theme="ink"/);assert.match(preview,/实时预览中/);
 const before=await (await fetch(base+'/molego/community')).text();assert.match(before,/data-community-theme="atelier"/);
 assert.equal((await post('operator',data)).status,200);assert.equal((await post('operator',data)).status,200);
 assert.equal((await post('operator',{...data,key:randomUUID(),template:'ui-paper'})).status,409);
 const after=await (await fetch(base+'/molego/community')).text();assert.match(after,/data-community-theme="ink"/);
 assert.equal(db.prepare('SELECT version FROM community_appearance').get().version,2);
});

test('the complete composer keeps native draft submissions idempotent and enforces publisher access',async t=>{
 const path='file:'+randomUUID()+'?mode=memory&cache=shared',db=new DatabaseSync(path),origin='https://composer.example';
 const server=liveServer({path,origin});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{await server.shutdown();db.close()});
 const base='http://127.0.0.1:'+server.address().port;
 db.prepare('INSERT INTO alliance VALUES(?)').run(origin);
 for(const [sub,role]of [['writer','publisher'],['maker','fulfiller']]){
  db.prepare('INSERT INTO accounts VALUES(?,?,?,0)').run(sub,sub+'@example.test',sub);
  db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(digest(sub),sub,origin,role,Date.now()+60000);
  db.prepare("INSERT INTO members VALUES(?,?,?,'granted')").run(sub,origin,role);
 }
 const fields={key:randomUUID(),title:'原生提交草稿',brief:'保存后由发布人确认发布。',mode:'fcfs',format:'qa_thread',rail:'unmanaged',amount:'40',runtime:'claude',publish:'no'};
 const send=actor=>fetch(base+'/molego/v1/compose',{method:'POST',headers:{Authorization:'Bearer '+actor,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(fields),redirect:'manual'});
 assert.equal((await send('maker')).status,403);
 const created=await send('writer');assert.equal(created.status,303);assert.match(created.headers.get('location'),/^\/molego\/me\?tab=tasks&scope=published#task-/);
 const repeated=await send('writer');assert.equal(repeated.headers.get('location'),created.headers.get('location'));assert.equal(db.prepare('SELECT count(*) AS n FROM orders').get().n,1);
 const publicBoard=await (await fetch(base+'/molego/board')).text();assert.ok(!publicBoard.includes(fields.title));
});
