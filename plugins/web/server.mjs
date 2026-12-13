import http from 'node:http';
import {layout} from '../../apps/workbench.mjs';
import * as community from '../../apps/community-view.mjs';
import * as account from '../../apps/console-view.mjs';
import * as collaboration from '../../apps/collaboration-view.mjs';
import {pathToFileURL} from 'node:url';
const registry={...community,...account,...collaboration};
export function render({body,role,path,options,banner=''},admin=false){
  if(typeof body!=='string'){
    if(!Object.hasOwn(registry,body.name)||(!admin&&body.name==='adminConsole'))throw Error('Unknown view');
    body=registry[body.name](...body.args);
  }
  return layout(banner+body,role,path,options);
}
export function run(admin=false){
  return http.createServer(async(req,res)=>{
    if(req.url==='/health'){res.end('ok');return}
    if(req.method!=='POST'||req.url!=='/render'||!process.env.VIEW_KEY||req.headers.authorization!=='Bearer '+process.env.VIEW_KEY){res.writeHead(403).end();return}
    try{
      const parts=[];let size=0;
      for await(const chunk of req){size+=chunk.length;if(size>32*1024*1024)throw Error();parts.push(chunk)}
      const input=JSON.parse(Buffer.concat(parts),(k,v)=>v?.$set&&Object.keys(v).length===1&&Array.isArray(v.$set)?new Set(v.$set):v);
      res.setHeader('Content-Type','text/html; charset=utf-8');
      res.end(render(input,admin));
    }catch(e){console.error(e.name);res.writeHead(500).end()}
  }).listen(4060,'0.0.0.0');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)run();
