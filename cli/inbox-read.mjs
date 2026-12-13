import {readdirSync,readFileSync} from 'node:fs';
import {plainText} from '../scripts/acceptance/smtp-receiver.mjs';
const email=process.argv[2]?.toLowerCase();
if(!email||!email.endsWith('@ownwe.test')&&!email.endsWith('@aigo.example'))throw Error('请指定测试邮箱');
for(const f of readdirSync('/data').filter(v=>v.endsWith('.json')).sort().reverse()){
  const msg=JSON.parse(readFileSync('/data/'+f));
  if(msg.to.includes(email)){
    console.log(plainText(msg));
    process.exit(0);
  }
}
console.error('该账号尚未收到测试邮件');process.exitCode=1;
