document.getElementById('loginTheme').onclick = () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('agentflow.theme.v3', next);
};

const $ = id => document.getElementById(id);
const t = (_zh, en) => en ?? _zh;
let mode = 'login', signup = false;

const DISABLED_MESSAGE = () => t("Account disabled; contact a platform administrator", 'This account has been disabled. Contact a platform administrator.');
function authErrorMessage(status, payload, creating) {
  if (payload?.code === 'account_disabled') return DISABLED_MESSAGE();
  if (status === 429) return t("Too many attempts; try again in a minute", 'Too many attempts. Try again in a minute.');
  if (!creating && status === 401) return t("Wrong username or password", 'Invalid username or password');
  return payload?.error || t("Operation failed", 'Request failed');
}

function render() {
  const creating = mode !== 'login';
  $('loginSubtitle').textContent = mode === 'setup' ? t("Create admin account", 'Create the administrator account') : creating ? t("Create your account", 'Create your account') : t("Sign in to your delivery workspace", 'Sign in to your delivery workspace');
  $('setupNotice').hidden = mode !== 'setup';
  $('confirmField').hidden = !creating;
  $('passwordRule').hidden = !creating;
  $('loginForm').elements.confirm.required = creating;
  $('loginForm').elements.password.autocomplete = creating ? 'new-password' : 'current-password';
  $('loginSubmit').textContent = mode === 'setup' ? t("Create & continue", 'Create and continue') : creating ? t("Register and enter", 'Sign up') : t("Sign in", 'Sign in');
  $('loginSwitch').hidden = mode === 'setup' || !signup;
  $('switchText').textContent = creating ? t("Already have an account?", 'Already have an account?') : t("No account yet?", 'No account yet?');
  $('switchMode').textContent = creating ? t("Sign in", 'Sign in') : t("Sign up", 'Sign up');
  $('loginContact').hidden = mode === 'setup' || signup;
  $('loginError').textContent = '';
}

// Keep the sign-up state in the URL so a reload (switching language reloads the
// page) or a shared link opens the same form.
function setMode(next) {
  mode = next;
  const hash = mode === 'register' ? '#register' : '';
  if (location.hash !== hash) history.replaceState(history.state, '', location.pathname + location.search + hash);
  render();
}
$('switchMode').onclick = () => setMode(mode === 'login' ? 'register' : 'login');

// Switching the language reloads the page; carry the form mode and the user
// name across that one reload. Passwords are never written to storage.
const DRAFT_KEY = 'orqestra.login.draft';
window.addEventListener('orqestra:lang-leave', () => {
  try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify({mode, login: $('loginForm').elements.login.value})); } catch { /* Storage blocked: the form starts empty. */ }
});
let draft = null;
try { draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null'); sessionStorage.removeItem(DRAFT_KEY); } catch { draft = null; }
if (draft && typeof draft.login === 'string') $('loginForm').elements.login.value = draft.login.slice(0, 64);

fetch('/api/auth/setup')
  .then(response => response.ok ? response.json() : null)
  .catch(() => null)
  .then(state => {
    if (!state) {
      $('loginContact').hidden = false;
      showDisabledNotice();
      return;
    }
    signup = !!state.signupEnabled;
    if (state.needsSetup) mode = 'setup';
    else if ((location.hash === '#register' || draft?.mode === 'register') && signup) mode = 'register';
    setMode(mode);
    showDisabledNotice();
    if (draft?.login && mode !== 'setup') $('loginForm').elements.password.focus();
  });

// The workbench sends a disabled account here with ?reason=disabled once its
// session is refused; say why instead of showing an empty form.
function showDisabledNotice() {
  if (mode === 'login' && new URLSearchParams(location.search).get('reason') === 'disabled') $('loginError').textContent = DISABLED_MESSAGE();
}

$('loginForm').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget, button = $('loginSubmit'), error = $('loginError');
  const creating = mode !== 'login';
  if (creating && form.elements.password.value !== form.elements.confirm.value) {
    error.textContent = t("Passwords don't match", 'Passwords do not match');
    return;
  }
  button.disabled = true;
  error.textContent = '';
  try {
    const response = await fetch(creating ? '/api/auth/register' : '/api/auth/password', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({login: form.elements.login.value.trim(), password: form.elements.password.value}),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(authErrorMessage(response.status, payload, creating));
    location.replace('/');
  } catch (err) { error.textContent = err.message; button.disabled = false; }
};
