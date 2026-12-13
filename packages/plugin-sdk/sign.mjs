import {keys} from '../../core/shared/protocol.mjs';
import {pack} from './index.mjs';
import {readFileSync,writeFileSync} from 'node:fs';
const [cmd,source,key,target]=process.argv.slice(2);
const save=(file,data)=>writeFileSync(file,data,{flag:'wx',mode:0o600});
if(cmd==='keygen'){
  const {publicKey,privateKey}=keys();save(source+'.key',privateKey);save(source+'.pub',publicKey);
}else if(cmd==='pack')save(target,JSON.stringify(pack(source,readFileSync(key))));
else throw Error('keygen <prefix> | pack <dir> <private-key> <file>');
