'use strict';
// The administrator page: the login, then the mean rating of every system on each melody and over all of them, and each
// participant's ratings, which the red cross deletes after a confirmation (POST api/admin/delete) and Restore puts back
// (POST api/admin/restore). Everything is computed here from GET api/admin/data (server.py), which answers only with the
// session cookie that the login sets; the page itself holds no data.

const SCORE = { 'very good': 5, good: 4, average: 3, 'below average': 2, bad: 1 };
const SCALE = [[1, 'bad'], [2, 'below average'], [3, 'average'], [4, 'good'], [5, 'very good']];
// The systems in the order of the comparison's tables (Experiments/results.md), with their names there.
const SYSTEMS = [['Composer', 'Composer'], ['Random', 'Random'], ['ContextVectors', 'Context vectors'],
  ['AutoHarmonizer', 'AutoHarmonizer'], ['AccoMontage2', 'AccoMontage2'], ['Harmoniser', 'Harmoniser']];
const RUNS = ['', 'default', 'default, info', 'info'];
const INK = { mark: '#257de0', spread: '#9a9a9a', text: '#191919', secondary: '#666666', grid: '#e7e7e7', surface: '#ffffff' };

const systemIndex = (system) => {
  const i = SYSTEMS.findIndex(([id]) => id === system);
  return i < 0 ? SYSTEMS.length : i;
};
const systemName = (system) => (SYSTEMS.find(([id]) => id === system) || [system, system])[1];
const byOrder = (a, b) => systemIndex(a.system) - systemIndex(b.system) || RUNS.indexOf(a.run) - RUNS.indexOf(b.run);

// A harmonisation's name on its melody: its system, and its run where the system's two runs differ on that melody.
function harmonisationName(h) {
  if (h.system === 'Random') return `Random (${h.run})`;
  return systemName(h.system) + (h.run === 'default' || h.run === 'info' ? `, ${h.run}` : '');
}

const average = (values) => values.reduce((a, b) => a + b, 0) / values.length;

// The number of values, their mean and their standard deviation (null where there are too few values).
function summary(values) {
  const n = values.length;
  const mean = n ? average(values) : null;
  const sd = n > 1 ? Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1)) : null;
  return { n, mean, sd };
}

// A row of a chart, from the scored ratings of the harmonisations ids: one point per composer (their rating, or their
// average where they rated several, one per melody), so that each composer counts once; the mean and standard deviation
// of the points; and the number of ratings of each value.
function row(label, ids, scored) {
  const byComposer = new Map();
  const counts = SCALE.map(() => 0);
  for (const r of scored) {
    if (!ids.has(r.harmonisation)) continue;
    if (!byComposer.has(r.participant)) byComposer.set(r.participant, []);
    byComposer.get(r.participant).push(SCORE[r.rating]);
    counts[SCORE[r.rating] - 1] += 1;
  }
  const points = [...byComposer.values()].map(average);
  return { label, points, counts, ratings: counts.reduce((a, b) => a + b, 0), ...summary(points) };
}

// {overall: [row], pieces: [{piece, rows: [row]}]}: on each melody, a row per harmonisation; over all melodies, a row
// per system, or per run where the system's two runs differ on some melody.
function statistics(data) {
  const scored = data.ratings.filter((r) => r.rating in SCORE && r.harmonisation in data.harmonisations);
  const entries = Object.entries(data.harmonisations).map(([id, h]) => ({ id, ...h }));
  const pieces = data.pieces.map((piece) => ({
    piece,
    rows: entries.filter((h) => h.piece === piece.id).sort(byOrder)
      .map((h) => row(harmonisationName(h), new Set([h.id]), scored)),
  }));
  // A harmonisation that both runs gave counts for both.
  const overall = [];
  const systems = [...new Set(entries.map((h) => h.system))].sort((a, b) => systemIndex(a) - systemIndex(b));
  for (const system of systems) {
    const own = entries.filter((h) => h.system === system);
    const runs = own.some((h) => h.run === 'info')
      ? [['default', ['default', 'default, info']], ['info', ['info', 'default, info']]]
      : [['', null]];
    for (const [run, given] of runs) {
      const ids = new Set(own.filter((h) => !given || given.includes(h.run)).map((h) => h.id));
      overall.push(row(systemName(system) + (run ? `, ${run}` : ''), ids, scored));
    }
  }
  return { overall, pieces };
}

const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const two = (x) => x.toFixed(2);

function rowDetail(row) {
  if (!row.n) return `${row.label}: no ratings yet`;
  const counts = SCALE.slice().reverse().map(([value, name]) => `${name} ${row.counts[value - 1]}`).join(', ');
  return `${row.label}: mean ${two(row.mean)}` + (row.sd === null ? '' : `, standard deviation ${two(row.sd)}`)
    + `, ${row.n} composer${row.n > 1 ? 's' : ''}` + (row.ratings > row.n ? `, ${row.ratings} ratings` : '') + ` (${counts})`;
}

// The x of each point: points of the same value side by side, centred on it, so that none hides another.
function beside(points, x) {
  const groups = new Map();
  for (const p of points) {
    const value = p.toFixed(3);
    groups.set(value, (groups.get(value) || 0) + 1);
  }
  const out = [];
  for (const [value, k] of groups) {
    for (let j = 0; j < k; j++) out.push(x(Number(value)) + (j - (k - 1) / 2) * 9);
  }
  return out;
}

// One row per system: its name; on the scale from 1 to 5, each composer's point (dot), one standard deviation either side
// of the mean (line) and the mean (bar); and the mean and standard deviation as figures with the number of composers.
// An SVG string; every text in it is escaped.
function chart(rows, title) {
  const W = 900, NAME = 200, FIGURES = 170, ROW = 30, HEAD = 22, AXIS = 40;
  const x0 = NAME, x1 = W - FIGURES - 20;
  const x = (v) => x0 + ((v - 0.5) / 5) * (x1 - x0);
  const bottom = HEAD + rows.length * ROW;
  const meanX = W - 90, countX = W;  // right edges of the two figure columns
  const out = [`<svg viewBox="0 0 ${W} ${bottom + AXIS}" role="img" font-family="system-ui, -apple-system, 'Segoe UI', sans-serif" font-size="13">`,
    `<title>${escape(title)}</title>`,
    `<text x="${meanX}" y="14" text-anchor="end" fill="${INK.secondary}">mean ± SD</text>`,
    `<text x="${countX}" y="14" text-anchor="end" fill="${INK.secondary}">composers</text>`];
  for (const [value, name] of SCALE) {
    out.push(`<line x1="${x(value)}" x2="${x(value)}" y1="${HEAD}" y2="${bottom}" stroke="${INK.grid}" stroke-width="1"/>`,
      `<text x="${x(value)}" y="${bottom + 16}" text-anchor="middle" fill="${INK.secondary}" style="font-variant-numeric: tabular-nums">${value}</text>`,
      `<text x="${x(value)}" y="${bottom + 32}" text-anchor="middle" fill="${INK.secondary}">${name}</text>`);
  }
  rows.forEach((row, i) => {
    const top = HEAD + i * ROW, y = top + ROW / 2;
    out.push(`<g class="row"><title>${escape(rowDetail(row))}</title>`,
      `<rect class="hit" x="0" y="${top}" width="${W}" height="${ROW}" fill="${INK.surface}" fill-opacity="0"/>`,
      `<text x="${NAME - 16}" y="${y}" dy="0.35em" text-anchor="end" fill="${INK.text}">${escape(row.label)}</text>`);
    if (row.n) {
      if (row.sd !== null && row.sd > 0) {
        const a = x(Math.max(0.5, row.mean - row.sd)).toFixed(1), b = x(Math.min(5.5, row.mean + row.sd)).toFixed(1);
        out.push(`<g stroke="${INK.spread}" stroke-width="2" stroke-linecap="round">`,
          `<line x1="${a}" x2="${b}" y1="${y}" y2="${y}"/>`,
          `<line x1="${a}" x2="${a}" y1="${y - 5}" y2="${y + 5}"/><line x1="${b}" x2="${b}" y1="${y - 5}" y2="${y + 5}"/></g>`);
      }
      for (const px of beside(row.points, x)) {
        out.push(`<circle cx="${px.toFixed(1)}" cy="${y}" r="4" fill="${INK.mark}" stroke="${INK.surface}" stroke-width="2"/>`);
      }
      out.push(`<rect x="${(x(row.mean) - 1.5).toFixed(1)}" y="${y - 9}" width="3" height="18" fill="${INK.text}"`
          + ` stroke="${INK.surface}" stroke-width="1"/>`,
        `<text x="${meanX}" y="${y}" dy="0.35em" text-anchor="end" fill="${INK.text}" style="font-variant-numeric: tabular-nums">`
          + `${two(row.mean)}${row.sd === null ? '' : ' ± ' + two(row.sd)}</text>`,
        `<text x="${countX}" y="${y}" dy="0.35em" text-anchor="end" fill="${INK.secondary}" style="font-variant-numeric: tabular-nums">${row.n}</text>`);
    } else {
      out.push(`<text x="${meanX}" y="${y}" dy="0.35em" text-anchor="end" fill="${INK.secondary}">no ratings yet</text>`);
    }
    out.push('</g>');
  });
  out.push('</svg>');
  return out.join('');
}

// The latest of the rows' times in field ('time', or 'deleted' in the deleted rows).
const latest = (rows, field) => rows.reduce((last, r) => (r[field] > last ? r[field] : last), '');

// [{code, rows, rated, comments, last}] from rows of ratings (data.ratings or data.deleted), the most recently active first.
function participants(ratings) {
  const people = new Map();
  for (const r of ratings) {
    if (!people.has(r.participant)) people.set(r.participant, []);
    people.get(r.participant).push(r);
  }
  return [...people].map(([code, rows]) => ({
    code,
    rows,
    rated: rows.filter((r) => r.rating).length,
    comments: rows.filter((r) => (r.comment || '').trim()).length,
    last: latest(rows, 'time'),
  })).sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : 0));
}

if (typeof module !== 'undefined') module.exports = { statistics, chart, participants, summary };

// ------------------------------------------------------------------ the page
if (typeof document !== 'undefined') {
  const $ = (id) => document.getElementById(id);
  const when = (time) => (time ? new Date(time).toLocaleString() : '');
  let data = null;

  const screen = (name) => {
    for (const id of ['loading', 'login', 'dashboard']) $(id).hidden = id !== name;
  };

  const cell = (tr, text, className) => {
    const td = tr.insertCell();
    td.textContent = text;
    if (className) td.className = className;
    return td;
  };

  // A button in a cell of its own at the end of the row.
  const action = (tr, text, className, onClick) => {
    const button = document.createElement('button');
    button.className = className;
    button.textContent = text;
    button.addEventListener('click', onClick);
    tr.insertCell().append(button);
    return button;
  };

  // A row of a participants table: the code, the number of harmonisations rated and commented, and a time.
  const personRow = (body, person, time, total) => {
    const tr = body.insertRow();
    cell(tr, person.code, 'code');
    cell(tr, `${person.rated} / ${total}`, 'number');
    cell(tr, String(person.comments), 'number');
    cell(tr, when(time), 'time');
    return tr;
  };

  const showPerson = (person) => {
    const order = new Map(data.pieces.map((p, i) => [p.id, i]));
    const of = (r) => data.harmonisations[r.harmonisation] || { piece: r.piece, system: r.system, run: r.run };
    const rows = person.rows.slice().sort((a, b) => (order.get(of(a).piece) - order.get(of(b).piece)) || byOrder(of(a), of(b)));
    $('person-title').textContent = `Participant ${person.code}`;
    const body = $('person-ratings').tBodies[0];
    body.replaceChildren();
    for (const r of rows) {
      const tr = body.insertRow();
      cell(tr, of(r).piece);
      cell(tr, harmonisationName(of(r)));
      cell(tr, r.rating || '–');
      cell(tr, r.comment || '', 'comment');
      cell(tr, when(r.time), 'time');
    }
    $('person').hidden = false;
    $('person').scrollIntoView({ behavior: 'smooth' });
  };

  const render = () => {
    const stats = statistics(data);
    const people = participants(data.ratings);
    const total = Object.keys(data.harmonisations).length;
    const rated = data.ratings.filter((r) => r.rating).length;
    const complete = people.filter((p) => p.rated >= total).length;
    const last = people.length ? people[0].last : '';
    $('totals').textContent = `${people.length} participant${people.length === 1 ? '' : 's'} (${complete} rated all ${total}`
      + ` harmonisations) · ${rated} ratings · ${people.reduce((n, p) => n + p.comments, 0)} comments`
      + (last ? ` · last activity ${when(last)}` : '');
    $('chart-all').innerHTML = chart(stats.overall, 'Mean rating of each system over all melodies');
    $('charts-pieces').replaceChildren();
    stats.pieces.forEach(({ piece, rows }, i) => {
      const h2 = document.createElement('h2');
      h2.textContent = `Melody ${i + 1}: ${piece.id} (${piece.key})`;
      const div = document.createElement('div');
      div.className = 'chart';
      div.innerHTML = chart(rows, `Mean rating of each harmonisation of ${piece.id}`);
      $('charts-pieces').append(h2, div);
    });
    const body = $('participants').tBodies[0];
    body.replaceChildren();
    $('no-participants').hidden = people.length > 0;
    $('participants').hidden = people.length === 0;
    for (const person of people) {
      const tr = personRow(body, person, person.last, total);
      action(tr, 'Ratings', 'link', () => showPerson(person));
      const cross = action(tr, '✕', 'delete', () => deletePerson(person));
      cross.title = 'Delete this participant\'s ratings and comments';
      cross.setAttribute('aria-label', `Delete the ratings and comments of participant ${person.code}`);
    }
    const deleted = participants(data.deleted);
    const deletedBody = $('deleted').tBodies[0];
    deletedBody.replaceChildren();
    $('deleted-participants').hidden = deleted.length === 0;
    for (const person of deleted) {
      const tr = personRow(deletedBody, person, latest(person.rows, 'deleted'), total);
      action(tr, 'Restore', 'link', () => move('restore', person));
    }
    $('person').hidden = true;
  };

  const load = async () => {
    const response = await fetch('../api/admin/data', { cache: 'no-store' });
    if (response.status === 401 || response.status === 503) {
      $('login-error').textContent = response.status === 503
        ? 'The administrator login is not set up on the server (ADMIN_USER and ADMIN_PASSWORD, see README.md).' : '';
      screen('login');
      return;
    }
    if (!response.ok) throw new Error(response.status);
    data = await response.json();
    render();
    screen('dashboard');
  };

  // Deletes or restores (kind: 'delete' or 'restore') the participant on the server, then shows the data again (or the
  // login, if the session has ended).
  const move = async (kind, person) => {
    try {
      const response = await fetch(`../api/admin/${kind}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participant: person.code }) });
      if (!response.ok && response.status !== 401) {
        window.alert(`The participant could not be ${kind === 'delete' ? 'deleted' : 'restored'} (error ${response.status}).`);
      }
      await load();
    } catch (e) {
      window.alert('Could not reach the server.');
    }
  };

  const deletePerson = (person) => {
    const question = `Delete participant ${person.code}?\n\n`
      + `Their ${person.rated} rating${person.rated === 1 ? '' : 's'} and ${person.comments} comment${person.comments === 1 ? '' : 's'}`
      + ' will no longer count. They stay under "Deleted participants", from where you can restore them.';
    if (window.confirm(question)) move('delete', person);
  };

  $('login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    $('login-error').textContent = '';
    try {
      const response = await fetch('../api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user: $('user').value, password: $('password').value }) });
      if (response.ok) {
        $('password').value = '';
        await load();
      } else {
        $('login-error').textContent = response.status === 429 ? 'Too many failed logins: try again in 10 minutes.'
          : response.status === 503 ? 'The administrator login is not set up on the server.'
            : 'Wrong login or password.';
      }
    } catch (e) {
      $('login-error').textContent = 'Could not reach the server.';
    }
  });
  $('logout').addEventListener('click', async () => {
    await fetch('../api/admin/logout', { method: 'POST' }).catch(() => {});
    data = null;
    screen('login');
  });
  $('refresh').addEventListener('click', () => load().catch(() => { $('totals').textContent = 'Could not reach the server.'; }));
  load().catch(() => {
    $('loading').textContent = 'Could not reach the server.';
  });
}
