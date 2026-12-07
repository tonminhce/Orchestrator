#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
python3 - "$@" <<'PY'
import os,secrets,pathlib,shlex,base64,datetime,re,stat,sys,tempfile
p=pathlib.Path('.env')
data_dir=os.path.abspath(os.environ.get('ORQESTRA_DATA_DIR','.data'))
project_key_name='AGENTFLOW_PROJECT_CREDENTIAL_KEY'
project_key_only=sys.argv[1:] == ['--project-credential-key']
offline=os.environ.get('ORQESTRA_OFFLINE')
if offline not in (None, '', '0', '1'):
 sys.exit('ORQESTRA_OFFLINE must be 0 or 1')
def random_credential_key():
 return base64.b64encode(secrets.token_bytes(32)).decode()
def credential_keys():
 # AES-256 key sealing chat Bot secrets; keep it with the database backups.
 return f"k{datetime.date.today():%Y%m}:{random_credential_key()}"
def project_credential_key():
 return os.environ.get(project_key_name) or random_credential_key()

def configure_project_credential(text):
 matches = list(re.finditer(rf'(?m)^[ \t]*(?:export[ \t]+)?{project_key_name}[ \t]*=([^\r\n]*)', text))
 if not matches:
  return text + f'\n{project_key_name}={shlex.quote(project_credential_key())}\n'
 match = matches[-1]
 empty = re.fullmatch(r"""[ \t]*(?:""|'')?(?:[ \t]+(#.*))?[ \t]*""", match[1])
 if empty is None:
  return text
 value = shlex.quote(project_credential_key())
 if empty[1]:
  value += ' ' + empty[1]
 return text[:match.start(1)] + value + text[match.end(1):]

def save_existing_env(text):
 target = p.resolve()
 mode = stat.S_IMODE(target.stat().st_mode)
 fd, temporary = tempfile.mkstemp(prefix=f'{target.name}.', dir=target.parent)
 try:
  with os.fdopen(fd, 'w', newline='') as env:
   env.write(text)
   os.fchmod(env.fileno(), mode)
  os.replace(temporary, target)
 finally:
  pathlib.Path(temporary).unlink(missing_ok=True)

if p.exists():
 with p.open(newline='') as env:
  text = env.read()
 added=[]
 if not project_key_only:
  if 'ORQESTRA_DATA_DIR=' not in text:
   text += f'\nORQESTRA_DATA_DIR={shlex.quote(data_dir)}\n'
   added.append('ORQESTRA_DATA_DIR')
  if 'AGENTFLOW_CREDENTIAL_KEYS=' not in text:
   text += f'\nAGENTFLOW_CREDENTIAL_KEYS={shlex.quote(credential_keys())}\n'
   added.append('AGENTFLOW_CREDENTIAL_KEYS')
 configured = configure_project_credential(text)
 if configured != text:
  added.append(project_key_name)
 if offline in ('0', '1'):
  value='ORQESTRA_OFFLINE='+offline
  updated,n=re.subn(r'(?m)^[ \t]*(?:export[ \t]+)?ORQESTRA_OFFLINE[ \t]*=[^\r\n]*', value, configured)
  if not n:
   updated=configured.rstrip('\n')+'\n'+value+'\n'
  if updated != configured:
   configured=updated
   added.append('ORQESTRA_OFFLINE')
 if added:
  save_existing_env(configured)
 print('Configured '+', '.join(added)+' in existing .env' if added else 'Keeping existing .env')
elif project_key_only:
 sys.exit('Not installed yet. Run ./start.sh first.')
else:
 password=secrets.token_hex(24)
 mysql_port=os.environ.get('ORQESTRA_MYSQL_PORT') or '33315'
 data={
  'ORQESTRA_DB_PASSWORD': password,
  'ORQESTRA_DB_ROOT_PASSWORD': secrets.token_hex(24),
  'AGENTFLOW_MYSQL_DSN': f'orqestra:{password}@tcp(127.0.0.1:{mysql_port})/orqestra',
  'AGENTFLOW_SESSION_SECRET': secrets.token_hex(32),
  'AGENTFLOW_CREDENTIAL_KEYS': credential_keys(),
  'ORQESTRA_DATA_DIR': data_dir,
  project_key_name: project_credential_key(),
 }
 defaults={
  'ORQESTRA_MYSQL_PORT': '33315',
  'COMPOSE_PROJECT_NAME': 'orqestra',
  'AGENTFLOW_HTTP_PORT': '8090',
  'ORQESTRA_BIND': '0.0.0.0',
  'ORQESTRA_PUBLIC_URL': '',
  'ORQESTRA_IMAGE': '',
  'ORQESTRA_MYSQL_IMAGE': '',
  'AGENTFLOW_GITHUB_CLIENT_ID': '',
  'AGENTFLOW_BROWSER': '',
  'AGENTFLOW_BROWSER_IMAGE': '',
 }
 for name, default in defaults.items():
  value=os.environ.get(name)
  if value and value != default:
   data[name]=value
 if offline in ('0', '1'):
  data['ORQESTRA_OFFLINE']=offline
 fd=os.open(str(p),os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
 with os.fdopen(fd,'w') as f: f.write(''.join(f'{k}={shlex.quote(v)}\n' for k,v in data.items()))
 print('Created .env with unique local secrets')
PY
