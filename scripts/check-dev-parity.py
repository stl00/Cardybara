#!/usr/bin/env python3
"""The dev extension must run the same code the release package ships: every packaged file byte for byte,
except the short list below. Its only additions are the local Read now, diagnostics and self-reload."""
from pathlib import Path
import json,subprocess,sys,tempfile,zipfile,os
r=Path(__file__).resolve().parents[1]
# Package-only documents and generated files, and the manifest, which is compared by its own rule below.
PACKAGE_ONLY={'README.md','RELEASE-NOTES.txt','CHECKSUMS.json','manifest.json'}
# The content script only serves a localhost wallet, which the dev build refuses by design.
DEV_DROPS={'dashboard.js','index.html','cardybara.svg'}
# The wallet page and its bundle (#1112): the dev build has none; the package keeps it only for the hand-over until #1119.
# The bank marks in brand/banks/ are the popup's too, so both have them.
WALLET_DIRS=('assets/','brand/')
wallet_only=lambda n:n.startswith(WALLET_DIRS) and not n.startswith('brand/banks/')
DEV_ONLY={'background-dev.js','read-core.js','dev-popup.html','dev-popup.js','dev-build-info.js','build-stamp.json','dev-structure-report.js'}
args=dict(a.split('=',1) for a in sys.argv[1:] if '=' in a)
# The package this checkout builds is named by its product version (scripts/version.mjs, #1137).
version=subprocess.run(['node',str(r/'scripts/version.mjs')],cwd=r,check=True,stdout=subprocess.PIPE,text=True).stdout.strip()
package=Path(args.get('--package-file',r/'release'/('cardybara-'+version+'.zip')))
def compare(dev):
 with zipfile.ZipFile(package) as z:
  names=set(z.namelist());problems=[]
  for n in sorted(n for n in names-PACKAGE_ONLY-DEV_DROPS if not wallet_only(n)):
   f=dev/n
   if not f.is_file():problems.append('missing from the dev build: '+n)
   # The same empty wallet, serialized by a different tool.
   elif n=='data.json':
    if json.loads(f.read_bytes())!=json.loads(z.read(n)):problems.append('differs from the release package: data.json')
   elif f.read_bytes()!=z.read(n):problems.append('differs from the release package: '+n)
  m=json.loads(z.read('manifest.json'))
 d=json.loads((dev/'manifest.json').read_text())
 if set(d['permissions'])!=set(m['permissions']):problems.append('permissions differ')
 if set(h for h in d['host_permissions'] if not h.startswith('http:'))!=set(m['host_permissions']):problems.append('bank hosts differ')
 if d.get('content_scripts') or m.get('content_scripts'):problems.append('a content script is present')
 # Every other manifest key must match, so a page policy or exposed resource can't differ unnoticed.
 labels={'name','version','version_name','description','background','action','permissions','host_permissions','optional_host_permissions','content_scripts','externally_connectable','key'}
 # The bridge (#1114): the dev build answers the package's PWA origin plus loopback, nothing else; it never carries the release key.
 dev_matches=(d.get('externally_connectable') or {}).get('matches',[]);rel_matches=(m.get('externally_connectable') or {}).get('matches',[])
 if [h for h in dev_matches if h not in ['http://127.0.0.1/*','http://localhost/*']]!=rel_matches:problems.append('manifest differs: externally_connectable')
 # The dev build's id is fixed by release.json's devConnectorKey (#1165): it carries that key and never the release key.
 cfg=json.loads((r/'release.json').read_text());dev_key=cfg.get('devConnectorKey')
 if not dev_key or dev_key==cfg.get('connectorKey'):problems.append('release.json names no dev connector key of its own')
 elif d.get('key')!=dev_key:problems.append('the dev build does not carry the dev connector key')
 for key in (set(d)|set(m))-labels:
  if d.get(key)!=m.get(key):problems.append('manifest differs: '+key)
 # The dev build gives up only the package's localhost permission, so no local server can feed a read.
 if set(h for h in d.get('optional_host_permissions',[]) if not h.startswith('http:'))!=set(h for h in m.get('optional_host_permissions',[]) if not h.startswith('http:')) or any(h.startswith('http:') for h in d.get('optional_host_permissions',[])):problems.append('optional hosts differ')
 strip=lambda a:{k:v for k,v in a.items() if k not in ['default_popup','default_title']}
 if strip(d.get('action',{}))!=strip(m.get('action',{})):problems.append('manifest differs: action')
 if d.get('background')!={'service_worker':'background-dev.js','type':'module'} or m.get('background',{}).get('type')!='module':problems.append('manifest differs: background')
 # Anything else in the dev build has to be on the short list, so nothing extra can read a bank.
 for f in dev.rglob('*'):
  rel=f.relative_to(dev).as_posix()
  if f.is_file() and rel not in names and rel not in DEV_ONLY:problems.append('unexpected dev file: '+rel)
 return problems
if '--dev-dir' in args:problems=compare(Path(args['--dev-dir']))
else:
 with tempfile.TemporaryDirectory(prefix='cardybara-parity-') as tmp:
  subprocess.run(['node',str(r/'scripts/build-dev-extension.mjs'),'--reuse-wallet'],cwd=r,check=True,capture_output=True,env={**{k:v for k,v in os.environ.items() if k!='CARDYBARA_ALL_BANKS'},'CARDYBARA_DEV_EXTENSION_DIR':str(Path(tmp)/'ext')})
  problems=compare(Path(tmp)/'ext')
if problems:raise SystemExit('Dev build differs from the release package:\n'+'\n'.join(problems))
print('PASS: dev build runs the release package code byte for byte')
