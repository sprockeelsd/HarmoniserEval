# Rating site: composers rate the harmonisations

A small website where composers rate every harmonisation of the comparison (`Experiments/results.md` in the Harmoniser
repository) without knowing which system made it. Each screen shows one melody with the chord names below it where the
chord changes, five choices (**very good**: few mistakes at most; **good**; **average**: not great but not terrible;
**below average**; **bad**: it does not make sense) and an optional comment to explain the rating.

## Running it

```
python3 server.py            # then open http://localhost:8000/
```

Python 3 standard library only. `--port` changes the port. `--host 0.0.0.0` lets other machines on the local network
open the site at `http://<this machine's address>:8000/`.

Participants are anonymous. No name is asked: on the first visit the browser makes a random code (64 bits, in hex),
keeps it in its localStorage and sends it with every rating. The server stores nothing else about them and does not
log IP addresses. The code is per browser:
- a participant can stop and continue later in the same browser;
- one on two browsers, or after clearing the browser's data, counts as two participants;
- when several composers rate on one computer, each new one clicks "start as a new participant" on the first page, or
  on the end page.

The pieces come one after another, and both the pieces and each piece's harmonisations in an order shuffled for the
participant (the same on every visit). A rating is saved as soon as it is chosen, and a comment when the participant leaves the box or the
screen. Next moves on. Keys 1 to 5 rate, and the arrow keys move. After the last harmonisation comes the end page,
which thanks the participant and leads back to their answers to review and change them. A participant who has rated
everything comes back to that page, not to the first one.

The site is in English and in French. The switch at the top right of every screen changes the language at any moment
without changing anything else (the harmonisation shown, the rating chosen, a comment being written). The first visit
takes the browser's language, French if it is French and English otherwise, and the browser keeps the choice. All the
texts are in `static/texts.js`. The ratings are saved under the same names in both languages, so the answers count
together. The administrator page is in English only.

## The ratings

`ratings.csv` (written by the server) has one row per participant and harmonisation. A new rating or comment replaces
the participant's earlier one: `participant, piece, harmonisation, system, run, rating, comment, time`. The rating is
empty where the participant only wrote a comment. `run` is `default`, `info`, `default, info` (both runs give the same
chords and are shown once), the random run's file, or empty for the composer. (Files with the header of the first
version, `rater` in place of `participant`, are read as they are and written back with the new one.)

`deleted.csv`, next to it, holds the rows of the participants deleted on the administrator page, with one more column:
`deleted`, the time of the deletion.

The files are created by the server where it runs, and hold the real ratings there: test the server on a copy of this
folder, never where ratings are collected. They are not in git (`.gitignore`), and are backed up separately.

## What is shown

`build.py` writes `static/pieces.json` (what the browser gets: ABC notation under opaque ids, with no system names) and
`key.json` (which system each id belongs to, with its chords; read by the server and never served). Run it again after
changing any harmonisation: `python3 build.py`. Its output lists every harmonisation's chords for checking. It reads
the experiment's files in the `Experiments` folder of the Harmoniser repository, which it finds by looking up from its
own folder; when this folder is elsewhere, give it: `python3 build.py <path to Experiments>`. The server needs none of
that: `server.py`, `key.json` and `static/` are the whole site.

- **Harmonisations, per piece:** the composer's chords, each system's default run, its info run where it gives other
  chords, and one random run: the most typical of the 500, whose four scores are closest to their means (each measured
  in standard deviations). That gives 7, 7, 6 and 9 harmonisations for K279, K284, K310 and Mendelssohn (29 in all).
- **Span:** the scored span of `Experiments/scoring.md`. Chords are cut to it, and the rest of the last bar is a rest.
  Mendelssohn's pickup note (bar 2) is shown without a chord, the same for every system. Four bars a line; each line
  starts with the number of its bar in the piece, except bar 1.
- **Chord names:** Roman numerals in the key, with the quality written only where the key does not imply it
  (`DEGREES` in build.py).
  - Major: II, III and VI are minor, VII is diminished. Degrees borrowed from the minor keep their flat (♭VI).
  - Minor: the natural minor, with the major V. I and IV are minor, II is diminished, and III, V, VI and VII are major
    (our model's bIII, bVI and bVII are written III, VI, VII). The leading-tone chords on the raised seventh are VII°,
    VII°7 and VIIø7. Any other chord on a raised degree is written with its sharp and its quality: ContextVectors' G#
    minor in K310 is ♯VIIm.
  - A 7 means the key's seventh chord on that degree: II7 in major is a minor seventh, V7 a dominant seventh, III7 in
    minor a major seventh.
  - Applied chords take their qualities from the key of the chord they lead to, so VII°/II (C#–E–G in C major) is the
    leading-tone triad of II, and VII°7/VI a diminished seventh. An applied dominant is written V/V, with or without its
    seventh.
  - Vda, the cadential six-four, is written V64, by its bass. Inversions are never shown, because only the composer's
    chords have them. The same chord again right after itself is not written again. N.C. marks a stretch with no chord
    under a melody note (none occurs at present).
- **Placement:** the names are chord symbols placed below the staff (`%%gchord below`). abcjs centres each one on its
  note and widens the spacing so that neighbours never touch. (Plain `"_text"` annotations are given no width, and they
  start at the note's left edge.) Their slash is a division slash (∕), because abcjs reads what follows a plain slash as
  a bass note and drops it unless it is a note letter.
- **Melody:** `Experiments/instances/<piece>/melody.mid`, the full right hand. Notes are spelled as in the DCML corpus
  (`mozart_piano_sonatas`, at the Harmoniser repository's root) where it is present, and otherwise from the key. Notes
  are split and tied where a chord changes under them.

Notation is drawn in the browser by abcjs (`static/abcjs-basic-min.js`, MIT licence in `static/abcjs-LICENSE.md`).
The PDF button, on the rating screen and the end page, gives a participant all the harmonisations in their own order,
with the headings of the rating screen, so that "melody 1, harmonisation 7" means the same in the PDF and on the site.
Each melody starts a page. The browser draws each heading and score as an image, which jsPDF puts in the file
(`static/jspdf.umd.min.js`, version 4.2.1, MIT licence in `static/jspdf-LICENSE.md`).

## The administrator page

`/admin/` (the button at the top left of every page) shows the results so far, after a login:
- for each melody, and over all of them, how the composers rated every system: each composer's score as a dot, and
  the mean and standard deviation of the composers, as a chart and as figures, with the number of composers. The scores
  are very good 5, good 4, average 3, below average 2, bad 1. Over all melodies, a composer's score is their average
  over the melodies they rated, so that each composer counts once. A system's default and info runs are shown apart
  when they differ on some melody, and a harmonisation that both runs gave counts for both, as in the comparison's
  tables;
- every participant (their anonymous code), with how many harmonisations they rated, and all their ratings and
  comments. The red cross next to a participant deletes all their ratings and comments, after a confirmation: they
  move to `deleted.csv`, no longer count in the results, and are listed under "Deleted participants", where Restore
  puts them back. A participant who goes on rating in the same browser after being deleted reappears with their new
  ratings; restoring them then keeps the latest rating of each harmonisation;
- a link to download `ratings.csv`.

The login is set on the server, never in git, by two environment variables, `ADMIN_USER` and `ADMIN_PASSWORD`. Without
them the page is disabled. To run the site with them here:

```
ADMIN_USER=<login> ADMIN_PASSWORD=<password> python3 server.py
```

With Docker, they go in a file `.env` in this folder (see below). The page's code (`static/admin/`) is public, but its
data comes only with the session cookie that the login sets (8 hours; a restart of the server ends it). After 10 failed
logins in 10 minutes, the server refuses logins for the rest of those 10 minutes. Without HTTPS the password crosses the
network unencrypted.

## Running it with Docker

On a server, such as the university's virtual machine, `compose.yaml` runs the site in a container. Docker installs on
any Linux machine with `curl -fsSL https://get.docker.com | sh`. Then, in this folder, the administrator's login
(once; replace the two values) and the site:

```
printf 'ADMIN_USER=%s\nADMIN_PASSWORD=%s\n' '<login>' '<password>' > .env
docker compose up -d --build
```

- The site is at https://harmonisereval.info.ucl.ac.be/ (`http://` redirects there). Caddy, a second container, serves
  HTTPS on ports 80 and 443 and passes the requests on to the server; `Caddyfile` sets it up. It needs the certificate
  (with its chain) and its key in `~/certificate` on the machine, as `harmonisereval.pem` and `harmonisereval.key`.
  The certificate expires on 26 June 2027: to renew it, replace the two files and run `docker compose restart https`.
- It starts again by itself after a crash or a reboot.
- The ratings are in the Docker volume `ratings` (`/data/ratings.csv` in the container, and `/data/deleted.csv`), not
  in this folder, so they survive rebuilds and updates. `docker compose down -v` would delete them: never add `-v`.
- After a change, or a new login in `.env`: `git pull && docker compose up -d --build`.
- A copy of the ratings: the administrator page's download link, or on the machine
  `docker compose exec -T rating cat /data/ratings.csv > ratings-copy.csv`.
  From another computer: `ssh <machine> "cd HarmoniserEval && docker compose exec -T rating cat /data/ratings.csv" >
  ratings.csv`.
- `docker compose ps` says whether it runs; `docker compose logs` shows the saves and errors (without addresses).

## Putting it online

The code runs as it is on any machine with Python 3. What hosting it publicly adds:

1. **A machine that keeps the file.** The ratings live in `ratings.csv`, so the server needs a disk that survives
   restarts: a small virtual server, a university server, or a platform with a persistent volume. Platforms whose disk is
   reset at each deployment (Render, Railway or Fly.io without a volume) would lose the ratings. Back the file up.
2. **HTTPS.** Run the site behind a web server that handles HTTPS, on 127.0.0.1:8000: `python3 server.py`, or with
   Docker `"127.0.0.1:8000:8000"` in place of `"80:8000"` in `compose.yaml`, leaving ports 80 and 443 to that web server.
   With Caddy, which gets the certificate itself, the whole configuration for a domain pointing to the machine is:

   ```
   rating.example.org {
       reverse_proxy 127.0.0.1:8000
   }
   ```

   Without Docker, keep the server running with a systemd service, so that it restarts with the machine.
3. **No IP addresses in the web server's logs either**, if the data is to stay anonymous: Caddy logs no requests unless
   it is told to; nginx and Apache log addresses by default.
4. **Optionally, a link that only the invited composers have.** Anyone with the address can rate as it is. A secret key
   in the link, checked by the server, keeps strangers and bots out.
5. **Optionally, personal links.** A link per composer carrying their code (rather than a code made by the browser)
   would let them continue on another device, while staying anonymous.

For a short session, a tunnel (Cloudflare Tunnel, ngrok, Tailscale Funnel) gives the local server a public HTTPS
address with no other change, for as long as this machine stays on.

`http.server` is meant for light use. That is fine for a few dozen composers. For many more, or several server processes,
the CSV file would become an SQLite database.
