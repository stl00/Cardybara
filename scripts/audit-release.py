#!/usr/bin/env python3
"""Fail closed on private filenames, obvious credentials and personal workspace paths."""
from pathlib import Path
import subprocess,re,json,zipfile,hashlib,sys,posixpath,os
from html.parser import HTMLParser
from urllib.parse import urlsplit
import private_scan
r=Path(__file__).resolve().parents[1]
patterns=[rb'gh[pousr]_[A-Za-z0-9]{25,}',rb'github_pat_[A-Za-z0-9_]{30,}',rb'sk-[A-Za-z0-9_-]{24,}',rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----']
def inspect(name,b):
 if any(re.search(p,b) for p in patterns):raise SystemExit('Credential-like value: '+name)
 if re.search(rb'/' + rb'Users/[A-Za-z0-9_.-]+/',b):raise SystemExit('Personal workspace/extension identifier: '+name)
# Tracked example env files: the root one, and gateway/.env.example (Plaid CLI template; key names only, values empty).
ENV_EXAMPLES={'.env.example','gateway/.env.example'}
paths=subprocess.check_output(['git','ls-files','-z'],cwd=r).decode().split('\0');paths=[p for p in paths if p]
if not paths:raise SystemExit('Source must be staged or committed before audit')
for n in paths:
 if n=='public/data.json' or n.startswith(('dist/','release/','.openai/')) or n.endswith(('.zip','.bundle','.png.log')) or (Path(n).name.startswith('.env') and n not in ENV_EXAMPLES):raise SystemExit('Private/generated path tracked: '+n)
 if n in ENV_EXAMPLES and n!='.env.example' and re.search(rb'^(?!PROVIDER_KEY=synthetic-)[A-Z_]*(KEY|SECRET|CLIENT_ID)=\S',(r/n).read_bytes(),re.M):raise SystemExit('Example env file holds a value: '+n)
 inspect(n,(r/n).read_bytes())
# Shared extension code never imports the dev build, or its features could reach the release package.
for n in paths:
 if n.startswith('extension-next/') and n.endswith('.js') and re.search(rb'extension-dev|background-dev|read-core|schedule-core',(r/n).read_bytes()):raise SystemExit('Release code imports the dev build: '+n)
# Audit historical filenames too; a clean tip cannot erase leaked history.
exists=subprocess.run(['git','rev-parse','--verify','HEAD'],cwd=r,capture_output=True).returncode==0
history=subprocess.check_output(['git','log','--all','--format=','--name-only'],cwd=r).decode().splitlines() if exists else []
if any(n in ['public/data.json','.env.local','dist/data.json'] for n in history):raise SystemExit('Private wallet history present')
# Wallet notes and run logs must not reach shipped text. Tests use synthetic values and are exempt from this shape check.
note=re.compile(r'(?:尾号|尾號|ending)\s*\d{4,5}\b|(?:欠款|最低还款|最低還款|可用额度|可用額度)[^"\n]{0,12}(?:HKD|HK\$|CAD|USD|US\$|\$)\s?\d')
for n in paths:
 if n.startswith(('tests/','evals/')) or n=='scripts/audit-release.py' or not n.endswith(('.json','.md','.js','.jsx','.mjs','.html','.py')):continue
 if note.search((r/n).read_bytes().decode('utf8','ignore')):raise SystemExit('Personal card note: '+n)
# Optional owner-only values, one per line, in a file outside the repository. Never echo a value.
needles=os.environ.get('CARDYBARA_PRIVATE_NEEDLES')
private=private_scan.matcher(private_scan.load_values(needles)) if needles else None
if private:
 for n in paths:
  if private_scan.scannable(n) and private_scan.hit(private,(r/n).read_bytes()):raise SystemExit('Owner private value in: '+private.label(n))
if '--package' in sys.argv:
 cfg=json.loads((r/'release.json').read_text())
 # The product version of this checkout (scripts/version.mjs, #1137) names the package and is its manifest version.
 version=subprocess.run(['node',str(r/'scripts/version.mjs')],cwd=r,check=True,stdout=subprocess.PIPE,text=True).stdout.strip();p=r/'release'/('cardybara-'+version+'.zip')
 p=next((Path(a.split('=',1)[1]) for a in sys.argv if a.startswith('--package-file=')),p)
 if private:private_scan.scan_zip(private,p)
 with zipfile.ZipFile(p) as z:
  names=z.namelist()
  # The localhost collector (scripts/dev-collector) is development-only and must never ship.
  for n in names:
   if 'dev-collector' in n or any(marker in z.read(n) for marker in [b'__cardybara/collector',b'__cardybaraDev',b'cardybara-dev-collector']):raise SystemExit('Dev-only collector code in package: '+n)
   # The dev Read now, its diagnostics and self-reload exist only in the local dev build.
   if any(x in n for x in ['background-dev','dev-popup','read-core','schedule-core','dev-build-info','build-stamp','dev-structure-report']) or any(marker in z.read(n) for marker in [b'cardybara-dev-schedule',b'/api/dev/diagnostics',b'build-stamp.json',b'dev-popup.html',b'dev-read-now']):raise SystemExit('Dev-only read-now build in package: '+n)
  assert 'manifest.json' in names and 'index.html' in names
  m=json.loads(z.read('manifest.json'));
  if m['background']['service_worker']!='background.js' or m['action'].get('default_popup')=='dev-popup.html' or 'idle' in m['permissions']:raise SystemExit('Dev-only read-now build in package: manifest.json')
  # The bridge (#1114): only the PWA's origin may connect, and the key is release.json's or none.
  assert m.get('externally_connectable')=={'matches':['https://cardybara.dev/*']},'externally_connectable must list only the PWA origin'
  assert m.get('key')==cfg.get('connectorKey'),'manifest key differs from release.json connectorKey'
  assert m.get('key') is None or m.get('key')!=cfg.get('devConnectorKey'),'the package carries the dev connector key'
  assert m['manifest_version']==3 and m['version']==version and 'version_name' not in m,'manifest version must be the product version '+version
  # The wallet's About view shows the same version (src/version.js), so the two can never disagree.
  shown=re.compile(rb'["\'`]'+re.escape(version.encode())+rb'["\'`]')
  assert any(shown.search(z.read(n)) for n in names if n.startswith('assets/') and n.endswith('.js')),'wallet bundle does not show version '+version
  assert not m.get('content_scripts');assert 'notifications' not in m['permissions'] and 'notifications' in m['optional_permissions'],'Notifications must stay optional';assert not any(x.startswith('http:') for x in m['host_permissions'])
  # The packaged worker's bank scope is release.json's, the same text the wallet bundle was built with.
  scope=cfg.get('banks') if isinstance(cfg.get('banks'),list) else None
  marker='cardybara-scope:'+(','.join(scope) if scope else 'all')
  assert z.read('build-scope.js').decode()=='export const BUILD_BANKS='+json.dumps(scope,separators=(',',':'),ensure_ascii=False)+';\nexport const BUILD_SCOPE='+json.dumps(marker,ensure_ascii=False)+';\n','Packaged bank scope differs from release.json'
  # The wallet bundle carries exactly one scope marker, and it is the package's (a dist/ built for every bank fails here).
  bundle=b''.join(z.read(n) for n in names if n.startswith('assets/') and n.endswith('.js'))
  assert set(re.findall(rb'cardybara-scope:[A-Za-z ,]+',bundle))=={marker.encode()},'Wallet bundle was built with another bank scope than the package'
  d=json.loads(z.read('data.json'));assert d['cards']==[] and d['rewards']==[];assert d==json.loads((r/'public/data.example.json').read_text()),'Local and packaged empty-wallet seeds differ'
  for n in names:
   assert not n.startswith('/') and '..' not in Path(n).parts and not n.endswith(('.zip','.map','.env'))
   inspect(n,z.read(n))
  for n,h in json.loads(z.read('CHECKSUMS.json')).items():assert hashlib.sha256(z.read(n)).hexdigest()==h
  html=z.read('index.html').decode();assert not re.search(r'<script[^>]+src=[\"\']https?://',html)
  class References(HTMLParser):
   def handle_starttag(self,tag,attrs):
    for k,v in attrs:
     if k not in ['src','href'] or not v:continue
     u=urlsplit(v)
     if u.scheme or u.netloc or not u.path:continue
     target=posixpath.normpath(u.path.lstrip('/') if u.path.startswith('/') else posixpath.join(posixpath.dirname(self.name),u.path))
     assert target in names,'Missing packaged reference: '+self.name+' -> '+target
  for n in names:
   if n.endswith('.html'):
    parser=References();parser.name=n;parser.feed(z.read(n).decode())
   if n.startswith('assets/') and n.endswith('.js'):
    assert b'cardybara-extension-standalone.zip' not in z.read(n),'Obsolete installer link in wallet'
  for n in [m['background']['service_worker'],m['action']['default_popup'],*m['icons'].values()]:assert n in names,'Missing manifest entry: '+n
 print('PASS: standalone alpha manifest, empty seed, private-data scan and checksums')
print('PASS: source and historical filename audit')
