"""Read a legacy eight-volume cold backup. Never extract arbitrary files or send mail."""
from hashlib import sha256
from pathlib import Path
import argparse, json, os, tarfile, sqlite3, tempfile

def check(condition, message):
    if not condition:
        raise RuntimeError(message)

def extract(backup, out):
    m = json.loads((backup / 'manifest.json').read_text())
    check(m['format'] == 1 and m['status'] == 'complete', 'incomplete backup')
    project, = m['projects']
    prefix = project['name'] + '_'
    volumes = {v['name']: v for v in m['volumes']}
    names = {'accounts': ('accounts','accounts'), 'directory': ('directory','directory'),
             'core': ('a','exchange'), 'b-core': ('b','exchange'),
             'receipts': ('ar','receipts'), 'b-receipts': ('br','receipts')}
    check(set(volumes) == {prefix+n for n in [*names,'dex','testmail']}, 'unexpected volumes')
    for item in [project, *volumes.values()]:
        path = backup / item['file']
        check(path.resolve().parent == backup.resolve(), 'unsafe archive path')
        check(sha256(path.read_bytes()).hexdigest() == item['sha256'], 'checksum mismatch')
    for name,(folder,db) in names.items():
        dest = out / folder
        dest.mkdir(mode=0o700, parents=True, exist_ok=True)
        file = db + '.sqlite'
        with tempfile.TemporaryDirectory(dir=dest) as tmp, tarfile.open(backup / volumes[prefix+name]['file'], 'r:gz') as tar:
            # Recover only inside this scratch directory, never on the original database.
            for entry in tar:
                rel = entry.name.removeprefix('./')
                if rel not in (file, file+'-journal', file+'-wal'):
                    continue
                check(entry.isfile(), 'invalid entry')
                with (Path(tmp) / rel).open('xb') as dst:
                    dst.write(tar.extractfile(entry).read())
            dbfile = Path(tmp) / file
            check(dbfile.is_file() and dbfile.read_bytes().startswith(b'SQLite format 3'), 'missing database')
            db = sqlite3.connect(dbfile)
            try:
                check(db.execute('PRAGMA wal_checkpoint(TRUNCATE)').fetchone()[0] == 0, 'checkpoint failed')
                check(db.execute('PRAGMA integrity_check').fetchall() == [('ok',)], 'integrity failed')
            finally:
                db.close()
            path = dest / file
            if path.exists():
                check(path.read_bytes() == dbfile.read_bytes(), 'destination changed')
            else:
                dbfile.rename(path)
    print('All eight volume checksums verified. Six business databases extracted.')

if __name__ == '__main__':
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument('backup', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    extract(args.backup, args.output)
