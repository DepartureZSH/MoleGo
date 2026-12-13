import { randomUUID } from 'node:crypto';
import { client } from './index.mjs';

const part=value=>encodeURIComponent(String(value));
export function collaborationClient(origin, token, transport=fetch) {
  const request=client(origin,token,transport);
  const write=(route,fields={})=>request('/molego/v1'+route,{key:randomUUID(),...fields});
  return {
    snapshot:()=>request('/molego/v1/sync/snapshot'),
    events:(cursor,limit=100)=>request('/molego/v1/sync/events?'+new URLSearchParams({...(cursor?{cursor}:{}),limit:String(limit)})),
    acknowledge:(device,cursor)=>write('/sync/ack',{device,cursor}),
    workspace:id=>request('/molego/v1/workspaces/'+part(id)),
    todos:()=>request('/molego/v1/todos'),
    commandResult:key=>request('/molego/v1/commands/'+part(key)),
    async watch(cursor,{signal,onChange=()=>{}}={}) {
      const response=await transport(new URL('/molego/v1/sync/stream?'+new URLSearchParams({cursor}),origin),{
        method:'GET',redirect:'error',signal,headers:{Accept:'text/event-stream',...(token?{Authorization:'Bearer '+token}:{})},
      });
      if(!response.ok){await response.body?.cancel();throw Object.assign(Error('在线提醒连接不可用'),{status:response.status})}
      if(!response.headers.get('content-type')?.startsWith('text/event-stream')){await response.body?.cancel();throw Error('在线提醒返回格式无效')}
      const reader=response.body.getReader(),decode=new TextDecoder();let buffer='';
      try{
        while(!signal?.aborted){
          const {value,done}=await reader.read();if(done)break;
          buffer+=decode.decode(value,{stream:true}).replaceAll('\r\n','\n');
          if(buffer.length>100000)throw Error('在线提醒超过大小限制');
          let boundary;
          while((boundary=buffer.indexOf('\n\n'))>=0){
            const block=buffer.slice(0,boundary);buffer=buffer.slice(boundary+2);
            const event=block.match(/^event: ?(.+)$/m)?.[1],data=block.split('\n').filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');
            if(!data)continue;
            const message=JSON.parse(data);
            if(event==='access_lost')throw Object.assign(Error('在线提醒的登录或权限已失效'),{status:message.status||403});
            if(event==='changed'||event==='resync')await onChange({event,...message});
          }
        }
      }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
    },
    createIssue:(workspace,fields)=>write('/workspaces/'+part(workspace)+'/issues',fields),
    updateIssue:(issue,fields)=>write('/issues/'+part(issue),fields),
    comment:(workspace,fields)=>write('/workspaces/'+part(workspace)+'/comments',fields),
    revision:(workspace,fields)=>write('/workspaces/'+part(workspace)+'/revisions',fields),
    submitEntry:(workspace,fields)=>write('/workspaces/'+part(workspace)+'/entry',fields),
    completeTodo:(todo,fields)=>write('/todos/'+part(todo)+'/complete',fields),
    readWorkspace:workspace=>write('/workspaces/'+part(workspace)+'/read'),
    task:id=>request('/molego/v1/demands/'+part(id)),
    createTask:fields=>write('/demands',fields),
    action:(id,action,fields)=>{
      if(!['publish','responses','deliveries','acceptance','award','rank','settle','cancel','expire'].includes(action))
        throw Error('Unsupported task action');
      return write('/demands/'+part(id)+'/'+action,fields);
    },
  };
}
