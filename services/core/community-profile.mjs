import {createHash} from 'node:crypto';
import {failure} from '@ownwe/schema';
import {reject} from '../../packages/sdk/lifecycle.mjs';
import {esc,form,input} from '../../apps/workbench.mjs';
import {migrateSchema} from '../migrations.mjs';

export function communityProfile(db,auth,origin,initial={}){
  migrateSchema(db,'community-profile',[`CREATE TABLE IF NOT EXISTS community_profile(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL,version INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS community_profile_commands(actor TEXT NOT NULL,key TEXT NOT NULL,fingerprint TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(actor,key));`]);
  db.prepare('INSERT OR IGNORE INTO community_profile VALUES(1,?,1)').run(JSON.stringify({name:initial.name||new URL(origin).host,description:initial.description||'',charter:'',delivery:'',notice:''}));
  const get=()=>{const row=db.prepare('SELECT * FROM community_profile WHERE id=1').get();return {...JSON.parse(row.body),version:row.version}};
  function update(u,b,key){
    auth.admin(u);if(typeof key!=='string'||!key||key.length>100)reject('需要本次操作标识');
    const next={};for(const [name,max]of [['name',80],['description',1200],['charter',4000],['delivery',4000],['notice',1200]]){if(typeof b[name]!=='string'||b[name].trim().length>max||name==='name'&&!b[name].trim())reject('社区资料字段无效');next[name]=b[name].trim()}
    const version=Number(b.expected_version),fp=createHash('sha256').update(JSON.stringify([next,version])).digest('hex');
    db.exec('BEGIN IMMEDIATE');try{
      const old=db.prepare('SELECT * FROM community_profile_commands WHERE actor=? AND key=?').get(u.sub,key);if(old){if(old.fingerprint!==fp)throw failure('CONFLICT');db.exec('COMMIT');return JSON.parse(old.result)}
      if(get().version!==version)throw failure('CONFLICT');
      db.prepare('UPDATE community_profile SET body=?,version=version+1 WHERE id=1').run(JSON.stringify(next));const result=get();
      db.prepare('INSERT INTO community_profile_commands VALUES(?,?,?,?)').run(u.sub,key,fp,JSON.stringify(result));db.exec('COMMIT');return result;
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  return {get,update};
}
export function profileEditor(p,section='all'){
 const visible=section==='homepage'?['name','description','notice']:section==='charter'?['charter','delivery']:['name','description','notice','charter','delivery'];
 const labels={name:'社区名称',description:'社区介绍',notice:'置顶公告',charter:'社区公约',delivery:'交付约定'},limits={description:1200,notice:1200,charter:4000,delivery:4000};
 const fields=['name','description','notice','charter','delivery'].map(key=>!visible.includes(key)?'<input type="hidden" name="'+key+'" value="'+esc(p[key])+'">':key==='name'?input(key,labels[key],p[key]):'<label>'+labels[key]+'<textarea name="'+key+'" aria-label="'+labels[key]+'" maxlength="'+limits[key]+'" rows="'+(key==='charter'||key==='delivery'?9:4)+'">'+esc(p[key])+'</textarea></label>').join('');
 return '<section><h2>'+(section==='charter'?'公约与交付规范':'首页资料与公告')+'</h2><p>保存后公开展示在当前社区。</p>'+form('/admin/profile','保存社区资料','<input type="hidden" name="expected_version" value="'+p.version+'">'+fields)+'</section>';
}
export function profileSummary(p){return '<h1>'+esc(p.name)+'</h1>'+(p.description?'<p>'+esc(p.description)+'</p>':'')+[['notice','置顶公告'],['charter','社区公约'],['delivery','交付约定']].map(([key,label])=>p[key]?'<section><h2>'+label+'</h2><p style="white-space:pre-wrap">'+esc(p[key])+'</p></section>':'').join('')}
