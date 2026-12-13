import { randomUUID } from 'node:crypto';
import { esc,input } from '../../apps/workbench.mjs';
import { pageHeader,consoleSection,navAction,authCard,authActionButtons } from '../../apps/ui/editorial.mjs';

const status={prepared:'准备处理',queued:'等待处理',running:'处理中',retry:'等待重试',done:'已完成',failed:'处理失败，等待重试',superseded:'已被更新的操作替代'};
const time=value=>new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})+'（北京时间）';
export const hidden=(name,value)=>'<input type="hidden" name="'+esc(name)+'" value="'+esc(value)+'">';
export const passwordInput=(name,label,current=false)=>'<label>'+esc(label)+'<input type="password" name="'+name+'" autocomplete="'+(current?'current-password':'new-password')+'" required'+(current?'':' minlength="12"')+'></label>';
export function accountForm(session,route,label,fields='',variant='primary') {
  return '<form method="post" action="/molego/account'+route+'">'+hidden('csrf',session.csrf)+hidden('key',randomUUID())+fields+'<button class="'+esc(variant)+'" type="submit">'+esc(label)+'</button></form>';
}
export function accountHome(session,u,store,currentHash,options={}) {
  const form=(route,label,fields,variant)=>accountForm(session,route,label,fields,variant);
  if(!u){
    const activeTab=['login','register','reset'].includes(options.tab)?options.tab:'login';
    let flow;if(options.flowId)try{flow=store.action(session,options.flowId,'invite')}catch{}
    const backHref=session?.return_to||'';
    const rawForm=(route,mode,fields)=>'<form method="post" action="/molego/account'+route+'">'+hidden('csrf',session.csrf)+hidden('key',randomUUID())+fields+authActionButtons(mode)+'</form>';
    const loginHtml=(options.loginError?'<p role="alert" class="soft-banner">'+esc(options.loginError)+'</p>':'')+
      '<div class="auth-login-modes" role="group" aria-label="登录方式"><button type="button" class="auth-mode-btn is-active" data-login-mode="password" aria-pressed="true">密码登录</button><button type="button" class="auth-mode-btn" data-login-mode="code" aria-pressed="false">验证码登录</button></div>'+
      '<form method="post" action="/molego/account/login" data-login-mode-pane="password" data-login-password-form>'+hidden('csrf',session.csrf)+hidden('key',randomUUID())+
        '<label>账号邮箱<input type="email" name="email" autocomplete="username" required value="'+esc(options.emailValue||'')+'"></label>'+
        passwordInput('password','密码',true)+authActionButtons('login')+'</form>'+
      '<form method="post" action="/molego/account/login/verify" data-login-mode-pane="code" data-auth-code-form="login" data-account-mode="direct" data-code-endpoint="/molego/account/login/code" data-complete-endpoint="/molego/account/login/verify" hidden>'+hidden('csrf',session.csrf)+hidden('key',randomUUID())+
        '<label>账号邮箱<input type="email" name="email" autocomplete="username" required value="'+esc(options.emailValue||'')+'"></label>'+
        '<div class="auth-code-field"><label for="account-login-code">邮箱验证码</label><div class="auth-code-row"><input id="account-login-code" type="text" name="code" inputmode="numeric" pattern="\\d{6}" maxlength="6" autocomplete="one-time-code" placeholder="6 位数字验证码" required><button type="button" class="secondary auth-send-code" data-send-verify-code>发送验证码</button></div></div>'+
        authActionButtons('login')+'</form>';
    const registerHint=store.registration==='invite'&&!flow
      ? '<p class="auth-hint">当前采用邀请开户模式，请通过管理员发送的邀请链接验证邮箱后完成注册。</p>'
      : (!store.mailAvailable
        ? '<p role="status" class="auth-hint">账户邮件服务尚未配置，请稍后再试。</p>'
        : (!flow?'<p class="auth-hint">输入本人邮箱获取 6 位验证码，设置昵称和密码后即可完成开户。</p>':''));
    const registerHtml=(store.registration==='open'&&!flow)
      ? registerHint+`<form method="post" action="/molego/account/register/complete" data-auth-code-form="register" data-account-mode="direct" data-code-endpoint="/molego/account/register" data-complete-endpoint="/molego/account/register/complete">${hidden('csrf',session.csrf)}${hidden('key',randomUUID())}`+
        '<label>本人邮箱<input type="email" name="email" autocomplete="email" required value="'+esc(options.emailValue||'')+'"></label>'+
        '<div class="auth-code-field"><label for="account-reg-code">邮箱验证码</label><div class="auth-code-row"><input id="account-reg-code" type="text" name="code" inputmode="numeric" pattern="\\d{6}" maxlength="6" autocomplete="one-time-code" placeholder="6 位数字验证码" required><button type="button" class="secondary auth-send-code" data-send-verify-code>发送验证码</button></div></div>'+
        '<label>昵称<input type="text" name="name" maxlength="80" autocomplete="nickname" placeholder="在社区中展示的名称" required></label>'+
        '<div class="auth-field-pair">'+passwordInput('password','设置密码')+passwordInput('confirmation','确认密码')+'</div>'+authActionButtons('register')+'</form>'
      : registerHint+rawForm('/register','register',
        flow
          ? '<p class="auth-hint">受邀邮箱：<strong>'+esc(flow.email)+'</strong></p>'+hidden('flow',options.flowId)
          : '<label>本人邮箱<input type="email" name="email" autocomplete="email" required value="'+esc(options.emailValue||'')+'"></label>');
    const resetHtml=`<form method="post" action="/molego/account/reset/complete" data-auth-code-form="reset" data-account-mode="direct" data-code-endpoint="/molego/account/reset" data-complete-endpoint="/molego/account/reset/complete">${hidden('csrf',session.csrf)}${hidden('key',randomUUID())}`+
      '<p class="auth-hint">输入账号邮箱获取 6 位验证码，重设密码后原有会话将自动退出。</p>'+
      '<label>账号邮箱<input type="email" name="email" autocomplete="email" required value="'+esc(options.emailValue||'')+'"></label>'+
      '<div class="auth-code-field"><label for="account-reset-code">邮箱验证码</label><div class="auth-code-row"><input id="account-reset-code" type="text" name="code" inputmode="numeric" pattern="\\d{6}" maxlength="6" autocomplete="one-time-code" placeholder="6 位数字验证码" required><button type="button" class="secondary auth-send-code" data-send-verify-code>发送验证码</button></div></div>'+
      '<div class="auth-field-pair">'+passwordInput('password','新密码')+passwordInput('confirmation','确认新密码')+'</div>'+authActionButtons('reset')+'</form>';
    return authCard({activeTab,backHref,backLabel:'返回社区',loginHtml,registerHtml,resetHtml});
  }
  let html='<div class="editorial-console">'+pageHeader({kicker:'MOLEGO ACCOUNT',title:'我的账号',description:u.email,actions:navAction('账号与准入通知','/molego/account/inbox')+navAction('开社与接入申请','/molego/account/communities')+form('/logout','退出当前账号会话','','quiet')})+
    consoleSection('个人资料','修改后的昵称将同步展示在您加入的所有社区中。',form('/profile','保存昵称',input('name','昵称',u.name)))+
    consoleSection('修改密码','密码至少 12 个字符。更改后须重新登录 MoleGo；各社区的网页、Client 和 CLI 会话会撤销。',form('/password','验证并更改密码',
      passwordInput('current_password','当前密码',true)+passwordInput('password','新密码')+passwordInput('confirmation','再次输入新密码')));
  const clients={publisher:'发布人网页',fulfiller:'对接人网页',cli:'CLI 或本地 Client',admin:'管理工作台',account:'账号管理'};
  let sessionCards='';
  for(const row of store.sessions(u,currentHash)){
    sessionCards+='<article class="order-card"><h3>'+esc(clients[row.client]||row.client)+(row.current?' · 当前':'')+'</h3><p>'+esc(row.community)+' · '+esc(row.scope)+'</p><p>有效期至 '+esc(time(row.expires))+'</p>'+
      (row.current?'':form('/sessions/'+row.id+'/revoke','退出此会话','','secondary'))+'</article>';
  }
  html+=consoleSection('已登录设备与应用','此列表涵盖 MoleGo 各社区、Client、CLI 和账号管理会话。',sessionCards+form('/sessions/revoke-others','验证密码并退出其他 MoleGo 会话',passwordInput('current_password','验证当前密码',true),'secondary'));
  if(u.admin){
    let inviteBody=form('/invites','发送账号邀请',input('email','受邀人邮箱')+
      '<label>可选返回页面<input type="url" name="return_to" placeholder="已入盟社区的工作台地址"></label>')+'<h3>邀请记录</h3>';
    for(const invite of store.invited(u))inviteBody+='<article class="order-card"><p>'+esc(invite.email)+' · '+esc({active:'有效',used:'已使用',revoked:'已撤销'}[invite.status])+'</p><p>到期 '+esc(time(invite.expires))+'</p>'+
      (invite.status==='active'?form('/invites/'+invite.id+'/revoke','撤销此邀请','','quiet'):'')+'</article>';
    for(const job of store.failures(u))inviteBody+='<article class="order-card"><h3>待恢复的账户操作</h3><p>'+esc(job.email)+' · '+esc(job.error)+'</p>'+form('/operations/'+job.id+'/retry','重试此账户操作','','secondary')+'</article>';
    html+=consoleSection('邀请新成员开户','邀请不直接授予社区发布或接单资格。',inviteBody);
  }
  return html+'</div>';
}
export function credentialPage(session,store,flowId,kind) {
  const flow=store.action(session,flowId,kind);
  return '<h1>'+(kind==='verify'?'完成验证并设置密码':'重设 MoleGo 密码')+'</h1><p>本人邮箱：'+esc(flow.email)+'</p><p>密码至少 12 个字符，UTF-8 编码不超过 72 字节。</p>'+
    accountForm(session,kind==='verify'?'/activate':'/reset/confirm',kind==='verify'?'开通我的账号':'设置新密码并撤销旧会话',hidden('flow',flowId)+
      (kind==='verify'?input('name','昵称'):'')+passwordInput('password','新密码')+passwordInput('confirmation','再次输入新密码'));
}
export function operationPage(session,operation) {
  return '<h1>账户操作结果</h1><section data-account-operation="'+esc(operation.id)+'"><p data-operation-status>'+esc(status[operation.status]||operation.status)+'</p>'+
    (operation.error?'<p>处理代码：'+esc(operation.error)+'</p>':'')+'<p data-operation-wait'+(['done','failed','superseded'].includes(operation.status)?' hidden':'')+'>正在核对身份服务结果，请稍候。尚未完成前不要重复发起另一项密码操作。</p></section>'+
    (operation.status==='failed'?accountForm(session,'/operations/'+operation.id+'/retry','重试此账户操作'):'')+
    '<p><a href="/molego/account">返回账号管理或重新登录</a> · <a href="/molego/account/operations">查看本浏览器近期操作</a></p>';
}
export function recentOperations(session,rows) {
  return '<h1>本浏览器近期账户操作</h1>'+rows.map(row=>'<article class="order-card"><a href="/molego/account/operations/'+esc(row.id)+'">'+esc(status[row.status]||row.status)+'</a><p>'+esc(time(row.created))+'</p></article>').join('');
}
export function inboxPage(session,rows){
  const labels={pending:'等待生成邮件',unavailable:'邮件服务未配置',queued:'邮件待发送',sending:'邮件发送中',accepted:'邮件已受理',retry:'邮件等待重试',failed:'邮件发送失败',uncertain:'邮件结果未知',cancelled:'过时邮件已取消'};
  return '<h1>账号与准入通知</h1><p>阅读通知不会批准申请或完成任务。邮件受理、本人已读和业务状态分别记录。</p>'+(rows.length?rows.map(n=>'<article class="order-card"><h2>'+esc(n.title)+'</h2><p>'+esc(n.community)+' · '+esc(time(n.created))+'</p><p>'+esc(n.message)+'</p><p>'+(n.superseded?'已有更新结果':n.read_at?'已读':'未读')+' · '+esc(labels[n.mail.status]||n.mail.status)+'</p>'+
    (!n.superseded?'<p><a href="'+esc(n.kind==='membership'?n.community+'/molego/me?tab=access':n.kind==='platform_admin'?n.community+'/molego/platform':n.kind==='community_admin'?n.community+'/molego/admin':'/molego/account/communities')+'">查看当前状态与处理入口</a></p>':'')+
    (!n.read_at?accountForm(session,'/inbox/'+n.id+'/read','标记已读'):'')+(!n.read_at&&!n.superseded&&['failed','uncertain'].includes(n.mail.status)?accountForm(session,'/inbox/'+n.id+'/retry','重新发送此提醒'):'')+'</article>').join(''):'<p>暂无账号或准入通知。</p>');
}
