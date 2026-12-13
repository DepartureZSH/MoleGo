const toggle=document.querySelector('[data-live-nav]');
const sidebar=document.querySelector('#navigation');
const scrim=document.querySelector('[data-live-nav-close]');
function setNavigation(open){
  if(!toggle||!sidebar)return;
  sidebar.classList.toggle('is-open',open);
  toggle.setAttribute('aria-expanded',String(open));
  if(scrim)scrim.hidden=!open;
}
toggle?.addEventListener('click',()=>setNavigation(toggle.getAttribute('aria-expanded')!=='true'));
scrim?.addEventListener('click',()=>{setNavigation(false);toggle.focus()});
document.addEventListener('keydown',event=>{
 if(event.key==='Escape'){
  if(toggle?.getAttribute('aria-expanded')==='true'){setNavigation(false);toggle.focus()}
  for(const menu of document.querySelectorAll('.live-profile[open]')){menu.open=false;menu.querySelector('summary').focus()}
 }
});
document.addEventListener('click',event=>{
 for(const menu of document.querySelectorAll('.live-profile[open]'))if(!menu.contains(event.target))menu.open=false;
});
const desktop=matchMedia('(min-width:821px)');
desktop.addEventListener('change',()=>{if(desktop.matches)setNavigation(false)});

// Upgrade the existing native controls; their names, validation and form ownership remain intact.
for(const field of document.querySelectorAll('.live-app input:not([type=hidden]):not([type=radio]):not([type=checkbox]):not([type=file]),.live-app textarea')){
 if(!field.className)field.classList.add(field.tagName==='TEXTAREA'?'ed-textarea':'ed-input');
}
function enhanceLiveSelects(root=document){
for(const select of root.querySelectorAll('.live-app select:not([multiple]), select:not([multiple])')){
 if(select.closest('.live-dropdown'))continue;
 const group=document.createElement('div');group.className='ed-dropdown live-dropdown';
 const trigger=document.createElement('button');trigger.type='button';trigger.className='ed-dd-trigger';trigger.setAttribute('aria-haspopup','listbox');trigger.setAttribute('aria-expanded','false');
 const list=document.createElement('div');list.className='ed-dd-menu';list.setAttribute('role','listbox');list.hidden=true;
 const label=select.getAttribute('aria-label')||select.labels?.[0]?.childNodes[0]?.textContent.trim()||select.name||'选择选项';select.setAttribute('aria-label',label);trigger.setAttribute('aria-label',label);list.setAttribute('aria-label',label);
 select.before(group);group.append(select,trigger,list);select.classList.add('live-native-select');select.tabIndex=-1;select.setAttribute('aria-hidden','true');
 const refresh=()=>{
  trigger.replaceChildren(document.createTextNode(select.selectedOptions[0]?.textContent||'请选择'));trigger.insertAdjacentHTML('beforeend','<svg class="ico iconfont-icon" aria-hidden="true" focusable="false"><use href="#icon-chevron-down"></use></svg>');
  for(const option of list.children){const current=option.dataset.value===select.value;option.classList.toggle('is-selected',current);option.setAttribute('aria-selected',String(current));option.tabIndex=current?0:-1}
 };
 const close=()=>{list.hidden=true;trigger.setAttribute('aria-expanded','false')};
 const open=()=>{for(const other of document.querySelectorAll('.live-dropdown')){other.querySelector('.ed-dd-menu').hidden=true;other.querySelector('.ed-dd-trigger').setAttribute('aria-expanded','false')}list.hidden=false;trigger.setAttribute('aria-expanded','true');(list.querySelector('[aria-selected=true]')||list.firstElementChild)?.focus()};
 for(const native of select.options){const option=document.createElement('button');option.type='button';option.className='ed-dd-item';option.setAttribute('role','option');option.dataset.value=native.value;option.textContent=native.textContent;option.disabled=native.disabled;option.addEventListener('click',()=>{select.value=native.value;select.dispatchEvent(new Event('change',{bubbles:true}));close();trigger.focus()});list.append(option)}
 trigger.addEventListener('click',()=>list.hidden?open():close());select.addEventListener('change',refresh);select.form?.addEventListener('reset',()=>requestAnimationFrame(refresh));
 group.addEventListener('keydown',event=>{
  if(event.key==='Escape'){close();trigger.focus();event.stopPropagation()}
  if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();if(list.hidden)return open();const items=[...list.children].filter(x=>!x.disabled),i=items.indexOf(document.activeElement),next=event.key==='Home'?0:event.key==='End'?items.length-1:(i+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;items[next]?.focus()}
 });
 group.addEventListener('focusout',event=>{if(!group.contains(event.relatedTarget))close()});
 select.addEventListener('invalid',()=>{trigger.focus();trigger.setAttribute('aria-invalid','true')});refresh();
}
}
enhanceLiveSelects();
document.addEventListener('click',event=>{
 for(const group of document.querySelectorAll('.live-dropdown'))if(!group.contains(event.target)){
  group.querySelector('.ed-dd-menu').hidden=true;group.querySelector('.ed-dd-trigger').setAttribute('aria-expanded','false');
 }
});

// Keep rejected form values on screen and guard against repeated submissions.
function enhanceLiveForms(root=document){
for(const form of root.querySelectorAll('form[action^="/molego/v1/"]')){
 if(form.dataset.liveEnhanced)continue;form.dataset.liveEnhanced='true';
 form.addEventListener('submit',async event=>{
  if(event.defaultPrevented||!form.reportValidity())return;
  event.preventDefault();if(form.dataset.busy)return;form.dataset.busy='true';form.setAttribute('aria-busy','true');
  const submitter=event.submitter,extButtons=form.id?[...document.querySelectorAll('button[form="'+CSS.escape(form.id)+'"]')]:[],buttons=[...new Set([...form.querySelectorAll('button[type=submit],button:not([type])'),...extButtons])];
  const previous=buttons.map(b=>b.disabled),original=submitter?.textContent;
  const data=new FormData(form);if(submitter?.name)data.set(submitter.name,submitter.value);
  for(const button of buttons)button.disabled=true;if(submitter)submitter.textContent='正在保存…';
  let output=form.querySelector('.live-form-error');if(!output){output=document.createElement('div');output.className='live-form-error';output.setAttribute('role','alert');output.tabIndex=-1;form.prepend(output)}output.hidden=true;
  const slow=setTimeout(()=>{output.textContent='请求仍在处理中，请保留此页。';output.hidden=false},15000);
  try{
   const isUpload=[...data.values()].some(value=>value instanceof File&&value.size>0);
   const payload={};for(const [key,value]of data){if(value instanceof File)continue;if(key.endsWith('[]'))(payload[key.slice(0,-2)]||=[]).push(value);else payload[key]=value}
   const response=await fetch(form.action,{method:'POST',headers:isUpload?{Accept:'application/json'}:{'Content-Type':'application/json',Accept:'application/json'},body:isUpload?data:JSON.stringify(payload)});
   if(!response.ok){
    const error=await response.json().catch(()=>({message:'服务暂时无法处理，请稍后重试。'}));
    if(response.status===409||error.code==='AIGO_E_CONFLICT'){
     output.className='live-form-error conflict-banner';
     const detail=error.current_state?'（当前最新状态：'+error.current_state+'）':'';
     const reload=document.createElement('button');reload.type='button';reload.className='button secondary';reload.textContent='加载最新内容';reload.addEventListener('click',()=>location.reload());
     output.replaceChildren(document.createTextNode('页面内容已被其他人更新'+detail+'：'+(error.message||'请刷新后重试')+' '),reload);
     output.hidden=false;output.focus();return;
    }
    if(error.draft_id){const link=document.createElement('a');link.href='/molego/me?tab=tasks&scope=published#task-'+encodeURIComponent(error.draft_id);link.textContent='前往我的委托继续发布';output.replaceChildren(document.createTextNode('草稿已保存，发布未完成：'+error.message+' '),link);output.hidden=false;output.focus();return}
    throw Error(error.message||'操作未完成');
   }
   const result=response.headers.get('Content-Type')?.includes('application/json')?await response.json():null;
   if(new URL(form.action).pathname==='/molego/v1/session/role'){
    const destination=data.get('next')||{publisher:'/molego/me?tab=tasks&scope=published',fulfiller:'/molego/me?tab=tasks&scope=claimed',admin:'/molego/admin'}[result?.role];
    if(!destination)throw Error('角色切换结果无效，请刷新后重试。');
    location.assign(destination);return;
   }
   if(form.hasAttribute('data-live-composer')){
    form.dataset.savedId=result.id;
    if(result.state!=='draft'){location.assign('/molego/demands/'+encodeURIComponent(result.id));return}
    if(data.get('publish')==='yes'&&new URL(form.action).pathname!=='/molego/v1/compose'){
     const publish=await fetch('/molego/v1/demands/'+encodeURIComponent(result.id)+'/publish',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:data.get('key')+':publish'})});
     if(!publish.ok){const error=await publish.json().catch(()=>({message:'发布暂未完成，请稍后重试。'}));output.replaceChildren(document.createTextNode('草稿已保存，发布未完成：'+error.message+' '));const link=document.createElement('a');link.href='/molego/me?tab=tasks&scope=published#task-'+encodeURIComponent(result.id);link.textContent='前往我的委托继续发布';output.append(link);output.hidden=false;output.focus();return}
     location.assign('/molego/demands/'+encodeURIComponent(result.id));return;
    }
    location.assign('/molego/me?tab=tasks&scope=published#task-'+encodeURIComponent(result.id));return;
   }
   if(typeof result?.redirect==='string'&&result.redirect.startsWith('/molego/')){location.assign(result.redirect);return}
   if(response.redirected){location.assign(response.url);return}
   location.reload();
  }catch(error){output.textContent=error.message+'；已保留当前填写内容。';output.hidden=false;output.focus()}
  finally{clearTimeout(slow);delete form.dataset.busy;form.removeAttribute('aria-busy');buttons.forEach((b,i)=>b.disabled=previous[i]);if(submitter)submitter.textContent=original}
 });
}
}
enhanceLiveForms();

// SSE is only a hint: always read the authorized page again for durable state.
// Never replace a form while the user is writing or while its submission is in flight.
if(document.querySelector('[data-collaboration-live]')&&typeof EventSource!=='undefined'){
 const status=document.querySelector('[data-collaboration-status]');
 let dirty=false,refreshing=false,queued=false,source=null,closed=false;
 const show=text=>{status.textContent=text;status.hidden=false};
 const lost=()=>{
  closed=true;source?.close();show('当前协作访问权限已失效，请重新登录。');
  const content=document.querySelector('[data-collaboration-live]');
  if(content)content.replaceChildren(Object.assign(document.createElement('p'),{textContent:'此协作空间当前不可访问。'}));
 };
 for(const event of ['input','change'])document.addEventListener(event,e=>{
  if(e.target.closest('[data-collaboration-live] form'))dirty=true;
 });
 const refresh=async()=>{
  if(closed)return;
  if(refreshing){queued=true;return}
  if(dirty||document.querySelector('[data-collaboration-live] form[aria-busy="true"]')){
   show('协作有新进展，当前填写内容已保留；完成本次填写后查看最新记录。');return;
  }
  refreshing=true;
  try{
   const response=await fetch(location.href,{headers:{Accept:'text/html'},cache:'no-store'});
   if(!response.ok||response.redirected){lost();return}
   const next=new DOMParser().parseFromString(await response.text(),'text/html').querySelector('[data-collaboration-live]');
   if(!next){lost();return}
   if(dirty||document.querySelector('[data-collaboration-live] form[aria-busy="true"]')){
    show('协作有新进展，当前填写内容已保留；完成本次填写后查看最新记录。');return;
   }
   const current=document.querySelector('[data-collaboration-live]');
   const openIds=[...current.querySelectorAll('details[open][id]')].map(d=>d.id);
   current.replaceWith(next);
   for(const id of openIds){const detail=document.getElementById(id);if(detail?.tagName==='DETAILS')detail.open=true}
   enhanceLiveSelects(next);enhanceLiveForms(next);show('协作内容已更新，当前为最新记录。');
  }catch{show('暂时无法同步最新内容，连接恢复后会继续更新。')}
  finally{refreshing=false;if(queued){queued=false;void refresh()}}
 };
 void (async()=>{
  try{
   const response=await fetch('/molego/v1/sync/snapshot',{headers:{Accept:'application/json'},cache:'no-store'});
   if(!response.ok){lost();return}
   const {cursor}=await response.json();
   source=new EventSource('/molego/v1/sync/stream?cursor='+encodeURIComponent(cursor));
   source.addEventListener('changed',()=>void refresh());source.addEventListener('resync',()=>void refresh());
   source.addEventListener('access_lost',lost);
   source.onerror=()=>{if(!closed)show('实时连接暂时中断，正在重新连接。')};
   // Cover changes committed between rendering this page and reading the initial cursor.
   await refresh();
  }catch{show('实时连接暂不可用，可刷新查看最新记录。')}
 })();
 addEventListener('pagehide',()=>{closed=true;source?.close()},{once:true});
}
const composer=document.querySelector('[data-live-composer]');
if(composer){
 const update=()=>{document.querySelector('[data-preview-title]').textContent=composer.elements.title.value||'你的委托标题';document.querySelector('[data-preview-brief]').textContent=composer.elements.brief.value||'填写清楚背景、交付清单与验收标准。';document.querySelector('[data-preview-amount]').textContent=composer.elements.amount.value||'40'};
 composer.addEventListener('input',update);update();
 const rail=composer.elements.rail,railHint=composer.querySelector('[data-composer-rail-hint]');
 const updateRail=()=>{if(railHint)railHint.textContent=rail.value==='managed'?'使用模拟托管完成结算，不涉及真实资金。':'由社区按约定完成自管结单。'};
 rail?.addEventListener('change',updateRail);
 const runtimeGroup=composer.querySelector('[data-composer-runtimes]');
 if(runtimeGroup){
  const search=runtimeGroup.querySelector('[data-runtime-search-input]'),custom=runtimeGroup.querySelector('[data-runtime-custom-input]'),feedback=runtimeGroup.querySelector('[data-runtime-custom-feedback]'),error=runtimeGroup.querySelector('.composer-field-error');
  const list=runtimeGroup.querySelector('.composer-runtime-grid'),selected=runtimeGroup.querySelector('[data-runtime-selected]'),clear=runtimeGroup.querySelector('[data-runtime-clear]');
  const normalize=value=>value.normalize('NFKC').trim().toLocaleLowerCase('en-US');
  const rows=()=>[...list.querySelectorAll('[data-runtime-option]')];
  const chosen=()=>rows().filter(row=>row.querySelector('input').checked);
  const filter=()=>{
   const terms=normalize(search.value).split(/\s+/).filter(Boolean);let count=0;
   for(const row of rows()){row.hidden=!terms.every(term=>row.dataset.runtimeSearch.includes(term));if(!row.hidden)count++}
   runtimeGroup.querySelector('[data-runtime-result-count]').textContent=`${count} 项`;
   runtimeGroup.querySelector('[data-runtime-empty]').hidden=count>0;
   list.hidden=count===0;clear.hidden=!search.value;
  };
  const refresh=()=>{
   const checked=chosen(),valid=checked.length>0;
   search.setCustomValidity(valid?'':'请至少选择一种 Agent 执行环境。');
   if(valid){error.hidden=true;runtimeGroup.removeAttribute('aria-invalid')}
   selected.replaceChildren();
   for(const row of checked){
    const button=document.createElement('button'),name=document.createElement('span');button.type='button';button.className='runtime-chip';button.dataset.runtimeRemove=row.dataset.runtimeId;button.setAttribute('aria-label','移除 '+row.dataset.runtimeName);name.textContent=row.dataset.runtimeName;button.append(name,clear.querySelector('svg').cloneNode(true));selected.append(button);
   }
   if(!checked.length){const hint=document.createElement('span');hint.className='runtime-selection-empty';hint.textContent='尚未选择执行环境';selected.append(hint)}
   runtimeGroup.querySelector('[data-runtime-selected-count]').textContent=checked.length;
   composer.elements.runtimeLabels.value=JSON.stringify(Object.fromEntries(checked.filter(row=>row.hasAttribute('data-runtime-custom')).map(row=>[row.dataset.runtimeId,row.dataset.runtimeName])));
   filter();
  };
  const addCustom=()=>{
   const name=custom.value.trim(),normalized=normalize(name);
   if(!name||name.length>80||/[\u0000-\u001f\u007f]/.test(name)){feedback.textContent='请输入 1–80 个字符的环境名称。';custom.setAttribute('aria-invalid','true');custom.focus();return}
   const existing=rows().find(row=>JSON.parse(row.dataset.runtimeAliases).includes(normalized));
   if(!existing&&rows().filter(row=>row.hasAttribute('data-runtime-custom')).length>=64){feedback.textContent='本委托最多添加 64 个自定义环境。';return}
   if(existing){existing.querySelector('input').checked=true;feedback.textContent=`已选择已有环境「${existing.dataset.runtimeName}」，无需重复添加。`}
   else{
    const id='custom-'+crypto.randomUUID(),row=document.createElement('label'),checkbox=document.createElement('input'),copy=document.createElement('span'),title=document.createElement('strong'),description=document.createElement('small'),category=document.createElement('em');
    row.className='composer-runtime-option';row.dataset.runtimeOption='';row.dataset.runtimeCustom='';row.dataset.runtimeId=id;row.dataset.runtimeName=name;row.dataset.runtimeAliases=JSON.stringify([normalized,id]);row.dataset.runtimeSearch=normalize(`${name} ${id} 自定义环境`);
    checkbox.type='checkbox';checkbox.name='runtime[]';checkbox.value=id;checkbox.checked=true;title.textContent=name;description.textContent='本委托约定的执行环境';category.textContent='自定义环境';copy.append(title,description);row.append(checkbox,copy,category);list.append(row);feedback.textContent=`已添加并选择「${name}」。保存草稿后可继续使用。`;
   }
   custom.value='';custom.removeAttribute('aria-invalid');search.value='';refresh();custom.focus();
  };
  runtimeGroup.addEventListener('change',event=>{if(event.target.matches('input[type=checkbox]'))refresh()});
  selected.addEventListener('click',event=>{const button=event.target.closest('[data-runtime-remove]');if(!button)return;const active=rows().find(row=>row.dataset.runtimeId===button.dataset.runtimeRemove);active.querySelector('input').checked=false;refresh();search.focus()});
  search.addEventListener('input',filter);
  search.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.isComposing)event.preventDefault()});
  search.addEventListener('invalid',()=>{error.hidden=false;runtimeGroup.setAttribute('aria-invalid','true')});
  clear.addEventListener('click',()=>{search.value='';filter();search.focus()});
  runtimeGroup.querySelector('[data-runtime-add]').addEventListener('click',addCustom);
  runtimeGroup.querySelector('[data-runtime-use-search]').addEventListener('click',()=>{custom.value=search.value.slice(0,80);custom.focus()});
  custom.addEventListener('input',()=>custom.removeAttribute('aria-invalid'));
  custom.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();addCustom()}});
  composer.addEventListener('reset',()=>requestAnimationFrame(()=>{refresh();updateRail()}));refresh();
 }
}
const marketSearch=document.querySelector('[data-live-market-search]');
marketSearch?.addEventListener('input',()=>{let shown=0;for(const row of document.querySelectorAll('[data-market-item]')){row.hidden=!row.dataset.search.includes(marketSearch.value.toLowerCase());if(!row.hidden)shown++}const empty=document.querySelector('.live-market-empty');if(empty)empty.hidden=shown>0});
const addCommDrawer=document.querySelector('#alliance-add-community');
for(const btn of document.querySelectorAll('[data-toggle-add-comm]')){
 btn.addEventListener('click',()=>{if(!addCommDrawer)return;addCommDrawer.hidden=!addCommDrawer.hidden;if(!addCommDrawer.hidden)addCommDrawer.querySelector('input[name="domain"]')?.focus()});
}
const addAdminDrawer=document.querySelector('#alliance-add-admin');
for(const btn of document.querySelectorAll('[data-toggle-add-admin]')){
 btn.addEventListener('click',()=>{if(!addAdminDrawer)return;addAdminDrawer.hidden=!addAdminDrawer.hidden;if(!addAdminDrawer.hidden)addAdminDrawer.querySelector('input[name="email"]')?.focus()});
}
const allianceTable=document.querySelector('[data-alliance-comm-table]');
const commModal=document.querySelector('#alliance-comm-modal');
if(allianceTable){
 const searchInput=allianceTable.querySelector('[data-alliance-comm-search]');
 const filterSelect=allianceTable.querySelector('[data-alliance-comm-filter]');
 const countEl=allianceTable.querySelector('[data-alliance-comm-count]');
 const emptyRow=allianceTable.querySelector('[data-alliance-comm-empty]');
 const rows=[...allianceTable.querySelectorAll('[data-comm-row]')];
 const groups=[...allianceTable.querySelectorAll('[data-alliance-group]')];
 const apply=()=>{
  const q=(searchInput?.value||'').trim().toLowerCase();
  const al=filterSelect?.value||'all';
  let shown=0;
  for(const row of rows){
   const match=(al==='all'||row.dataset.allianceId===al)&&(!q||(row.dataset.search||'').includes(q));
   row.hidden=!match;
   if(match)shown++;
  }
  for(const g of groups){
   const visible=[...g.querySelectorAll('[data-comm-row]')].filter(r=>!r.hidden).length;
   g.hidden=visible===0;
   const gc=g.querySelector('[data-group-count]');
   if(gc)gc.textContent=`${visible} 个社区`;
  }
  if(emptyRow)emptyRow.hidden=shown>0;
  if(countEl)countEl.textContent=(q||al!=='all')?`匹配 ${shown} / ${rows.length} 个社区`:`共 ${rows.length} 个社区`;
 };
 searchInput?.addEventListener('input',apply);
 filterSelect?.addEventListener('change',apply);
 if(commModal){
  const closeModal=()=>{resetRemoveConfirm();if(commModal.open)commModal.close()};
  const removeBox=commModal.querySelector('[data-remove-confirm-box]');
  const removeTarget=commModal.querySelector('[data-remove-confirm-target]');
  const removeInput=commModal.querySelector('[data-remove-confirm-input]');
  const removeOpenBtn=commModal.querySelector('[data-open-remove-confirm]');
  const removeCancelBtn=commModal.querySelector('[data-cancel-remove-confirm]');
  const removeSubmit=commModal.querySelector('[data-modal-remove-wrap] button');
  let activeCommName='';
  const resetRemoveConfirm=()=>{
   if(removeBox)removeBox.hidden=true;
   if(removeOpenBtn)removeOpenBtn.hidden=false;
   if(removeInput)removeInput.value='';
   if(removeSubmit)removeSubmit.disabled=true;
  };
  removeOpenBtn?.addEventListener('click',()=>{
   if(removeBox)removeBox.hidden=false;
   if(removeOpenBtn)removeOpenBtn.hidden=true;
   if(removeInput){removeInput.value='';removeInput.focus()}
   if(removeSubmit)removeSubmit.disabled=true;
  });
  removeCancelBtn?.addEventListener('click',resetRemoveConfirm);
  removeInput?.addEventListener('input',()=>{
   if(removeSubmit)removeSubmit.disabled=removeInput.value.trim()!==activeCommName;
  });
  commModal.querySelector('[data-close-comm-modal]')?.addEventListener('click',closeModal);
  commModal.addEventListener('close',resetRemoveConfirm);
  commModal.addEventListener('click',e=>{if(e.target===commModal)closeModal()});
  const inpAigo=commModal.querySelector('input[name="aigoPct"]');
  const inpAlliance=commModal.querySelector('input[name="alliancePct"]');
  const inpComm=commModal.querySelector('input[name="communityPct"]');
  const splitSubmit=commModal.querySelector('.alliance-modal-section form > button');
  const syncSplitVisual=()=>{
   const a=Math.max(0,Number(inpAigo?.value||0)||0);
   const al=Math.max(0,Number(inpAlliance?.value||0)||0);
   const c=Math.max(0,Number(inpComm?.value||0)||0);
   const total=a+al+c;
   const creator=Math.max(0,100-total);
   const setT=(sel,val)=>{const el=commModal.querySelector(sel);if(el)el.textContent=val};
   const setSeg=(sel,n)=>{const el=commModal.querySelector(sel);if(el){el.style.flexGrow=String(Math.max(0,n));el.style.display=n>0?'block':'none'}};
   setT('[data-leg-aigo]',`${a}%`);
   setT('[data-leg-alliance]',`${al}%`);
   setT('[data-leg-community]',`${c}%`);
   setT('[data-modal-creator]',`${creator}%`);
   setSeg('[data-seg-aigo]',a);
   setSeg('[data-seg-alliance]',al);
   setSeg('[data-seg-community]',c);
   setSeg('[data-seg-creator]',creator);
   const cap=commModal.querySelector('[data-modal-cap-badge]');
   const over=total>25;
   if(cap){cap.textContent=over?`已超上限 ${total}% / 25%`:`协议合计 ${total}% / 25%`;cap.classList.toggle('is-over',over)}
   if(splitSubmit)splitSubmit.disabled=over;
  };
  [inpAigo,inpAlliance,inpComm].forEach(inp=>inp?.addEventListener('input',syncSplitVisual));
  for(const btn of allianceTable.querySelectorAll('[data-open-comm-detail]')){
   btn.addEventListener('click',()=>{
    const d=btn.dataset;
    const setT=(sel,val)=>{const el=commModal.querySelector(sel);if(el)el.textContent=val||''};
    setT('[data-modal-name]',d.commName);
    setT('[data-modal-domain]',d.commHost||d.commDomain);
    setT('[data-modal-alliance]',d.commAllianceName);
    const inspect=commModal.querySelector('[data-modal-inspect]');
    if(inspect)inspect.href=d.commInspect||'/molego/admin';
    for(const inp of commModal.querySelectorAll('input[name="alliance_id"]'))inp.value=d.commAllianceId||'';
    for(const inp of commModal.querySelectorAll('input[name="domain"]'))inp.value=d.commDomain||'';
    if(inpAigo)inpAigo.value=d.commAigo??'0';
    if(inpAlliance)inpAlliance.value=d.commAlliance??'0';
    if(inpComm)inpComm.value=d.commCommunity??'0';
    activeCommName=(d.commName||'').trim();
    if(removeTarget)removeTarget.textContent=activeCommName;
    resetRemoveConfirm();
    syncSplitVisual();
    commModal.querySelectorAll('.live-form-error').forEach(el=>el.hidden=true);
    commModal.showModal();
   });
  }
 }
}
const allianceAdminTable=document.querySelector('[data-alliance-admin-table]');
if(allianceAdminTable){
 const searchInput=allianceAdminTable.querySelector('[data-alliance-admin-search]');
 const filterSelect=allianceAdminTable.querySelector('[data-alliance-admin-filter]');
 const countEl=allianceAdminTable.querySelector('[data-alliance-admin-count]');
 const emptyRow=allianceAdminTable.querySelector('[data-alliance-admin-empty]');
 const rows=[...allianceAdminTable.querySelectorAll('[data-admin-row]')];
 const groups=[...allianceAdminTable.querySelectorAll('[data-alliance-group]')];
 const apply=()=>{
  const q=(searchInput?.value||'').trim().toLowerCase();
  const al=filterSelect?.value||'all';
  let shown=0;
  for(const row of rows){
   const match=(al==='all'||row.dataset.allianceId===al)&&(!q||(row.dataset.search||'').includes(q));
   row.hidden=!match;
   if(match)shown++;
  }
  for(const g of groups){
   const visible=[...g.querySelectorAll('[data-admin-row]')].filter(r=>!r.hidden).length;
   g.hidden=visible===0;
   const gc=g.querySelector('[data-group-count]');
   if(gc)gc.textContent=`${visible} 位成员`;
  }
  if(emptyRow)emptyRow.hidden=shown>0;
  if(countEl)countEl.textContent=(q||al!=='all')?`匹配 ${shown} / ${rows.length} 位成员`:`共 ${rows.length} 位成员`;
 };
 searchInput?.addEventListener('input',apply);
 filterSelect?.addEventListener('change',apply);
}
for(const wrap of document.querySelectorAll('[data-revoke-wrap]')){
 const arm=wrap.querySelector('[data-arm-revoke]');
 const armed=wrap.querySelector('[data-revoke-armed]');
 const cancel=wrap.querySelector('[data-cancel-revoke]');
 arm?.addEventListener('click',()=>{arm.hidden=true;if(armed)armed.hidden=false});
 cancel?.addEventListener('click',()=>{if(armed)armed.hidden=true;if(arm)arm.hidden=false});
}
const platGrantDrawer=document.querySelector('#platform-grant-admin');
for(const btn of document.querySelectorAll('[data-toggle-plat-grant]')){
 btn.addEventListener('click',()=>{if(!platGrantDrawer)return;platGrantDrawer.hidden=!platGrantDrawer.hidden;if(!platGrantDrawer.hidden)platGrantDrawer.querySelector('input[name="email"]')?.focus()});
}
const platKindSelect=document.querySelector('[data-plat-kind-select]');
const platDomainField=document.querySelector('[data-plat-domain-field]');
if(platKindSelect&&platDomainField){
 const syncKind=()=>{platDomainField.hidden=platKindSelect.value!=='community'};
 platKindSelect.addEventListener('change',syncKind);
 syncKind();
}
const adminOrders=document.querySelector('[data-admin-orders]');
if(adminOrders){
 let activeBucket='all';
 const searchInput=adminOrders.querySelector('[data-admin-order-search]');
 const items=[...adminOrders.querySelectorAll('[data-admin-order-item]')];
 const emptyMsg=adminOrders.querySelector('[data-admin-orders-empty]');
 const apply=()=>{
  const q=(searchInput?.value||'').trim().toLowerCase();
  let shown=0;
  for(const row of items){
   const matchBucket=activeBucket==='all'||row.dataset.bucket===activeBucket;
   const matchSearch=!q||(row.dataset.search||'').includes(q);
   row.hidden=!(matchBucket&&matchSearch);
   if(!row.hidden)shown++;
  }
  if(emptyMsg)emptyMsg.hidden=shown>0;
 };
 for(const btn of adminOrders.querySelectorAll('[data-admin-order-filter]')){
  btn.addEventListener('click',()=>{
   activeBucket=btn.dataset.adminOrderFilter;
   for(const other of adminOrders.querySelectorAll('[data-admin-order-filter]')){
    const on=other===btn;
    other.setAttribute('aria-pressed',String(on));
    other.className=on?'secondary is-active':'quiet';
   }
   apply();
  });
 }
 searchInput?.addEventListener('input',apply);
}
// Document-first collaboration pages share the same section cards and field rhythm.
for(const section of document.querySelectorAll('.live-workspace>section:not(.console-section),.console-body>section'))section.classList.add('console-section');
if(['/molego/publisher','/molego/fulfiller'].includes(location.pathname)){
 const cards=[...document.querySelectorAll('.live-workspace>article.order-card')];
 for(const card of cards){
  const body=[...card.children].slice(3);if(!body.length)continue;
  const details=document.createElement('details');details.className='live-task-details';const summary=document.createElement('summary');summary.textContent=location.pathname.endsWith('publisher')?'管理这张委托':'查看响应与交付';details.append(summary,...body);card.append(details);
  details.open=cards.length===1||location.hash==='#'+card.id||card.querySelector('.order-meta')?.textContent.includes('草稿');
 }
}
for(const list of document.querySelectorAll('.order-list')){list.classList.toggle('is-compact',document.documentElement.dataset.layout==='compact');list.classList.toggle('is-magazine',document.documentElement.dataset.layout==='magazine')}
const board=document.querySelector('[data-live-board]');
if(board){
 const search=board.querySelector('input[type=search]'),mode=board.querySelector('select[name=mode]'),format=board.querySelector('select[name=format]'),visibility=board.querySelector('select[name=visibility]'),stateField=board.querySelector('.live-search input[name=state]');let controller,timer;
 const filter=async()=>{
  clearTimeout(timer);controller?.abort();controller=new AbortController();const signal=controller.signal;
  const url=new URL('/molego/board',location.origin);url.searchParams.set('state',stateField.value);url.searchParams.set('mode',mode.value);if(format)url.searchParams.set('format',format.value);if(visibility)url.searchParams.set('visibility',visibility.value);if(search.value)url.searchParams.set('q',search.value);
  const list=board.querySelector('.order-list');list.setAttribute('aria-busy','true');
  try{
   const response=await fetch(url,{signal,headers:{Accept:'text/html'}});if(!response.ok)throw Error('筛选暂未完成，请重试。');
   const doc=new DOMParser().parseFromString(await response.text(),'text/html');const next=doc.querySelector('[data-live-board] .order-list');if(!next)throw Error('请刷新委托广场后重试。');
   if(signal.aborted)return;list.replaceChildren(...next.childNodes);history.replaceState(null,'',url);board.querySelector('.live-board-error')?.remove();
   for(const button of board.querySelectorAll('button[name=state]'))button.setAttribute('aria-pressed',String(button.value===stateField.value));
   const mHidden=board.querySelector('form[role=group] input[name=mode]');if(mHidden)mHidden.value=mode.value;
   const fHidden=board.querySelector('form[role=group] input[name=format]');if(fHidden&&format)fHidden.value=format.value;
   const vHidden=board.querySelector('form[role=group] input[name=visibility]');if(vHidden&&visibility)vHidden.value=visibility.value;
   const qHidden=board.querySelector('form[role=group] input[name=q]');if(qHidden)qHidden.value=search.value;
  }catch(error){if(signal.aborted)return;let notice=board.querySelector('.live-board-error');if(!notice){notice=document.createElement('p');notice.className='live-board-error live-form-error';notice.setAttribute('role','alert');list.before(notice)}notice.textContent=error.message}
  finally{if(!signal.aborted)list.removeAttribute('aria-busy')}
 };
 for(const button of board.querySelectorAll('button[name=state]'))button.addEventListener('click',event=>{event.preventDefault();stateField.value=button.value;filter()});
 board.querySelector('.live-search').addEventListener('submit',event=>{event.preventDefault();filter()});mode.addEventListener('change',filter);format?.addEventListener('change',filter);visibility?.addEventListener('change',filter);search.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(filter,250)});
}
const showcaseBoard=document.querySelector('[data-showcase-board]');
if(showcaseBoard){
 const search=showcaseBoard.querySelector('[data-showcase-search]'),format=showcaseBoard.querySelector('[data-showcase-format]'),modeField=showcaseBoard.querySelector('.live-search input[name=mode]'),grid=showcaseBoard.querySelector('[data-showcase-grid]'),empty=showcaseBoard.querySelector('[data-showcase-empty]');
 let controller,timer;
 const filter=async()=>{
  if(!grid)return;
  clearTimeout(timer);controller?.abort();controller=new AbortController();const signal=controller.signal;
  const url=new URL(location.pathname,location.origin);url.searchParams.set('mode',modeField?.value||'all');if(format)url.searchParams.set('format',format.value);if(search?.value)url.searchParams.set('q',search.value);
  grid.setAttribute('aria-busy','true');
  try{
   const response=await fetch(url,{signal,headers:{Accept:'text/html'}});if(!response.ok)throw Error('筛选暂未完成');
   const doc=new DOMParser().parseFromString(await response.text(),'text/html');
   const nextGrid=doc.querySelector('[data-showcase-grid]');
   if(signal.aborted||!nextGrid)return;
   const hasItems=nextGrid.children.length>0;
   grid.replaceChildren(...nextGrid.childNodes);
   grid.hidden=!hasItems;
   if(empty)empty.hidden=hasItems;
   history.replaceState(null,'',url);
   for(const button of showcaseBoard.querySelectorAll('[data-showcase-mode]'))button.setAttribute('aria-pressed',String(button.value===(modeField?.value||'all')));
   const fHidden=showcaseBoard.querySelector('form[role=group] input[name=format]');if(fHidden&&format)fHidden.value=format.value;
   const qHidden=showcaseBoard.querySelector('form[role=group] input[name=q]');if(qHidden&&search)qHidden.value=search.value;
   showcaseBoard.querySelector('.live-board-error')?.remove();
  }catch(error){if(signal.aborted)return;let notice=showcaseBoard.querySelector('.live-board-error');if(!notice){notice=document.createElement('p');notice.className='live-board-error live-form-error';notice.setAttribute('role','alert');grid.before(notice)}notice.textContent=error.message||'筛选暂未完成，请重试。'}
  finally{if(!signal.aborted)grid.removeAttribute('aria-busy')}
 };
 for(const button of showcaseBoard.querySelectorAll('[data-showcase-mode]'))button.addEventListener('click',event=>{event.preventDefault();if(modeField)modeField.value=button.value;filter()});
 showcaseBoard.querySelector('.live-search')?.addEventListener('submit',event=>{event.preventDefault();filter()});format?.addEventListener('change',filter);search?.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(filter,250)});
}
const membersBoard=document.querySelector('[data-live-members]');
if(membersBoard){
 const search=membersBoard.querySelector('input[type=search]'),roleField=membersBoard.querySelector('.live-search input[name=role]'),grid=membersBoard.querySelector('.live-member-grid');
 let controller,timer;
 const filter=async()=>{
  if(!grid)return;
  clearTimeout(timer);controller?.abort();controller=new AbortController();const signal=controller.signal;
  const url=new URL('/molego/members',location.origin);url.searchParams.set('role',roleField?.value||'all');if(search?.value)url.searchParams.set('q',search.value);
  grid.setAttribute('aria-busy','true');
  try{
   const response=await fetch(url,{signal,headers:{Accept:'text/html'}});if(!response.ok)throw Error('筛选暂未完成');
   const doc=new DOMParser().parseFromString(await response.text(),'text/html');
   const nextGrid=doc.querySelector('[data-live-members] .live-member-grid');
   if(signal.aborted||!nextGrid)return;
   grid.replaceChildren(...nextGrid.childNodes);
   history.replaceState(null,'',url);
   for(const button of membersBoard.querySelectorAll('button[name=role]'))button.setAttribute('aria-pressed',String(button.value===(roleField?.value||'all')));
   const qHidden=membersBoard.querySelector('form[role=group] input[name=q]');if(qHidden&&search)qHidden.value=search.value;
   membersBoard.querySelector('.live-board-error')?.remove();
  }catch(error){if(signal.aborted)return;let notice=membersBoard.querySelector('.live-board-error');if(!notice){notice=document.createElement('p');notice.className='live-board-error live-form-error';notice.setAttribute('role','alert');grid.before(notice)}notice.textContent=error.message||'筛选暂未完成，请重试。'}
  finally{if(!signal.aborted)grid.removeAttribute('aria-busy')}
 };
 for(const button of membersBoard.querySelectorAll('button[name=role]'))button.addEventListener('click',event=>{event.preventDefault();if(roleField)roleField.value=button.value;filter()});
 membersBoard.querySelector('.live-search')?.addEventListener('submit',event=>{event.preventDefault();filter()});
 search?.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(filter,250)});
}
const workLightbox=document.querySelector('#work-lightbox');
if(workLightbox){
 const setText=(sel,val)=>{const el=workLightbox.querySelector(sel);if(el)el.textContent=val||''};
 const closeWork=()=>{if(workLightbox.open)workLightbox.close()};
 for(const trigger of document.querySelectorAll('[data-open-work]')){
  trigger.addEventListener('click',()=>{
   setText('#work-modal-title',trigger.dataset.workTitle);
   setText('#work-modal-meta',trigger.dataset.workMeta);
   setText('#work-modal-source',trigger.dataset.workSource);
   setText('#work-modal-summary',trigger.dataset.workSummary);
   const img=workLightbox.querySelector('#work-modal-img');
   if(img){img.src=trigger.dataset.workCover||'';img.alt=trigger.dataset.workTitle||''}
   const tagsEl=workLightbox.querySelector('#work-modal-tags');
   if(tagsEl){
    const list=(trigger.dataset.workTags||'').split(',').map(x=>x.trim()).filter(Boolean);
    tagsEl.replaceChildren(...list.map(t=>{const span=document.createElement('span');span.className='cap-tag';span.textContent='#'+t;return span}));
   }
   const creatorEl=workLightbox.querySelector('#work-modal-creator');
   if(creatorEl){
    if(trigger.dataset.workCreatorHref&&trigger.dataset.workCreatorName){creatorEl.href=trigger.dataset.workCreatorHref;creatorEl.textContent='创作者：'+trigger.dataset.workCreatorName;creatorEl.hidden=false}
    else creatorEl.hidden=true;
   }
   workLightbox.showModal();
  });
 }
 for(const btn of workLightbox.querySelectorAll('[data-close-work]'))btn.addEventListener('click',closeWork);
 workLightbox.addEventListener('click',event=>{if(event.target===workLightbox)closeWork()});
}
for(const copyBtn of document.querySelectorAll('[data-copy-handle]')){
 copyBtn.addEventListener('click',async()=>{
  const text=copyBtn.dataset.copyHandle;if(!text)return;
  try{await navigator.clipboard.writeText(text);const span=copyBtn.querySelector('span');const prev=span?.textContent;if(span){span.textContent='已复制';setTimeout(()=>{span.textContent=prev},1600)}}catch{}
 });
}
const authPanel=document.querySelector('[data-auth-panel]');
if(authPanel){
 const panes=[...authPanel.querySelectorAll('[data-auth-pane]')];
 const tabsBar=authPanel.querySelector('[data-auth-tabs]');
 const navTabs=[...authPanel.querySelectorAll('[data-auth-nav]')];
 const resetBar=authPanel.querySelector('[data-auth-reset-bar]');
 const activate=target=>{
  for(const p of panes)p.hidden=p.dataset.authPane!==target;
  if(tabsBar)tabsBar.hidden=target==='reset';
  if(resetBar)resetBar.hidden=target!=='reset';
  for(const b of navTabs){
   const on=b.dataset.authNav===target;
   b.classList.toggle('is-active',on);
   b.setAttribute('aria-selected',on?'true':'false');
  }
  try{const u=new URL(location.href);if(target==='login')u.searchParams.delete('tab');else u.searchParams.set('tab',target);history.replaceState(null,'',u)}catch{}
 };
 for(const t of authPanel.querySelectorAll('[data-auth-tab]'))t.addEventListener('click',()=>activate(t.dataset.authTab));
 const loginModeBtns=[...authPanel.querySelectorAll('[data-login-mode]')];
 const loginModePanes=[...authPanel.querySelectorAll('[data-login-mode-pane]')];
 if(loginModeBtns.length&&loginModePanes.length){
  const setLoginMode=mode=>{
   const curForm=loginModePanes.find(p=>!p.hidden);
   const typedEmail=curForm?.elements?.email?.value?.trim()||'';
   for(const b of loginModeBtns){const on=b.dataset.loginMode===mode;b.classList.toggle('is-active',on);b.setAttribute('aria-pressed',on?'true':'false')}
   for(const p of loginModePanes){
    const on=p.dataset.loginModePane===mode;
    p.hidden=!on;
    if(on&&typedEmail&&p.elements?.email&&!p.elements.email.value)p.elements.email.value=typedEmail;
   }
  };
  for(const b of loginModeBtns)b.addEventListener('click',()=>setLoginMode(b.dataset.loginMode));
 }
 for(const codeForm of authPanel.querySelectorAll('[data-auth-code-form]')){
  const kind=codeForm.dataset.authCodeForm||'register';
  const isReset=kind==='reset';
  const isLogin=kind==='login';
  const ensureMsg=()=>{
   const hint=codeForm.querySelector('.auth-hint');
   if(hint)hint.hidden=true;
   let msg=codeForm.querySelector('.auth-feedback');
   if(!msg){msg=document.createElement('p');msg.className='auth-feedback soft-banner';msg.setAttribute('role','status');codeForm.prepend(msg)}
   return msg;
  };
  const directMode=codeForm.dataset.accountMode==='direct';
  const sendBtn=codeForm.querySelector('[data-send-verify-code]');
  let cooldownTimer=null;
  const startCooldown=secs=>{
   if(!sendBtn)return;
   let left=secs;
   sendBtn.disabled=true;
   sendBtn.textContent=left+'s 后重发';
   clearInterval(cooldownTimer);
   cooldownTimer=setInterval(()=>{
    left-=1;
    if(left<=0){clearInterval(cooldownTimer);sendBtn.disabled=false;sendBtn.textContent='发送验证码'}
    else sendBtn.textContent=left+'s 后重发';
   },1000);
  };
  if(sendBtn){
   sendBtn.addEventListener('click',async()=>{
    const emailInput=codeForm.elements.email;
    if(!emailInput||!emailInput.reportValidity())return;
    const msg=ensureMsg();
    sendBtn.disabled=true;sendBtn.textContent='发送中…';
    try{
     const email=emailInput.value.trim().toLowerCase();
     const key=(crypto.randomUUID?crypto.randomUUID():String(Date.now()));
     const payload={key,email,mode:'code'};
     if(directMode){
      const st=await (await fetch('/molego/account/api/state',{cache:'no-store'})).json();
      payload.csrf=st.csrf;
     }
     const res=await fetch(codeForm.dataset.codeEndpoint||(isLogin?'/molego/login/code':isReset?'/molego/reset/code':'/molego/register/code'),{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(payload)});
     const out=await res.json().catch(()=>({}));
     if(!res.ok)throw Error(out.message||'发送验证码失败，请稍后重试。');
     msg.textContent=out.message||'验证码已发送，请查收邮箱并在 10 分钟内输入。';
     msg.classList.remove('live-form-error');
     startCooldown(60);
     codeForm.elements.code?.focus();
    }catch(err){
     msg.textContent=err.message||'发送验证码失败，请重试。';
     msg.classList.add('live-form-error');
     sendBtn.disabled=false;sendBtn.textContent='发送验证码';
    }
   });
  }
  codeForm.addEventListener('submit',async event=>{
   if(event.defaultPrevented||!codeForm.reportValidity())return;
   event.preventDefault();
   const msg=ensureMsg();
   const email=codeForm.elements.email?.value?.trim().toLowerCase()||'';
   const code=codeForm.elements.code?.value?.trim()||'';
   const name=codeForm.elements.name?.value?.trim()||'';
   const password=codeForm.elements.password?.value||'';
   const confirmation=codeForm.elements.confirmation?.value||'';
   if(!isLogin&&password!==confirmation){msg.textContent='两次输入的密码不一致，请重新确认。';msg.classList.add('live-form-error');codeForm.elements.confirmation?.focus();return}
   const btn=codeForm.querySelector('button[type=submit]');const prev=btn?.textContent;if(btn){btn.disabled=true;btn.textContent=isLogin?'登录中…':isReset?'重设中…':'注册中…'}
   try{
    const key=(crypto.randomUUID?crypto.randomUUID():String(Date.now()));
    const payload=isLogin
     ? {key,email,code,role:codeForm.elements.role?.value||'publisher',next:codeForm.elements.next?.value||'me'}
     : isReset
       ? {key,email,code,password,confirmation}
       : {key,email,code,name,password,confirmation};
    if(directMode){
     const st=await (await fetch('/molego/account/api/state',{cache:'no-store'})).json();
     payload.csrf=st.csrf;
    }
    const res=await fetch(codeForm.dataset.completeEndpoint||(isLogin?'/molego/login/verify':isReset?'/molego/reset/complete':'/molego/register/complete'),{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(payload)});
    const out=await res.json().catch(()=>({}));
    if(!res.ok)throw Error(out.message||(isLogin?'登录未完成，请核对验证码后重试。':isReset?'密码重设未完成，请核对验证码后重试。':'注册未完成，请核对验证码后重试。'));
    if(isLogin){
     msg.textContent='登录成功，正在跳转…';msg.classList.remove('live-form-error');
     location.assign(out.destination||'/molego/me');
     return;
    }
    msg.textContent=isReset?'密码已重设，正在自动登录…':'注册成功，正在自动登录…';msg.classList.remove('live-form-error');
    const loginForm=authPanel.querySelector('[data-auth-pane="login"] form[data-login-password-form]')||authPanel.querySelector('[data-auth-pane="login"] form');
    if(loginForm&&loginForm.elements.email&&loginForm.elements.password){
     loginForm.elements.email.value=email;
     loginForm.elements.password.value=password;
     loginForm.submit();
     return;
    }
    activate('login');
   }catch(err){
    msg.textContent=err.message||(isLogin?'登录失败，请重试。':isReset?'密码重设失败，请重试。':'注册失败，请重试。');msg.classList.add('live-form-error');
    if(btn){btn.disabled=false;btn.textContent=prev}
   }
  });
 }
 for(const form of authPanel.querySelectorAll('[data-auth-account-form]')){
  form.addEventListener('submit',async event=>{
   if(event.defaultPrevented||!form.reportValidity())return;
   event.preventDefault();
   const kind=form.dataset.authAccountForm;
   const accOrigin=form.dataset.accountOrigin||location.origin;
   if(accOrigin&&accOrigin!==location.origin){
    const u=new URL(accOrigin+'/molego/account/');
    u.searchParams.set('tab',kind);
    u.searchParams.set('return_to',location.origin+'/molego/login');
    const typedEmail=form.elements.email?.value?.trim()||'';
    if(typedEmail)u.searchParams.set('email',typedEmail);
    location.assign(u.href);
    return;
   }
   let msg=form.querySelector('.auth-feedback');if(!msg){msg=document.createElement('p');msg.className='auth-feedback soft-banner';msg.setAttribute('role','status');form.prepend(msg)}
   const btn=form.querySelector('button[type=submit]');const prev=btn?.textContent;if(btn){btn.disabled=true;btn.textContent='处理中…'}
   try{
    const stRes=await fetch('/molego/account/api/state',{cache:'no-store'});
    const st=await stRes.json();
    const email=form.elements.email?.value?.trim()||'';
    const key=(crypto.randomUUID?crypto.randomUUID():String(Date.now()));
    const res=await fetch('/molego/account/'+kind,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({csrf:st.csrf,key,email})});
    const out=await res.json().catch(()=>({}));
    if(!res.ok)throw Error(out.message||'操作未完成，请稍后重试。');
    msg.textContent=out.message||'请求已提交，请查收邮箱验证链接。';msg.classList.remove('live-form-error');
   }catch(err){msg.textContent=err.message||'提交失败，请重试。';msg.classList.add('live-form-error')}
   finally{if(btn){btn.disabled=false;btn.textContent=prev}}
  });
 }
}
