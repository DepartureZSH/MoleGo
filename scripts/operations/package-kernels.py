"""Build self-contained source distributions without host config, databases or secrets."""
from pathlib import Path
from hashlib import sha256
import gzip, io, subprocess, tarfile

root = Path(__file__).resolve().parents[2]
out = root / 'output' / 'releases'
out.mkdir(exist_ok=True, parents=True)
def git(*args):
    return subprocess.check_output(['git','-C',root,*args])

def add(archive,name,content,mode=0o644):
    entry=tarfile.TarInfo('MoleGo/'+name)
    entry.size=len(content)
    entry.mode=mode
    archive.addfile(entry,io.BytesIO(content))

source=git('archive','--format=tar','HEAD','apps','services','packages','core','plugins','deploy/identity',
           'deploy/kernel.Dockerfile','deploy/toolbox.Dockerfile','.dockerignore','install','scripts','migrations','cli','molegoctl','package.json','package-lock.json',
           'README.md','docs','tests','.gitignore','.gitattributes')
hashes=[]
for kind in ['','alliance','community']:
    dest=out/('molego'+('-'+kind if kind else '')+'-rc2.tar.gz')
    with dest.open('wb') as stream, gzip.GzipFile(fileobj=stream,mode='wb',mtime=0) as gz, tarfile.open(mode='w',fileobj=gz) as archive:
        with tarfile.open(fileobj=io.BytesIO(source)) as files:
            for f in files:
                if not f.isfile() or (kind and f.name=='install'):
                    continue
                if f.name.endswith(('.sqlite','.key','.pem','.env','.crt')) or '..' in f.name.split('/'):
                    raise ValueError(f.name)
                content=files.extractfile(f).read()
                if f.name in ('install','molegoctl','cli/launch.sh'):
                    content=content.replace(b'\r\n',b'\n')
                add(archive,f.name,content,0o755 if f.name in ('install','molegoctl','cli/launch.sh') else 0o644)
        add(archive,'VERSION',git('rev-parse','HEAD'))
        if kind:
            script='''#!/bin/sh
set -eu
case "${1:-}" in
  --help|-h) exec sh "$(dirname "$0")/cli/launch.sh" help ;;
  KIND) shift ;;
  alliance|community) echo '安装包类型不匹配' >&2; exit 1 ;;
esac
exec sh "$(dirname "$0")/cli/launch.sh" install KIND "$@"
'''.replace('KIND',kind)
            add(archive,'install',script.encode(),0o755)
    hashes.append(sha256(dest.read_bytes()).hexdigest()+'  '+dest.name)
(out/'SHA256SUMS-rc2').write_text('\n'.join(hashes)+'\n',encoding='utf8')
print('\n'.join(hashes))
