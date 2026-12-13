import {createHash,createPublicKey,randomBytes} from 'node:crypto';
import {existsSync,readFileSync,mkdirSync,writeFileSync,chmodSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {authenticate,signed,check} from '../../core/shared/protocol.mjs';

export const builtins={
  web:{sites:['community','alliance']},admin:{sites:['community','alliance']},
  commission:{sites:['community']},market:{sites:['community','alliance']},
  'payment-mock':{sites:['community'],depends:['commission']},'notify-email':{sites:['community','alliance']}
};
export function validate(m){
  check(/^[a-z][a-z0-9-]{1,32}$/.test(m.id)&&!Object.hasOwn(builtins,m.id)&&!['constructor','prototype'].includes(m.id),'插件标识冲突或无效');
  check(/^\d+\.\d+\.\d+$/.test(m.version)&&m.kernel===1,'不兼容的版本');
  check(Array.isArray(m.sites)&&m.sites.length&&m.sites.every(v=>['community','alliance'].includes(v)));
  check(Array.isArray(m.permissions)&&m.permissions.every(v=>['events:read','profile:read'].includes(v)),'不支持的权限');
  check(Array.isArray(m.depends)&&m.depends.every(id=>Object.hasOwn(builtins,id)));
  check(m.backend||m.page);
  if(m.backend)check(/^backend\/[a-z0-9_-]+\.mjs$/.test(m.backend));
  if(m.page)check(/^frontend\/[a-z0-9_-]+\.html$/.test(m.page));
}
export function pack(dir,key){
  const manifest=JSON.parse(readFileSync(join(dir,'manifest.json')));
  validate(manifest);
  const files=Object.fromEntries([manifest.backend,manifest.page].filter(Boolean).map(file=>[file,readFileSync(join(dir,file),'utf8')]));
  return signed(key,{purpose:'plugin',manifest,files});
}
export function verify(pkg,pinned){
  const {manifest:m,files}=authenticate(pinned,pkg,'plugin');
  validate(m);
  const entries=[m.backend,m.page].filter(Boolean);
  check(Object.keys(files).length===entries.length&&entries.every(k=>typeof files[k]==='string'&&files[k].length<1000000));
  return {manifest:m,files,digest:createHash('sha256').update(JSON.stringify(pkg.body)).digest('hex')};
}
export function install(root,site,pkg,pinned){
  const {manifest:m,files,digest}=verify(pkg,pinned);
  const publisher=createPublicKey(pinned).export({type:'spki',format:'pem'});
  const prev=site.external[m.id];
  check(!prev||prev.publisher===publisher,'签名者不匹配');
  check(m.sites.includes(site.kind),'插件不适用此站点');
  for(const [entry,content] of Object.entries(files)){
    const file=join(root,'extensions',m.id,digest,entry);
    mkdirSync(dirname(file),{recursive:true});
    chmodSync(dirname(file),0o755);chmodSync(dirname(dirname(file)),0o755);
    if(existsSync(file))check(readFileSync(file,'utf8')===content,'缓存内容与签名不符');
    else writeFileSync(file,content,{flag:'wx'});
    chmodSync(file,0o444);
  }
  site.external[m.id]={...m,publisher,digest,token:randomBytes(32).toString('hex'),html:m.page?files[m.page]:undefined};
  return m.id;
}
export function change(site,ids,enable){
  const active=new Set(site.enabled),catalog={...builtins,...site.external};
  function apply(id){
    check(Object.hasOwn(catalog,id)&&catalog[id].sites.includes(site.kind),'不可用的插件 '+id);
    if(enable)for(const dep of catalog[id].depends||[])apply(dep);
    if(enable)active.add(id);else active.delete(id);
  }
  ids.forEach(apply);
  for(const id of active)for(const dep of catalog[id].depends||[])check(active.has(dep),'请先停用 '+id);
  site.enabled=[...active];
}
