import nodemailer from 'nodemailer';

const email=value=>typeof value==='string'&&value.length<=254&&/^[^\s<>@,;\r\n]+@[^\s<>@,;\r\n]+\.[^\s<>@,;\r\n]+$/.test(value);
export function emailPlugin(config) {
  if(!config||typeof config.host!=='string'||!/^[a-zA-Z0-9.:-]+$/.test(config.host)||!email(config.from))throw Error('SMTP 配置需要有效的 host 和单一 from 邮箱');
  const port=Number(config.port||587),secure=config.secure??port===465;
  if(!Number.isInteger(port)||port<1||port>65535||typeof secure!=='boolean')throw Error('SMTP 端口或 TLS 设置无效');
  const insecure=config.allowInsecureLoopback===true;
  if(insecure&&!['127.0.0.1','::1','localhost'].includes(config.host))throw Error('明文 SMTP 仅限显式配置的本机收件测试');
  const transport=nodemailer.createTransport({host:config.host,port,secure,
    auth:config.auth,requireTLS:!secure&&!insecure,ignoreTLS:insecure,
    tls:{rejectUnauthorized:true,...(config.tls?.ca?{ca:config.tls.ca}:{}),...(config.tls?.servername?{servername:config.tls.servername}:{})},
    connectionTimeout:15000,greetingTimeout:10000,socketTimeout:15000,dnsTimeout:10000,
    disableFileAccess:true,disableUrlAccess:true,maxRecipients:1,logger:false,debug:false,transactionLog:false});
  return {id:'email',
    async send({id,to,subject,text,community}) {
      if(!email(to)||typeof subject!=='string'||/[\r\n]/.test(subject)||subject.length>160||typeof text!=='string'||text.length>100000||!/^[-\w]{1,100}$/.test(id))
        throw Object.assign(Error('通知内容无效'),{permanent:true,code:'INVALID_NOTIFICATION'});
      try {
        const info=await transport.sendMail({from:config.from,to,subject,text,
          messageId:`<ownwe-${id}@${new URL(community).hostname}>`,disableFileAccess:true,disableUrlAccess:true});
        if(!info.accepted?.some(address=>String(address).toLowerCase()===to.toLowerCase()))
          throw Object.assign(Error('SMTP 未受理此收件人'),{permanent:true,code:'SMTP_RECIPIENT_REJECTED'});
        return {accepted:true,provider_id:info.messageId};
      } catch(e) {
        const response=Number(e.responseCode)||0;
        // Preserve the distinction between a definite rejection and a lost DATA acknowledgement.
        throw Object.assign(Error('邮件发送未获成功受理回执'),{code:e.code||'SMTP_SEND_FAILED',
          permanent:e.permanent||response>=500||e.code==='EAUTH',
          ambiguous:!response&&e.command==='DATA',retry_after:response===421?60:undefined});
      }
    },
    close(){transport.close()},
  };
}
