import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {endpoint,selectTls,gatewayConfig,edgeName,gateway} from '../cli/https.mjs';
import {compose,put} from '../cli/compose.mjs';

test('bare domain selects ACME, local mode cannot silently become public',()=>{
  const s=endpoint('community',{domain:'Paper.Example.org'});
  assert.equal(s.origin,'https://paper.example.org');
  assert.equal(selectTls(s,{}),'auto');
  assert.equal(selectTls(s,{cert:'/a',key:'/b'}),'custom');
  for(const kind of ['community','alliance']){
    const testSite=endpoint(kind,{local:true});
    assert.equal(testSite.host,kind+'.localhost');
    assert.equal(selectTls(testSite,{local:true}),'local');
    assert.throws(()=>selectTls(testSite,{}));
    assert.throws(()=>endpoint(kind,{local:true,public:true}));
  }
  assert.throws(()=>endpoint('community',{domain:'example.org',cert:'/a'}));
  for(const domain of ['','../x','bad.example/secret','a@b.com','10.0.0.1','domain.com:0','a..b','foo.test\nfoo.example']){
    assert.throws(()=>endpoint('community',{domain}));
  }
  assert.throws(()=>selectTls(endpoint('community',{domain:'a.ts.net'}),{}));
});
test('gateway generates deterministic distinct routes, without giving sites the public certificate key',t=>{
  const a={origin:'https://alpha.example.org',project:'mg-123456789012'};
  const b={origin:'https://beta.example.org',project:'mg-abcdef123456'};
  const routes=gatewayConfig([b,a]);
  assert.equal(routes,gatewayConfig([a,b]));
  assert.match(routes,/alpha\.example\.org \{\s+reverse_proxy mg-123456789012-entry:8080/);
  assert.match(routes,/beta\.example\.org \{\s+reverse_proxy mg-abcdef123456-entry:8080/);
  assert.throws(()=>gatewayConfig([{...b,project:'rogue:4000'}]));
  const root=mkdtempSync(join(tmpdir(),'molego-compose-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  mkdirSync(join(root,'runtime'));
  put(join(root,'base.conf'),'server {\n listen 443 ssl;\n}\n');
  const service={volumes:[],environment:{}};
  const proxy={networks:{default:{}},ports:['127.0.0.1:443:443'],depends_on:[]};
  put(join(root,'base.json'),{name:a.project,services:{exchange:service,accounts:service,proxy},networks:{}});
  const base={kind:'community',enabled:[],image:'molego:test'};
  const edge=edgeName(root);
  const automatic=compose(root,{...base,edge});
  assert.equal(automatic.services.proxy.ports,undefined);
  assert.equal(automatic.networks.ingress.name,edge);
  assert.equal(automatic.services.proxy.networks.ingress.aliases[0],a.project+'-entry');
  assert.match(readFileSync(join(root,'runtime/nginx.conf'),'utf8'),/listen 8080;/);
  const local=compose(root,base);
  assert.deepEqual(local.services.proxy.ports,proxy.ports);
  assert.equal(local.networks.ingress,undefined);
  assert.doesNotMatch(readFileSync(join(root,'runtime/nginx.conf'),'utf8'),/listen 8080;/);
});

test('only explicitly installed domains enter the gateway and failed reload preserves the previous routes',t=>{
  const root=mkdtempSync(join(tmpdir(),'molego-domains-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const clients=['union','paper','garden'].map((name,i)=>{
    const domain=name+'.example.org';
    mkdirSync(join(root,domain));
    put(join(root,domain,'base.json'),{name:'mg-'+String(i).repeat(12)});
    const cfg={origin:'https://'+domain,edge:edgeName(root),image:'molego:test'};
    put(join(root,domain,'site.json'),cfg);return cfg;
  });
  const file=join(root,'.gateway/config/Caddyfile');
  const content=()=>readFileSync(file,'utf8');
  gateway(root,()=>{},clients[0]);
  assert.match(content(),/union/);
  assert.doesNotMatch(content(),/paper|garden/);
  const before=content();
  assert.throws(()=>gateway(root,(_bin,args)=>{if(args.includes('reload'))throw Error('failure')},clients[1]));
  assert.equal(before,content());
  gateway(root,()=>{},clients[1]);
  gateway(root,()=>{},clients[1]);
  assert.equal(content().split('reverse_proxy').length,3);
  assert.doesNotMatch(content(),/garden/);
});
