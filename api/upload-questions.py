"""
Vercel Python serverless function: parses an admin-uploaded PDF
question bank and saves the parsed questions via one of two methods,
chosen per-upload by the `saveMethod` field:

  - saveMethod: 'firestore' (default) - writes to Firestore, where
    useSemesterData.js picks it up live within the same page load, no
    redeploy. Small ongoing Firestore read cost (see below).
  - saveMethod: 'github' - commits the questions directly into the
    semester's static JSON file (public/data/{semesterId}.json) via
    the GitHub Contents API. Zero Firestore usage at all - the
    questions become indistinguishable from the hand-written JSON
    content. Costs a Vercel rebuild (~30-60s) since production
    auto-deploys from this branch; nothing else to do by hand.

Expected PDF format (Option 1 - free, pattern-based parser, built
against Abhi's real "HA2_26_Answer_Key" export):
  - Questions numbered "N. stem text:"
  - Four options per question, "A. text" / "B. text" / "C. text" / "D. text"
  - The correct option is marked with a yellow highlight that, in this
    export pipeline, is drawn as a vector-filled rectangle behind the
    option's text (fill ~= (1,1,0)) rather than a real PDF highlight
    annotation - page.annots() is empty on the sample file, so we
    match option line bounding boxes against yellow drawn rects
    instead of reading annotations.

This is intentionally narrow: it is built to match ONE export format,
not PDFs in general. If a future question bank uses a different
layout (different lettering, real highlight annotations instead of
drawn rects, different numbering), this parser will need a matching
update - see /areas/med101.md "Question upload plan" for the planned
Option 2 (AI-powered, format-agnostic) upgrade path.

File transport: the client (uploadQuestions.js) sends the PDF as
base64 chunks written to Firestore (pdfUploadChunks/{uploadId}_{i}),
not directly in this request's body, and not via Firebase Storage.
Two platform limits ruled those out:
  - Vercel caps a serverless function's request body at 4.5MB, which
    a base64-encoded PDF of any real size (a few hundred questions
    and up) exceeds easily.
  - Firebase Storage requires the Blaze (pay-as-you-go) plan even for
    tiny files - this project is on Spark, so Storage isn't usable at
    all right now (see the profile-photo feature's commit history for
    the same constraint hit and worked around the same way).
Firestore has no per-upload size ceiling (each chunk doc just needs
to stay under Firestore's own ~1MiB field limit), so it's the
transport that works within both constraints.

Required env vars:
  Firestore path (same Firebase service account already used by
  api/ai-explanation.js - see GEMINI_SETUP.md):
    FIREBASE_PROJECT_ID
    FIREBASE_CLIENT_EMAIL
    FIREBASE_PRIVATE_KEY
  GitHub path (add these once in Vercel -> Settings -> Environment
  Variables if you want to use saveMethod: 'github' - not required
  for the Firestore path):
    GITHUB_TOKEN   - a personal access token with 'repo' scope (or a
                     fine-grained token with Contents: Read & Write
                     on this repo only)
    GITHUB_REPO    - defaults to 'Itzzarp16/Med101' if unset
    GITHUB_BRANCH  - defaults to 'react-rebuild' if unset - must be
                     whichever branch is set as Vercel's Production
                     Branch, or the commit won't auto-deploy

Vercel Python function requirements are declared in api/requirements.txt.
"""

import os
import re
import json
import base64
from http.server import BaseHTTPRequestHandler
from datetime import datetime, timezone

import fitz  # PyMuPDF
import requests
import firebase_admin
from firebase_admin import credentials, auth as fb_auth, firestore

# Must exactly match ADMIN_EMAILS in src/lib/AuthContext.jsx and
# isAdmin() in firestore.rules - keep all three in sync by hand.
ADMIN_EMAILS = {
    'admin.med101@gmail.com',
    'admin1.med101@gmail.com',
    'admin2.med101@gmail.com',
    'admin3.med101@gmail.com',
}

ALLOWED_ORIGINS = {'https://med101.space', 'https://www.med101.space', 'https://admin.med101.space'}  # admin.med101.space = the admin portal host

Q_PAT = re.compile(r'^(\d+)\.\s+(.*)$')
OPT_PAT = re.compile(r'^([A-D])\.\s+(.*)$')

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


def slugify(s):
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')


def github_read_json(path):
    """Returns (data, sha). Reads through the blob API because the contents
    API returns no content for files over 1 MB, which some semesters are."""
    repo = os.environ.get('GITHUB_REPO', 'Itzzarp16/Med101')
    branch = os.environ.get('GITHUB_BRANCH', 'react-rebuild')
    headers = {'Authorization': f"Bearer {os.environ['GITHUB_TOKEN']}", 'Accept': 'application/vnd.github+json'}
    meta = requests.get(f'https://api.github.com/repos/{repo}/contents/{path}',
                        headers=headers, params={'ref': branch}, timeout=20)
    meta.raise_for_status()
    sha = meta.json()['sha']
    blob = requests.get(f'https://api.github.com/repos/{repo}/git/blobs/{sha}', headers=headers, timeout=20)
    blob.raise_for_status()
    return json.loads(base64.b64decode(blob.json()['content']).decode('utf-8')), sha


def github_write_json(path, data, sha, message):
    """Fails (409) if the file changed since it was read, so nothing is overwritten."""
    repo = os.environ.get('GITHUB_REPO', 'Itzzarp16/Med101')
    branch = os.environ.get('GITHUB_BRANCH', 'react-rebuild')
    content = json.dumps(data, ensure_ascii=False, indent=2) + '\n'
    requests.put(f'https://api.github.com/repos/{repo}/contents/{path}', headers={
        'Authorization': f"Bearer {os.environ['GITHUB_TOKEN']}", 'Accept': 'application/vnd.github+json',
    }, json={
        'message': message,
        'content': base64.b64encode(content.encode('utf-8')).decode('ascii'),
        'sha': sha,
        'branch': branch,
    }, timeout=20).raise_for_status()


def edit_question(body):
    """Fixes one question and commits it to GitHub. A question that still lives
    in Firestore (a PDF upload) has its whole subtopic copied into the semester
    JSON first, and `moved` tells the app to ignore the old Firestore copy.
    Firestore is only read, never written."""
    if not os.environ.get('GITHUB_TOKEN'):
        return 503, {'error': 'GitHub is not configured yet. Add GITHUB_TOKEN in Vercel Environment Variables.'}

    original = body.get('original') or {}
    main_subject = body.get('mainSubject')
    old_q, old_s = original.get('q'), original.get('s') or ''
    q, options, c = body.get('q'), body.get('o'), body.get('c')
    if not main_subject or not old_q:
        return 400, {'error': 'Missing the question to edit.'}
    if (not isinstance(q, str) or not q.strip() or not isinstance(options, list) or len(options) < 2
            or not all(isinstance(o, str) and o.strip() for o in options)
            or not isinstance(c, int) or not 0 <= c < len(options)):
        return 400, {'error': 'The question, every option and the correct answer are required.'}
    fixed = {'q': q.strip(), 'o': [o.strip() for o in options], 'c': c}

    def matches(item):
        return item.get('q') == old_q and (item.get('s') or '') == old_s

    try:
        db = firestore.client()
        for semester_id in ('y1s1', 'y1s2', 'y2s1', 'y2s2'):
            path = f'public/data/{semester_id}.json'
            data, sha = github_read_json(path)
            moved = data.get('moved', {})

            snap = db.collection('uploadedQuestions').document(semester_id).get()
            uploads = (snap.to_dict() or {}).get('subjects', {}) if snap.exists else {}
            upload, uploaded_ms = None, 0
            for u in uploads.values():
                stamp = u.get('updatedAt')
                ms = int(stamp.timestamp() * 1000) if stamp else 0
                name = u.get('subtopic')
                if name in moved and ms <= moved[name]:
                    continue  # already copied into the JSON file
                if u.get('mainSubject') == main_subject and any(matches(x) for x in u.get('questions', [])):
                    upload, uploaded_ms = u, ms
                    break

            if upload:
                name = upload['subtopic']
                incoming = upload.get('questions', [])
                texts = {x.get('q') for x in incoming}
                data['questions'] = [
                    x for x in data.get('questions', [])
                    if not (x.get('s') == name and (x.get('m') or x.get('q') in texts))
                ] + [dict(x, m=1) for x in incoming]
                data.setdefault('subjectGroup', {})[name] = main_subject
                meta = data.setdefault('subjectMeta', {}).setdefault(name, {})
                meta['emoji'] = upload.get('subtopicEmoji') or meta.get('emoji', '📖')
                meta['desc'] = upload.get('subtopicDesc') or meta.get('desc', '')
                meta.setdefault('accent', 'var(--cyan)')
                if uploaded_ms:
                    meta['addedAt'] = datetime.fromtimestamp(uploaded_ms / 1000, timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
                data.setdefault('moved', {})[name] = uploaded_ms

            group = data.get('subjectGroup', {})
            found = [x for x in data.get('questions', [])
                     if matches(x) and group.get(old_s, main_subject) == main_subject]
            if not found:
                continue
            for x in found:
                x.update(fixed)
            github_write_json(path, data, sha, f'Fix question: {main_subject} ({semester_id})')
            return 200, {'success': True, 'semesterId': semester_id}
    except requests.HTTPError as exc:
        if exc.response is not None and exc.response.status_code == 409:
            return 409, {'error': 'The file changed while saving. Please try again.'}
        return 502, {'error': f'GitHub rejected the change: {str(exc)[:220]}'}
    except Exception as exc:
        return 502, {'error': f'Could not save the question: {str(exc)[:220]}'}

    return 404, {'error': 'Question not found. If you just edited it, wait for the deployment to finish and reload.'}


def github_upsert_questions(semester_id, main_subject, subtopic, questions_out, emoji, desc):
    """Commits the parsed questions into public/data/{semesterId}.json
    on GitHub, replacing any previously-uploaded batch for this same
    subtopic (matched by the .s field) - re-uploading a corrected PDF
    for the same subtopic overwrites rather than duplicates, same
    behavior as the Firestore path. Raises on any failure - the caller
    catches and reports it."""
    path = f'public/data/{semester_id}.json'
    data, sha = github_read_json(path)

    # Replace this subtopic's questions wholesale (drop the old batch,
    # append the new one) rather than appending on top of stale data.
    data['questions'] = [q for q in data.get('questions', []) if q.get('s') != subtopic] + questions_out
    data.setdefault('subjectGroup', {})[subtopic] = main_subject
    existing_meta = data.setdefault('subjectMeta', {}).get(subtopic, {})
    data['subjectMeta'][subtopic] = {
        'emoji': emoji or existing_meta.get('emoji', '📖'),
        'desc': desc or existing_meta.get('desc', ''),
        'accent': existing_meta.get('accent', 'var(--cyan)'),
        # When these questions were added; the dashboard shows the newest per subject.
        'addedAt': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
    }

    github_write_json(path, data, sha, f'Upload questions: {subtopic} ({main_subject}, {semester_id})')


EXPECTED_LETTERS = ('A', 'B', 'C', 'D')


def _malformed_reason(stem, options):
    if not stem:
        return 'question text is empty (numbering matched but no stem text followed)'
    missing = [l for l in EXPECTED_LETTERS if l not in options]
    if missing:
        found = len(options)
        return f'only {found} option(s) detected, missing {", ".join(missing)}'
    extra = [l for l in options if l not in EXPECTED_LETTERS]
    if extra:
        return f'unexpected option label(s): {", ".join(extra)}'
    return 'unrecognized structure'


def parse_pdf_bytes(pdf_bytes):
    """Returns (questions, malformed, total_q_matches).

    questions: list of {'num', 'q', 'o': [...exactly 4 options, A-D order], 'c': index-or-None}
    malformed: list of {'num', 'reason'} for questions whose numbering matched
      but which didn't resolve to a clean stem + exactly options A-D (e.g. a
      layout that broke the option-lettering regex, a stray page-break, etc.)
    total_q_matches: how many times the "N. text" numbering pattern matched at
      all, across the whole document - if this is 0 the PDF almost certainly
      isn't in the expected format at all, as opposed to being in the right
      format but hitting parse edge cases.
    """
    doc = fitz.open(stream=pdf_bytes, filetype='pdf')
    questions = []
    malformed = []
    total_q_matches = 0
    current_q = None

    def flush():
        nonlocal current_q
        if current_q is None:
            return
        stem = ' '.join(current_q['stem']).strip().rstrip(':').strip()
        has_all_options = all(l in current_q['options'] for l in EXPECTED_LETTERS) \
            and len(current_q['options']) == len(EXPECTED_LETTERS)
        if not stem or not has_all_options:
            malformed.append({
                'num': current_q['num'],
                'reason': _malformed_reason(stem, current_q['options']),
            })
        else:
            # Build options in fixed A-D order (not PDF encounter order) -
            # if a layout ever interleaves options oddly (e.g. two-column
            # pages), encounter order can differ from letter order, which
            # would silently point 'c' (a positional index) at the wrong
            # option. Keying strictly off the letter avoids that.
            opts = []
            correct = None
            for i, letter in enumerate(EXPECTED_LETTERS):
                o = current_q['options'][letter]
                opts.append(' '.join(o['text']).strip())
                if o['correct']:
                    correct = i
            questions.append({'num': current_q['num'], 'q': stem, 'o': opts, 'c': correct})
        current_q = None

    for page in doc:
        d = page.get_text('dict')

        yellow_rects = []
        for dr in page.get_drawings():
            fill = dr.get('fill')
            if fill and len(fill) == 3:
                r, g, b = fill
                if r > 0.9 and g > 0.9 and b < 0.3:
                    yellow_rects.append(dr['rect'])

        def overlaps_yellow(bbox):
            y0, y1 = bbox[1], bbox[3]
            return any(y0 < yr.y1 and y1 > yr.y0 for yr in yellow_rects)

        lines = []
        for block in d['blocks']:
            for line in block.get('lines', []):
                text = ''.join(span['text'] for span in line['spans']).strip()
                if text:
                    lines.append({'text': text, 'bbox': line['bbox']})

        for line in lines:
            text = line['text']
            qm = Q_PAT.match(text)
            om = OPT_PAT.match(text)
            if qm:
                flush()
                total_q_matches += 1
                current_q = {'num': qm.group(1), 'stem': [qm.group(2)], 'options': {}, 'order': []}
            elif om and current_q is not None:
                letter = om.group(1)
                current_q['options'][letter] = {
                    'text': [om.group(2)],
                    'correct': overlaps_yellow(line['bbox']),
                }
                current_q['order'].append(letter)
            elif current_q is not None:
                if current_q['order']:
                    current_q['options'][current_q['order'][-1]]['text'].append(text)
                else:
                    current_q['stem'].append(text)
        flush()

    return questions, malformed, total_q_matches



def has_second_factor(decoded):
    """Admin actions need a token from a sign-in that used the authenticator
    app (two-step login). Plain password / Google-only sessions are refused."""
    return (decoded.get('firebase') or {}).get('sign_in_second_factor') == 'totp'


ANSWER_KEY_SEMESTERS = {
    'y1s1': 'semester-1', 'y1s2': 'semester-2',
    'y2s1': 'semester-3', 'y2s2': 'semester-4',
    'y3s1': 'semester-5', 'y3s2': 'semester-6',
}
ANSWER_KEY_MANIFEST = 'public/answer-keys/manifest.json'


def publish_answer_key(body):
    """Use this existing function to publish a PDF into the GitHub static folder."""
    semester_id = body.get('semesterId')
    subject = ' '.join(str(body.get('subject') or '').split())[:120]
    upload_id = str(body.get('uploadId') or '')
    try:
        chunk_count = int(body.get('chunkCount') or 0)
    except (TypeError, ValueError):
        chunk_count = 0
    if semester_id not in ANSWER_KEY_SEMESTERS:
        return 400, {'error': 'Choose one of the six valid semesters.'}
    if not subject or not re.fullmatch(r'[0-9]+-[a-z0-9]+', upload_id) or not 1 <= chunk_count <= 30:
        return 400, {'error': 'Semester, subject, and a valid PDF upload are required.'}

    db = firestore.client()
    refs = [db.collection('pdfUploadChunks').document(f'{upload_id}_{i}') for i in range(chunk_count)]
    try:
        snapshots = [ref.get() for ref in refs]
        if not all(s.exists and (s.to_dict() or {}).get('uploadId') == upload_id for s in snapshots):
            return 400, {'error': 'The uploaded PDF chunks are incomplete. Please try again.'}
        pdf_bytes = base64.b64decode(''.join((s.to_dict() or {}).get('data', '') for s in snapshots), validate=True)
    except Exception:
        return 400, {'error': 'Could not reassemble the PDF upload. Please try again.'}
    finally:
        for ref in refs:
            try:
                ref.delete()
            except Exception:
                pass

    if not pdf_bytes.startswith(b'%PDF-'):
        return 400, {'error': 'The selected file is not a valid PDF.'}
    if len(pdf_bytes) > 15 * 1024 * 1024:
        return 413, {'error': 'PDFs must be 15 MB or smaller.'}
    token = os.environ.get('GITHUB_TOKEN')
    if not token:
        return 503, {'error': 'GitHub upload is not configured yet. Add GITHUB_TOKEN in Vercel Environment Variables.'}

    repo = os.environ.get('GITHUB_REPO', 'Itzzarp16/Med101')
    branch = os.environ.get('GITHUB_BRANCH', 'react-rebuild')
    folder = ANSWER_KEY_SEMESTERS[semester_id]
    slug = re.sub(r'[^a-z0-9]+', '-', subject.lower()).strip('-')[:90].strip('-')
    if not slug:
        return 400, {'error': 'Please enter a valid subject name.'}
    filename = slug + '.pdf'
    relative_path = f'public/answer-keys/{folder}/{filename}'
    root = f'https://api.github.com/repos/{repo}/contents/'
    headers = {'Authorization': f'Bearer {token}', 'Accept': 'application/vnd.github+json',
               'X-GitHub-Api-Version': '2022-11-28'}
    try:
        old_pdf_resp = requests.get(root + relative_path, headers=headers, params={'ref': branch}, timeout=25)
        if old_pdf_resp.status_code == 404:
            old_pdf = None
        else:
            old_pdf_resp.raise_for_status()
            old_pdf = old_pdf_resp.json()
        pdf_payload = {'message': f'Publish answer key: {subject} ({folder})',
                       'content': base64.b64encode(pdf_bytes).decode('ascii'), 'branch': branch}
        if old_pdf:
            pdf_payload['sha'] = old_pdf['sha']
        put_pdf = requests.put(root + relative_path, headers=headers, json=pdf_payload, timeout=45)
        put_pdf.raise_for_status()

        old_manifest_resp = requests.get(root + ANSWER_KEY_MANIFEST, headers=headers, params={'ref': branch}, timeout=25)
        if old_manifest_resp.status_code == 404:
            old_manifest, manifest = None, {'pdfs': []}
        else:
            old_manifest_resp.raise_for_status()
            old_manifest = old_manifest_resp.json()
            manifest = json.loads(base64.b64decode(old_manifest.get('content') or '').decode('utf-8'))
        if not isinstance(manifest, dict) or not isinstance(manifest.get('pdfs'), list):
            manifest = {'pdfs': []}
        public_path = '/' + relative_path.removeprefix('public/')
        item = {'semesterId': semester_id, 'subject': subject, 'filename': filename, 'path': public_path,
                'updatedAt': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}
        pdfs = [p for p in manifest['pdfs'] if not (
            p.get('semesterId') == semester_id and p.get('filename') == filename)]
        pdfs.append(item)
        order = list(ANSWER_KEY_SEMESTERS)
        pdfs.sort(key=lambda p: (order.index(p['semesterId']) if p.get('semesterId') in order else 99,
                                 p.get('subject', '').lower()))
        manifest_bytes = (json.dumps({'pdfs': pdfs}, ensure_ascii=False, indent=2) + '\n').encode('utf-8')
        manifest_payload = {'message': f'Update answer-key index: {subject} ({folder})',
                            'content': base64.b64encode(manifest_bytes).decode('ascii'), 'branch': branch}
        if old_manifest:
            manifest_payload['sha'] = old_manifest['sha']
        put_manifest = requests.put(root + ANSWER_KEY_MANIFEST, headers=headers, json=manifest_payload, timeout=45)
        put_manifest.raise_for_status()
    except requests.HTTPError as exc:
        detail = ''
        try:
            detail = exc.response.text[:220]
        except Exception:
            pass
        return 502, {'error': 'GitHub rejected the upload. Check GITHUB_TOKEN has Contents read/write permission. ' + detail}
    except Exception as exc:
        return 502, {'error': 'Could not publish the answer key to GitHub: ' + str(exc)[:220]}

    return 200, {'success': True, 'subject': subject, 'semesterId': semester_id, 'path': public_path,
                 'message': 'PDF committed to GitHub. It will appear after Vercel finishes deploying the new commit.'}


PDF_LINKS_FILE = 'public/medpdf/pdfs/links.json'
PDF_LINK_YEARS = ('1st Year', '2nd Year', '3rd Year', '4th Year')


def publish_pdf_link(body):
    """Add (or replace) one externally hosted PDF in public/medpdf/pdfs/links.json by committing
    to GitHub - for files too big for the repo. The /medpdf library lists it after the redeploy."""
    def clean(value, limit):
        return ' '.join(str(value or '').split())[:limit]

    year = clean(body.get('year'), 20)
    subject = clean(body.get('subject'), 80)
    name = clean(body.get('name'), 120)
    url = str(body.get('url') or '').strip()
    folders = [clean(part, 80) for part in str(body.get('folder') or '').split('/')]
    folders = [f for f in folders if f]

    if year not in PDF_LINK_YEARS:
        return 400, {'error': 'Choose a valid year.'}
    if not subject or not name:
        return 400, {'error': 'Subject and a name for the PDF are required.'}
    if '/' in subject or '/' in name:
        return 400, {'error': 'Subject and name cannot contain "/". Use the Folder box for sub-folders.'}
    if len(url) > 2000 or not re.fullmatch(r'https://[^\s]+', url):
        return 400, {'error': 'The link must start with https:// and contain no spaces.'}
    token = os.environ.get('GITHUB_TOKEN')
    if not token:
        return 503, {'error': 'GitHub upload is not configured yet. Add GITHUB_TOKEN in Vercel Environment Variables.'}

    repo = os.environ.get('GITHUB_REPO', 'Itzzarp16/Med101')
    branch = os.environ.get('GITHUB_BRANCH', 'react-rebuild')
    path = '/'.join([year, subject, *folders, name])
    api = f'https://api.github.com/repos/{repo}/contents/{PDF_LINKS_FILE}'
    headers = {'Authorization': f'Bearer {token}', 'Accept': 'application/vnd.github+json',
               'X-GitHub-Api-Version': '2022-11-28'}
    try:
        old_resp = requests.get(api, headers=headers, params={'ref': branch}, timeout=25)
        if old_resp.status_code == 404:
            old, data = None, {}
        else:
            old_resp.raise_for_status()
            old = old_resp.json()
            data = json.loads(base64.b64decode(old.get('content') or '').decode('utf-8'))
        if not isinstance(data, dict):
            data = {}
        links = data.get('links') if isinstance(data.get('links'), list) else []
        replaced = any(str(l.get('path', '')).lower() == path.lower() for l in links if isinstance(l, dict))
        links = [l for l in links if isinstance(l, dict) and str(l.get('path', '')).lower() != path.lower()]
        links.append({'path': path, 'url': url})
        links.sort(key=lambda l: str(l.get('path', '')).lower())
        data['links'] = links
        content = (json.dumps(data, ensure_ascii=False, indent=2) + '\n').encode('utf-8')
        payload = {'message': f'{"Update" if replaced else "Add"} PDF link: {path}',
                   'content': base64.b64encode(content).decode('ascii'), 'branch': branch}
        if old:
            payload['sha'] = old['sha']
        requests.put(api, headers=headers, json=payload, timeout=45).raise_for_status()
    except requests.HTTPError as exc:
        detail = ''
        try:
            detail = exc.response.text[:220]
        except Exception:
            pass
        return 502, {'error': 'GitHub rejected the change. Check GITHUB_TOKEN has Contents read/write permission. ' + detail}
    except Exception as exc:
        return 502, {'error': 'Could not save the link to GitHub: ' + str(exc)[:220]}

    return 200, {'success': True, 'path': path, 'replaced': replaced, 'links': links,
                 'message': 'Saved to GitHub. It will appear in the PDF library once Vercel finishes redeploying (about a minute).'}


def manage_pdf_links(body):
    """List ('pdfLinkList') or remove ('pdfLinkRemove') entries of public/medpdf/pdfs/links.json,
    read straight from GitHub so the admin sees the real current state. Removing only deletes the
    entry from the library - the file stays wherever it is hosted."""
    token = os.environ.get('GITHUB_TOKEN')
    if not token:
        return 503, {'error': 'GitHub upload is not configured yet. Add GITHUB_TOKEN in Vercel Environment Variables.'}
    repo = os.environ.get('GITHUB_REPO', 'Itzzarp16/Med101')
    branch = os.environ.get('GITHUB_BRANCH', 'react-rebuild')
    api = f'https://api.github.com/repos/{repo}/contents/{PDF_LINKS_FILE}'
    headers = {'Authorization': f'Bearer {token}', 'Accept': 'application/vnd.github+json',
               'X-GitHub-Api-Version': '2022-11-28'}
    try:
        resp = requests.get(api, headers=headers, params={'ref': branch}, timeout=25)
        if resp.status_code == 404:
            old, data = None, {}
        else:
            resp.raise_for_status()
            old = resp.json()
            data = json.loads(base64.b64decode(old.get('content') or '').decode('utf-8'))
        if not isinstance(data, dict):
            data = {}
        links = [l for l in (data.get('links') if isinstance(data.get('links'), list) else [])
                 if isinstance(l, dict) and l.get('path') and l.get('url')]
        links.sort(key=lambda l: str(l['path']).lower())
        if body.get('uploadType') == 'pdfLinkList':
            return 200, {'links': links}

        path = ' '.join(str(body.get('path') or '').split())
        kept = [l for l in links if str(l['path']).lower() != path.lower()]
        if not path or len(kept) == len(links):
            return 404, {'error': 'That link was not found - it may already be removed.', 'links': links}
        data['links'] = kept
        content = (json.dumps(data, ensure_ascii=False, indent=2) + '\n').encode('utf-8')
        payload = {'message': f'Remove PDF link: {path}',
                   'content': base64.b64encode(content).decode('ascii'), 'branch': branch}
        if old:
            payload['sha'] = old['sha']
        requests.put(api, headers=headers, json=payload, timeout=45).raise_for_status()
    except requests.HTTPError as exc:
        detail = ''
        try:
            detail = exc.response.text[:220]
        except Exception:
            pass
        return 502, {'error': 'GitHub rejected the change. Check GITHUB_TOKEN has Contents read/write permission. ' + detail}
    except Exception as exc:
        return 502, {'error': 'Could not update the links on GitHub: ' + str(exc)[:220]}

    return 200, {'success': True, 'path': path, 'links': kept,
                 'message': 'Removed. It disappears from the PDF library once Vercel finishes redeploying (about a minute).'}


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
            length = int(self.headers.get('Content-Length', 0) or 0)
            raw = self.rfile.read(length) if length else b'{}'
            body = json.loads(raw or b'{}')
        except Exception:
            return self._send(400, {'error': 'Invalid JSON body.'})

        try:
            _init_admin()
            decoded = fb_auth.verify_id_token(m.group(1))
        except Exception as e:
            return self._send(401, {'error': f'Invalid or expired session: {e}'})

        email = decoded.get('email')
        if email not in ADMIN_EMAILS:
            return self._send(403, {'error': 'Admin access required.'})
        if not has_second_factor(decoded):
            return self._send(403, {'error': 'Two-step login required. Sign out, sign back in and enter your authenticator code.'})

        if body.get('uploadType') == 'editQuestion':
            status, result = edit_question(body)
            return self._send(status, result)

        if body.get('uploadType') == 'answerKey':
            status, result = publish_answer_key(body)
            return self._send(status, result)

        if body.get('uploadType') == 'pdfLink':
            status, result = publish_pdf_link(body)
            return self._send(status, result)

        if body.get('uploadType') in ('pdfLinkList', 'pdfLinkRemove'):
            status, result = manage_pdf_links(body)
            return self._send(status, result)

        save_method = body.get('saveMethod') or 'firestore'
        if save_method not in ('firestore', 'github'):
            return self._send(400, {'error': "saveMethod must be 'firestore' or 'github'."})

        semester_id = body.get('semesterId')
        main_subject = body.get('mainSubject')
        subtopic = body.get('subtopic')
        upload_id = body.get('uploadId')
        chunk_count = body.get('chunkCount')
        emoji = body.get('emoji') or '📖'
        desc = body.get('desc') or ''

        if not semester_id or not main_subject or not subtopic or not upload_id or not chunk_count:
            return self._send(400, {'error': 'semesterId, mainSubject, subtopic, uploadId, and chunkCount are all required.'})

        # The PDF arrives as base64 chunks in Firestore (pdfUploadChunks/
        # {uploadId}_{index}) rather than directly in the request body -
        # see uploadQuestions.js for why: Vercel caps a serverless
        # function's request body at 4.5MB, which a base64-encoded PDF of
        # any real size blows straight through, and Firebase Storage
        # (the other obvious fix) requires the Blaze plan, which this
        # project isn't on. Firestore has no such ceiling per-upload -
        # each doc just needs to stay under its own ~1MiB field limit,
        # which is why the client splits into chunks in the first place.
        db_client = firestore.client()
        chunk_refs = [db_client.collection('pdfUploadChunks').document(f'{upload_id}_{i}') for i in range(int(chunk_count))]
        try:
            chunk_snaps = [ref.get() for ref in chunk_refs]
            if not all(s.exists for s in chunk_snaps):
                return self._send(400, {'error': 'Uploaded file chunks were not found - please try uploading again.'})
            pdf_b64 = ''.join(s.to_dict()['data'] for s in chunk_snaps)
            pdf_bytes = base64.b64decode(pdf_b64)
        except Exception as e:
            return self._send(500, {'error': f'Could not reassemble the uploaded file: {e}'})
        finally:
            # Best-effort cleanup - these chunks only ever existed to get
            # the file here once. Not fatal if it fails.
            for ref in chunk_refs:
                try:
                    ref.delete()
                except Exception:
                    pass

        try:
            parsed, malformed, total_q_matches = parse_pdf_bytes(pdf_bytes)
        except Exception as e:
            return self._send(500, {'error': f'Could not parse PDF: {e}'})

        if total_q_matches == 0:
            return self._send(422, {
                'error': "No numbered questions were detected anywhere in this PDF. This parser only "
                         "matches questions written as 'N. question text' - if this PDF uses a "
                         "different numbering or layout, it isn't a match for this parser at all "
                         "(see the format note at the top of upload-questions.py)."
            })

        incomplete = [q['num'] for q in parsed if q['c'] is None]
        questions_out = [
            {'s': subtopic, 'q': q['q'], 'o': q['o'], 'c': q['c']}
            for q in parsed if q['c'] is not None
        ]

        if not questions_out:
            error = 'Questions were found but none could be saved: '
            reasons = []
            if incomplete:
                reasons.append(f'{len(incomplete)} had no detectable highlighted answer')
            if malformed:
                reasons.append(f'{len(malformed)} had a structural problem (see malformedQuestions)')
            return self._send(422, {
                'error': error + '; '.join(reasons) + '.',
                'incompleteQuestionNumbers': incomplete,
                'malformedQuestions': malformed,
            })

        try:
            if save_method == 'github':
                # Zero Firestore usage - commits straight into the
                # static JSON file. Requires GITHUB_TOKEN to be set;
                # a missing/invalid token raises here and is reported
                # to the admin rather than silently falling back.
                github_upsert_questions(semester_id, main_subject, subtopic, questions_out, emoji, desc)
            else:
                db = firestore.client()
                # One document PER SEMESTER (not per upload) - the client
                # reads uploadedQuestions/{semesterId} directly by ID, so
                # this keeps the app's read cost fixed at exactly one doc
                # per active semester no matter how many subtopics get
                # uploaded over time. Read-merge-write here (instead of a
                # dotted-field-path merge) so re-uploading one subtopic
                # only touches its own entry, leaving every other
                # previously-uploaded subtopic in this semester untouched.
                sem_ref = db.collection('uploadedQuestions').document(semester_id)
                sem_snap = sem_ref.get()
                subjects = (sem_snap.to_dict() or {}).get('subjects', {}) if sem_snap.exists else {}
                subtopic_key = slugify(subtopic)
                subjects[subtopic_key] = {
                    'mainSubject': main_subject,
                    'subtopic': subtopic,
                    'subtopicEmoji': emoji,
                    'subtopicDesc': desc,
                    'questions': questions_out,
                    'updatedAt': firestore.SERVER_TIMESTAMP,
                    'uploadedBy': email,
                }
                sem_ref.set({'subjects': subjects}, merge=False)
        except Exception as e:
            dest = 'GitHub' if save_method == 'github' else 'Firestore'
            return self._send(500, {'error': f'Could not save to {dest}: {e}'})

        return self._send(200, {
            'success': True,
            'saveMethod': save_method,
            'savedCount': len(questions_out),
            'skippedCount': len(incomplete) + len(malformed),
            'incompleteQuestionNumbers': incomplete,
            'malformedQuestions': malformed,
        })
