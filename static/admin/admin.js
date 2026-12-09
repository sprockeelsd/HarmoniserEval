'use strict';
// The administrator page: the login, then the mean rating of every system on each melody and over all of them, and each
// participant's ratings, which the red cross deletes (POST api/admin/delete, after a confirmation). Everything is computed
// here from GET api/admin/data (server.py), which answers only with the session cookie that the login sets; the page
// itself holds no data.

const SCORE = { 'very good': 5, good: 4, average: 3, 'below average': 2, bad: 1 };
const SCALE = [[1, 'bad'], [2, 'below average'], [3, 'average'], [4, 'good'], [5, 'very good']];
// The systems in the order of the comparison's tables (Experiments/results.md), with their names there.
const SYSTEMS = [['Composer', 'Composer'], ['Random', 'Random'], ['ContextVectors', 'Context vectors'],
  ['AutoHarmonizer', 'AutoHarmonizer'], ['AccoMontage2', 'AccoMontage2'], ['Harmoniser', 'Harmoniser']];
const RUNS = ['', 'default', 'default, info', 'info'];
const INK = { mark: '#257de0', text: '#191919', secondary: '#666666', grid: '#e7e7e7', surface: '#ffffff' };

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

function summary(scores) {
  const n = scores.length;
  const mean = n ? scores.reduce((a, b) => a + b, 0) / n : null;
  const sd = n > 1 ? Math.sqrt(scores.reduce((a, s) => a + (s - mean) ** 2, 0) / (n - 1)) : null;
  const counts = SCALE.map(([value]) => scores.filter((s) => s === value).length);
  return { n, mean, sd, counts };
}

// {overall: [row], pieces: [{piece, rows: [row]}]}, a row being {label, n, mean, sd, counts}.
function statistics(data) {
  const scored = data.ratings.filter((r) => r.rating in SCORE && r.harmonisation in data.harmonisations);
  const scoresOf = (ids) => scored.filter((r) => ids.has(r.harmonisation)).map((r) => SCORE[r.rating]);
  const entries = Object.entries(data.harmonisations).map(([id, h]) => ({ id, ...h }));
  const pieces = data.pieces.map((piece) => ({
    piece,
    rows: entries.filter((h) => h.piece === piece.id).sort(byOrder)
      .map((h) => ({ label: harmonisationName(h), ...summary(scoresOf(new Set([h.id]))) })),
  }));
  // Over all melodies: each system, or each of its two runs where they differ on some melody.
  const overall = [];
  const systems = [...new Set(entries.map((h) => h.system))].sort((a, b) => systemIndex(a) - systemIndex(b));
  for (const system of systems) {
    const own = entries.filter((h) => h.system === system);
    const runs = own.some((h) => h.run === 'info')
      ? [['default', ['default', 'default, info']], ['info', ['info', 'default, info']]]
      : [['', null]];
    for (const [run, given] of runs) {
      const ids = new Set(own.filter((h) => !given || given.includes(h.run)).map((h) => h.id));
      overall.push({ label: systemName(system) + (run ? `, ${run}` : ''), ...summary(scoresOf(ids)) });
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
    + `, ${row.n} rating${row.n > 1 ? 's' : ''} (${counts})`;
}

// One row per system: its name, the mean (dot) with one standard deviation either side (line) on the scale from 1 to 5,
// and the same as figures with the number of ratings. An SVG string; every text in it is escaped.
function chart(rows, title) {
  const W = 900, NAME = 200, FIGURES = 170, ROW = 30, HEAD = 22, AXIS = 40;
  const x0 = NAME, x1 = W - FIGURES - 20;
  const x = (v) => (x0 + ((v - 0.5) / 5) * (x1 - x0)).toFixed(1);
  const bottom = HEAD + rows.length * ROW;
  const meanX = W - 70, countX = W;  // right edges of the two figure columns
  const out = [`<svg viewBox="0 0 ${W} ${bottom + AXIS}" role="img" font-family="system-ui, -apple-system, 'Segoe UI', sans-serif" font-size="13">`,
    `<title>${escape(title)}</title>`,
    `<text x="${meanX}" y="14" text-anchor="end" fill="${INK.secondary}">mean ± SD</text>`,
    `<text x="${countX}" y="14" text-anchor="end" fill="${INK.secondary}">ratings</text>`];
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
        const a = x(Math.max(0.5, row.mean - row.sd)), b = x(Math.min(5.5, row.mean + row.sd));
        out.push(`<g stroke="${INK.mark}" stroke-width="2" stroke-linecap="round">`,
          `<line x1="${a}" x2="${b}" y1="${y}" y2="${y}"/>`,
          `<line x1="${a}" x2="${a}" y1="${y - 4}" y2="${y + 4}"/><line x1="${b}" x2="${b}" y1="${y - 4}" y2="${y + 4}"/></g>`);
      }
      out.push(`<circle cx="${x(row.mean)}" cy="${y}" r="5" fill="${INK.mark}" stroke="${INK.surface}" stroke-width="2"/>`,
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

// [{code, rows, rated, comments, last}], the most recently active first.
function participants(data) {
  const people = new Map();
  for (const r of data.ratings) {
    if (!people.has(r.participant)) people.set(r.participant, []);
    people.get(r.participant).push(r);
  }
  return [...people].map(([code, rows]) => ({
    code,
    rows,
    rated: rows.filter((r) => r.rating).length,
    comments: rows.filter((r) => (r.comment || '').trim()).length,
    last: rows.reduce((latest, r) => (r.time > latest ? r.time : latest), ''),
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
    const people = participants(data);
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
      const tr = body.insertRow();
      cell(tr, person.code, 'code');
      cell(tr, `${person.rated} / ${total}`, 'number');
      cell(tr, String(person.comments), 'number');
      cell(tr, when(person.last), 'time');
      const button = document.createElement('button');
      button.className = 'link';
      button.textContent = 'Ratings';
      button.addEventListener('click', () => showPerson(person));
      tr.insertCell().append(button);
      const cross = document.createElement('button');
      cross.className = 'delete';
      cross.textContent = '✕';
      cross.title = 'Delete this participant\'s ratings and comments';
      cross.setAttribute('aria-label', `Delete the ratings and comments of participant ${person.code}`);
      cross.addEventListener('click', () => deletePerson(person));
      tr.insertCell().append(cross);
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

  // After the administrator confirms: deletes the participant's rows on the server, then shows the data without them (or
  // the login, if the session has ended).
  const deletePerson = async (person) => {
    const question = `Delete all the data of participant ${person.code}?\n\n`
      + `${person.rated} rating${person.rated === 1 ? '' : 's'} and ${person.comments} comment${person.comments === 1 ? '' : 's'}`
      + ' will be deleted for good.';
    if (!window.confirm(question)) return;
    try {
      const response = await fetch('../api/admin/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participant: person.code }) });
      if (!response.ok && response.status !== 401) {
        window.alert(`The participant could not be deleted (error ${response.status}).`);
      }
      await load();
    } catch (e) {
      window.alert('Could not reach the server.');
    }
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
