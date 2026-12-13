import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { liveServer } from '../services/core/server.mjs';
import { digest } from '../services/identity/authority.mjs';
import { editions } from '../apps/ui/editions.mjs';
import { assetUrl } from '../apps/ui/assets.mjs';
import { communityThemes } from '../services/core/community-appearance.mjs';

test('site editions preserve the default, preview privately and apply to both renderers',async t=>{
  const origin='https://editions.example';
  const path='file:'+randomUUID()+'?mode=memory&cache=shared';
  const db=new DatabaseSync(path);
  const server=liveServer({path,origin,notificationAutoStart:false});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{await server.shutdown();db.close()});
  const base='http://127.0.0.1:'+server.address().port;
  for(const who of ['root','member']){
    db.prepare('INSERT INTO accounts VALUES(?,?,?,?)').run(who,who+'@example.test',who,Number(who==='root'));
    db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(digest(who),who,origin,who==='root'?'admin':'publisher',Date.now()+60000);
  }
  const get=async(route,who='root')=>{
    const res=await fetch(base+'/molego/'+route,{headers:who?{Authorization:'Bearer '+who}:{},redirect:'manual'});
    assert.equal(res.status,200,route);
    return res.text();
  };
  const apply=(theme,version,who)=>fetch(base+'/molego/v1/admin/appearance',{
    method:'POST',headers:{Authorization:'Bearer '+who,'Content-Type':'application/json'},
    body:JSON.stringify({template:theme.id,radius:'soft',font:'editorial',scope:'alliance',expected_version:version,key:randomUUID()})
  });
  const css=await (await fetch(base+assetUrl('app.css'))).text();
  const admin=await get('admin?tab=appearance'),alliance=await get('alliance?tab=appearance');
  assert.equal(new Set(communityThemes.map(item=>item.id)).size,communityThemes.length);
  let active='atelier',version=1;
  for (const edition of editions){
    const {theme,id}=edition;
    assert.ok(admin.includes('/molego/community?preview_tpl='+id));
    assert.ok(alliance.includes('/molego/alliance?preview_tpl='+id));
    const preview=await get('alliance?preview_tpl='+id);
    assert.ok(preview.includes('data-community-theme="'+theme+'"'));
    assert.match(preview,/data-appearance-preview/);
    assert.match(preview,/href="\/molego\/alliance\?tab=appearance">返回外观管理/);
    assert.ok((await get('community?preview_tpl='+id,null)).includes('data-community-theme="'+active+'"'));
    const image=assetUrl(theme+'.svg');
    assert.ok(css.includes(image));
    const art=await fetch(base+image);
    assert.equal(art.status,200);
    assert.match(art.headers.get('content-type'),/image\/svg\+xml/);
    assert.equal((await apply(edition,version,'member')).status,403);
    assert.equal((await apply(edition,version,'root')).status,200);
    for(const page of ['community','alliance','board','admin?tab=market&cat=ui_template','alliance?tab=market&cat=ui_template']){
      const rendered=await get(page);
      assert.ok(rendered.includes('data-community-theme="'+theme+'"'),page);
      assert.doesNotMatch(rendered,/data-appearance-preview/);
    }
    const meta=JSON.parse(await get('v1/communities/self',null));
    assert.equal(meta.appearance.template,id);
    active=theme;
    version++;
  }
});
