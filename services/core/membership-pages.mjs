import {esc,form,input} from '../../apps/workbench.mjs';
const hidden=(name,value)=>'<input type="hidden" name="'+name+'" value="'+esc(value)+'">';
export function membershipPanel(auth,origin){
  const rows=auth.db.prepare(`SELECT m.*,a.name,coalesce(v.version,1) AS version FROM members m JOIN accounts a ON a.sub=m.sub
    LEFT JOIN membership_versions v ON v.sub=m.sub AND v.domain=m.domain AND v.role=m.role WHERE m.domain=? AND m.status IN ('pending','granted') ORDER BY m.status,a.name,m.role LIMIT 400`).all(origin);
  const card=(m,pending)=>{const fields=hidden('sub',m.sub)+hidden('role',m.role)+hidden('expected_version',m.version),roleLabel=m.role==='publisher'?'发布人':'对接人';
    return '<article class="order-card"><div class="order-meta"><span class="state-chip '+(pending?'pending':'active')+'">'+(pending?'待审核':'已获权')+'</span><span>'+roleLabel+'</span></div><h3>'+esc(m.name)+' · '+roleLabel+'</h3><div class="issue-actions-row">'+(pending?
      form('/admin/grant','批准 '+m.name+' '+roleLabel,fields,{variant:'primary'})+form('/admin/decline-member','拒绝 '+m.name+' '+roleLabel,fields+input('reason','拒绝说明'),{variant:'danger'}):
      form('/admin/revoke-member','撤销 '+m.name+' '+roleLabel,fields+input('reason','撤销说明'),{variant:'danger'}))+'</div></article>'};
  return '<section><h2>成员准入</h2><h3>待审核申请</h3>'+(rows.filter(m=>m.status==='pending').map(m=>card(m,true)).join('')||'<p>暂无待审核的角色申请。</p>')+
    '<details><summary>已获权成员与撤权</summary>'+(rows.filter(m=>m.status==='granted').map(m=>card(m,false)).join('')||'<p>暂无获权成员。</p>')+'</details></section>';
}
