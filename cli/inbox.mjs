// Internal-only sink. No relay and no host port.
import {smtpReceiver} from '../scripts/acceptance/smtp-receiver.mjs';
import {readFileSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
const sink=await smtpReceiver({key:readFileSync('/cert/tls.key'),cert:readFileSync('/cert/tls.crt'),
  recipients:[],testDomains:['ownwe.test','aigo.example'],listenPort:465,host:'0.0.0.0',maxMessages:1000});
setInterval(()=>{
  while(sink.messages.length){
    const msg=sink.messages[0];
    writeFileSync('/data/'+Date.now()+'-'+randomUUID()+'.json',JSON.stringify(msg),{mode:0o600,flag:'wx'});
    sink.messages.shift();
  }
},250);
