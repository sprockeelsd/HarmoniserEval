#!/usr/bin/env python3
"""Serves the rating site and records the ratings (see README.md).

- GET  /                      the site (static/)
- GET  /api/ratings?participant=X   {harmonisation id: {"rating", "comment"}} already given by participant X
- POST /api/rate                    {"participant", "harmonisation", "rating" and/or "comment"}: records what is given,
                                    in place of that participant's earlier rating or comment of the same harmonisation

Participants are anonymous: the id is a random code the browser makes on the first visit (static/app.js). Nothing else
identifies them; in particular no IP address is stored or logged.

ratings.csv holds one row per participant and harmonisation, with the system and run from key.json (the browser never
sees them): participant, piece, harmonisation, system, run, rating, comment, time. The rating is one of CHOICES, or
empty where the participant only wrote a comment. Files from before the ids (a "rater" column) are read as they are and
written back with the new header.

Python 3 standard library only. Usage: python3 server.py [--port 8000] [--host 127.0.0.1] [--ratings ratings.csv]
(--host 0.0.0.0 lets other machines open it; --ratings puts the ratings file elsewhere, as the Docker image does.)
"""
import argparse
import csv
import json
import os
import re
import sys
import threading
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

HERE = Path(__file__).resolve().parent
STATIC = HERE / 'static'
RATINGS = HERE / 'ratings.csv'
COLUMNS = ['participant', 'piece', 'harmonisation', 'system', 'run', 'rating', 'comment', 'time']
CHOICES = ('very good', 'good', 'average', 'below average', 'bad')
MAX_COMMENT = 5000
PARTICIPANT = re.compile(r'[0-9a-f]{16,64}')

with open(HERE / 'key.json') as f:
    KEY = json.load(f)
LOCK = threading.Lock()


def read_ratings():
    if not RATINGS.exists():
        return []
    with open(RATINGS, newline='') as f:
        rows = list(csv.DictReader(f))
    for row in rows:
        if 'participant' not in row:
            row['participant'] = row.pop('rater', '')
    return rows


def record(participant, harmonisation, changes):
    """Writes the rating and/or comment in changes into the participant's row for the harmonisation (made if there is none);
    the file is replaced whole."""
    entry = KEY[harmonisation]
    with LOCK:
        rows = read_ratings()
        row = next((r for r in rows if (r['participant'], r['harmonisation']) == (participant, harmonisation)), None)
        if row is None:
            row = {'participant': participant, 'piece': entry['piece'], 'harmonisation': harmonisation, 'system': entry['system'],
                   'run': entry['run'], 'rating': '', 'comment': ''}
            rows.append(row)
        row.update(changes, time=datetime.now(timezone.utc).isoformat(timespec='seconds'))
        temporary = RATINGS.with_suffix('.tmp')
        with open(temporary, 'w', newline='') as f:
            writer = csv.DictWriter(f, fieldnames=COLUMNS, restval='')
            writer.writeheader()
            writer.writerows(rows)
        os.replace(temporary, RATINGS)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC), **kwargs)

    def send_json(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(data)

    def end_headers(self):
        if not self.path.startswith('/api/'):
            self.send_header('Cache-Control', 'no-cache')  # a rebuilt pieces.json is picked up on reload
        super().end_headers()

    def list_directory(self, path):
        self.send_error(HTTPStatus.NOT_FOUND)

    def do_GET(self):
        url = urlparse(self.path)
        if url.path == '/api/ratings':
            participant = parse_qs(url.query).get('participant', [''])[0]
            if not PARTICIPANT.fullmatch(participant):
                return self.send_json(HTTPStatus.BAD_REQUEST, {'error': 'bad request'})
            given = {r['harmonisation']: {'rating': r['rating'], 'comment': r.get('comment', '')}
                     for r in read_ratings() if r['participant'] == participant}
            return self.send_json(HTTPStatus.OK, given)
        if url.path.startswith('/api/'):
            return self.send_json(HTTPStatus.NOT_FOUND, {'error': 'unknown'})
        return super().do_GET()

    def do_POST(self):
        if urlparse(self.path).path != '/api/rate':
            return self.send_json(HTTPStatus.NOT_FOUND, {'error': 'unknown'})
        try:
            body = json.loads(self.rfile.read(min(int(self.headers.get('Content-Length', 0)), 10000)))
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

    def log_message(self, format, *args):
        """Saves and errors only, and without the client's address (the participants are anonymous)."""
        if getattr(self, 'command', None) == 'POST' or (len(args) > 1 and str(args[1])[:1] in '45'):
            sys.stderr.write(f'[{self.log_date_time_string()}] {format % args}\n')


def main():
    global RATINGS
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--port', type=int, default=8000)
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--ratings', type=Path, default=RATINGS, help='the ratings file (default: ratings.csv here)')
    args = parser.parse_args()
    RATINGS = args.ratings.resolve()
    if not os.access(RATINGS.parent, os.W_OK):  # found now rather than at the first participant's first rating
        parser.error(f'cannot write in {RATINGS.parent}')
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f'Rating site: http://{"localhost" if args.host in ("127.0.0.1", "0.0.0.0") else args.host}:{args.port}/'
          f'  (ratings go to {RATINGS}; Ctrl+C to stop)', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
