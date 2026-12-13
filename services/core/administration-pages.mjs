import {esc,form,input} from '../../apps/workbench.mjs';
const hidden=(name,value)=>'<input type="hidden" name="'+name+'" value="'+esc(value)+'">';
export function administratorsPanel(model){
  const assign=(kind,title,extra='')=>form('/admin/administrators',title,hidden('kind',kind)+hidden('enabled','yes')+input('email','已注册账号邮箱')+extra);
  const revoke=(row,kind)=>form('/admin/administrators','撤销 '+row.email+' 的'+(kind==='platform'?'平台管理权':'社区管理权（'+row.domain+'）'),hidden('kind',kind)+hidden('sub',row.sub)+hidden('enabled','no')+(kind==='community'?hidden('domain',row.domain):''));
  const rows=(items,kind)=>items.map(row=>'<article class="order-card"><p>'+esc(row.name)+' · '+esc(row.email)+'</p><p>'+esc(row.domain||'平台范围')+' · '+esc(row.status==='active'?'生效':'已撤销')+'</p>'+(row.status==='active'?revoke(row,kind):'')+'</article>').join('');
  return '<section><h2>管理权限分配</h2><p>社区主理人仅管理指定社区的成员、配置和安装；平台管理员可审核入盟、市场及分配管理权限。首位管理员继续由部署配置指定。</p>'+
    '<h3>平台管理员</h3>'+rows(model.platform,'platform')+assign('platform','授予平台管理权')+
    '<h3>社区主理人</h3>'+rows(model.communities,'community')+(model.domains.length?assign('community','授予社区管理权','<label>目标社区<select name="domain">'+model.domains.map(d=>'<option value="'+esc(d)+'">'+esc(d)+'</option>').join('')+'</select></label>'):'<p>社区入盟后可分配主理人。</p>')+
    '<details><summary>最近管理权限操作</summary>'+model.audit.map(r=>'<p>'+esc(r.kind)+' · '+esc(r.domain||'平台')+' · '+esc(r.target)+' · '+esc(r.status)+' · '+esc(new Date(r.created).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}))+'</p>').join('')+'</details></section>';
}
