import {createHash} from 'node:crypto';
import {migrateSchema} from '../migrations.mjs';
import {reject} from '../../packages/sdk/lifecycle.mjs';
import {failure} from '@ownwe/schema';

import {editions} from '../../apps/ui/editions.mjs';

export const communityThemes=[
 ...editions,
 {id:'ui-atelier-zero',name:'零号印坊',theme:'atelier',layout:'atelier',description:'暖棉纸、衬线章节与珊瑚色签名'},
 {id:'ui-paper',name:'暖纸刊物',theme:'paper',layout:'atelier',description:'暖白纸面与安静的绿色界面'},
 {id:'ui-ink',name:'墨夜阅读',theme:'ink',layout:'atelier',description:'低眩光的深色阅读空间'},
 {id:'ui-celadon',name:'青瓷手记',theme:'celadon',layout:'atelier',description:'瓷青底色与柔和的松绿细节'},
 {id:'ui-magazine',name:'杂志版式',theme:'paper',layout:'magazine',description:'舒展的杂志阅读版式'},
 {id:'ui-compact',name:'紧凑社区',theme:'paper',layout:'compact',description:'减少留白，方便浏览密集委托'},
];
export function communityAppearance(db,auth){
 migrateSchema(db,'community-appearance',[`CREATE TABLE IF NOT EXISTS community_appearance(id INTEGER PRIMARY KEY CHECK(id=1),template TEXT NOT NULL,radius TEXT NOT NULL,font TEXT NOT NULL,version INTEGER NOT NULL);INSERT OR IGNORE INTO community_appearance VALUES(1,'ui-atelier-zero','soft','editorial',1);CREATE TABLE IF NOT EXISTS appearance_commands(actor TEXT NOT NULL,key TEXT NOT NULL,fingerprint TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(actor,key));`]);
 const get=()=>{const r=db.prepare('SELECT * FROM community_appearance').get();return {...r,...communityThemes.find(t=>t.id===r.template)}};
 function update(u,b,key){
  auth.admin(u);
  if(typeof key!=='string'||!key||key.length>100)reject('需要本次操作标识');
  if(!communityThemes.some(t=>t.id===b.template)||!['soft','sharp','pill'].includes(b.radius)||!['editorial','modern','mono'].includes(b.font))reject('请选择有效的社区外观');
  const fp=createHash('sha256').update(JSON.stringify([b.template,b.radius,b.font,Number(b.expected_version)])).digest('hex');
  db.exec('BEGIN IMMEDIATE');try{
   const prior=db.prepare('SELECT * FROM appearance_commands WHERE actor=? AND key=?').get(u.sub,key);
   if(prior){if(prior.fingerprint!==fp)throw failure('CONFLICT');db.exec('COMMIT');return JSON.parse(prior.result)}
   if(get().version!==Number(b.expected_version))throw failure('CONFLICT');
   db.prepare('UPDATE community_appearance SET template=?,radius=?,font=?,version=version+1 WHERE id=1').run(b.template,b.radius,b.font);
   const result=get();db.prepare('INSERT INTO appearance_commands VALUES(?,?,?,?)').run(u.sub,key,fp,JSON.stringify(result));db.exec('COMMIT');return result;
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 return {get,update};
}
