import base64
import hashlib
import io
import tarfile
import unittest
from unittest.mock import patch

import package_sizes as sizes


class Sizes(unittest.TestCase):
    def test_channels(self):
        meta = {'versions': ['1.0.2', '1.0.10', '1.0.1', '0.1.0', '2.0.0-rc.2', '2.0.0-rc.10']}
        self.assertEqual(sizes.history(meta, 'stable'), ['1.0.10', '1.0.2', '1.0.1'])
        self.assertEqual(sizes.history(meta, 'rc'), ['2.0.0-rc.10', '2.0.0-rc.2'])

    def test_sizes_and_integrity(self):
        buffer = io.BytesIO()
        manifest = b'{"name":"regpick","version":"1.0.0"}'
        with tarfile.open(fileobj=buffer, mode='w:gz') as archive:
            for path, data in [('package.json', manifest), ('a.cjs', b'12'), ('a.d.mts', b'123'),
                               ('README.md', b'1'), ('a.js.map', b'12')]:
                info = tarfile.TarInfo('package/' + path)
                info.size = len(data)
                archive.addfile(info, io.BytesIO(data))
        data = buffer.getvalue()
        digest = 'sha512-' + base64.b64encode(hashlib.sha512(data).digest()).decode()
        row = sizes.measure(data, 'regpick', '1.0.0', digest)
        self.assertEqual(list(row.values()), [len(data), len(manifest)+8, 2, 3, 1, len(manifest)+2])
        with self.assertRaises(ValueError):
            sizes.measure(data, 'regpick', '1.0.1', digest)
        with self.assertRaises(ValueError):
            sizes.measure(data + b'!', 'regpick', '1.0.0', digest)

    @patch('subprocess.check_output', return_value=b'404')
    def test_missing_metadata_vs_missing_archive(self, _):
        self.assertEqual(sizes.collect('regpick', 'stable'), [])
        with self.assertRaises(ValueError):
            sizes.fetch('regpick/-/regpick-1.0.0.tgz')


    @patch('package_sizes.measure')
    @patch('package_sizes.fetch')
    def test_change_and_baseline(self, fetch, measure):
        fetch.side_effect = [
            b'{"versions":{"1.0.0":{"dist":{"integrity":"a"}},"1.0.1":{"dist":{"integrity":"b"}}}}',
            b'new', b'old',
        ]
        measure.side_effect = [dict.fromkeys(sizes.FIELDS, n) for n in (10, 12)]
        current, previous = sizes.collect('regpick', 'stable')
        self.assertEqual(current['previous'], '1.0.0')
        self.assertEqual(current['delta']['tgz'], -2)
        self.assertNotIn('delta', previous)
        self.assertIn('10 (-2)', sizes.render([current, previous]))


if __name__ == '__main__':
    unittest.main()
