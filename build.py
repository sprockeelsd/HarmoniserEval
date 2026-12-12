#!/usr/bin/env python3
"""Builds the rating site's data from the experiment's harmonisations (see README.md).

Writes:
- static/pieces.json: what the browser gets. For each piece, its harmonisations as ABC notation (the melody, with the
  chord names below it where the chord changes), under ids that do not say which system made them.
- key.json: which system made each harmonisation, with its chords. Read by server.py; never served.

Which harmonisations, for each piece:
- the composer's chords (instances/<piece>/original.csv);
- every system's default run (<system>/default.csv), and its info run (<system>/info.csv) where it gives other chords;
- one run of the random baseline (Random/runs/): the most typical one, the run whose four scores are closest to the mean
  of the 500 runs, each score measured in standard deviations.

How they are shown:
- only the scored span (../scoring.md): chords are cut to it, the melody stops at its end (the rest of the bar is a
  rest), and Mendelssohn's pickup note in bar 2 is shown without a chord, as for every system;
- four bars a line, each line starting with the number of its bar in the piece (not bar 1, as in printed scores);
- a chord's name is written where it starts; the same chord again right after it is not written again; N.C. marks
  where no chord sounds under a melody note;
- names are Roman numerals in the key of the piece, with the chord's quality only where the key does not imply it
  (see DEGREES). Inversions are never shown (only the composer's chords have them). The cadential six-four is written
  V64, by its bass; an applied dominant is V/x, without its seventh.
- the names are ABC chord symbols placed below the staff: abcjs centres them on their note and spaces the notes so that
  they do not run into each other. Their slash is a division slash (∕), as abcjs would read the part after a plain slash
  as a bass note and drop it.

Python 3 standard library only. Usage: python3 build.py [experiments folder]
The experiments folder (the one holding instances/, Random/ and every system's results) is found by looking up from
this file's folder; give it when this folder is somewhere else. Only build.py needs it: server.py runs on what
build.py writes.
"""
import csv
import hashlib
import json
import math
import re
import struct
import sys
from fractions import Fraction
from pathlib import Path

HERE = Path(__file__).resolve().parent


def experiments_folder():
    """The folder given on the command line, or the first one up from here that holds instances/ and results.md."""
    if len(sys.argv) > 1:
        return Path(sys.argv[1]).resolve()
    for folder in HERE.parents:
        if (folder / 'instances').is_dir() and (folder / 'results.md').is_file():
            return folder
    sys.exit('Experiments folder not found above ' + str(HERE) + ': give it, python3 build.py <folder>')


EXPERIMENTS = experiments_folder()
REPO = EXPERIMENTS.parent  # holds the DCML corpus, mozart_piano_sonatas

UNIT = Fraction(1, 8)  # the notation grid, in beats: a 32nd note
BAR = 32  # units in a 4/4 bar
BEAT = 8
BARS_PER_LINE = 4

# name: (ABC key, key name shown, tonic letter, mode, MIDI key signature (sharps, minor), scored span in beats from the
# start of bar 1 (../scoring.md), DCML notes file for the spelling of the melody, or None)
PIECES = {
    'K279': ('C', 'C major', 'C', 'major', (0, 0), (0, 47), 'K279-1'),
    'K284': ('D', 'D major', 'D', 'major', (2, 0), (0, 65), 'K284-1'),
    'K310': ('Am', 'A minor', 'A', 'minor', (0, 1), (0, 33), 'K310-1'),
    'Mendelssohn': ('E', 'E major', 'E', 'major', (4, 0), (8, 23), None),
}

# (system, run, file); {piece} is filled in. A system's runs are listed default first.
SYSTEMS = [
    ('Composer', '', 'instances/{piece}/original.csv'),
    ('Harmoniser', 'default', 'Harmoniser/default.csv'),
    ('Harmoniser', 'info', 'Harmoniser/info.csv'),
    ('AutoHarmonizer', 'default', 'AutoHarmonizer/default.csv'),
    ('AutoHarmonizer', 'info', 'AutoHarmonizer/info.csv'),
    ('AccoMontage2', 'default', 'AccoMontage2/default.csv'),
    ('AccoMontage2', 'info', 'AccoMontage2/info.csv'),
    ('ContextVectors', 'default', 'ContextVectors/default.csv'),
    ('ContextVectors', 'info', 'ContextVectors/info.csv'),
]
RANDOM_RUNS = EXPERIMENTS / 'Random' / 'runs'
SCORES = ('melody explained', 'identical chords', 'same function', 'progression score')

# ------------------------------------------------------------------ chord names

# How each degree of our model is written in a key, with the qualities its chord has there unless one is written:
# (written, triad, seventh chord).
# - Major: the major scale. The degrees borrowed from the minor keep their flat.
# - Minor: the natural minor (III, VI and VII are major), with the major V of the harmonic minor. Our model's raised
#   third, sixth and seventh degrees have no default: their quality is always written, and their sharp too unless the
#   chord is diminished (VII°, VII°7 and VIIø7 are the leading-tone chords, which the ° tells from the major VII).
DEGREES = {
    'major': {'I': ('I', 'M', 'maj7'), 'II': ('II', 'm', 'm7'), 'III': ('III', 'm', 'm7'), 'IV': ('IV', 'M', 'maj7'),
              'V': ('V', 'M', '7'), 'VI': ('VI', 'm', 'm7'), 'VII': ('VII', 'dim', 'ø7'),
              'bII': ('♭II', 'M', 'maj7'), 'bIII': ('♭III', 'M', 'maj7'), 'bVI': ('♭VI', 'M', 'maj7'),
              'bVII': ('♭VII', 'M', '7')},
    'minor': {'I': ('I', 'm', 'm7'), 'II': ('II', 'dim', 'ø7'), 'bIII': ('III', 'M', 'maj7'),
              'IV': ('IV', 'm', 'm7'), 'V': ('V', 'M', '7'), 'bVI': ('VI', 'M', 'maj7'), 'bVII': ('VII', 'M', '7'),
              'bII': ('♭II', 'M', 'maj7'), 'III': ('♯III', None, None), 'VI': ('♯VI', None, None),
              'VII': ('♯VII', None, None)},
}
SEVENTH_QUALITIES = {'7', 'maj7', 'm7', 'dim7', 'ø7', 'mmaj7', '9', 'b9'}
DIMINISHED = {'dim', 'dim7', 'ø7'}
# Written only where the key does not imply the quality.
EXPLICIT = {'M': 'maj', 'm': 'm', 'dim': '°', 'aug': '+', '7': 'dom7', 'maj7': 'maj7', 'm7': 'm7', 'dim7': '°7',
            'ø7': 'ø7', 'mmaj7': 'm(maj7)', '9': '9', 'b9': '7b9'}


def written(degree, quality, mode):
    """A degree's chord in a key: II for the minor II of a major key, II7 for its minor seventh, VIIm for a minor VII."""
    name, triad, seventh = DEGREES[mode].get(degree, (degree.replace('b', '♭'), None, None))
    if quality == (seventh if quality in SEVENTH_QUALITIES else triad):
        return name + ('7' if quality in SEVENTH_QUALITIES else '')
    if name.startswith('♯') and quality in DIMINISHED:
        name = name[1:]
    return name + EXPLICIT[quality]


def chord_name(degree, quality, mode):
    """A chord of our model (degree, quality) as shown: II, not IIm, in a major key; III, not bIII, in minor; V/IV."""
    if degree == 'Aug6':
        return 'Aug6'
    if degree == 'Vda':  # the cadential six-four: the tonic's notes over the dominant, named by its bass
        return 'V64' + written('I', quality, mode)[1:]
    if '/' in degree:  # an applied chord: its quality as in the key of the chord it leads to
        base, target = degree.split('/')
        target_name, target_triad, _ = DEGREES[mode][target]
        name = written(base, quality, 'major' if target_triad == 'M' else 'minor')
        if name == 'V7':  # an applied dominant is V/V, with or without its seventh
            name = 'V'
        return name + '/' + target_name
    return written(degree, quality, mode)


# ------------------------------------------------------------------ harmonisations


def chord_rows(path, piece):
    """[(start, end, degree, quality)] in beats from the start of bar 1."""
    chords = []
    with open(path, newline='') as f:
        for row in csv.DictReader(f):
            if row['instance'] == piece and row['row'] == 'chord':
                start = (int(row['bar']) - 1) * 4 + Fraction(row['beat']) - 1
                chords.append((start, start + Fraction(row['beats']), row['degree'], row['quality']))
    return sorted(chords)


def labels_of(chords, span, notes, mode):
    """[(start in units, name)]: where the shown chord changes, within the span; N.C. where no chord sounds under a
    note."""
    lo, hi = span
    cut = []
    for start, end, degree, quality in chords:
        start, end = max(start, lo), min(end, hi)
        if start < end:
            cut.append([start, end, chord_name(degree, quality, mode)])
    for a, b in zip(cut, cut[1:]):
        if a[1] > b[0]:
            raise ValueError(f'overlapping chords: {a} {b}')
    labels = []
    now = lo
    for start, end, name in cut + [[hi, hi, None]]:
        if start > now and any(n[0] < start * 8 and n[1] > now * 8 for n in notes):
            labels.append((now, 'N.C.'))
        if name is not None and not (labels and labels[-1][1] == name and now == start):
            labels.append((start, name))
        now = end
    for start, _ in labels:
        if start / UNIT != int(start / UNIT):
            raise ValueError(f'chord off the 32nd-note grid at beat {start}')
    return [(int(start / UNIT), name) for start, name in labels]


def typical_random_run(piece):
    """The run whose scores on the piece are closest to the mean of all runs, each score in standard deviations."""
    runs = {}
    for path in sorted(RANDOM_RUNS.glob('run-*.csv')):
        with open(path, newline='') as f:
            scores = {row['name']: float(row['count']) / float(row['total'])
                      for row in csv.DictReader(f) if row['instance'] == piece and row['row'] == 'score'}
        runs[path] = [scores[name] for name in SCORES]
    n = len(runs)
    means = [sum(r[i] for r in runs.values()) / n for i in range(len(SCORES))]
    sds = [math.sqrt(sum((r[i] - means[i]) ** 2 for r in runs.values()) / n) or 1 for i in range(len(SCORES))]
    return min(runs, key=lambda p: sum(((runs[p][i] - means[i]) / sds[i]) ** 2 for i in range(len(SCORES))))


# ------------------------------------------------------------------ the melody


def read_varlen(data, i):
    value = 0
    while True:
        byte = data[i]
        i += 1
        value = (value << 7) | (byte & 0x7F)
        if not byte & 0x80:
            return value, i


def read_midi(path):
    """(ticks per beat, [(start, end, pitch)] in ticks, key signature (sharps, minor) or None)."""
    data = path.read_bytes()
    if data[:4] != b'MThd':
        raise ValueError(f'{path} is not a MIDI file')
    head_size = struct.unpack('>I', data[4:8])[0]
    _, tracks, division = struct.unpack('>HHH', data[8:14])
    pos = 8 + head_size
    notes, key = [], None
    for _ in range(tracks):
        kind, size = data[pos:pos + 4], struct.unpack('>I', data[pos + 4:pos + 8])[0]
        body, pos = data[pos + 8:pos + 8 + size], pos + 8 + size
        if kind != b'MTrk':
            continue
        i, tick, status, sounding = 0, 0, None, {}
        while i < len(body):
            delta, i = read_varlen(body, i)
            tick += delta
            if body[i] == 0xFF:
                kind, (length, i) = body[i + 1], read_varlen(body, i + 2)
                if kind == 0x59:
                    key = (struct.unpack('>b', body[i:i + 1])[0], body[i + 1])
                i += length
                continue
            if body[i] in (0xF0, 0xF7):
                length, i = read_varlen(body, i + 1)
                i += length
                continue
            if body[i] & 0x80:
                status, i = body[i], i + 1
            kind = status & 0xF0
            size = 1 if kind in (0xC0, 0xD0) else 2
            args, i = body[i:i + size], i + size
            if kind == 0x90 and args[1] > 0:
                sounding.setdefault(args[0], []).append(tick)
            elif kind in (0x80, 0x90) and sounding.get(args[0]):
                notes.append((sounding[args[0]].pop(0), tick, args[0]))
    return division, sorted(notes), key


LETTERS = 'CDEFGAB'
NATURAL = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}
# Semitones above the tonic -> steps above it, for notes the DCML corpus does not spell.
STEPS = {'major': [0, 0, 1, 2, 2, 3, 3, 4, 4, 5, 6, 6],   # #1 b3 #4 #5 b7
         'minor': [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6]}   # b2 #3 #4 #6 #7


def spelled(pitch, letter):
    """(letter, alteration, octave) of a MIDI pitch written with that letter."""
    alter = (pitch - NATURAL[letter] + 6) % 12 - 6
    return letter, alter, (pitch - alter - NATURAL[letter]) // 12 - 1


def dcml_spellings(name):
    """{(onset in beats, MIDI pitch): (letter, alteration, octave)} from the DCML notes table, or {} without it."""
    path = REPO / 'mozart_piano_sonatas' / 'notes' / f'{name}.notes.tsv'
    table = {}
    if name and path.exists():
        with open(path, newline='') as f:
            for row in csv.DictReader(f, delimiter='\t'):
                match = re.fullmatch(r'([A-G])(#*|b*)(-?\d+)', row['name'])
                if match and row['quarterbeats'] and not row['gracenote']:
                    letter, accidentals, octave = match.groups()
                    alter = accidentals.count('#') - accidentals.count('b')
                    if spelled(int(row['midi']), letter) == (letter, alter, int(octave)):
                        table[(Fraction(row['quarterbeats']), int(row['midi']))] = (letter, alter, int(octave))
    return table


def melody_of(piece):
    """[(start, end, (letter, alteration, octave))] in units, and how many notes the DCML corpus spelled."""
    abc_key, _, tonic, mode, key, _, dcml = PIECES[piece]
    division, notes, midi_key = read_midi(EXPERIMENTS / 'instances' / piece / 'melody.mid')
    if midi_key != key:
        raise ValueError(f'{piece}: key signature {midi_key} in melody.mid, {key} expected')
    spellings = dcml_spellings(dcml)
    unit_ticks = division * UNIT
    melody, from_dcml = [], 0
    for start, end, pitch in notes:
        onset = Fraction(start, division)
        if (onset, pitch) in spellings:
            spelling = spellings[(onset, pitch)]
            from_dcml += 1
        else:
            letter = LETTERS[(LETTERS.index(tonic) + STEPS[mode][(pitch - NATURAL[tonic]) % 12]) % 7]
            spelling = spelled(pitch, letter)
        melody.append((round(start / unit_ticks), round(end / unit_ticks), spelling))
    return sorted(set(melody)), from_dcml  # K284 has one note twice (bar 9)


def signature(key):
    """{letter: alteration} of a key signature."""
    sharps = key[0]
    letters = 'FCGDAEB'[:sharps] if sharps >= 0 else 'BEADGCF'[:-sharps]
    return {letter: (1 if sharps > 0 else -1) if letter in letters else 0 for letter in LETTERS}


LENGTHS = (32, 24, 16, 12, 8, 6, 4, 3, 2, 1)  # whole to 32nd, with the dotted values


def fits(position, length):
    """Whether one note of that length can start there in a 4/4 bar: off the beat it ends by the next beat; on the
    beat it does not cross the middle of the bar unless it starts the bar."""
    if position % BEAT:
        return position + length <= (position // BEAT + 1) * BEAT
    return position == 0 or not position < BAR // 2 < position + length


def note_lengths(position, length):
    """The written notes, tied, of a sound of that length starting there in its bar."""
    pieces = []
    while length:
        piece = next(n for n in LENGTHS if n <= length and fits(position, n))
        pieces.append(piece)
        position, length = position + piece, length - piece
    return pieces


ACCIDENTALS = {-2: '__', -1: '_', 0: '=', 1: '^', 2: '^^'}


def abc_pitch(letter, octave):
    if octave >= 5:
        return letter.lower() + "'" * (octave - 5)
    return letter + ',' * (4 - octave)


def melody_abc(piece, melody, labels):
    """The ABC tune: the melody over the shown part of the piece, with the labels below the staff.

    The time is cut wherever a note starts or stops, a label starts or a bar starts; each piece is written as tied
    notes (note_lengths), so that a label can sit under the moment it starts. Accidentals follow the usual rule: one
    holds for its staff position until the bar line, and a note tied over the bar line does not repeat it."""
    abc_key, _, _, _, key, (lo, hi), _ = PIECES[piece]
    lo, hi = int(lo / UNIT), int(hi / UNIT)
    start = min([lo] + [s for s, e, _ in melody if s < lo])  # a pickup before the span is shown
    if start < lo and start // BAR != lo // BAR - 1:
        raise ValueError(f'{piece}: melody starts more than a bar before the span')
    end = -(-hi // BAR) * BAR
    notes = [(max(s, start), min(e, hi), p) for s, e, p in melody if e > start and s < hi]
    marks = {start, end} | set(range(0, end, BAR)) | {t for s, e, _ in notes for t in (s, e)} | {t for t, _ in labels}
    times = sorted(t for t in marks if start <= t <= end)
    names = dict(labels)
    key_alters = signature(key)

    out, bar_alters, full_bars = [], {}, 0
    for a, b in zip(times, times[1:]):
        bar_start = a // BAR * BAR
        if a == bar_start or a == start:
            bar_alters = {}
        sounding = sorted((n for n in notes if n[0] <= a < n[1]), key=lambda n: (n[2][2], LETTERS.index(n[2][0])))
        here = a
        for length in note_lengths(a - bar_start, b - a):
            duration = str(length) if length != 1 else ''
            heads = []
            for s, e, (letter, alter, octave) in sounding:
                head = abc_pitch(letter, octave)
                if s == here:  # the note starts: its accidental, unless the key or the bar already gives it
                    if bar_alters.get((letter, octave), key_alters[letter]) != alter:
                        head = ACCIDENTALS[alter] + head
                    bar_alters[(letter, octave)] = alter
                heads.append(head + duration + ('-' if e > here + length else ''))
            token = '"' + names[here].replace('/', '∕') + '"' if here in names else ''
            if not heads:
                token += 'z' + duration
            elif len(heads) == 1:
                token += heads[0]
            else:
                token += '[' + ''.join(heads) + ']'
            if (here - bar_start) % BEAT == 0 and out and out[-1][-1] not in ' \n':
                out.append(' ')  # beams stop at the beat
            out.append(token)
            here += length
        if b == end:
            out.append(' |]')
        elif b % BAR == 0:
            out.append(' |')
            full_bars += b - BAR >= start
            out.append('\n' if full_bars and full_bars % BARS_PER_LINE == 0 and b - BAR >= start else ' ')
    header = ['X:1', '%%gchord below', '%%gchordfont Helvetica 14',
              '%%barnumbers 0', f'%%setbarnb {start // BAR + 1}',  # each line starts with its bar's number in the piece
              'M:4/4', 'L:1/32', f'K:{abc_key}']
    return '\n'.join(header) + '\n' + ''.join(out) + '\n'


# ------------------------------------------------------------------ the site's data


def harmonisation_id(piece, system, run):
    return hashlib.sha256(f'{piece}|{system}|{run}|rating'.encode()).hexdigest()[:10]


def build():
    pieces, key = [], {}
    for piece, (_, key_name, _, mode, _, span, _) in PIECES.items():
        melody, from_dcml = melody_of(piece)
        runs = [(system, run, EXPERIMENTS / path.format(piece=piece)) for system, run, path in SYSTEMS]
        random_run = typical_random_run(piece)
        runs.append(('Random', random_run.stem, random_run))
        shown = []  # [system, run, labels]
        for system, run, path in runs:
            chords = chord_rows(path, piece)
            if not chords:
                raise ValueError(f'{piece}: no chords in {path}')
            labels = labels_of(chords, span, [(s, e) for s, e, _ in melody], mode)
            same = next((h for h in shown if h[0] == system and h[2] == labels), None)
            if same:
                same[1] += ', ' + run
            else:
                shown.append([system, run, labels])
        harmonisations = []
        print(f'{piece} ({key_name}): {len(melody)} notes, {from_dcml} spelled by DCML; {len(shown)} harmonisations')
        for system, run, labels in shown:
            hid = harmonisation_id(piece, system, run)
            abc = melody_abc(piece, melody, labels)
            harmonisations.append({'id': hid, 'abc': abc})
            chords = ' '.join(f'{1 + t // BAR}:{1 + (t % BAR) / BEAT:g} {name}' for t, name in labels)
            key[hid] = {'piece': piece, 'system': system, 'run': run, 'chords': chords}
            print(f'  {hid}  {system:15} {run:15} {chords}')
        harmonisations.sort(key=lambda h: h['id'])
        pieces.append({'id': piece, 'key': key_name, 'harmonisations': harmonisations})
    (HERE / 'static').mkdir(exist_ok=True)
    with open(HERE / 'static' / 'pieces.json', 'w') as f:
        json.dump({'pieces': pieces}, f, ensure_ascii=False, indent=1)
    with open(HERE / 'key.json', 'w') as f:
        json.dump(key, f, ensure_ascii=False, indent=1)
    print(f'{len(key)} harmonisations: static/pieces.json, key.json')


if __name__ == '__main__':
    build()
