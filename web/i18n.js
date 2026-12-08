(() => {
  const root = document.documentElement;
  const finishLangEnter = () => {
    if (!root.classList?.contains('lang-enter')) return;
    if (typeof root.dataset?.langTimer === 'string') clearTimeout(Number(root.dataset.langTimer));
    let timer = 0;
    const clear = () => {
      clearTimeout(timer);
      root.classList.remove('lang-enter', 'lang-shown');
      root.removeEventListener('transitionend', clear);
    };
    timer = setTimeout(clear, 260);
    if (root.dataset) root.dataset.langTimer = String(timer);
    root.addEventListener('transitionend', clear);
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add('lang-shown')));
  };
  root.lang = 'en';
  root.dataset.lang = 'en';
  window.lfLang = () => 'en';
  window.lfSetLang = () => {
    try {
      localStorage.setItem('orqestra.lang', 'en');
    } catch { /* Ignore storage access errors. */ }
    if (typeof window.lfLanguageCookie === 'function') window.lfLanguageCookie('en');
  };
  window.lfT = (zh, en) => (en !== undefined ? en : zh);
  window.lfTranslate = (text) => String(text ?? '');
  window.lfTranslateExact = (text) => String(text ?? '');
  window.lfTranslateRoot = () => {};
  finishLangEnter();
})();
