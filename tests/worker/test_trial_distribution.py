"""Public update manifest contract with temporary synthetic release files."""
import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from services.worker.trial_distribution import DOWNLOAD_URL, UPDATE_PATH, serve_download


class UpdateManifestTests(unittest.TestCase):
    def request(self, directory):
        output = []

        async def send(event):
            output.append(event)

        handled = asyncio.run(serve_download({'method': 'GET', 'path': UPDATE_PATH},
                                              send, support='', directory=directory))
        self.assertTrue(handled)
        self.assertIn((b'cache-control', b'no-store'), output[0]['headers'])
        return output

    def test_only_signed_release_provides_update_metadata(self):
        with TemporaryDirectory() as scratch:
            directory = Path(scratch)
            (directory / 'Gather-Setup.exe').write_bytes(b'fixture')
            (directory / 'release.json').write_text(json.dumps({
                'version': '0.1.2', 'sha256': 'a' * 64,
            }))
            self.assertEqual(self.request(directory)[0]['status'], 204)
            (directory / 'Gather-Setup.exe.sig').write_text('A' * 60)
            head, body = self.request(directory)
            self.assertEqual(head['status'], 200)
            manifest = json.loads(body['body'])
            self.assertEqual(manifest['version'], '0.1.2')
            self.assertEqual(manifest['platforms']['windows-x86_64'], {
                'url': DOWNLOAD_URL, 'signature': 'A' * 60,
            })
