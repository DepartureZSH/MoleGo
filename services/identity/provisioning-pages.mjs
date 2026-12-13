import {esc,input} from '../../apps/workbench.mjs';
import {accountForm,hidden} from './account-pages.mjs';
const states={pending:'待审核',needs_changes:'待补充资料',approved:'已批准，等待初始化',initializing:'筹备中',failed:'初始化未完成',ready:'社区已就绪',declined:'未通过',revoked:'已撤销'};
export function communityRequests(session,u,store,auth){
  const admin=auth.isPlatform(u),rows=store.list(u);
  let html='<h1>开社与接入申请</h1><p>申请绑定本人账号。审核通过后先筹备，实际服务与登录验证通过后，您将获得该社区的首位主理人权限。</p><section><h2>提交新申请</h2>'+
    accountForm(session,'/communities','提交社区申请',input('name','社区名称')+'<label>社区 HTTPS 根地址<input type="url" name="domain" required placeholder="https://community.example"></label><label>接入方式<select name="mode"><option value="create">建立新社区</option><option value="connect">接入已有社区</option></select></label><label>运营说明<textarea name="description" required maxlength="1200"></textarea></label>')+'</section><h2>'+(admin?'全部申请':'我的申请')+'</h2>';
  for(const row of rows){
    html+='<article class="order-card"><h3>'+esc(row.name)+'</h3><p>'+esc(row.domain)+' · '+esc(states[row.status])+'</p><p>'+esc(row.description)+'</p><p>申请号：'+esc(row.id)+'</p>'+(row.note?'<p>审核说明：'+esc(row.note)+'</p>':'');
    if(row.status==='ready')html+='<p><a href="'+esc(row.domain)+'/molego/community">进入社区</a> · <a href="'+esc(row.domain)+'/molego/admin">进入社区管理</a></p>';
    if(row.status==='failed')html+='<p>运营者正在处理初始化问题，已有申请和资料保留。</p>';
    if(row.owner===u.sub&&row.status==='needs_changes')html+=accountForm(session,'/communities/'+row.id+'/revise','补充资料并重新提交',hidden('version',row.version)+input('name','修改社区名称',row.name)+'<label>补充运营说明<textarea name="description" aria-label="补充运营说明" required maxlength="1200">'+esc(row.description)+'</textarea></label>');
    if(admin){
      if(row.status==='pending'){
        html+=accountForm(session,'/communities/'+row.id+'/review','批准筹备 '+row.name,hidden('version',row.version)+hidden('decision','approve'));
        for(const [decision,label]of [['needs_changes','请补充资料'],['decline','拒绝申请']])html+=accountForm(session,'/communities/'+row.id+'/review',label+' '+row.name,hidden('version',row.version)+hidden('decision',decision)+input('note','审核说明'));
      }
      if(['approved','initializing','failed','ready'].includes(row.status))html+=accountForm(session,'/communities/'+row.id+'/review','撤销 '+row.name,hidden('version',row.version)+hidden('decision','revoke')+input('note','撤销原因'));
      if(row.status==='revoked')html+=accountForm(session,'/communities/'+row.id+'/review','批准恢复 '+row.name,hidden('version',row.version)+hidden('decision','restore')+input('note','恢复说明'));
    }
    html+='</article>';
  }
  return html+(rows.length?'':'<p>暂无申请。</p>');
}
