"""
Vercel Python serverless function: emails a student's data export
(the same PDF report the admin can already download from
AdminUserDetailScreen's "Export Data" button) directly to that
student's own registered email address, as a PDF attachment.

Sent via Resend (same as api/send-welcome-email.py) from a
med101.space address, NOT via raw Gmail SMTP - a personal Gmail
account sending automated mail with attachments to varying addresses
triggers Google's own spam heuristics and lands in the recipient's
spam folder (this endpoint used to do exactly that; see git history).
Resend sends through a properly domain-authenticated (SPF/DKIM)
sending path instead, which is far more reliable.

To still keep the "feels like it's from the admin" intent,
Reply-To is set to support@med101.space - the visible From address
is a med101.space one, but hitting Reply in an email client goes
straight to that Gmail inbox.

The PDF itself is rendered client-side (buildUserDataExportPdf in
src/lib/dataExport.js, same jsPDF layout the download button already
uses) and its base64 output is sent up in the request body - this
endpoint doesn't re-derive or re-render anything, just attaches
whatever bytes the admin's browser produced. That keeps the export
layout in exactly one place instead of duplicating it in Python.

Admin-gated: only accepts a request carrying a valid Firebase ID
token whose email is in ADMIN_EMAILS. The recipient address is looked
up server-side from users/{targetUid}.email - never taken from the
request body - so a compromised/buggy client can't be used to spam
an arbitrary address; it can only ever email a real Med101 account's
own registered email.

Required env vars: same as api/send-welcome-email.py -
  FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY
  RESEND_API_KEY
  FROM_EMAIL (optional, defaults to 'Med101 Admin <admin@med101.space>')
  REPLY_TO_EMAIL (optional, defaults to 'support@med101.space')
"""

import html
import json
import os
import re

from http.server import BaseHTTPRequestHandler

import requests
import firebase_admin
from firebase_admin import credentials, auth as fb_auth, firestore

# Must exactly match ADMIN_EMAILS in src/lib/AuthContext.jsx,
# api/upload-questions.py, and isAdmin() in firestore.rules - keep all
# four in sync by hand.
ADMIN_EMAILS = {
    'admin.med101@gmail.com',
    'admin1.med101@gmail.com',
    'admin2.med101@gmail.com',
    'admin3.med101@gmail.com',
}

ALLOWED_ORIGINS = {'https://med101.space', 'https://www.med101.space', 'https://admin.med101.space'}  # admin.med101.space = the admin portal host

FROM_EMAIL = os.environ.get('FROM_EMAIL', 'Med101 Admin <admin@med101.space>')
REPLY_TO_EMAIL = os.environ.get('REPLY_TO_EMAIL', 'support@med101.space')

# A base64-encoded PDF stays well under Vercel's 4.5MB serverless
# request body limit even for a very active student's full history.
MAX_BASE64_CHARS = 6_000_000

_TEMPLATE_PATH = os.path.join(os.path.dirname(__file__), '..', 'templates', 'data-export-email.html')
with open(_TEMPLATE_PATH, 'r', encoding='utf-8') as f:
    # Drop the developer-notes HTML comment at the top of the file so it
    # isn't shipped inside every email (with real values substituted in).
    _TEMPLATE = re.sub(r'<!--.*?-->\s*', '', f.read(), flags=re.S)

_app = None


def _init_admin():
    global _app
    if _app is not None:
        return _app
    if firebase_admin._apps:
        _app = firebase_admin.get_app()
        return _app
    private_key = os.environ.get('FIREBASE_PRIVATE_KEY', '').replace('\\n', '\n')
    cred = credentials.Certificate({
        'type': 'service_account',
        'project_id': os.environ.get('FIREBASE_PROJECT_ID'),
        'client_email': os.environ.get('FIREBASE_CLIENT_EMAIL'),
        'private_key': private_key,
        'token_uri': 'https://oauth2.googleapis.com/token',
    })
    _app = firebase_admin.initialize_app(cred)
    return _app


def _email_body_html(student_name):
    safe_name = (student_name or 'there').split('<')[0].strip() or 'there'
    return (
        _TEMPLATE
        .replace('{{NAME}}', html.escape(safe_name))
        .replace('{{BODY}}', html.escape('Attached is a full export of the data Med101 stores about your account (as a PDF), sent to you by a Med101 admin.'))
        .replace('{{NOTE}}', html.escape("Didn't request this? You can safely ignore this email, or reply if you have any questions."))
    )


def _email_body_text(student_name):
    safe_name = (student_name or 'there').split('<')[0].strip() or 'there'
    return (
        f"Hi {safe_name},\n\n"
        "Attached is a full export of the data Med101 stores about your "
        "account (as a PDF), sent to you by a Med101 admin.\n\n"
        "Didn't request this? You can safely ignore this email, or reply "
        "if you have any questions.\n"
    )



def has_second_factor(decoded):
    """Admin actions need a token from a sign-in that used the authenticator
    app (two-step login). Plain password / Google-only sessions are refused."""
    return (decoded.get('firebase') or {}).get('sign_in_second_factor') == 'totp'


class handler(BaseHTTPRequestHandler):
    def _send(self, status, body):
        payload = json.dumps(body).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        origin = self.headers.get('Origin')
        if origin in ALLOWED_ORIGINS:
            self.send_header('Access-Control-Allow-Origin', origin)
        self.end_headers()
        self.wfile.write(payload)

    def do_OPTIONS(self):
        self.send_response(204)
        origin = self.headers.get('Origin')
        if origin in ALLOWED_ORIGINS:
            self.send_header('Access-Control-Allow-Origin', origin)
        self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Authorization')
        self.end_headers()

    def do_POST(self):
        origin = self.headers.get('Origin')
        if origin and origin not in ALLOWED_ORIGINS:
            return self._send(403, {'error': 'Origin not allowed.'})

        auth_header = self.headers.get('Authorization', '')
        m = re.match(r'^Bearer\s+(.+)$', auth_header, re.I)
        if not m:
            return self._send(401, {'error': 'Missing Firebase authentication.'})

        try:
            _init_admin()
            decoded = fb_auth.verify_id_token(m.group(1))
        except Exception as e:
            return self._send(401, {'error': f'Invalid or expired session: {e}'})

        if decoded.get('email') not in ADMIN_EMAILS:
            return self._send(403, {'error': 'Admin access required.'})
        if not has_second_factor(decoded):
            return self._send(403, {'error': 'Two-step login required. Sign out, sign back in and enter your authenticator code.'})

        try:
            length = int(self.headers.get('Content-Length', 0))
            raw = self.rfile.read(length) if length else b''
            payload = json.loads(raw or b'{}')
        except Exception as e:
            return self._send(400, {'error': f'Invalid request body: {e}'})

        target_uid = (payload.get('uid') or '').strip()
        export_pdf_base64 = payload.get('exportPdfBase64') or ''
        if not target_uid:
            return self._send(400, {'error': 'Missing uid.'})
        if not export_pdf_base64.strip():
            return self._send(400, {'error': 'Missing exportPdfBase64.'})
        if len(export_pdf_base64) > MAX_BASE64_CHARS:
            return self._send(400, {'error': 'Export file too large.'})

        db = firestore.client()
        try:
            target_snap = db.collection('users').document(target_uid).get()
        except Exception as e:
            return self._send(500, {'error': f'Could not look up user: {e}'})

        if not target_snap.exists:
            return self._send(404, {'error': 'User not found.'})

        target = target_snap.to_dict() or {}
        target_email = target.get('email')
        target_name = target.get('displayName')
        if not target_email:
            return self._send(400, {'error': 'This account has no email on file.'})

        resend_key = os.environ.get('RESEND_API_KEY')
        if not resend_key:
            return self._send(500, {'error': 'RESEND_API_KEY is not configured.'})

        try:
            resp = requests.post(
                'https://api.resend.com/emails',
                headers={'Authorization': f'Bearer {resend_key}', 'Content-Type': 'application/json'},
                json={
                    'from': FROM_EMAIL,
                    'to': [target_email],
                    'reply_to': REPLY_TO_EMAIL,
                    'subject': 'Your Med101 data export',
                    'html': _email_body_html(target_name),
                    'text': _email_body_text(target_name),
                    'attachments': [{
                        'filename': 'med101-data-export.pdf',
                        'content': export_pdf_base64,
                    }],
                },
                timeout=15,
            )
        except Exception as e:
            return self._send(502, {'error': f'Resend request failed: {e}'})

        if resp.status_code >= 300:
            return self._send(502, {'error': f'Resend API error: {resp.status_code} {resp.text[:300]}'})

        return self._send(200, {'sent': True, 'to': target_email})
