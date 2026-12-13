import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {pathToFileURL} from 'node:url';

const exec=promisify(execFile);
const put=(file,value)=>fs.writeFile(file,typeof value==='string'?value:JSON.stringify(value,null,2)+'\n',{mode:0o600});
async function sha(file){const hash=createHash('sha256');for await(const data of createReadStream(file))hash.update(data);return hash.digest('hex')}
async function treeSha(root){
  const entries=[];
  async function walk(dir){for(const item of (await fs.readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
    const full=path.join(dir,item.name),relative=path.relative(root,full).split(path.sep).join('/');
    if(item.isSymbolicLink())throw Error('配置目录包含符号链接，请改用独立明确的挂载');
    if(item.isDirectory()){entries.push([relative,'directory']);await walk(full)}else if(item.isFile())entries.push([relative,await sha(full)]);else throw Error('配置目录包含不支持的文件');
  }}await walk(root);return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
}
async function run(args,privateDir){
  try{return (await exec('docker',args,{windowsHide:true,maxBuffer:12000000,timeout:900000})).stdout}
  catch(error){if(privateDir)await put(path.join(privateDir,'last-failure.log'),String(error.stderr||'')+'\n'+String(error.stdout||''));throw Error('Docker 运维步骤未完成；私有输出目录保留诊断记录')}
}
const composeArgs=p=>['compose',...(p.envFile?['--env-file',p.envFile]:[]),'-f',p.composeFile];
async function newDirectory(directory){await fs.mkdir(path.dirname(directory),{recursive:true,mode:0o700});await fs.mkdir(directory,{mode:0o700})}
function plainConfig(c){if(!c.name||!c.services||!Object.keys(c.services).length)throw Error('需要完整 Docker Compose 项目');if(c.secrets||c.configs)throw Error('请先把外部 secret/config 明确映射为私有文件挂载');for(const s of Object.values(c.services))if(s.network_mode||s.privileged||s.devices||s.pid||s.ipc||s.userns_mode||s.cap_add||s.volumes_from||s.external_links||s.links||s.use_api_socket||s.volumes?.some(v=>v.type!=='bind'&&v.type!=='volume'))throw Error('不支持带主机网络、特权设备或特殊挂载的编排');return c}
async function inspectContainers(ids,privateDir){return ids.length?JSON.parse(await run(['inspect',...ids],privateDir)):[]}
const lines=text=>text.trim().split(/\r?\n/).filter(Boolean);

export async function coldBackup({configFile,output,confirmed=false}){
  if(!confirmed)throw Error('冷备份会暂时停止所选社区，请使用 --confirm 明确执行');
  const source=JSON.parse(await fs.readFile(configFile,'utf8')),base=path.dirname(path.resolve(configFile));
  if(!Array.isArray(source.projects)||!source.projects.length)throw Error('配置缺少 projects');
  const projects=source.projects.map(p=>({composeFile:path.resolve(base,p.composeFile),...(p.envFile?{envFile:path.resolve(base,p.envFile)}:{})}));
  const out=path.resolve(output);await newDirectory(out);
  const manifest={format:1,id:randomUUID(),created:new Date().toISOString(),status:'preparing',projects:[],volumes:[],binds:[],helperImage:null};
  const restart=[];let stopped=false;
  try{
    manifest.helperImage=JSON.parse(await run(['image','inspect',source.helperImage||'node:24-bookworm-slim'],out))[0].Id;
    const names=new Set(),bindMap=new Map(),volumeMap=new Map();
    for(let index=0;index<projects.length;index++){
      const p=projects[index],c=plainConfig(JSON.parse(await run([...composeArgs(p),'config','--format','json'],out)));
      if(names.has(c.name))throw Error('同一项目只能登记一次');names.add(c.name);
      const services=await inspectContainers(lines(await run([...composeArgs(p),'ps','--all','--quiet'],out)),out);
      const active=[...new Set(services.filter(s=>s.State.Running).map(s=>s.Config.Labels['com.docker.compose.service']))];restart.push({p,active});
      for(const [key,v]of Object.entries(c.volumes||{})){
        if(!v.name)throw Error('数据卷必须有可核对的实际名称');
        if(!volumeMap.has(v.name)){const row={name:v.name,file:'volume-'+volumeMap.size+'.tar.gz'};volumeMap.set(v.name,row);manifest.volumes.push(row)}
      }
      for(const [key,s]of Object.entries(c.services)){
        const image=s.image||services.find(container=>container.Config.Labels['com.docker.compose.service']===key)?.Image;
        if(!image)throw Error('请先构建并启动每个需要备份的服务');
        const info=JSON.parse(await run(['image','inspect',image],out))[0];s.image=info.Id;delete s.build;delete s.pull_policy;
        for(const mount of s.volumes||[])if(mount.type==='bind'&&!bindMap.has(mount.source)){
          const stat=await fs.stat(mount.source),row={source:mount.source,file:'bind-'+bindMap.size,directory:stat.isDirectory()};
          if(!row.directory&&/\.(sqlite|sqlite3|db)$/.test(mount.source))throw Error('SQLite 数据须挂载整个目录，以便一并保留日志文件');
          bindMap.set(mount.source,row);manifest.binds.push(row);
        }
      }
      manifest.projects.push({index,name:c.name,file:'project-'+index+'.json'});await put(path.join(out,'project-'+index+'.json'),c);
    }
    const allIds=lines(await run(['ps','--quiet'],out)),active=await inspectContainers(allIds,out);
    const volumeNames=new Set(manifest.volumes.map(v=>v.name));
    for(const c of active)if(!names.has(c.Config.Labels?.['com.docker.compose.project'])&&c.Mounts.some(m=>m.RW&&(volumeNames.has(m.Name)||bindMap.has(m.Source))))throw Error('选定数据仍被其他运行项目写入，请把所有共享写入方纳入同一备份');
    await put(path.join(out,'manifest.json'),manifest);
    stopped=true;
    for(const {p}of [...restart].reverse())await run([...composeArgs(p),'stop','--timeout','45'],out);
    const still=await inspectContainers(lines(await run(['ps','--quiet'],out)),out);
    if(still.some(c=>c.Mounts.some(m=>m.RW&&(volumeNames.has(m.Name)||bindMap.has(m.Source)))))throw Error('仍有数据写入容器运行，备份停止');
    manifest.status='copying';await put(path.join(out,'manifest.json'),manifest);
    for(const row of manifest.volumes){
      await run(['run','--rm','--network','none','--mount','type=volume,source='+row.name+',target=/source,readonly','--mount','type=bind,source='+out+',target=/backup',manifest.helperImage,'tar','-czpf','/backup/'+row.file,'-C','/source','.'],out);
      row.sha256=await sha(path.join(out,row.file));
    }
    for(const row of manifest.binds){if(row.directory)await treeSha(row.source);await fs.cp(row.source,path.join(out,row.file),{recursive:row.directory,preserveTimestamps:true});row.sha256=await (row.directory?treeSha:sha)(path.join(out,row.file))}
    for(const p of manifest.projects)p.sha256=await sha(path.join(out,p.file));
    manifest.status='complete';await put(path.join(out,'manifest.json'),manifest);
    console.log('冷备份已保存：'+out);return {output:out,projects:manifest.projects.length,volumes:manifest.volumes.length,binds:manifest.binds.length};
  }finally{
    if(stopped)for(const {p,active}of restart)if(active.length)await run([...composeArgs(p),'start',...active],out);
  }
}

export async function restoreIsolated({backup,output,tag,confirmed=false}){
  if(!confirmed||!/^[a-z0-9][a-z0-9-]{2,30}$/.test(tag||''))throw Error('需要唯一 --tag（小写字母数字连字符）及 --confirm');
  const source=path.resolve(backup),out=path.resolve(output),m=JSON.parse(await fs.readFile(path.join(source,'manifest.json'),'utf8'));
  if(m.format!==1||m.status!=='complete')throw Error('只恢复完整的版本 1 冷备份');
  if(!/^sha256:[a-f0-9]{64}$/.test(m.helperImage))throw Error('备份工具镜像记录无效');
  for(const row of [...m.volumes,...m.projects,...m.binds]){
    if(!/^(volume-\d+\.tar\.gz|project-\d+\.json|bind-\d+)$/.test(row.file)||await (row.directory?treeSha:sha)(path.join(source,row.file))!==row.sha256)throw Error('备份文件校验失败');
  }
  const prefix='ownwe-restore-'+tag,network=prefix+'-network';
  if(lines(await run(['network','ls','--format','{{.Name}}'])).includes(network)||lines(await run(['volume','ls','--format','{{.Name}}'])).some(v=>v.startsWith(prefix+'_')))throw Error('该恢复标签已有资源，拒绝覆盖');
  await newDirectory(out);const plan={format:1,status:'restoring',network,projects:[],volumes:[],sourceBackup:m.id};
  await put(path.join(out,'restore.json'),plan);
  await run(['network','create','--internal','--label','ownwe.restore='+tag,network],out);
  const names=new Map();
  for(let i=0;i<m.volumes.length;i++){
    const row=m.volumes[i],name=prefix+'_'+i;await run(['volume','create','--label','ownwe.restore='+tag,name],out);names.set(row.name,name);plan.volumes.push(name);await put(path.join(out,'restore.json'),plan);
    await run(['run','--rm','--network','none','--mount','type=volume,source='+name+',target=/restore','--mount','type=bind,source='+source+',target=/backup,readonly',m.helperImage,'tar','-xzpf','/backup/'+row.file,'-C','/restore'],out);
  }
  const bindNames=new Map();
  for(const row of m.binds){const dest=path.join(out,row.file);await fs.cp(path.join(source,row.file),dest,{recursive:row.directory,preserveTimestamps:true});bindNames.set(row.source,dest)}
  const fences=await run(['run','--rm','--network','none',...plan.volumes.flatMap((v,i)=>['--mount','type=volume,source='+v+',target=/restore/v'+i]),...m.binds.filter(row=>row.directory).flatMap(row=>['--mount','type=bind,source='+bindNames.get(row.source)+',target=/restore/'+row.file]),'--mount','type=bind,source='+path.resolve('scripts/operations/restore-fence.mjs')+',target=/fence.mjs,readonly',m.helperImage,'node','/fence.mjs','/restore'],out);
  plan.fences=JSON.parse(fences);
  for(const p of m.projects){
    const c=plainConfig(JSON.parse(await fs.readFile(path.join(source,p.file),'utf8')));c.name=prefix+'-'+p.index;
    for(const [key,v]of Object.entries(c.volumes||{})){const name=names.get(v.name);if(!name)throw Error('恢复数据卷未登记');c.volumes[key]={name,external:true}}
    for(const [key,s]of Object.entries(c.services)){
      if(s.volumes?.some(v=>v.type==='bind'&&!bindNames.has(v.source)))throw Error('恢复挂载未登记');
      for(const mount of s.volumes||[])if(mount.type==='bind')mount.source=bindNames.get(mount.source);
      const aliases=new Set([key,...Object.values(s.networks||{}).flatMap(n=>n?.aliases||[])]);
      s.networks={restore:{aliases:[...aliases]}};delete s.ports;delete s.build;delete s.container_name;delete s.hostname;delete s.extra_hosts;s.restart='no';s.pull_policy='never';
      if(JSON.stringify(s.command||'').includes('sidekiq'))s.profiles=['restore-review'];
    }
    c.networks={restore:{external:true,name:network}};const filename=path.join(out,p.file);await put(filename,c);plan.projects.push({name:c.name,composeFile:filename});
  }
  plan.status='prepared-isolated';await put(path.join(out,'restore.json'),plan);
  console.log('恢复副本已准备：独立卷、无发布端口、内部网络；待启动验证：'+out);
  return plan;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const args=process.argv.slice(2),get=k=>{const i=args.indexOf(k);if(i<0||!args[i+1]||args[i+1].startsWith('--'))throw Error('缺少参数 '+k);return args[i+1]};
  try{if(args[0]==='backup')await coldBackup({configFile:get('--config'),output:get('--output'),confirmed:args.includes('--confirm')});else if(args[0]==='restore')await restoreIsolated({backup:get('--backup'),output:get('--output'),tag:get('--tag'),confirmed:args.includes('--confirm')});else throw Error('需要 backup 或 restore 子命令')}
  catch(error){console.error(error.message);process.exitCode=1}
}
