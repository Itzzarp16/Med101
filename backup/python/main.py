"""Backup copy of the Python API routes for abhishekmed101.space."""
import importlib.util
import io
import os
import re
from email.message import Message

from firebase_functions import https_fn, options

APP_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'app', 'api')
BACKUP_ORIGINS = {'https://backup.abhishekmed101.space', 'https://med101-1.firebaseapp.com', 'https://abhishekmed101.space', 'https://www.abhishekmed101.space', 'https://med101-1.web.app'}

# auth/handoff is left out on purpose: it needs auth.med101.space, which is on Vercel.
ROUTES = {
    '/api/activate-free-semester': 'activate-free-semester.py',
    '/api/request-my-data-export': 'request-my-data-export.py',
    '/api/send-welcome-email': 'send-welcome-email.py',
    '/api/upload-questions': 'upload-questions.py',
    '/api/admin/delete-account': 'admin/delete-account.py',
    '/api/admin/email-data-export': 'admin/email-data-export.py',
    '/api/admin/send-broadcast': 'admin/send-broadcast.py',
    '/api/push/register': 'push/register.py',
    '/api/push/send-invite': 'push/send-invite.py',
}
_cache = {}


def _load_env():
    for line in os.environ.get('BACKUP_ENV', '').splitlines():
        match = re.match(r'^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$', line)
        if match:
            os.environ[match[1]] = re.sub(r'^(["\'])(.*)\1$', r'\2', match[2])


def _load(filename):
    # Imported on first use, because these files read env variables at import time.
    if filename not in _cache:
        _load_env()
        spec = importlib.util.spec_from_file_location(re.sub(r'\W', '_', filename), os.path.join(APP_DIR, filename))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        _cache[filename] = module.handler
    return _cache[filename]


def _run(handler_class, req):
    """Run a Vercel-style BaseHTTPRequestHandler against a Firebase request."""
    body = req.get_data()
    headers = Message()
    for key, value in req.headers.items():
        if key.lower() not in ('content-length', 'transfer-encoding'):
            headers[key] = value
    headers['Content-Length'] = str(len(body))
    if headers.get('Origin') in BACKUP_ORIGINS:
        headers.replace_header('Origin', 'https://med101.space')

    result = {'status': 200, 'headers': []}
    h = handler_class.__new__(handler_class)
    h.headers = headers
    h.rfile, h.wfile = io.BytesIO(body), io.BytesIO()
    h.command = req.method
    h.path = req.full_path.rstrip('?')
    h.client_address = (req.remote_addr or '', 0)
    h.send_response = lambda code, message=None: result.update(status=code)
    h.send_header = lambda key, value: result['headers'].append((key, str(value)))
    h.end_headers = lambda: None

    method = getattr(h, 'do_' + req.method, None)
    if method is None:
        return https_fn.Response('Method not allowed', status=405)
    method()
    return https_fn.Response(h.wfile.getvalue(), status=result['status'], headers=result['headers'])


@https_fn.on_request(region='us-central1', secrets=['BACKUP_ENV'], max_instances=5, timeout_sec=120,
                     memory=options.MemoryOption.MB_512, invoker='public')
def apipy(req: https_fn.Request) -> https_fn.Response:
    filename = ROUTES.get(req.path.rstrip('/'))
    if not filename:
        return https_fn.Response('{"error": "Not found"}', status=404, mimetype='application/json')
    return _run(_load(filename), req)
