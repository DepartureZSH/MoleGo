(() => {
  const banner = document.querySelector('#sync-status');
  if (!banner) return;
  const names = { connected:'已同步', ack_pending:'记录已保存，等待确认同步位置', offline:'离线，显示本地记录', login_required:'需要登录', revoked:'社区权限已失效', not_connected:'尚未连接' };
  let running = false;
  async function update() {
    if (running) return;
    running = true;
    try {
      const response = await fetch('/local/status?' + new URLSearchParams({ community: banner.dataset.community }), { cache:'no-store' });
      if (!response.ok) return;
      const state = await response.json();
      banner.querySelector('[data-sync-state]').textContent = names[state.status] || state.status;
      banner.querySelector('[data-sync-time]').textContent = ' · 最后同步 ' + (state.last_sync ? new Date(state.last_sync).toLocaleString('zh-CN') : '尚未同步');
      banner.querySelector('[data-sync-count]').textContent = state.todos + ' 项待办';
      if (state.signature !== banner.dataset.signature) banner.querySelector('[data-new-updates]').hidden = false;
    } catch { banner.querySelector('[data-sync-state]').textContent = '本地连接暂时不可用'; }
    finally { running = false; }
  }
  setInterval(update, 2500);
  update();
})();
