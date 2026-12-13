// The renderer receives only the caller's authorized view, never a cookie or a database.
export function sendView(model,send,unavailable){
  const admin=/^\/molego\/(admin|platform|alliance)(\/|$)/.test(model.path)||model.options.standaloneAuth;
  const target=admin?'admin':'web';
  return fetch('http://'+target+':4060/render',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(7000),
    headers:{authorization:'Bearer '+process.env.VIEW_KEY,'content-type':'application/json'},
    body:JSON.stringify(model,(_,v)=>v instanceof Set?{$set:[...v]}:v)
  }).then(async r=>{if(!r.ok)throw Error();send(await r.text())}).catch(unavailable);
}
