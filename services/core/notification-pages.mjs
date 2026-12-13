import { esc,form,input } from '../../apps/workbench.mjs';
import { consoleSection } from '../../apps/ui/editorial.mjs';
const hidden=(name,value)=>'<input type="hidden" name="'+esc(name)+'" value="'+esc(value)+'">';
const check=(name,label,checked,value='yes')=>'<label><input type="checkbox" name="'+esc(name)+'" value="'+esc(value)+'"'+(checked?' checked':'')+'>'+esc(label)+'</label>';
const time=value=>value===null?'':String(Math.floor(value/60)).padStart(2,'0')+':'+String(value%60).padStart(2,'0');
const date=value=>value?new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'';
const statuses={queued:'等待投递',sending:'正在投递',retry:'等待重试',accepted:'邮件服务已受理',uncertain:'投递结果未知',dead:'投递失败，等待处理',cancelled:'已取消过时或停用提醒'};
export function notificationSection(state) {
  const p=state.preferences,b=state.binding;
  let mailBody='<p><strong>'+esc(state.email)+'</strong> · 使用当前账号已验证的邮箱。此处不能代他人绑定收件地址。</p>';
  if(!state.available)mailBody+='<p role="status" class="section-sub">社区尚未配置邮件通知插件。站内待办继续保留。</p>';
  else mailBody+=form('/notifications/test','发送测试邮件到我的邮箱');
  if(b){
    mailBody+='<p class="section-sub">'+(!b.current?'账号邮箱已变化，请重新测试':b.enabled?'此邮箱渠道已启用':b.verified_at?'此邮箱渠道已停用':'尚未确认本人收件')+'</p>';
    if(state.available&&b.current)mailBody+=form('/notifications/binding',b.enabled?'停用此邮箱渠道':'确认收件并启用邮箱渠道',
      hidden('binding_id',b.id)+hidden('enabled',b.enabled?'no':'yes')+(b.enabled?'':check('received','本人已在邮箱中看到测试邮件',false)));
  }
  const prefBody=form('/notifications/preferences','保存提醒偏好',
    '<label>是否发送外部提醒<select name="enabled"><option value="no"'+(!p.enabled?' selected':'')+'>停用</option><option value="yes"'+(p.enabled?' selected':'')+'>启用</option></select></label>'+
    '<label>提醒方式<select name="mode"><option value="immediate"'+(p.mode==='immediate'?' selected':'')+'>及时提醒，可合并同批事项</option><option value="digest"'+(p.mode==='digest'?' selected':'')+'>定时摘要</option></select></label>'+
    '<label>摘要间隔 分钟<input type="number" name="digest_minutes" min="5" max="1440" value="'+p.digest_minutes+'"></label>'+
    hidden('types_present','yes')+'<fieldset><legend>提醒哪些事项</legend>'+[['issue','问题与复核'],['reply','需要回复的留言'],['version','新版本待检查'],['business','响应、授标、正式交付与验收']]
      .map(([value,label])=>check('types[]',label,p.types.includes(value),value)).join('')+'</fieldset>'+
    '<label>重复提醒间隔 分钟（0 表示不重复）<input type="number" name="remind_minutes" min="0" max="10080" value="'+p.remind_minutes+'"></label>'+
    '<label>最多重复次数<input type="number" name="remind_max" min="1" max="10" value="'+p.remind_max+'"></label>'+
    input('timezone','免打扰时区',p.timezone)+'<label>免打扰开始<input type="time" name="quiet_start" value="'+time(p.quiet_start)+'"></label>'+
    '<label>免打扰结束<input type="time" name="quiet_end" value="'+time(p.quiet_end)+'"></label>'+
    '<label>外部通知内容<select name="summary"><option value="no"'+(!p.summary?' selected':'')+'>仅提醒有事项待处理并附登录链接</option><option value="yes"'+(p.summary?' selected':'')+'>允许发送待办标题摘要及登录链接</option></select></label>');
  let jobsBody=state.jobs.length
    ? state.jobs.map(job=>'<article class="order-card"><h3>'+(job.kind==='test'?'本人通知测试':'协作事项提醒')+'</h3><p>'+esc(statuses[job.status])+' · 尝试 '+job.attempts+' 次 · '+esc(date(job.updated))+'</p>'+
        (job.error?'<p>处理代码：'+esc(job.error)+'</p>':'')+
        (['dead','uncertain'].includes(job.status)?form('/notifications/jobs/'+job.id+'/retry',job.status==='uncertain'?'确认再次投递（可能重复收到）':'重试此通知'):'')+
        '</article>').join('')
    : '<p class="section-sub">暂无投递记录。</p>';
  return consoleSection('邮件通知渠道','通知由社区服务端发送，关闭客户端后仍可工作。',mailBody)+
    consoleSection('提醒偏好与免打扰','控制提醒频率、事项范围与摘要内容。',prefBody)+
    consoleSection('近期投递记录','邮件服务受理、本人已读和事项完成分别记录。',jobsBody);
}
export function notificationPage(state) {
  return notificationSection(state);
}
