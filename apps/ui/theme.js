(function () {
  const KEY = 'ownwe-theme';
  const VALID = ['atelier', 'paper', 'ink', 'celadon', 'tide', 'grid', 'lunar'];

  // Account pages on the same origin share the last non-preview site appearance.
  const root = document.documentElement;
  function useSiteStyle(style) {
    if (!style || !VALID.includes(style.theme) || !['soft','sharp','pill'].includes(style.radius) ||
        !['editorial','modern','mono'].includes(style.font)) return;
    root.dataset.communityTheme = style.theme;
    root.dataset.radius = style.radius;
    root.dataset.font = style.font;
    applyTheme(style.theme, false);
  }
  try {
    if (root.hasAttribute('data-account-page')) {
      useSiteStyle(JSON.parse(localStorage.getItem('molego-site-style') || 'null'));
    } else if (root.dataset.communityTheme && !root.hasAttribute('data-appearance-preview')) {
      const {communityTheme:theme,radius,font} = root.dataset;
      localStorage.setItem('molego-site-style',JSON.stringify({theme,radius,font}));
    }
  } catch {}

  function readTheme() {
    if(document.documentElement.dataset.communityTheme)return document.documentElement.dataset.communityTheme;
    try {
      const saved = localStorage.getItem(KEY);
      if (saved && VALID.includes(saved)) return saved;
    } catch {}
    return VALID.includes(document.documentElement.dataset.theme) ? document.documentElement.dataset.theme : 'atelier';
  }

  function applyTheme(name, persist) {
    const theme = VALID.includes(name) ? name : 'atelier';
    document.documentElement.setAttribute('data-theme', theme);
    if (persist) {
      try {
        localStorage.setItem(KEY, theme);
      } catch {}
    }
    for (const btn of document.querySelectorAll('[data-theme-pick]')) {
      const active = btn.dataset.themePick === theme;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
  }

  applyTheme(readTheme(), false);
  if (root.hasAttribute('data-account-page')) {
    // Accounts may be the first page visited after installation or an appearance change.
    fetch('/molego/v1/communities/self',{credentials:'omit',redirect:'error'})
      .then(res => res.ok ? res.json() : null)
      .then(site => useSiteStyle(site?.appearance))
      .catch(() => {}); // Standalone identity hosts have no site endpoint.
  }

  document.addEventListener('DOMContentLoaded', () => {
    applyTheme(readTheme(), false);
  });

  document.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-theme-pick]');
    if (!btn) return;
    applyTheme(btn.dataset.themePick, true);
  });
})();
