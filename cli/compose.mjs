import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {readFileSync,writeFileSync,renameSync} from 'node:fs';
export function read(file){return JSON.parse(readFileSync(file,'utf8'))}
export function put(file,value){
  writeFileSync(file+'.tmp',typeof value==='string'?value:JSON.stringify(value,null,2)+'\n',{mode:0o600});
  renameSync(file+'.tmp',file);
}
export function compose(root,s,siteFile=join(root,'site.json')){
  const dir=join(root,'runtime'),spec=read(join(root,'base.json'));
  const {exchange,accounts,proxy}=spec.services;
  const mount=(source,target,read_only=true)=>({source,target,type:'bind',read_only});
  const active=id=>s.enabled.includes(id);
  for(const service of [exchange,accounts]){
    service.image=s.image;
    service.environment.MOLEGO_COOKIE_PREFIX=spec.name+'_';
    service.environment.MOLEGO_KIND=s.kind;
  }
  const {labels,restart,logging}=exchange;
  const setup={labels,restart,logging,image:s.image};
  Object.assign(exchange.environment,{MOLEGO_SITE:'/site/site.json',VIEW_KEY:s.viewKey});
  exchange.volumes.push(mount(siteFile,'/site/site.json'));
  if(!active('notify-email'))delete exchange.environment.OWNWE_SMTP_CONFIG;
  if(s.inbox){
    spec.volumes.inbox={labels};
    spec.services.inbox={...setup,command:['node','cli/inbox.mjs'],volumes:['inbox:/data',mount(join(dir,'tls.crt'),'/cert/tls.crt'),mount(join(dir,'tls.key'),'/cert/tls.key')]};
  }
  if(!active('web')){
    delete spec.services.publisher;delete spec.services.fulfiller;
    proxy.depends_on=proxy.depends_on.filter(k=>!['publisher','fulfiller'].includes(k));
  }else for(const id of ['publisher','fulfiller'])spec.services[id].image=s.image;
  for(const id of ['web','admin'])if(active(id)){
    spec.services[id]={...setup,image:s.versions?.[id]||s.image,command:['node','plugins/'+id+'/server.mjs'],environment:{VIEW_KEY:s.viewKey},
      healthcheck:{...exchange.healthcheck,interval:'5s',test:['CMD','node','-e',"fetch('http://127.0.0.1:4060/health').then(r=>process.exit(r.ok?0:1))"]}};
  }
  if(active('payment-mock')){
    const spi={AIGO_SPI_SECRET:s.paymentKey,MOCK_CALLBACK:'http://exchange:4010/internal/payment/receipts'};
    Object.assign(exchange.environment,spi,{MOCK_ENDPOINT:'http://payment-mock:4020'});
    spec.volumes.receipts={labels};
    spec.services['payment-mock']={...setup,command:['node','plugins/payment-mock/service.mjs'],environment:{...spi,MOCK_DB:'/data/receipts.sqlite'},volumes:['receipts:/data']};
  }
  for(const id of Object.keys(s.external||{}))if(active(id)){
    const plugin=s.external[id],network='private-'+id;
    if(!plugin.backend)continue;
    spec.networks[network]={internal:true,labels};
    spec.volumes[network]={labels};
    const relay=join(dir,id+'-relay.conf');
    put(relay, 'server { listen 4010; resolver 127.0.0.11 valid=5s ipv6=off; set $api exchange:4010; location ~ ^/molego/v1/extensions/'+id+'/(profile|events)$ { limit_except GET { deny all; } proxy_pass_request_headers off; proxy_set_header Authorization $http_authorization; proxy_pass http://$api; } location / { return 403; } }');
    spec.services['relay-'+id]={labels,logging,image:proxy.image,restart,networks:{default:{},[network]:{aliases:['api']}},volumes:[mount(relay,'/etc/nginx/conf.d/default.conf')]};
    spec.services[network]={image:s.runnerImage,labels,logging,command:['node','--permission','--allow-fs-read=/app','--allow-fs-read=/home/node','--allow-fs-write=/home/node','/app/'+plugin.backend],
      environment:{PLUGIN_TOKEN:plugin.token,PLUGIN_API:'http://api:4010/molego/v1/extensions/'+id},
      restart:'on-failure:3',user:'1000:1000',read_only:true,cap_drop:['ALL'],
      pids_limit:50,mem_limit:'128m',cpus:0.5,networks:[network],tmpfs:['/tmp:rw,nosuid,noexec,size=8m'],
      volumes:[mount(join(root,'extensions',id,plugin.digest),'/app'),network+':/home/node'],
      healthcheck:{test:['CMD','node','-e',"fetch('http://127.0.0.1:4080/health').then(r=>process.exit(r.ok?0:1))"],interval:'10s',timeout:'4s',retries:3}};
  }
  if(s.bridge){
    spec.networks.peers={external:true,name:s.bridge};
    proxy.networks.peers={aliases:['site-'+(new URL(s.origin).port||443)]};
    exchange.networks??={default:{}};
    exchange.networks.peers={};
    exchange.environment.MOLEGO_BRIDGE_HOST=new URL(s.origin).hostname;
  }
  let nginx=readFileSync(join(root,'base.conf'),'utf8').split('\n').flatMap(line=>{
    if(!active('web')&&/proxy_pass http:\/\/\$(pub|ful);/.test(line))return [];
    if(line.includes('location = / {'))return [' location = / { return 302 '+(active('web')?'/molego/community':active('admin')?(s.kind==='alliance'?'/molego/alliance':'/molego/admin'):'/molego/v1/capabilities')+'; }'];
    return line.includes('location ')&&!line.includes('/favicon.ico')&&line.includes('/ownwe')?[line,line.replaceAll('/ownwe','/molego')]:[line];
  }).filter((line,i,all)=>!line.includes('location ')||all.indexOf(line)===i).join('\n');
  if(s.edge){
    // The public gateway is shared by domain. Keep private HTTPS on the site's own network.
    spec.networks.ingress={external:true,name:s.edge};
    proxy.networks.ingress={aliases:[spec.name+'-entry']};
    delete proxy.ports;
    nginx=nginx.replace(' listen 443 ssl;', ' listen 443 ssl;\n listen 8080;');
  }
  if(s.bridge){
    exchange.networks.default={aliases:[spec.name+'-api']};
    nginx=nginx.replace('set $core exchange:', 'set $core '+spec.name+'-api:');
  }
  const hash=content=>createHash('sha256').update(content).digest('hex');
  exchange.labels={...labels,'molego.config':hash(JSON.stringify(s))};
  proxy.labels={...labels,'molego.config':hash(nginx)};
  put(join(dir,'nginx.conf'),nginx);
  put(join(dir,'compose.json'),spec);
  return spec;
}
