(() => {
  const root = document.documentElement;
  const cookie = value => {
    try {
      document.cookie = `orqestra_lang=${value}; Path=/; Max-Age=31536000; SameSite=Lax${window.location?.protocol === 'https:' ? '; Secure' : ''}`;
    } catch { /* Cookies may be blocked in sandboxed frames. */ }
  };
  let lang = 'en';
  try {
    const saved = localStorage.getItem('orqestra.lang');
    if (saved === 'zh' || saved === 'en') lang = saved;
    else localStorage.setItem('orqestra.lang', lang);
  } catch { /* Storage can be disabled in private windows. */ }
  cookie(lang);
  root.dataset.lang = lang;
  root.lang = lang === 'en' ? 'en' : 'zh-CN';
  window.lfLanguageCookie = () => cookie(lang);
  try {
    sessionStorage.removeItem('orqestra.lang.motion');
    sessionStorage.removeItem('loopforge.lang.motion');
  } catch { /* Ignore storage access errors. */ }
})();
