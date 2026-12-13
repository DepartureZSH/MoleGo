import tls from 'node:tls';
import { once } from 'node:events';

// A bounded, non-relaying receiver used only by the dedicated acceptance environment.
export async function smtpReceiver({key,cert,recipients,listenPort=0,host='127.0.0.1',testDomains=[],maxMessages=100}) {
  if(!Number.isSafeInteger(maxMessages)||maxMessages<1||maxMessages>1000||testDomains.some(d=>!['ownwe.test','aigo.example'].includes(d)))throw Error('受控收件范围无效');
  const messages=[],sockets=new Set();
  const server=tls.createServer({key,cert,minVersion:'TLSv1.2'},socket=>{
    sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.on('error',()=>{});
    socket.setTimeout(15000,()=>socket.destroy());socket.setEncoding('utf8');socket.write('220 ownwe-acceptance SMTP\r\n');
    let buffer='',data=false,lines=[],to=[],from=null,bytes=0;
    socket.on('data',chunk=>{
      bytes+=Buffer.byteLength(chunk);if(bytes>200000||messages.length>=maxMessages){socket.destroy();return}
      buffer+=chunk;let boundary;
      while((boundary=buffer.indexOf('\r\n'))>=0){
        const line=buffer.slice(0,boundary);buffer=buffer.slice(boundary+2);
        if(data){
          if(line==='.'){
            messages.push({from,to:[...to],raw:lines.join('\r\n')});data=false;lines=[];to=[];from=null;bytes=0;socket.write('250 queued in controlled inbox\r\n');
          }else lines.push(line.startsWith('..')?line.slice(1):line);
          continue;
        }
        if(/^EHLO|^HELO/i.test(line))socket.write('250-ownwe-acceptance\r\n250 8BITMIME\r\n');
        else if(/^MAIL FROM:/i.test(line)){from=line.match(/<([^>]+)>/)?.[1];to=[];socket.write(from?'250 sender accepted\r\n':'550 invalid sender\r\n')}
        else if(/^RCPT TO:/i.test(line)){
          const recipient=line.match(/<([^>]+)>/)?.[1];
          if((recipients.includes(recipient)||testDomains.includes(recipient?.split('@').at(-1)))&&to.length===0){to.push(recipient);socket.write('250 recipient accepted\r\n')}
          else socket.write('550 controlled receiver refuses this recipient\r\n');
        }else if(/^DATA$/i.test(line)){
          if(from&&to.length===1){data=true;socket.write('354 send message\r\n')}else socket.write('550 recipient required\r\n');
        }else if(/^QUIT$/i.test(line))socket.end('221 bye\r\n');
        else if(/^RSET$/i.test(line)){to=[];from=null;lines=[];data=false;socket.write('250 reset\r\n')}
        else socket.write('250 ok\r\n');
      }
    });
  });
  server.on('tlsClientError',()=>{});
  server.listen(listenPort,host);await once(server,'listening');
  return {port:server.address().port,messages,async close(){for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve))}};
}
export function plainText(message) {
  const [headers,...body]=message.raw.split('\r\n\r\n');let text=body.join('\r\n\r\n');
  if(/Content-Transfer-Encoding:\s*quoted-printable/i.test(headers)){
    text=text.replace(/=\r\n/g,'');const bytes=[];
    for(let i=0;i<text.length;i++){
      if(text[i]==='='&&/^[a-f0-9]{2}$/i.test(text.slice(i+1,i+3))){bytes.push(parseInt(text.slice(i+1,i+3),16));i+=2}
      else bytes.push(...Buffer.from(text[i]));
    }
    return Buffer.from(bytes).toString('utf8');
  }
  return /Content-Transfer-Encoding:\s*base64/i.test(headers)?Buffer.from(text,'base64').toString('utf8'):text;
}
export function itemLink(message,title) {
  const item=plainText(message).replace(/\r\n?/g,'\n').split('\n\n').find(item=>item.includes(title));
  return item?.match(/https:\/\/[^\s]+\/(?:molego|ownwe)\/workspaces\/[^\s]+/)?.[0];
}
