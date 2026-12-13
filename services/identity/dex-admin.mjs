import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const definition=protoLoader.loadSync(fileURLToPath(new URL('./vendor/dex-v2.44.0/api.proto',import.meta.url)),{
  keepCase:true,longs:String,enums:String,defaults:true,oneofs:true,
});
const {Dex}=grpc.loadPackageDefinition(definition).api;
export function dexAdmin({address,ca,cert,key}) {
  if(!address||!ca||!cert||!key)throw Error('Dex 管理连接必须配置地址、CA 和双向 TLS 凭据');
  const credentials=grpc.credentials.createSsl(readFileSync(ca),readFileSync(key),readFileSync(cert));
  const client=new Dex(address,credentials);
  const call=(method,body={})=>new Promise((resolve,reject)=>client[method](body,{deadline:Date.now()+10000},(error,result)=>{
    if(error)return reject(Object.assign(Error('身份管理服务暂时不可用'),{code:'IDENTITY_UNAVAILABLE',upstreamCode:error.code}));
    resolve(result);
  }));
  return {
    version:()=>call('GetVersion'),
    createPassword:value=>call('CreatePassword',{password:{...value,hash:Buffer.from(value.hash)}}),
    updatePassword:({email,hash,name})=>call('UpdatePassword',{email,...(hash?{new_hash:Buffer.from(hash)}:{}),...(name?{new_username:name}:{})}),
    async findPassword(email){return (await call('ListPasswords')).passwords.find(p=>p.email.toLowerCase()===email.toLowerCase())||null},
    async verify(email,password){return (await call('VerifyPassword',{email,password})).verified===true},
    async revokeRefresh(sub){for(const token of (await call('ListRefresh',{user_id:sub})).refresh_tokens)await call('RevokeRefresh',{user_id:sub,client_id:token.client_id})},
    createClient:client=>call('CreateClient',{client}),
    async getClient(id){if(!(await call('ListClients')).clients.some(c=>c.id===id))return null;return (await call('GetClient',{id})).client},
    updateClient:client=>call('UpdateClient',client),
    close:()=>client.close(),
  };
}
