import {DatabaseSync} from 'node:sqlite';
const db=new DatabaseSync(process.env.AIGO_DB,{readOnly:true});
try{
  const active=db.prepare("SELECT count(*) AS n FROM orders WHERE json_extract(body,'$.rail')='managed' AND json_extract(body,'$.state') NOT IN ('draft','settled','cancelled','expired')").get().n;
  if(active)throw Error('存在托管中的委托，请先完成结算');
}finally{db.close()}
