'use strict';
// One harmonisation per screen. The pieces come in a fixed order; each piece's harmonisations in an order shuffled per
// participant (the same on every visit, so a participant can stop and come back). A rating is saved when it is chosen,
// a comment when the participant leaves the comment box or the screen.
//
// Participants are anonymous: on the first visit the browser makes a random code, keeps it (localStorage) and sends it
// with every rating. Nothing else about them is asked or stored.

const $ = (id) => document.getElementById(id);
const CHOICES = ['very good', 'good', 'average', 'below average', 'bad'];
const LEGENDS = {
  major: 'Major: II, III, VI minor; VII diminished · 7 = the key\'s seventh chord · I64 cadential six-four · N.C. no chord',
  minor: 'Minor: I, IV minor; II diminished; III, V, VI, VII major; VII° leading-tone chord · 7 = the key\'s seventh chord'
    + ' · I64 cadential six-four · N.C. no chord',
};
let participant = '';
let items = [];     // {piece, p, pieces, i, count, h}
let given = {};     // harmonisation id -> {rating, comment}
let index = 0;
let data = null;

function hash(text) {  // FNV-1a, 32 bits
  let h = 0x811c9dc5;
  for (const c of text) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

function shuffled(list, seed) {  // Fisher-Yates with mulberry32
  let a = seed;
  const random = () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function screen(name) {
  for (const id of ['start', 'rate', 'done']) $(id).hidden = id !== name;
  window.scrollTo(0, 0);
}

const entry = (it) => given[it.h.id] || { rating: '', comment: '' };
const unrated = () => items.filter((it) => !entry(it).rating).length;
const firstUnrated = () => items.findIndex((it) => !entry(it).rating);

function status(text, error) {
  $('status').textContent = text;
  $('status').classList.toggle('error', !!error);
}

async function getJSON(url) {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(response.status);
  return response.json();
}

async function save(it, changes) {
  const response = await fetch('api/rate', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participant, harmonisation: it.h.id, ...changes }) });
  if (!response.ok) throw new Error(response.status);
  given[it.h.id] = { ...entry(it), ...changes };
}

function newCode() {  // 64 random bits, in hex (crypto.getRandomValues works on plain http too)
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function storedCode() {
  try { return localStorage.getItem('participant') || ''; } catch (e) { return ''; }
}

function keepCode(code) {
  try {
    localStorage.setItem('participant', code);
    localStorage.removeItem('rater');  // the name the first version of the site asked for
  } catch (e) { /* storage blocked: the participant can rate, but not continue later */ }
}

async function start(fresh) {
  if (fresh || !participant) {
    participant = newCode();
    keepCode(participant);
  }
  if (!data) data = await getJSON('pieces.json');
  given = await getJSON('api/ratings?participant=' + participant);
  items = [];
  data.pieces.forEach((piece, p) => {
    const order = shuffled(piece.harmonisations, hash(participant + '|' + piece.id));
    order.forEach((h, i) => items.push({ piece, p, pieces: data.pieces.length, i, count: order.length, h }));
  });
  index = firstUnrated();
  if (index < 0) finish(); else show();
}

function showProgress() {
  $('progress').textContent = `${items.length - unrated()} / ${items.length} rated`;
}

function showChoice(rating) {
  for (const b of document.querySelectorAll('#choices button')) b.classList.toggle('selected', b.dataset.rating === rating);
}

function show() {
  const it = items[index];
  $('where').textContent = `Melody ${it.p + 1} of ${it.pieces} (${it.piece.key}) · harmonisation ${it.i + 1} of ${it.count}`;
  $('mode-legend').textContent = LEGENDS[it.piece.key.endsWith('minor') ? 'minor' : 'major'];
  showProgress();
  ABCJS.renderAbc('score', it.h.abc, { responsive: 'resize', staffwidth: 900, paddingtop: 8, paddingbottom: 8,
    paddingleft: 0, paddingright: 0 });
  showChoice(entry(it).rating);
  $('comment').value = entry(it).comment;
  $('prev').disabled = index === 0;
  status('');
  screen('rate');
}

// Saves the comment if it changed; false if it could not be saved.
async function saveComment() {
  if ($('rate').hidden || !items.length) return true;
  const it = items[index];
  const comment = $('comment').value.trim();
  if (comment === entry(it).comment) return true;
  try {
    await save(it, { comment });
    return true;
  } catch (e) {
    status('Could not save the comment. Is the server running?', true);
    return false;
  }
}

async function go(to) {
  if (!(await saveComment())) return;
  if (to >= items.length) return finish();
  index = Math.max(0, to);
  show();
}

function finish() {
  const left = unrated();
  $('done-text').textContent = left
    ? `${left} of ${items.length} harmonisations still need a rating.`
    : `You have rated all ${items.length} harmonisations. You can close this page, or review your ratings.`;
  $('review').textContent = left ? 'Rate the remaining ones' : 'Review';
  screen('done');
}

async function rate(rating) {
  const it = items[index];
  showChoice(rating);
  try {
    await save(it, { rating });
    showProgress();
    status('Saved');
  } catch (e) {
    showChoice(entry(it).rating);
    status('Could not save this rating. Is the server running?', true);
  }
}

function begin(fresh) {
  $('start-error').textContent = '';
  start(fresh).catch(() => { $('start-error').textContent = 'Could not reach the server.'; });
}
$('start-button').addEventListener('click', () => begin(false));
$('new-participant').addEventListener('click', () => {
  if (confirm('Start as a new participant? The ratings already given in this browser stay saved.')) begin(true);
});
for (const b of document.querySelectorAll('#choices button')) b.addEventListener('click', () => rate(b.dataset.rating));
$('comment').addEventListener('blur', saveComment);
$('prev').addEventListener('click', () => go(index - 1));
$('next').addEventListener('click', () => go(index + 1));
$('review').addEventListener('click', () => go(unrated() ? firstUnrated() : 0));
document.addEventListener('keydown', (event) => {
  const typing = ['INPUT', 'TEXTAREA'].includes(event.target.tagName);
  if ($('rate').hidden || typing || event.metaKey || event.ctrlKey || event.altKey) return;
  const choice = CHOICES[Number(event.key) - 1];
  if (choice) rate(choice);
  else if (event.key === 'ArrowLeft' && index > 0) go(index - 1);
  else if (event.key === 'ArrowRight') go(index + 1);
});
window.addEventListener('beforeunload', () => {  // a comment typed just before closing the page
  if ($('rate').hidden || !items.length) return;
  const it = items[index];
  const comment = $('comment').value.trim();
  if (comment !== entry(it).comment) {
    navigator.sendBeacon('api/rate', new Blob([JSON.stringify({ participant, harmonisation: it.h.id, comment })],
      { type: 'application/json' }));
  }
});

// On load: the pieces, and whether this browser has already rated (then Start continues).
(async () => {
  data = await getJSON('pieces.json');
  const total = data.pieces.reduce((n, p) => n + p.harmonisations.length, 0);
  $('n-pieces').textContent = data.pieces.length;
  $('n-items').textContent = total;
  participant = storedCode();
  if (participant) {
    const before = await getJSON('api/ratings?participant=' + participant);
    if (Object.keys(before).length) {
      const rated = Object.values(before).filter((g) => g.rating).length;
      $('start-button').textContent = `Continue (${rated} / ${total} rated)`;
      $('new-participant').hidden = false;
    }
  }
  $('start-button').disabled = false;
})().catch(() => { $('start-error').textContent = 'Could not load the pieces. Is the server running?'; });
