(() => {
  const panel=document.querySelector('[data-account-operation]');
  if(!panel)return;
  const names={prepared:'准备处理',queued:'等待处理',running:'处理中',retry:'等待重试',done:'已完成',failed:'处理失败，等待重试',superseded:'已被更新的操作替代'};
  let pending=false;
  const timer=setInterval(async()=>{
    if(pending)return;pending=true;
    try{
      const response=await fetch('/molego/account/api/operations/'+panel.dataset.accountOperation,{cache:'no-store'});
      if(!response.ok)return;
      const result=await response.json();panel.querySelector('[data-operation-status]').textContent=names[result.status]||result.status;
      if(['done','failed','superseded'].includes(result.status)){
        clearInterval(timer);panel.querySelector('[data-operation-wait]').hidden=true;
        if(result.status==='failed')location.reload();
      }
    }catch{}
    finally{pending=false}
  },700);
})();
