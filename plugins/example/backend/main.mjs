import http from 'node:http';
http.createServer(async(req,res)=>{
  try{
    if(req.url==='/health'){res.end('ok');return}
    const r=await fetch(process.env.PLUGIN_API+'/profile',{headers:{authorization:'Bearer '+process.env.PLUGIN_TOKEN}});
    res.writeHead(r.status,{'content-type':'application/json'});res.end(await r.text());
  }catch{res.writeHead(503).end()}
}).listen(4080,'0.0.0.0');
