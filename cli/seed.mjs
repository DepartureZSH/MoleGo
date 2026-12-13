import {readFileSync,existsSync} from 'node:fs';
import {join,basename,dirname,resolve} from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import bcrypt from 'bcryptjs';
import {read,put,compose} from './compose.mjs';
import {check} from '../core/shared/protocol.mjs';
export function prepareSeed(dir,source,s,docker){
  source=resolve(source);
  const report=read(join(dirname(source),'report.json')),name=basename(source);
  const meta=report.sites[name];
  check(meta?.origin===s.origin&&!!meta.data===(s.kind==='community'),'目标站不匹配');
  for(const f of ['users.json','directory.sqlite',...(meta.data?['exchange.sqlite','receipts.sqlite']:[])]){
    check(report.files[name+'/'+f]===createHash('sha256').update(readFileSync(join(source,f))).digest('hex'),'快照校验失败');
  }
  const users=read(join(source,'users.json'));
  const specFile=join(dir,'runtime/bootstrap/operator.json'),op=read(specFile);
  const u=users.find(row=>row.email===op.email);
  check(u?.status==='active'&&!op.completed,'找不到原管理员或实例已初始化');
  put(specFile,{...op,id:u.user_id,name:u.name,hash:bcrypt.hashSync(randomBytes(40).toString('hex').slice(0,64),12)});
  s.enabled=['admin','market','notify-email',...(meta.data?['web','commission','payment-mock']:[])];
  s.snapshot=report.snapshot;
  put(join(dir,'seed-site.json'),s);
  compose(dir,s,join(dir,'seed-site.json'));
  for(const [service,op] of [['exchange','core'],...(meta.data?[['payment-mock','receipts']]:[])]){
    docker(dir,['run','--rm','--no-deps','-T','-v',source+':/seed:ro',service,'node','migrations/seed.mjs',op]);
  }
  check(!existsSync(join(dir,'pending-users.json')),'账号导入已在进行');
  put(join(dir,'pending-users.json'),users);
}
