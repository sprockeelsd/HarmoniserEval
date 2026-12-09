#!/usr/bin/env python3
"""Serves the rating site and records the ratings (see README.md).

- GET  /                            the site (static/)
- GET  /api/ratings?participant=X   {harmonisation id: {"rating", "comment"}} already given by participant X
- POST /api/rate                    {"participant", "harmonisation", "rating" and/or "comment"}: records what is given,
                                    in place of that participant's earlier rating or comment of the same harmonisation

The administrator page (static/admin/, at /admin/) shows the results. Its data needs a login, set by the ADMIN_USER and
ADMIN_PASSWORD environment variables; without them it is disabled.
- POST /api/admin/login             {"user", "password"}: starts a session, kept in a cookie. After 10 failed logins in
                                    10 minutes, no login is accepted until the oldest of them is 10 minutes old.
- POST /api/admin/logout
- POST /api/admin/delete            {"participant"}: moves every rating and comment of that participant to deleted.csv
- POST /api/admin/restore           {"participant"}: moves them back
- GET  /api/admin/data              the pieces, the system and run of every harmonisation, every rating, and the deleted
                                    rows
- GET  /api/admin/ratings.csv       the ratings file, to download

Participants are anonymous: the id is a random code the browser makes on the first visit (static/app.js). Nothing else
identifies them; in particular no IP address is stored or logged.

ratings.csv holds one row per participant and harmonisation, with the system and run from key.json (the browser never
sees them): participant, piece, harmonisation, system, run, rating, comment, time. The rating is one of CHOICES, or
empty where the participant only wrote a comment. Files from before the ids (a "rater" column) are read as they are and
written back with the new header. deleted.csv, next to it, holds the rows of the deleted participants, with one more
column: the time of the deletion.

Python 3 standard library only. Usage: python3 server.py [--port 8000] [--host 127.0.0.1] [--ratings ratings.csv]
(--host 0.0.0.0 lets other machines open it; --ratings puts the ratings file, and deleted.csv with it, elsewhere, as the
Docker image does.)
"""
import argparse
import csv
import hmac
import json
import os
import re
import secrets
import sys
import threading
import time
from collections import deque
from datetime import datetime, timezone
from http import HTTPStatus
from http.cookies import CookieError, SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

HERE = Path(__file__).resolve().parent
STATIC = HERE / 'static'
RATINGS = HERE / 'ratings.csv'
DELETED = HERE / 'deleted.csv'  # next to RATINGS (main)
COLUMNS = ['participant', 'piece', 'harmonisation', 'system', 'run', 'rating', 'comment', 'time']
DELETED_COLUMNS = COLUMNS + ['deleted']
CHOICES = ('very good', 'good', 'average', 'below average', 'bad')
MAX_COMMENT = 5000
PARTICIPANT = re.compile(r'[0-9a-f]{16,64}')

ADMIN_USER = os.environ.get('ADMIN_USER', '')
ADMIN_PASSWORD = os.environ.get('ADMIN_PASSWORD', '')
SESSION_SECONDS = 8 * 3600
MAX_FAILURES = 10  # failed logins accepted in FAILURE_WINDOW seconds
FAILURE_WINDOW = 600

with open(HERE / 'key.json') as f:
    KEY = json.load(f)
with open(STATIC / 'pieces.json') as f:
    PIECES = [{'id': piece['id'], 'key': piece['key']} for piece in json.load(f)['pieces']]
LOCK = threading.Lock()  # the ratings and deleted files
ADMIN_LOCK = threading.Lock()  # SESSIONS and FAILURES
SESSIONS = {}  # session token -> time.monotonic() at which it ends; in memory only: a restart logs the administrator out
FAILURES = deque()  # time.monotonic() of each recent failed login


def read_rows(path):
    """The rows of the ratings or the deleted file (none before the file is first written). The "rater" column of the
    first version's files is read as "participant"."""
    if not path.exists():
        return []
    with open(path, newline='') as f:
        rows = list(csv.DictReader(f))
    for row in rows:
        if 'participant' not in row:
            row['participant'] = row.pop('rater', '')
    return rows


def write_rows(path, columns, rows):
    """Replaces the file with rows, through a temporary file so that a crash never leaves half a file. Called with LOCK
    held."""
    temporary = path.with_suffix('.tmp')
    with open(temporary, 'w', newline='') as f:
        writer = csv.DictWriter(f, fieldnames=columns, restval='')
        writer.writeheader()
        writer.writerows(rows)
    os.replace(temporary, path)


def timestamp():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def record(participant, harmonisation, changes):
    """Writes the rating and/or comment in changes into the participant's row for the harmonisation (made if there is none);
    the file is replaced whole."""
    entry = KEY[harmonisation]
    with LOCK:
        rows = read_rows(RATINGS)
        row = next((r for r in rows if (r['participant'], r['harmonisation']) == (participant, harmonisation)), None)
        if row is None:
            row = {'participant': participant, 'piece': entry['piece'], 'harmonisation': harmonisation, 'system': entry['system'],
                   'run': entry['run'], 'rating': '', 'comment': ''}
            rows.append(row)
        row.update(changes, time=timestamp())
        write_rows(RATINGS, COLUMNS, rows)


def remove(participant):
    """Moves every row of the participant from the ratings file to the deleted file, with the time of the deletion; the
    number of rows moved. The deleted file is written first, so that a crash in between leaves the rows in both files,
    never in neither."""
    with LOCK:
        rows = read_rows(RATINGS)
        moved = [r for r in rows if r['participant'] == participant]
        if moved:
            deleted = timestamp()
            write_rows(DELETED, DELETED_COLUMNS, read_rows(DELETED) + [dict(r, deleted=deleted) for r in moved])
            write_rows(RATINGS, COLUMNS, [r for r in rows if r['participant'] != participant])
    return len(moved)


def restore(participant):
    """Moves every row of the participant from the deleted file back to the ratings file; the number of rows moved. Where
    the participant has several rows of a harmonisation (they rated it again after the deletion, or were deleted twice),
    the latest is kept. The ratings file is written first, for the same reason as in remove."""
    with LOCK:
        deleted = read_rows(DELETED)
        moved = [r for r in deleted if r['participant'] == participant]
        if moved:
            rows = read_rows(RATINGS)
            latest = {}
            for r in moved + [r for r in rows if r['participant'] == participant]:
                if r['harmonisation'] not in latest or r['time'] > latest[r['harmonisation']]['time']:
                    latest[r['harmonisation']] = {column: r.get(column, '') for column in COLUMNS}
            write_rows(RATINGS, COLUMNS, [r for r in rows if r['participant'] != participant] + list(latest.values()))
            write_rows(DELETED, DELETED_COLUMNS, [r for r in deleted if r['participant'] != participant])
    return len(moved)


def admin_enabled():
    return bool(ADMIN_USER and ADMIN_PASSWORD)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC), **kwargs)

    def send_json(self, status, body, cookie=None):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        if cookie is not None:
            self.send_header('Set-Cookie', cookie)
        self.end_headers()
        self.wfile.write(data)

    def end_headers(self):
        if not self.path.startswith('/api/'):
            self.send_header('Cache-Control', 'no-cache')  # a rebuilt pieces.json is picked up on reload
        super().end_headers()

    def list_directory(self, path):
        self.send_error(HTTPStatus.NOT_FOUND)

    def read_body(self):
        """The request's JSON body (at most 10 kB); ValueError if it is not JSON."""
        length = max(0, min(int(self.headers.get('Content-Length', 0)), 10000))
        return json.loads(self.rfile.read(length))

    def do_GET(self):
        url = urlparse(self.path)
        if url.path == '/api/ratings':
            participant = parse_qs(url.query).get('participant', [''])[0]
            if not PARTICIPANT.fullmatch(participant):
                return self.send_json(HTTPStatus.BAD_REQUEST, {'error': 'bad request'})
            given = {r['harmonisation']: {'rating': r['rating'], 'comment': r.get('comment', '')}
                     for r in read_rows(RATINGS) if r['participant'] == participant}
            return self.send_json(HTTPStatus.OK, given)
        if url.path.startswith('/api/admin/'):
            if not admin_enabled():
                return self.send_json(HTTPStatus.SERVICE_UNAVAILABLE, {'error': 'no administrator login is set up'})
            if not self.logged_in():
                return self.send_json(HTTPStatus.UNAUTHORIZED, {'error': 'login required'})
            return self.admin_get(url.path)
        if url.path.startswith('/api/'):
            return self.send_json(HTTPStatus.NOT_FOUND, {'error': 'unknown'})
        return super().do_GET()

    def do_POST(self):
        path = urlparse(self.path).path
        if path == '/api/rate':
            return self.rate()
        if path.startswith('/api/admin/'):
            if not admin_enabled():
                return self.send_json(HTTPStatus.SERVICE_UNAVAILABLE, {'error': 'no administrator login is set up'})
            if path == '/api/admin/login':
                return self.admin_login()
            if path == '/api/admin/logout':
                return self.admin_logout()
            if not self.logged_in():
                return self.send_json(HTTPStatus.UNAUTHORIZED, {'error': 'login required'})
            if path == '/api/admin/delete':
                return self.admin_move(remove)
            if path == '/api/admin/restore':
                return self.admin_move(restore)
        return self.send_json(HTTPStatus.NOT_FOUND, {'error': 'unknown'})

    def rate(self):
        try:
            body = self.read_body()
            participant = body['participant']
            harmonisation = body['harmonisation']
            changes = {k: body[k] for k in ('rating', 'comment') if k in body}
        except (ValueError, KeyError, TypeError, AttributeError):
            return self.send_json(HTTPStatus.BAD_REQUEST, {'error': 'bad request'})
        if (not isinstance(participant, str) or not PARTICIPANT.fullmatch(participant)
                or not isinstance(harmonisation, str) or harmonisation not in KEY
                or not changes or changes.get('rating', CHOICES[0]) not in CHOICES
                or not isinstance(changes.get('comment', ''), str) or len(changes.get('comment', '')) > MAX_COMMENT):
            return self.send_json(HTTPStatus.BAD_REQUEST, {'error': 'bad request'})
        record(participant, harmonisation, changes)
        return self.send_json(HTTPStatus.OK, {'ok': True})

    # The administrator: a session token in a cookie that only the administrator's API receives, which scripts cannot
    # read (HttpOnly) and which other sites' pages cannot send (SameSite=Strict).

    def session_cookie(self, token, seconds):
        secure = '; Secure' if self.headers.get('X-Forwarded-Proto') == 'https' else ''  # behind an HTTPS proxy
        return f'admin={token}; Path=/api/admin/; Max-Age={seconds}; HttpOnly; SameSite=Strict{secure}'

    def session_token(self):
        try:
            cookie = SimpleCookie(self.headers.get('Cookie', ''))
        except CookieError:
            return ''
        return cookie['admin'].value if 'admin' in cookie else ''

    def logged_in(self):
        token = self.session_token()
        now = time.monotonic()
        with ADMIN_LOCK:
            for ended in [t for t, end in SESSIONS.items() if end <= now]:
                del SESSIONS[ended]
            return bool(token) and token in SESSIONS

    def admin_login(self):
        try:
            body = self.read_body()
            user, password = body['user'], body['password']
        except (ValueError, KeyError, TypeError):
            return self.send_json(HTTPStatus.BAD_REQUEST, {'error': 'bad request'})
        if not isinstance(user, str) or not isinstance(password, str):
            return self.send_json(HTTPStatus.BAD_REQUEST, {'error': 'bad request'})
        now = time.monotonic()
        token = None
        with ADMIN_LOCK:
            while FAILURES and FAILURES[0] <= now - FAILURE_WINDOW:
                FAILURES.popleft()
            if len(FAILURES) >= MAX_FAILURES:
                status = HTTPStatus.TOO_MANY_REQUESTS
            elif (hmac.compare_digest(user.encode(), ADMIN_USER.encode())
                  & hmac.compare_digest(password.encode(), ADMIN_PASSWORD.encode())):
                token = secrets.token_urlsafe(32)
                SESSIONS[token] = now + SESSION_SECONDS
                status = HTTPStatus.OK
            else:
                FAILURES.append(now)
                status = HTTPStatus.UNAUTHORIZED
        if token:
            return self.send_json(status, {'ok': True}, self.session_cookie(token, SESSION_SECONDS))
        error = 'too many failed logins: try again later' if status == HTTPStatus.TOO_MANY_REQUESTS else 'wrong login'
        return self.send_json(status, {'error': error})

    def admin_logout(self):
        token = self.session_token()
        with ADMIN_LOCK:
            SESSIONS.pop(token, None)
        return self.send_json(HTTPStatus.OK, {'ok': True}, self.session_cookie('', 0))

    def admin_move(self, move):
        """Deletes or restores (move: remove or restore) the participant named in the request. Any participant in the
        files can be, including the names of the first version's files, so the id is not checked against PARTICIPANT."""
        try:
            participant = self.read_body()['participant']
        except (ValueError, KeyError, TypeError):
            return self.send_json(HTTPStatus.BAD_REQUEST, {'error': 'bad request'})
        if not isinstance(participant, str):
            return self.send_json(HTTPStatus.BAD_REQUEST, {'error': 'bad request'})
        moved = move(participant)
        if not moved:
            return self.send_json(HTTPStatus.NOT_FOUND, {'error': 'no such participant'})
        return self.send_json(HTTPStatus.OK, {'ok': True, 'rows': moved})

    def admin_get(self, path):
        if path == '/api/admin/data':
            harmonisations = {h: {k: entry[k] for k in ('piece', 'system', 'run')} for h, entry in KEY.items()}
            return self.send_json(HTTPStatus.OK, {'pieces': PIECES, 'harmonisations': harmonisations,
                                                  'ratings': read_rows(RATINGS), 'deleted': read_rows(DELETED)})
        if path == '/api/admin/ratings.csv':
            data = RATINGS.read_bytes() if RATINGS.exists() else (','.join(COLUMNS) + '\r\n').encode()
            self.send_response(HTTPStatus.OK)
            self.send_header('Content-Type', 'text/csv; charset=utf-8')
            self.send_header('Content-Disposition', 'attachment; filename="ratings.csv"')
            self.send_header('Content-Length', str(len(data)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(data)
            return None
        return self.send_json(HTTPStatus.NOT_FOUND, {'error': 'unknown'})

    def log_message(self, format, *args):
        """Saves and errors only, and without the client's address (the participants are anonymous)."""
        if getattr(self, 'command', None) == 'POST' or (len(args) > 1 and str(args[1])[:1] in '45'):
            sys.stderr.write(f'[{self.log_date_time_string()}] {format % args}\n')


def main():
    global RATINGS, DELETED
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--port', type=int, default=8000)
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--ratings', type=Path, default=RATINGS, help='the ratings file (default: ratings.csv here)')
    args = parser.parse_args()
    RATINGS = args.ratings.resolve()
    DELETED = RATINGS.with_name('deleted.csv')
    if not os.access(RATINGS.parent, os.W_OK):  # found now rather than at the first participant's first rating
        parser.error(f'cannot write in {RATINGS.parent}')
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f'Rating site: http://{"localhost" if args.host in ("127.0.0.1", "0.0.0.0") else args.host}:{args.port}/'
          f'  (ratings go to {RATINGS}; Ctrl+C to stop)', flush=True)
    print(f'Administrator page: /admin/, login {ADMIN_USER}' if admin_enabled()
          else 'Administrator page disabled: set ADMIN_USER and ADMIN_PASSWORD to enable it', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
