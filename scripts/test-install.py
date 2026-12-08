import fcntl
import importlib.util
import hashlib
import io
import os
import pty
import select
import shlex
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('install_address', ROOT / 'scripts/install-address.py')
address = importlib.util.module_from_spec(spec)
spec.loader.exec_module(address)
compose_spec = importlib.util.spec_from_file_location('install_compose', ROOT / 'scripts/install-compose.py')
compose_download = importlib.util.module_from_spec(compose_spec)
compose_spec.loader.exec_module(compose_download)


class InstallerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root / 'scripts').mkdir()
        (self.root / 'migrations/seed').mkdir(parents=True)
        for name in ('install.sh', 'configure.sh', 'docker-access.sh', 'ghcr-mirror.sh', 'offline-images.sh', 'install-address.py', 'install-compose.py', 'install-observability-schema.sh', 'install-schema-extensions.sh'):
            shutil.copyfile(ROOT / 'scripts' / name, self.root / 'scripts' / name)
        shutil.copyfile(ROOT / 'start.sh', self.root / 'start.sh')
        for name in (
            '001_run_obs_generated_columns.sql',
            '033_generic_sop_mr_node.sql',
            '038_generic_sop_host_credentials.sql',
            '041_native_sandbox_inline_assets.sql',
            '043_loop_terminology.sql',
        ):
            (self.root / 'migrations' / name).write_text((ROOT / 'migrations' / name).read_text())
        artifact_migration = '042_run_artifacts_content_mediumtext.sql'
        shutil.copyfile(ROOT / 'migrations' / artifact_migration, self.root / 'migrations' / artifact_migration)
        (self.root / 'migrations/seed/001_test.sql').write_text('INSERT IGNORE INTO agents (id) VALUES (1);\n')
        (self.root / 'mock').mkdir()
        # The Docker group, sudo and Compose plugin cases exercise Linux. The
        # Docker Desktop case supplies its own Darwin response below.
        self.executable('uname', '#!/usr/bin/env bash\nif [[ "$1" == -s ]]; then echo Linux; else exec /usr/bin/uname "$@"; fi\n')
        self.executable('docker', '''#!/usr/bin/env bash
printf '%s %s\\n' "${MOCK_PRIVILEGED:-0}" "$*" >> "$MOCK_LOG"
if [[ "$1" == info ]]; then
  [[ "${MOCK_USER:-0}" == 0 || "${MOCK_PRIVILEGED:-0}" == 1 || "${MOCK_DIRECT:-0}" == 1 ]]
  exit
fi
if [[ "$*" == 'compose --profile platform ps --all --quiet platform' ]]; then
  [[ -z "${MOCK_WORKSPACE_HOST:-}" ]] || echo container-to-upgrade
  exit 0
fi
if [[ "$1" == inspect && "${@: -1}" == container-to-upgrade ]]; then
  echo "$MOCK_WORKSPACE_HOST"
  exit 0
fi
if [[ "$*" == 'compose --profile platform config --format json platform' ]]; then
  printf '{"services":{"mysql":{"image":"mysql:8.4"},"platform":{"image":"%s","environment":{"AGENTFLOW_BROWSER":"%s","AGENTFLOW_BROWSER_IMAGE":"%s"}}}}\\n' "${ORQESTRA_IMAGE:-ghcr.io/tonminhce/orchestrator:latest}" "${MOCK_BROWSER_ENABLED:-}" "${MOCK_BROWSER_OVERRIDE:-}"
  exit 0
fi
if [[ "$*" == 'compose --profile platform config --images' ]]; then
  printf '%s\\n' mysql:8.4 "${ORQESTRA_IMAGE:-ghcr.io/tonminhce/orchestrator:latest}" mysql:8.4
  exit 0
fi
if [[ "$1" == image && "$2" == inspect && "$3" == --format ]]; then
  if [[ "$4" == *io.orqestra.browser-image* ]]; then
    printf '%s\\n' "${MOCK_BROWSER_IMAGE:-}"
  else
    printf '%s\\n' "${MOCK_SANDBOX_CATALOG:-}"
  fi
  exit 0
fi
if [[ "$1" == image && "$2" == inspect && "${MOCK_IMAGE_PRESENT:-0}" != 1 ]]; then exit 1; fi
if [[ "$1" == image && "$2" == pull && "${MOCK_BROWSER_PULL_FAIL:-0}" == 1 ]]; then exit 42; fi
if [[ "$1" == image && "$2" == save ]]; then printf 'image archive\\n'; exit 0; fi
if [[ "$1" == image && "$2" == load ]]; then cat > "$MOCK_LOG.loaded"; exit 0; fi
if [[ "$1" == pull && "${MOCK_PULL_FAIL:-0}" == 1 ]]; then exit 42; fi
if [[ "$1" == tag && "${MOCK_TAG_FAIL:-0}" == 1 ]]; then exit 1; fi
if [[ "$*" == 'compose version' && "${MOCK_COMPOSE_MISSING:-0}" == 1 && ! -f "$MOCK_COMPOSE_INSTALLED" ]]; then exit 1; fi
if [[ "$*" == *'ps --all --status running --status restarting --status paused --services platform' ]]; then
  case "${MOCK_MIGRATION_PLATFORM:-stopped}" in
    running) echo platform ;;
    error) exit 1 ;;
  esac
  exit 0
fi
if [[ "$*" == *'ps --status running'* ]]; then echo platform; fi
if [[ "${MOCK_EXPIRE_AFTER_BUILD:-0}" == 1 && "$*" == *'build platform'* ]]; then touch "$MOCK_SUDO_EXPIRED_FILE"; fi
if [[ "$*" == *'exec -T mysql'* ]]; then
  if [[ "$*" == *'count(*) from users'* ]]; then echo 0; exit 0; fi
  if [[ "$*" == *mysqldump* ]]; then
    printf 'database backup\\n'
    [[ "${MOCK_BACKUP_FAILURE:-0}" != 1 ]]
    exit
  fi
  query=$(cat)
  printf '%s\n' "$query" >> "$MOCK_SQL_LOG"
  if [[ "$query" == *'information_schema.columns'* ]]; then printf '%s\n' "${MOCK_COLUMN_COUNT:-1}"; fi
  if [[ "$query" == 'SELECT COUNT(*) FROM information_schema.tables'* ]]; then
    printf '%s\\n' "${MOCK_LEGACY_SANDBOX_TABLES:-0}"
  fi
  if [[ "$query" == *'DROP TABLE IF EXISTS dockerfiles, environments;'* && "${MOCK_SANDBOX_MIGRATION_FAILURE:-0}" == 1 ]]; then
    exit 1
  fi
fi
''')
        self.executable('id', '#!/usr/bin/env bash\nif [[ "$1" == -u ]]; then echo "${MOCK_USER:-0}"; else /usr/bin/id "$@"; fi\n')
        self.executable('sudo', '''#!/usr/bin/env bash
[[ "${MOCK_SUDO_DENIED:-0}" != 1 ]] || exit 1
[[ -z "${MOCK_SUDO_EXPIRED_FILE:-}" || ! -e "$MOCK_SUDO_EXPIRED_FILE" ]] || exit 1
[[ "$1" == -n ]] && shift
export MOCK_PRIVILEGED=1
exec "$@"
''')
        self.environ = dict(os.environ, PATH=str(self.root / 'mock') + ':' + os.environ['PATH'], MOCK_LOG=str(self.root / 'docker.log'), MOCK_SQL_LOG=str(self.root / 'mysql.log'), AGENTFLOW_HTTP_PORT='18765', ORQESTRA_PUBLIC_URL='https://team.example.test', ORQESTRA_BIND='0.0.0.0')
        for name in ('ORQESTRA_DOCKER_USE_SUDO', 'ORQESTRA_DATA_DIR', 'ORQESTRA_IMAGE', 'COMPOSE_FILE', 'ORQESTRA_BUILD_FROM_SOURCE', 'ORQESTRA_PULL_POLICY', 'ORQESTRA_OFFLINE', 'MIRROR', 'MOCK_USER', 'MOCK_DIRECT', 'MOCK_SUDO_DENIED', 'MOCK_IMAGE_PRESENT', 'MOCK_PULL_FAIL', 'MOCK_TAG_FAIL', 'MOCK_CURL_LOG'):
            self.environ.pop(name, None)
        self.environ.pop('MOCK_COLUMN_COUNT', None)
        self.environ.pop('MOCK_MIGRATION_PLATFORM', None)
        self.environ.pop('AGENTFLOW_PROJECT_CREDENTIAL_KEY', None)
        for name in ('MOCK_SANDBOX_CATALOG', 'MOCK_LEGACY_SANDBOX_TABLES', 'MOCK_BACKUP_FAILURE', 'MOCK_SANDBOX_MIGRATION_FAILURE'):
            self.environ.pop(name, None)

    def executable(self, name, contents):
        target = self.root / 'mock' / name
        target.write_text(contents)
        target.chmod(0o755)

    def shell(self):
        return os.environ.get('ORQESTRA_TEST_BASH', 'bash')

    def install(self, shell=None, **values):
        return subprocess.run([shell or self.shell(), 'scripts/install.sh'], cwd=self.root, env=dict(self.environ, **values), text=True, capture_output=True, stdin=subprocess.DEVNULL, timeout=15)

    def pull(self, **values):
        (self.root / '.env').touch()
        return subprocess.run([self.shell(), 'start.sh', 'pull'], cwd=self.root,
            env=dict(self.environ, **values), text=True, capture_output=True, stdin=subprocess.DEVNULL, timeout=15)

    def use_compose_file(self):
        shutil.copyfile(ROOT / 'compose.yaml', self.root / 'compose.yaml')

    def assert_success(self, result):
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('https://team.example.test', result.stdout)
        self.assertIn('Orqestra is running', result.stdout)
        self.assertNotIn('running at http://127.0.0.1', result.stdout)

    def test_pull_retains_the_existing_workspace_owner_across_recreates(self):
        for hostname in ('previous-platform', 'replacement-container'):
            result = self.pull(MOCK_WORKSPACE_HOST=hostname)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        owners = [line for line in (self.root / '.env').read_text().splitlines()
                  if line.startswith('ORQESTRA_WORKSPACE_HOSTNAME=')]
        self.assertEqual(owners, ['ORQESTRA_WORKSPACE_HOSTNAME=previous-platform'])

    def test_root_install_and_repeat_preserve_secrets(self):
        self.assert_success(self.install(MOCK_SANDBOX_CATALOG='inline'))
        sql = (self.root / 'mysql.log').read_text()
        self.assertIn('INSERT IGNORE', sql)
        self.assertNotIn('DROP TABLE IF EXISTS dockerfiles', sql)
        secrets = (self.root / '.env').read_text()
        self.assert_success(self.install())
        self.assertEqual((self.root / '.env').read_text(), secrets)
        self.assertEqual((self.root / '.env').stat().st_mode & 0o777, 0o600)

    def test_default_install_pulls_published_image_without_china_mirrors(self):
        self.assert_success(self.install())
        log = (self.root / 'docker.log').read_text()
        self.assertIn('pull --policy missing platform mysql', log)
        self.assertNotIn('ghcr.nju.edu.cn', log)
        self.assertNotIn('build platform', log)
        config = (self.root / '.env').read_text()
        self.assertNotIn('COMPOSE_FILE=', config)

    def test_dev_install_builds_from_source(self):
        self.assert_success(self.install(ORQESTRA_BUILD_FROM_SOURCE='1'))
        log = (self.root / 'docker.log').read_text()
        self.assertIn('build platform', log)
        self.assertNotIn('pull --policy missing platform', log)
        config = (self.root / '.env').read_text()
        self.assertIn('COMPOSE_FILE=compose.yaml:compose.dev.yaml', config)

    def test_credential_key_generated_once_and_added_to_existing_env(self):
        import base64
        self.assert_success(self.install())
        env = self.root / '.env'
        match = re.search(r"^AGENTFLOW_CREDENTIAL_KEYS=k\d{6}:(\S+)$", env.read_text(), re.M)
        self.assertIsNotNone(match, env.read_text())
        self.assertEqual(len(base64.b64decode(match.group(1))), 32)
        env.write_text(''.join(l + '\n' for l in env.read_text().splitlines() if not l.startswith('AGENTFLOW_CREDENTIAL_KEYS=')))
        self.assert_success(self.install())
        first = env.read_text()
        self.assertEqual(first.count('AGENTFLOW_CREDENTIAL_KEYS='), 1)
        self.assert_success(self.install())
        self.assertEqual(env.read_text(), first)
        compose = (ROOT / 'compose.yaml').read_text()
        for name in ('AGENTFLOW_CREDENTIAL_KEYS', 'AGENTFLOW_PUBLIC_URL', 'AGENTFLOW_BOT_WORKERS_ENABLED', 'AGENTFLOW_BOT_BODY_RETENTION_DAYS', 'AGENTFLOW_BOT_RECORD_RETENTION_DAYS'):
            self.assertIn(f'      {name}: ${{{name}:-', compose)
        self.assertNotIn('ghcr.nju.edu.cn', compose)
        self.assertNotIn('ghcr.io/tencent/loopforge', compose)

    def test_project_credential_key_is_generated_and_preserved(self):
        import base64
        result = self.install()
        self.assert_success(result)
        env = self.root / '.env'
        prefix = 'AGENTFLOW_PROJECT_CREDENTIAL_KEY='
        first = env.read_text()
        key, = [line[len(prefix):] for line in first.splitlines() if line.startswith(prefix)]
        self.assertEqual(len(base64.b64decode(key, validate=True)), 32)
        self.assertNotIn(key, result.stdout + result.stderr)
        self.assert_success(self.install())
        self.assertEqual(env.read_text(), first)

        old_env = '\n'.join(line for line in first.splitlines() if not line.startswith(prefix))
        env.write_text(old_env + '\n# ' + prefix + 'example\n')
        provided = base64.b64encode(bytes(32)).decode()
        self.assert_success(self.install(AGENTFLOW_PROJECT_CREDENTIAL_KEY=provided))
        self.assertIn(prefix + provided, env.read_text().splitlines())
        self.assert_success(self.install())
        self.assertIn(prefix + provided, env.read_text().splitlines())

    def test_non_root_without_docker_group_uses_sudo_everywhere(self):
        self.assert_success(self.install(MOCK_USER='1000'))
        lines = (self.root / 'docker.log').read_text().splitlines()
        operations = [line for line in lines if 'compose' in line]
        self.assertTrue(operations)
        self.assertTrue(all(line.startswith('1 ') for line in operations), operations)
        self.assertTrue(any('exec -T mysql' in line for line in operations))

    def test_non_root_with_direct_access_never_uses_sudo(self):
        self.assert_success(self.install(MOCK_USER='1000', MOCK_DIRECT='1', MOCK_SUDO_DENIED='1'))
        self.assertNotIn('1 compose', (self.root / 'docker.log').read_text())

    def test_noninteractive_without_sudo_fails_immediately(self):
        result = self.install(MOCK_USER='1000', MOCK_SUDO_DENIED='1')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('sudo -v', result.stderr)
        self.assertFalse((self.root / '.env').exists())

    def test_expired_sudo_after_build_has_actionable_error(self):
        result = self.install(MOCK_USER='1000', ORQESTRA_BUILD_FROM_SOURCE='1', MOCK_EXPIRE_AFTER_BUILD='1', MOCK_SUDO_EXPIRED_FILE=str(self.root / 'sudo-expired'))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('sudo -v', result.stderr)
        self.assertNotIn('up -d --no-build', (self.root / 'docker.log').read_text())

    def test_offline_install_keeps_local_images_and_persists_setting(self):
        self.use_compose_file()
        image = 'ghcr.io/example/orqestra:next'
        browser = 'ghcr.io/example/orqestra-browser:next'
        self.assert_success(self.install(ORQESTRA_OFFLINE='1', ORQESTRA_IMAGE=image, MOCK_IMAGE_PRESENT='1', MOCK_BROWSER_IMAGE=browser))
        log = (self.root / 'docker.log').read_text()
        self.assertIn('compose --profile platform up -d --no-build --wait --wait-timeout 180 --pull never', log)
        self.assertIn(f'image inspect {browser}', log)
        self.assertNotIn('compose --profile platform pull', log)
        self.assertNotIn('image pull ', log)
        self.assertIn('ORQESTRA_OFFLINE=1', (self.root / '.env').read_text().splitlines())

    def test_offline_install_reports_missing_images_before_starting(self):
        self.use_compose_file()
        result = self.install(ORQESTRA_OFFLINE='1', ORQESTRA_IMAGE='ghcr.io/example/orqestra:next')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Offline image ghcr.io/example/orqestra:next is missing', result.stderr)
        self.assertNotIn('up -d', (self.root / 'docker.log').read_text())

    def test_offline_source_request_preserves_release_configuration(self):
        self.use_compose_file()
        result = self.install(ORQESTRA_OFFLINE='1', ORQESTRA_BUILD_FROM_SOURCE='1', MOCK_IMAGE_PRESENT='1')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Offline installation uses preloaded container images', result.stderr)
        self.assertNotIn('COMPOSE_FILE=', (self.root / '.env').read_text())
        self.assertNotIn('build platform', (self.root / 'docker.log').read_text())

    def test_offline_install_reads_quoted_setting_before_installing_prerequisites(self):
        self.use_compose_file()
        (self.root / '.env').write_text('ORQESTRA_OFFLINE="1" # air-gapped host\n')
        result = self.install(MOCK_COMPOSE_MISSING='1', ORQESTRA_YES='0')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Install the Docker Compose plugin before starting the offline install', result.stderr)

    def test_export_and_load_archive_keep_named_images(self):
        self.use_compose_file()
        image = 'ghcr.io/example/orqestra:next'
        browser = 'ghcr.io/example/orqestra-browser:next'
        env = dict(self.environ, ORQESTRA_IMAGE=image, MOCK_IMAGE_PRESENT='1', MOCK_BROWSER_IMAGE=browser)
        command = [self.shell(), 'start.sh']
        save = subprocess.run(command + ['export-images', 'offline.tar'], cwd=self.root, env=env, text=True, capture_output=True, timeout=15)
        self.assertEqual(save.returncode, 0, save.stdout + save.stderr)
        log = (self.root / 'docker.log').read_text()
        self.assertIn(f'image save {image} mysql:8.4 {browser}', log)
        self.assertEqual((self.root / 'offline.tar').read_text(), 'image archive\n')
        load = subprocess.run(command + ['load-images', 'offline.tar'], cwd=self.root, env=env, text=True, capture_output=True, timeout=15)
        self.assertEqual(load.returncode, 0, load.stdout + load.stderr)
        self.assertEqual((self.root / 'docker.log.loaded').read_text(), 'image archive\n')

    def test_mirror_host_replaces_ghcr_and_tags_configured_image(self):
        self.use_compose_file()
        image = 'ghcr.io/example/orqestra:v1.0.0'
        mirror = 'mirror.example.test:5000/example/orqestra:v1.0.0'
        self.assert_success(self.install(ORQESTRA_IMAGE=image, MIRROR='mirror.example.test:5000'))
        log = (self.root / 'docker.log').read_text()
        self.assertLess(log.index(f'pull {mirror}'), log.index(f'tag {mirror} {image}'))
        self.assertLess(log.index(f'tag {mirror} {image}'), log.index('pull --policy missing platform mysql'))
        self.assertNotIn('MIRROR=', (self.root / '.env').read_text())

    def test_mirror_keeps_a_local_image(self):
        self.use_compose_file()
        result = self.install(ORQESTRA_IMAGE='ghcr.io/example/orqestra:v1.0.0', MIRROR='mirror.example.test', MOCK_IMAGE_PRESENT='1')
        self.assert_success(result)
        log = (self.root / 'docker.log').read_text()
        self.assertNotIn('mirror.example.test', log)
        self.assertIn('pull --policy missing platform mysql', log)
        self.assertIn('Using local image', result.stdout)

    def test_invalid_mirror_fails_before_pull(self):
        self.use_compose_file()
        for mirror in ('INVALID', 'https://mirror.example.test', 'mirror.example.test/team'):
            with self.subTest(mirror=mirror):
                (self.root / 'docker.log').unlink(missing_ok=True)
                result = self.install(ORQESTRA_IMAGE='ghcr.io/example/orqestra:v1.0.0', MIRROR=mirror)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('MIRROR must be a registry host', result.stderr)
                self.assertNotIn('pull --policy', (self.root / 'docker.log').read_text())

    def test_mirror_always_refreshes_from_the_configured_host(self):
        self.use_compose_file()
        image = 'ghcr.io/example/orqestra:v1.0.0'
        self.assert_success(self.install(ORQESTRA_IMAGE=image, MIRROR='mirror.example.test', ORQESTRA_PULL_POLICY='always', MOCK_IMAGE_PRESENT='1'))
        log = (self.root / 'docker.log').read_text()
        self.assertIn('pull mirror.example.test/example/orqestra:v1.0.0', log)
        self.assertIn('pull --policy missing platform', log)
        self.assertIn('pull --policy always mysql', log)
        self.assertNotIn('pull --policy always platform', log)

    def test_prebuilt_image_skips_build(self):
        self.assert_success(self.install(ORQESTRA_IMAGE='registry.example.test/orqestra:tested'))
        log = (self.root / 'docker.log').read_text()
        self.assertIn('pull --policy missing platform mysql', log)
        self.assertNotIn('build platform', log)
        self.assertIn('--no-build --wait --wait-timeout 180', log)

    def test_start_switches_source_build_to_release_image(self):
        self.assert_success(self.install(ORQESTRA_BUILD_FROM_SOURCE='1'))
        (self.root / 'docker.log').unlink()
        result = subprocess.run([self.shell(), 'start.sh', 'release'], cwd=self.root, env=self.environ, text=True, capture_output=True, stdin=subprocess.DEVNULL, timeout=15)
        self.assert_success(result)
        self.assertNotIn('COMPOSE_FILE=', (self.root / '.env').read_text())
        log = (self.root / 'docker.log').read_text()
        self.assertIn('pull --policy missing platform mysql', log)
        self.assertNotIn('build platform', log)

        (self.root / 'docker.log').unlink()
        self.assert_success(self.install(ORQESTRA_BUILD_FROM_SOURCE='1'))
        (self.root / 'docker.log').unlink()
        override = subprocess.run([self.shell(), 'start.sh', 'release'], cwd=self.root, env=dict(self.environ, ORQESTRA_IMAGE='registry.example.test/orqestra:v1.0.0'), text=True, capture_output=True, stdin=subprocess.DEVNULL, timeout=15)
        self.assert_success(override)
        self.assertNotIn('COMPOSE_FILE=', (self.root / '.env').read_text())
        log = (self.root / 'docker.log').read_text()
        self.assertIn('pull --policy missing platform mysql', log)
        self.assertNotIn('build platform', log)

    def test_start_refuses_legacy_build_command(self):
        result = subprocess.run([self.shell(), 'start.sh', 'build'], cwd=self.root, env=self.environ, text=True, capture_output=True, stdin=subprocess.DEVNULL, timeout=15)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('./start.sh', result.stderr)

    def test_start_pull_configures_project_credential_key_once(self):
        import base64
        env = self.root / '.env'
        key_name = 'AGENTFLOW_PROJECT_CREDENTIAL_KEY'
        legacy = "COMPOSE_PROJECT_NAME=existing\nAGENTFLOW_SESSION_SECRET=existing-session\nORQESTRA_IMAGE=ghcr.io/example/orqestra:v1\n"
        provided = base64.b64encode(bytes(32)).decode()
        scenarios = (
            ('missing', '', '', None),
            ('empty', f'{key_name}=\n', '', None),
            ('quoted empty', f'{key_name}="" # project key\n', '', None),
            ('provided', '', provided, provided),
            ('configured', f'{key_name}={provided}\n', '', provided),
        )
        for name, setting, override, expected in scenarios:
            with self.subTest(name=name):
                env.write_text(legacy + setting)
                env.chmod(0o600)
                result = self.pull(MIRROR='ghcr.io', AGENTFLOW_PROJECT_CREDENTIAL_KEY=override)
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                configured = env.read_text()
                self.assertTrue(configured.startswith(legacy))
                entries = [line for line in configured.splitlines() if line.startswith(key_name + '=')]
                self.assertEqual(len(entries), 1)
                key = shlex.split(entries[0], comments=True)[0].split('=', 1)[1]
                self.assertEqual(len(base64.b64decode(key, validate=True)), 32)
                if expected is not None:
                    self.assertEqual(key, expected)
                self.assertNotIn(key, result.stdout + result.stderr)
                self.assertNotIn('ORQESTRA_DATA_DIR=', configured)
                self.assertNotIn('AGENTFLOW_CREDENTIAL_KEYS=', configured)
                self.assertEqual(env.stat().st_mode & 0o777, 0o600)

    def test_start_pull_reapplies_schema_extensions_after_containers_are_up(self):
        self.assert_success(self.install())
        (self.root / 'docker.log').unlink()
        result = subprocess.run([self.shell(), 'start.sh', 'pull'], cwd=self.root, env=dict(self.environ, MOCK_COLUMN_COUNT='0'), text=True, capture_output=True, stdin=subprocess.DEVNULL, timeout=15)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        log = (self.root / 'docker.log').read_text()
        sql = (self.root / 'mysql.log').read_text()
        self.assertIn('Installed: run_telemetry.adapter', result.stdout)
        self.assertIn('Installed: run_logs.level', result.stdout)
        self.assertIn('ALTER TABLE run_telemetry', sql)
        self.assertIn('ALTER TABLE run_logs', sql)
        self.assertIn('INSERT IGNORE', sql)
        self.assertLess(log.index('up -d --no-build --wait'), log.index('exec -T mysql'))

    def test_start_pull_migrates_legacy_sandboxes_before_startup(self):
        result = self.pull(ORQESTRA_IMAGE='ghcr.io/example/orqestra:v1', MOCK_SANDBOX_CATALOG='inline', MOCK_LEGACY_SANDBOX_TABLES='2')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        log = (self.root / 'docker.log').read_text()
        steps = (
            'pull --ignore-buildable',
            'image inspect --format',
            'up -d --no-build --no-recreate --wait --wait-timeout 180 --pull never mysql',
            'stop platform',
            'mysqldump',
            'ps --all --status running',
            'up -d --no-build --wait --wait-timeout 180 --pull never',
        )
        offsets = [log.index(step) for step in steps]
        self.assertEqual(offsets, sorted(offsets))
        backup, = (self.root / '.local').glob('orqestra-before-041.*/orqestra.sql')
        self.assertEqual(backup.read_text(), 'database backup\n')
        self.assertEqual(backup.stat().st_mode & 0o777, 0o600)

    def test_start_pull_keeps_platform_stopped_on_backup_or_migration_failure(self):
        for failure, message in (('MOCK_BACKUP_FAILURE', 'Database backup failed'), ('MOCK_SANDBOX_MIGRATION_FAILURE', 'Sandbox migration 041 failed')):
            with self.subTest(failure=failure):
                (self.root / 'docker.log').unlink(missing_ok=True)
                (self.root / 'mysql.log').unlink(missing_ok=True)
                result = self.pull(ORQESTRA_IMAGE='ghcr.io/example/orqestra:v1', MOCK_SANDBOX_CATALOG='inline', MOCK_LEGACY_SANDBOX_TABLES='1', **{failure: '1'})
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(message, result.stderr)
                has_backup = any((self.root / '.local').glob('orqestra-before-041.*'))
                self.assertEqual(has_backup, failure == 'MOCK_SANDBOX_MIGRATION_FAILURE')

    def test_live_install_fixture_copies_every_replayed_migration(self):
        replayed = set()
        for name in ('install-schema-extensions.sh', 'install-observability-schema.sh'):
            replayed.update(re.findall(r'migrations/(\d{3}_[\w-]+\.sql)', (ROOT / 'scripts' / name).read_text()))
        self.assertIn('043_loop_terminology.sql', replayed)
        live = (ROOT / 'scripts/test-install-live.sh').read_text()
        copy = re.search(r'^\s*cp (migrations/\d{3}_.*?)"\$fixture/migrations/"', live, re.M | re.S)
        self.assertIsNotNone(copy)
        copied = set(re.findall(r'migrations/(\d{3}_[\w-]+\.sql)', copy.group(1)))
        self.assertEqual(replayed - copied, set())

    def test_missing_python_and_curl_are_installed_with_supported_package_managers(self):
        state = self.root / 'packages'
        state.mkdir()
        shell_env = self.root / 'package-env.sh'
        shell_env.write_text('''command() {
  if [[ "$1" == -v ]]; then
    case "$2" in
      python3|curl) [[ -e "$MOCK_PACKAGE_STATE/$2" ]] || return 1 ;;
      apt-get|dnf|yum) [[ "$2" == "$MOCK_PACKAGE_MANAGER" ]] || return 1 ;;
    esac
  fi
  builtin command "$@"
}
''')
        for manager in ('apt-get', 'dnf', 'yum'):
            self.executable(manager, '''#!/usr/bin/env bash
printf 'package-manager %s %s\\n' "${0##*/}" "$*" >> "$MOCK_LOG"
if [[ "$*" == *'install'* ]]; then touch "$MOCK_PACKAGE_STATE/python3" "$MOCK_PACKAGE_STATE/curl"; fi
''')
        for manager in ('apt-get', 'dnf', 'yum'):
            with self.subTest(manager=manager):
                for item in state.iterdir():
                    item.unlink()
                self.assert_success(self.install(BASH_ENV=str(shell_env), MOCK_PACKAGE_STATE=str(state), MOCK_PACKAGE_MANAGER=manager, ORQESTRA_YES='1'))
                self.assertTrue((state / 'python3').exists())
                self.assertTrue((state / 'curl').exists())

    def test_unusable_macos_python_is_replaced_before_configuring(self):
        ready = self.root / 'python-ready'
        self.executable('python3', '#!/usr/bin/env bash\n[[ -f "$MOCK_PYTHON_READY" ]] || exit 1\nexec ' + shlex.quote(sys.executable) + ' "$@"\n')
        self.executable('uname', '#!/usr/bin/env bash\nif [[ "$1" == -s ]]; then echo Darwin; else echo x86_64; fi\n')
        self.executable('brew', '#!/usr/bin/env bash\nprintf "brew %s\\n" "$*" >> "$MOCK_LOG"\ntouch "$MOCK_PYTHON_READY"\n')
        shell_env = self.root / 'macos-env.sh'
        shell_env.write_text('''command() {
  if [[ "$1" == -v && "$2" =~ ^(apt-get|dnf|yum)$ ]]; then return 1; fi
  builtin command "$@"
}
''')
        self.assert_success(self.install(BASH_ENV=str(shell_env), MOCK_PYTHON_READY=str(ready), ORQESTRA_YES='1'))
        self.assertIn('brew install python3', (self.root / 'docker.log').read_text())

    def test_configuration_quotes_paths_without_shell_execution(self):
        data = str(self.root / 'spaces $(touch should-not-exist)')
        self.assert_success(self.install(ORQESTRA_DATA_DIR=data))
        self.assertTrue(Path(data, 'home').is_dir())
        self.assertFalse((self.root / 'should-not-exist').exists())

    def test_invalid_public_url_and_subpath_fail_before_build(self):
        for url in ('javascript:alert(1)', 'https://team.example.test:invalid', 'https://team.example.test/orqestra', 'http://127.0.0.1:8090', 'http://localhost:8090', 'http://0.0.0.0:8090'):
            with self.subTest(url=url):
                result = self.install(ORQESTRA_PUBLIC_URL=url)
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn('up -d', (self.root / 'docker.log').read_text())

    def test_install_without_public_url_binds_all_interfaces_without_prompting(self):
        self.environ.pop('ORQESTRA_BIND')
        result = self.install(ORQESTRA_PUBLIC_URL='')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        config = (self.root / '.env').read_text()
        self.assertNotIn('ORQESTRA_BIND=', config)
        self.assertNotIn('ORQESTRA_PUBLIC_URL=', config)


class AddressTests(unittest.TestCase):
    def test_public_url_and_loopback_proxy(self):
        urls, note = address.access_addresses('8090', {'ORQESTRA_BIND': '127.0.0.1', 'ORQESTRA_PUBLIC_URL': 'https://team.example.test/'})
        self.assertEqual(urls, [('Access', 'https://team.example.test')])
        self.assertIn('reverse proxy', note)

    def test_ipv6_and_local_mode(self):
        with patch.object(address, 'container_host', return_value=False):
            self.assertEqual(address.access_addresses('8090', {'ORQESTRA_BIND': '2001:db8::1'})[0], [('LAN', 'http://[2001:db8::1]:8090')])
            urls, note = address.access_addresses('8090', {'ORQESTRA_BIND': '127.0.0.1'})
        self.assertEqual(urls, [('This machine', 'http://127.0.0.1:8090')])
        self.assertIn('Local access only', note)

    def interfaces(self, *hosts):
        return patch.object(address.socket, 'gethostbyname_ex', return_value=('host', [], ['127.0.0.1', *hosts]))

    def test_private_address_is_labelled_lan_without_a_detected_public_ip(self):
        with patch.object(address, 'container_host', return_value=False), patch.object(address.socket, 'socket', side_effect=OSError), self.interfaces('10.0.0.126'):
            urls, note = address.access_addresses('8090', {})
        self.assertEqual(urls, [('LAN', 'http://10.0.0.126:8090'), ('This machine', 'http://localhost:8090')])
        self.assertIn('No public IP detected', note)

    def test_public_ip_detection_uses_aws_gcp_azure_metadata_without_china_clouds(self):
        urls_probed = [u for u, _ in address.PUBLIC_IPV4_METADATA]
        self.assertFalse(any('169.254.0.23' in u or '100.100.100.200' in u for u in urls_probed))
        with patch.object(address, 'metadata_public_ipv4', side_effect=lambda url, headers: '203.0.113.10' if '169.254.169.254/latest' in url else ''):
            self.assertEqual(address.detect_public_ipv4(), '203.0.113.10')


class ComposeDownloadTests(unittest.TestCase):
    def test_pinned_download_verifies_checksum_for_both_architectures(self):
        payload = b'verified compose fixture'
        checksum = hashlib.sha256(payload).hexdigest()
        for architecture, asset in (('amd64', 'x86_64'), ('arm64', 'aarch64')):
            with self.subTest(architecture=architecture), tempfile.TemporaryDirectory() as root:
                calls = []
                def fetch(url, timeout):
                    calls.append((url, timeout))
                    return io.BytesIO(payload)
                target = Path(root) / 'docker-compose'
                with patch.dict(compose_download.SHA256, {asset: checksum}):
                    compose_download.download(target, architecture, fetch)
                self.assertEqual(target.read_bytes(), payload)
                self.assertEqual(calls, [('https://github.com/docker/compose/releases/download/' + compose_download.VERSION + '/docker-compose-linux-' + asset, 120)])


if __name__ == '__main__':
    unittest.main()
