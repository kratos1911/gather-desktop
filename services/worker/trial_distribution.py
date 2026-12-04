"""Fixed public download page for the trial's verified Windows installer."""
from hashlib import sha256
from html import escape
import json
from pathlib import Path
import re

DOWNLOAD_PATH = '/download/Gather-Setup.exe'
UPDATE_PATH = '/updates/windows-x86_64.json'
DOWNLOAD_URL = 'https://gather-library-pilot-119730530113.asia-south1.run.app' + DOWNLOAD_PATH
PUBLIC_PATHS = ('/', DOWNLOAD_PATH, UPDATE_PATH)


async def serve_update(send, directory, metadata):
    signature_file = directory / 'Gather-Setup.exe.sig'
    if not signature_file.exists():
        await send({'type': 'http.response.start', 'status': 204,
                    'headers': [(b'cache-control', b'no-store')]})
        await send({'type': 'http.response.body', 'body': b''})
        return True
    version = metadata.get('version')
    if (not isinstance(version, str) or not re.fullmatch(r'(0|[1-9][0-9]{0,8})(\.(0|[1-9][0-9]{0,8})){2}', version)
            or not signature_file.is_file() or signature_file.is_symlink()
            or not 1 <= signature_file.stat().st_size <= 8192):
        return False
    try:
        signature = signature_file.read_text(encoding='ascii').strip()
    except (OSError, UnicodeError):
        return False
    if not re.fullmatch(r'[A-Za-z0-9+/=]{40,8192}', signature):
        return False
    body = json.dumps({'version': version, 'platforms': {
        'windows-x86_64': {'signature': signature, 'url': DOWNLOAD_URL},
    }}).encode()
    await send({'type': 'http.response.start', 'status': 200, 'headers': [
        (b'content-type', b'application/json'), (b'cache-control', b'no-store'),
        (b'x-content-type-options', b'nosniff')]})
    await send({'type': 'http.response.body', 'body': body})
    return True


async def serve_download(scope, send, *, support, directory=Path('/app/release')):
    if scope['method']!='GET' or scope.get('query_string') or scope['path'] not in PUBLIC_PATHS:
        return False
    installer=directory/'Gather-Setup.exe'
    proof=directory/'release.json'
    if not installer.is_file() or installer.is_symlink() or not proof.is_file() or proof.stat().st_size>4096:
        return False
    metadata=json.loads(proof.read_text(encoding='utf-8-sig'))
    size=installer.stat().st_size
    digest=metadata.get('sha256')
    if not 1<=size<=20*1024*1024 or not isinstance(digest,str) or not re.fullmatch('[0-9a-fA-F]{64}',digest):
        return False
    if scope['path'] == UPDATE_PATH:
        return await serve_update(send, directory, metadata)
    if scope['path']=='/':
        raw=('''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Gather for Windows</title><style>body{margin:0;background:#11161d;color:#f4f4f1;font:17px/1.6 "Segoe UI",sans-serif}main{max-width:680px;margin:8vh auto;padding:24px}h1{font-size:36px;letter-spacing:-.03em;line-height:1.2}a{color:#ffad96}a.download{display:inline-block;background:#ffad96;color:#13171d;padding:12px 20px;border-radius:12px;text-decoration:none;font-weight:600}small{display:block;color:#bdc5d1;overflow-wrap:anywhere}details{margin-top:32px}summary{cursor:pointer}</style>
<main><h1>Gather for Windows</h1><p>Save documents, find a passage, and open the exact source.</p>
<a class="download" href="/download/Gather-Setup.exe">Download Windows installer</a>
<p>Free 24-hour trial for ages 18+. Confirm your email and sign in to start. You can request more access in Gather after the trial ends.</p>
<small>Windows x64 · pre-release · unsigned installer</small>
<details><summary>Files, privacy and trial limits</summary><p>PDF and Word originals up to 2 MiB, PNG/JPEG images up to 1 MiB, and UTF-8 text up to 64 KiB. Extraction and account usage limits apply. Saving sends selected files to Supabase in Sydney, and extracted text to Gather’s private embedding service in Mumbai. Encrypted query embeddings can be cached in Upstash, Mumbai, for ten minutes.</p>
<p>Passwords are handled by Supabase Authentication. Your date of birth is checked for signup eligibility and removed from the new profile. Keep me signed in saves a renewal token to Windows Credential Manager. Delete saved items through the Library.</p>
<p>Save link keeps a private bookmark. Optional page indexing visits the public site from your device and sends a bounded snapshot to Gather for text extraction and indexing. Gather can generate a short description of a photo for search and store it alongside the photo.</p></details>
<p>Account help and deletion requests · <a href="mailto:'''+escape(support,quote=True)+'">'+escape(support)+'''</a></p><small>Installer SHA-256<br>'''+digest.lower()+'''</small></main></html>''').encode('utf-8')
        await send({'type':'http.response.start','status':200,'headers':[
            (b'content-type',b'text/html; charset=utf-8'),(b'cache-control',b'no-store'),
            (b'content-security-policy',b"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"),
            (b'referrer-policy',b'no-referrer'),(b'x-content-type-options',b'nosniff')]})
        await send({'type':'http.response.body','body':raw})
        return True
    # Recheck the delivered artifact so an incomplete release cannot be served.
    if sha256(installer.read_bytes()).hexdigest()!=digest.lower():
        return False
    await send({'type':'http.response.start','status':200,'headers':[
        (b'content-type',b'application/octet-stream'),(b'content-length',str(size).encode()),
        (b'content-disposition',b'attachment; filename="Gather-Setup.exe"'),
        (b'cache-control',b'no-store'),(b'x-content-type-options',b'nosniff')]})
    with installer.open('rb') as stream:
        while chunk:=stream.read(65536):
            await send({'type':'http.response.body','body':chunk,'more_body':True})
    await send({'type':'http.response.body','body':b''})
    return True
