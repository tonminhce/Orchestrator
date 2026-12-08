(() => {
  const root = document.documentElement;
  const cookie = () => {
    try {
      document.cookie = `orqestra_lang=en; Path=/; Max-Age=31536000; SameSite=Lax${window.location?.protocol === 'https:' ? '; Secure' : ''}`;
    } catch { /* Cookies may be blocked in sandboxed frames. */ }
  };
  const lang = 'en';
  try {
    localStorage.setItem('orqestra.lang', lang);
  } catch { /* Storage can be disabled in private windows. */ }
  cookie();
  root.dataset.lang = lang;
  root.lang = 'en';
  window.lfLanguageCookie = () => cookie();
  try {
    sessionStorage.removeItem('orqestra.lang.motion');
    sessionStorage.removeItem('loopforge.lang.motion');
  } catch { /* Ignore storage access errors. */ }
})();
