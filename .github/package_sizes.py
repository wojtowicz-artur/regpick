"""Read-only npm size monitor. Run from repository root with Python 3.9+ and curl."""
import base64
import hashlib
import io
import json
import re
import subprocess
import sys
import tarfile
from pathlib import Path

FIELDS = ['tgz', 'unpacked', 'JS', 'types', 'docs', 'other']


def fetch(path):
    response = subprocess.check_output([
        'curl', '--write-out', '%{http_code}', '--silent', '--show-error', '--max-time', '30',
        '--retry', '2', '--max-filesize', '33554432',
        'https://registry.npmjs.org/' + path])
    data, status = response[:-3], response[-3:]
    if status == b'404' and '/-/' not in path:
        return b'{"versions":{}}'
    if status != b'200':
        raise ValueError(f'npm HTTP {status.decode()}')
    return data


def category(path):
    p = path.lower()
    if p.endswith(('.d.ts', '.d.mts', '.d.cts')):
        return 'types'
    if p.endswith(('.js', '.cjs', '.mjs')):
        return 'JS'
    if p.endswith(('.md', '.mdx', '.rst')) or p.startswith('package/docs/') or p == 'package/readme':
        return 'docs'
    return 'other'


def measure(data, name, version, integrity):
    digest = 'sha512-' + base64.b64encode(hashlib.sha512(data).digest()).decode()
    if digest != integrity:
        raise ValueError('npm SHA-512 mismatch')
    sizes = dict.fromkeys(FIELDS, 0)
    sizes['tgz'] = len(data)
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as archive:
        manifest = json.load(archive.extractfile('package/package.json'))
        if (manifest['name'], manifest['version']) != (name, version):
            raise ValueError('unexpected package identity')
        for file in archive:
            if file.isfile():
                sizes['unpacked'] += file.size
                sizes[category(file.name)] += file.size
    return sizes


def history(metadata, channel):
    candidates = []
    for version in metadata['versions']:
        match = re.fullmatch(r'(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?', version)
        if match and bool(match[4]) == (channel == 'rc'):
            candidates.append((tuple(map(int, match.groups('0'))), version))
    return [v for _, v in sorted(candidates, reverse=True)[:3]]


def collect(name, channel):
    if not re.fullmatch(r'@akariworks/[a-z0-9-]+|regpick', name):
        raise ValueError('unexpected package name')
    metadata = json.loads(fetch(name.replace('/', '%2f')))
    records = []
    for version in history(metadata, channel):
        dist = metadata['versions'][version]['dist']
        data = fetch(f"{name}/-/{name.split('/')[-1]}-{version}.tgz")
        sizes = measure(data, name, version, dist['integrity'])
        records.append(dict(package=name, version=version, channel=channel, bytes=sizes))
    for row, previous in zip(records, records[1:]):
        row['previous'] = previous['version']
        row['delta'] = {k: row['bytes'][k] - previous['bytes'][k] for k in FIELDS}
    return records


def render(records):
    lines = ['| Package | Version | Previous | ' + ' | '.join(FIELDS) + ' |',
             '|---|---|---|' + '---:|' * len(FIELDS)]
    for row in records:
        values = [row['package'], row['version'], row.get('previous', '—')]
        for key in FIELDS:
            value = str(row['bytes'][key])
            if 'delta' in row:
                value += f" ({row['delta'][key]:+d})"
            values.append(value)
        lines.append('| ' + ' | '.join(values) + ' |')
    return '\n'.join(lines)


def main(channel):
    if channel not in ('stable', 'rc'):
        raise ValueError(channel)
    paths = sorted(Path('packages').glob('*/package.json')) or [Path('package.json')]
    rows, errors, skipped = [], [], []
    for path in paths:
        package = json.loads(path.read_text())
        if package.get('private'):
            continue
        name = package['name']
        try:
            records = collect(name, channel)
            if not records:
                skipped.append(name)
            rows.extend(records)
        except Exception as exc:
            print(path, exc, file=sys.stderr)
            errors.append(str(path))
    report = f'## npm · {channel} · bytes (change vs previous)\n\n' + render(rows)
    report += '\n\nLatest three versions per channel. Oldest row is the baseline.\n'
    if skipped:
        report += '\nNo matching release: ' + ', '.join(skipped) + '\n'
    if errors:
        report += '\nIncomplete measurements: ' + ', '.join(errors) + '\n'
    Path('sizes.md').write_text(report)
    Path('sizes.json').write_text(json.dumps(dict(records=rows, errors=errors, skipped=skipped), indent=2))
    print(report)
    return int(bool(errors or not rows))


if __name__ == '__main__':
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else 'stable'))
