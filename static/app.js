'use strict';
// One harmonisation per screen, one piece after another. The pieces, and each piece's harmonisations, come in an order
// shuffled per participant (the same on every visit, so a participant can stop and come back). A rating is saved when it
// is chosen, a comment when the participant leaves the comment box or the screen. A participant who has rated everything
// comes back to the end page, from which they can review and change their answers. The rating screen and the end page
// both offer all the harmonisations as a PDF, in the participant's order.
//
// Participants are anonymous: on the first visit the browser makes a random code, keeps it (localStorage) and sends it
// with every rating. Nothing else about them is asked or stored.
//
// The texts are in texts.js, in English and in French. The switch at the top right changes the language at any moment
// without changing anything else on the screen; the browser keeps the choice (localStorage).

const $ = (id) => document.getElementById(id);
const CHOICES = ['very good', 'good', 'average', 'below average', 'bad'];
let participant = '';
let items = [];     // {piece, p, pieces, i, count, h}
let given = {};     // harmonisation id -> {rating, comment}
let index = 0;
let data = null;
let language = 'en';
let continuing = null;   // {rated, total} where this browser had rated some harmonisations: Start then continues
let statusKey = '';      // the message beside Next (a text of texts.js, or ''), and whether it is an error
let statusError = false;
let startErrorKey = '';  // the start page's error (a text of texts.js, or '')

// The text of key in the current language, with values in it.
function t(key, values) {
  const text = TEXTS[language][key];
  return typeof text === 'function' ? text(values) : text;
}

// A key such as "C major" in the current language ("do majeur").
function keyName(key) {
  const [tonic, mode] = key.split(' ');
  const notes = TEXTS[language].notes;
  return `${notes ? notes[tonic[0]] + tonic.slice(1) : tonic} ${t(mode)}`;
}

// The language chosen in this browser before, or else the browser's own: French if it is French, English otherwise.
function storedLanguage() {
  try {
    const stored = localStorage.getItem('language');
    if (stored in TEXTS) return stored;
  } catch (e) { /* storage blocked */ }
  return (navigator.language || '').toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

// Shows every text in the language (en or fr). The screen stays as it is: the harmonisation, the rating chosen and a
// comment being written do not change.
function setLanguage(name) {
  language = name;
  try { localStorage.setItem('language', name); } catch (e) { /* storage blocked: the choice lasts for this visit */ }
  document.documentElement.lang = name;
  document.title = t('title');
  for (const element of document.querySelectorAll('[data-text]')) element.textContent = t(element.dataset.text);
  for (const b of document.querySelectorAll('#language button')) b.setAttribute('aria-pressed', String(b.dataset.lang === name));
  $('comment').placeholder = t('comment');
  showStartTexts();
  if (!$('rate').hidden) showWhere();
  if (items.length) showDoneTexts();
  status(statusKey, statusError);
  startError(startErrorKey);
}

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

// The number of harmonisations to rate.
const total = () => data.pieces.reduce((n, p) => n + p.harmonisations.length, 0);

// key: a text of texts.js, or '' for none.
function status(key, error) {
  statusKey = key;
  statusError = !!error;
  $('status').textContent = key ? t(key) : '';
  $('status').classList.toggle('error', statusError);
}

function startError(key) {
  startErrorKey = key;
  $('start-error').textContent = key ? t(key) : '';
}

function showStartTexts() {
  if (data) $('intro').textContent = t('intro', { pieces: data.pieces.length, items: total() });
  $('start-button').textContent = continuing ? t('continue', continuing) : t('start');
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
  const pieces = shuffled(data.pieces, hash(participant + '|pieces'));
  pieces.forEach((piece, p) => {
    const order = shuffled(piece.harmonisations, hash(participant + '|' + piece.id));
    order.forEach((h, i) => items.push({ piece, p, pieces: pieces.length, i, count: order.length, h }));
  });
  index = firstUnrated();
  if (index < 0) finish(); else show();
}

// Which melody and harmonisation an item is: "Melody 1 of 4 (C major) · harmonisation 2 of 8".
function whereText(it) {
  return t('where', { melody: it.p + 1, melodies: it.pieces, key: keyName(it.piece.key), harmonisation: it.i + 1,
    harmonisations: it.count });
}

// The rating screen's header: where the participant is, and how many harmonisations they rated.
function showWhere() {
  $('where').textContent = whereText(items[index]);
  $('progress').textContent = t('progress', { rated: items.length - unrated(), total: items.length });
}

function showChoice(rating) {
  for (const b of document.querySelectorAll('#choices button')) b.classList.toggle('selected', b.dataset.rating === rating);
}

function show() {
  const it = items[index];
  showWhere();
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
    status('commentNotSaved', true);
    return false;
  }
}

async function go(to) {
  if (!(await saveComment())) return;
  if (to >= items.length) return finish();
  index = Math.max(0, to);
  show();
}

function showDoneTexts() {
  const left = unrated();
  $('done-text').textContent = left ? t('left', { left, total: items.length }) : t('allRated', { total: items.length });
  $('review').textContent = left ? t('rateRemaining') : t('review');
}

// The end page: thanks, and a way back to the answers (or to the ones not rated yet).
function finish() {
  showDoneTexts();
  screen('done');
}

// The PDF of all the participant's harmonisations, in their order (jsPDF): each one an image of its heading, as on the
// rating screen, over its score as abcjs draws it; each melody starts a page. The browser draws the images, so that
// ♭, ♯, ° and ø come out in its own fonts.
const PAGE = { width: 210, height: 297, margin: 15, gap: 8 };  // A4, in mm
const HEADING = 32;  // the heading's height above the score, in screen pixels
const SCALE = 2;     // image pixels per screen pixel: sharp enough to print

function loaded(image, src) {
  return new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = reject;
    image.src = src;
  });
}

// One harmonisation as a PNG: {url, width, height}, the size in screen pixels.
async function harmonisationImage(it) {
  ABCJS.renderAbc('pdf-score', it.h.abc, { staffwidth: 900, paddingtop: 8, paddingbottom: 8, paddingleft: 0,
    paddingright: 0 });
  const svg = $('pdf-score').querySelector('svg');
  const { width, height } = svg.getBoundingClientRect();
  svg.setAttribute('width', width);
  svg.setAttribute('height', height);
  const score = new Image();
  await loaded(score, 'data:image/svg+xml;charset=utf-8,'
    + encodeURIComponent(new XMLSerializer().serializeToString(svg)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * SCALE);
  canvas.height = Math.ceil((HEADING + height) * SCALE);
  const context = canvas.getContext('2d');
  context.scale(SCALE, SCALE);
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, HEADING + height);
  context.fillStyle = '#222';
  context.font = '16px Helvetica, Arial, sans-serif';
  context.fillText(whereText(it), 0, 20);
  context.drawImage(score, 0, HEADING, width, height);
  return { url: canvas.toDataURL('image/png'), width, height: HEADING + height };
}

async function downloadPdf(button) {
  button.disabled = true;
  button.textContent = t('pdfPreparing');
  try {
    const pdf = new jspdf.jsPDF({ unit: 'mm', format: 'a4' });
    const width = PAGE.width - 2 * PAGE.margin;
    let y = PAGE.margin;
    for (const it of items) {
      const image = await harmonisationImage(it);
      const height = width * image.height / image.width;
      if (y > PAGE.margin && (it.i === 0 || y + height > PAGE.height - PAGE.margin)) {
        pdf.addPage();
        y = PAGE.margin;
      }
      pdf.addImage(image.url, 'PNG', PAGE.margin, y, width, height, undefined, 'FAST');
      y += height + PAGE.gap;
    }
    pdf.save('harmonisations.pdf');
  } catch (e) {
    alert(t('pdfFailed'));
  } finally {
    $('pdf-score').textContent = '';
    button.disabled = false;
    button.textContent = t('pdf');
  }
}

async function rate(rating) {
  const it = items[index];
  showChoice(rating);
  try {
    await save(it, { rating });
    showWhere();
    status('saved');
  } catch (e) {
    showChoice(entry(it).rating);
    status('ratingNotSaved', true);
  }
}

// Opens the participant's first harmonisation not rated yet, or the end page if they rated them all. Where it cannot,
// the start page says so.
function begin(fresh) {
  startError('');
  start(fresh).catch(() => {
    screen('start');
    startError('noServer');
  });
}
const newParticipant = () => {
  if (confirm(t('newParticipantQuestion'))) begin(true);
};
for (const b of document.querySelectorAll('#language button')) b.addEventListener('click', () => setLanguage(b.dataset.lang));
$('start-button').addEventListener('click', () => begin(false));
$('new-participant').addEventListener('click', newParticipant);
$('new-participant-done').addEventListener('click', newParticipant);
for (const b of document.querySelectorAll('#choices button')) b.addEventListener('click', () => rate(b.dataset.rating));
$('comment').addEventListener('blur', saveComment);
$('prev').addEventListener('click', () => go(index - 1));
$('next').addEventListener('click', () => go(index + 1));
$('review').addEventListener('click', () => go(unrated() ? firstUnrated() : 0));
for (const b of document.querySelectorAll('button.pdf')) b.addEventListener('click', () => downloadPdf(b));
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

// On load: the language, the pieces, and what this browser has rated already. A participant who rated everything goes
// to the end page; one who rated some sees the start page, where Start continues.
(async () => {
  setLanguage(storedLanguage());
  data = await getJSON('pieces.json');
  participant = storedCode();
  if (participant) {
    const before = await getJSON('api/ratings?participant=' + participant);
    const rated = Object.values(before).filter((g) => g.rating).length;
    if (rated === total()) {
      begin(false);
      return;
    }
    if (Object.keys(before).length) {
      continuing = { rated, total: total() };
      $('new-participant').hidden = false;
    }
  }
  showStartTexts();
  $('start-button').disabled = false;
  screen('start');
})().catch(() => {
  screen('start');
  startError('noPieces');
});
