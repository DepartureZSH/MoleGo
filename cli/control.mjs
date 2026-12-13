import {readFileSync} from 'node:fs';
const {control}=JSON.parse(readFileSync(process.env.MOLEGO_SITE));
const [path,payload]=process.argv.slice(2);
const response=await fetch('http://127.0.0.1:4010/molego/v1/'+path,{
  headers:{'x-molego-control':control,'Content-Type':'application/json'},
  ...(payload?{method:'POST',body:payload}:{}),redirect:'error',signal:AbortSignal.timeout(16000)
});
const data=await response.json();
if(!response.ok){console.error(data.message||data.code);process.exitCode=1}
else console.log(JSON.stringify(data));
