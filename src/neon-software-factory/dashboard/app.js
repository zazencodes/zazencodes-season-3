// Software Factory dashboard: one board of jobs, a detail view per job, read-only Pi conversations,
// and the factory floor pinned to the bottom of every page.
// Plain ES modules, no build step. All data comes from /api/state and the /api/events stream.

const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view');

const state = {
  meta: null,
  jobs: new Map(),
  route: { name: 'board' },
  transcripts: new Map(), // "job/session" -> items
  stream: null, // { key, text, thinking } while a reply streams
  seen: new Set(),
};

// ------------------------------------------------------------------ helpers

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const time = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-CA', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '');

function elapsed(from, to) {
  if (!from) return '';
  const s = Math.max(0, Math.round(((to ? new Date(to) : new Date()) - new Date(from)) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

const tokens = (value) => {
  const n = Number(value) || 0;
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n);
};
const dollars = (value, digits) => (Number(value) ? ` · $${Number(value).toFixed(digits)}` : '');

/** A small, safe markdown renderer: headings, lists, task boxes, code, bold. Input is escaped first. */
function md(text) {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n');
  const out = [];
  let list = false;
  let para = [];
  const inline = (s) =>
    esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  const flush = () => {
    if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`);
    para = [];
  };
  const closeList = () => {
    if (list) out.push('</ul>');
    list = false;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('```')) {
      flush();
      closeList();
      const code = [];
      while (++i < lines.length && !lines[i].startsWith('```')) code.push(lines[i]);
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    const li = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(line);
    if (h) {
      flush();
      closeList();
      out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
    } else if (li) {
      flush();
      if (!list) out.push('<ul>');
      list = true;
      const task = /^\[([ xX])\]\s+(.*)$/.exec(li[1]);
      out.push(task ? `<li class="task">${task[1] === ' ' ? '☐' : '☑'} ${inline(task[2])}</li>` : `<li>${inline(li[1])}</li>`);
    } else if (!line.trim()) {
      flush();
      closeList();
    } else {
      closeList();
      para.push(line);
    }
  }
  flush();
  closeList();
  return out.join('');
}

function toast(message, bad = false) {
  const el = document.createElement('div');
  el.className = `toast${bad ? ' bad' : ''}`;
  el.textContent = message;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), bad ? 8000 : 4000);
}

async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error(data?.error ?? `Request failed (${res.status})`);
  return data;
}

// ------------------------------------------------------------------ job status

const TRACK = ['Spec', 'Setup', 'Build', 'Review', 'Preview', 'Decide'];
const STAGE_INDEX = {
  queued: -1, spec: 0, 'spec-approval': 0, setup: 1, build: 2, checks: 2, review: 3, preview: 4,
  ready: 5, approving: 5, merged: 5, discarding: 5, discarded: 5,
};

const lastRound = (job) => job.rounds[job.rounds.length - 1];

// Video takes: the newest one is current. A take that is opening, recording or trimming is still running.
const VIDEO_STEPS = [['opening', 'Opening'], ['recording', 'Recording'], ['trimming', 'Trimming'], ['done', 'Done']];
const currentTake = (job) => job.videos[job.videos.length - 1];
const recording = (job) => ['opening', 'recording', 'trimming'].includes(currentTake(job)?.status);
/** The commit the job's latest build or merge left, to tell which takes show an older build. */
const jobHead = (job) => [...job.rounds].reverse().find((r) => r.build.commit)?.build.commit ?? null;

function status(job) {
  const n = lastRound(job)?.n ?? 1;
  if (job.stage === 'ready' && recording(job)) return [`Recording video · take ${currentTake(job).n}`, 'live'];
  switch (job.stage) {
    case 'queued': return ['Queued', 'idle'];
    case 'spec': return ['Writing spec', 'live'];
    case 'spec-approval': return ['Spec needs approval', 'needs'];
    case 'setup': return ['Setting up', 'live'];
    case 'build': return [`Building · round ${n}`, 'live'];
    case 'checks': return [`Checks · round ${n}`, 'live'];
    case 'review': return [`Reviewing · round ${n}`, 'live'];
    case 'preview': return ['Starting preview', 'live'];
    case 'ready': return ['Needs decision', 'needs'];
    case 'approving': return ['Merging', 'live'];
    case 'merged': return ['Merged', 'good'];
    case 'discarding': return ['Discarding', 'live'];
    case 'discarded': return ['Discarded', 'idle'];
    case 'failed': return ['Failed', 'bad'];
    default: return [job.stage, 'idle'];
  }
}

const statusPill = (job) => {
  const [label, kind] = status(job);
  return `<span class="status s-${kind}"><span class="dot"></span>${esc(label)}</span>`;
};

function track(job) {
  const failed = job.stage === 'failed';
  const idx = failed ? (STAGE_INDEX[job.failedIn] ?? 0) : STAGE_INDEX[job.stage];
  const [, kind] = status(job);
  const segs = TRACK.map((_, i) => {
    let cls = '';
    if (i < idx) cls = 'done';
    else if (i === idx) cls = failed ? 'fail' : job.stage === 'merged' ? 'ok' : kind === 'needs' ? 'wait' : job.stage === 'discarded' ? 'done' : 'now';
    return `<span class="seg ${cls}"></span>`;
  }).join('');
  const labels = TRACK.map((t, i) => `<span class="${i === idx ? 'now' : ''}">${t}</span>`).join('');
  return `<div><div class="track" role="img" aria-label="Stage: ${esc(status(job)[0])}">${segs}</div><div class="track-labels">${labels}</div></div>`;
}

const VERDICT_LABEL = { PASS: 'Pass', CHANGES: 'Changes', running: 'Reviewing', pending: 'Waiting', failed: 'Error' };
const REVIEWER_LABEL = { 'code-quality': 'Code', security: 'Security', 'edge-cases': 'Edge cases' };
const reviewerName = (r) => REVIEWER_LABEL[r] ?? r;

function verdictChips(job) {
  const round = lastRound(job);
  const reviewers = state.meta?.reviewers ?? [];
  return `<div class="verdicts">${reviewers
    .map((r) => {
      const v = round?.reviews?.[r]?.verdict ?? 'pending';
      return `<span class="verdict v-${v}" title="${esc(reviewerName(r))} reviewer: ${esc(VERDICT_LABEL[v])}"><span class="dot"></span>${esc(reviewerName(r))} <b>${esc(VERDICT_LABEL[v])}</b></span>`;
    })
    .join('')}</div>`;
}

function previewLink(job, short = true) {
  const live = job.stage === 'ready' || job.stage === 'approving';
  const label = short ? job.previewUrl.replace('http://', '') : job.previewUrl;
  if (!live) return `<span class="muted">${esc(label)}</span>`;
  return `<span class="updot ${job.previewUp ? 'up' : ''}" title="${job.previewUp ? 'Answering' : 'Not answering'}"></span><a href="${esc(job.previewUrl)}" target="_blank" rel="noopener">${esc(label)}</a>`;
}

function cardNote(job) {
  if (job.error) return `<p class="card-note err" title="${esc(job.error)}">${esc(job.error.split('\n')[0])}</p>`;
  if (job.stage === 'ready' && recording(job)) return `<p class="card-note">Video take ${currentTake(job).n}: ${esc(currentTake(job).status)}</p>`;
  if (job.stage === 'ready') return `<p class="card-note needs">Open the preview, then approve or discard</p>`;
  if (job.stage === 'spec-approval') return `<p class="card-note needs">Read the spec, then approve it</p>`;
  const last = job.activity[job.activity.length - 1];
  return `<p class="card-note" title="${esc(last?.text)}">${esc(last?.text ?? '')}</p>`;
}

// ------------------------------------------------------------------ factory floor

/** One column per stage. A failed job stays in the column it failed in. */
const FLOOR = [
  { label: 'Queued', who: () => 'waiting for a slot', stages: ['queued'] },
  { label: 'Spec', who: () => 'spec writer', stages: ['spec', 'spec-approval'] },
  { label: 'Setup', who: () => 'worktree · Neon branch', stages: ['setup'] },
  { label: 'Build', who: () => 'builder · checks', stages: ['build', 'checks'] },
  { label: 'Review', who: (meta) => `${meta.reviewers.length} reviewers`, stages: ['review'] },
  { label: 'Preview', who: () => 'app on its own port', stages: ['preview'] },
  { label: 'Decide', who: () => 'you', stages: ['ready', 'approving', 'discarding'] },
  { label: 'Done', who: () => 'merged · discarded', stages: ['merged', 'discarded'], done: true },
];

function renderFloor() {
  const columns = FLOOR.map(() => []);
  for (const job of [...state.jobs.values()].sort((a, b) => a.number - b.number)) {
    const stage = job.stage === 'failed' ? job.failedIn : job.stage;
    const i = FLOOR.findIndex((c) => c.stages.includes(stage));
    if (i === -1) throw new Error(`Job ${job.id} is in a stage the floor does not show: ${stage}`);
    columns[i].push(job);
  }
  columns[FLOOR.length - 1].reverse();
  const current = state.route.name === 'job' ? state.route.id : null;
  $('#floor').innerHTML = FLOOR.map((c, i) => {
    const jobs = columns[i];
    const needs = jobs.some((j) => status(j)[1] === 'needs');
    const chips = jobs
      .map((j) => {
        const [label, kind] = status(j);
        return `<a class="floor-job k-${kind}" href="#/jobs/${esc(j.id)}" title="${esc(`${j.id} · ${label}`)}"${j.id === current ? ' aria-current="page"' : ''}><span class="dot"></span><span class="mono">${esc(j.id.slice(0, 3))}</span><span class="t">${esc(j.title)}</span></a>`;
      })
      .join('');
    return `<section class="floor-col${c.done ? ' done' : ''}${needs ? ' needs' : ''}">
  <div class="floor-head"><span class="floor-label">${c.label}</span><span class="floor-count">${jobs.length || ''}</span></div>
  <div class="floor-who">${esc(c.who(state.meta))}</div>
  <div class="floor-jobs">${chips || '<span class="floor-empty">—</span>'}</div>
</section>`;
  }).join('');
}

// ------------------------------------------------------------------ board

function renderBoard() {
  const jobs = [...state.jobs.values()].sort((a, b) => a.number - b.number);
  const active = jobs.filter((j) => !['merged', 'discarded'].includes(j.stage));
  const finished = jobs.filter((j) => ['merged', 'discarded'].includes(j.stage)).reverse();
  const count = (kind) => active.filter((j) => status(j)[1] === kind).length;

  const cards = active
    .map((job) => {
      const fresh = !state.seen.has(job.id);
      state.seen.add(job.id);
      return `<article class="card card-job${fresh ? ' fresh' : ''}">
  <div class="card-top"><span class="mono muted">${esc(job.id.slice(0, 3))}</span>${statusPill(job)}</div>
  <h2 class="card-title"><a class="card-link" href="#/jobs/${esc(job.id)}">${esc(job.title)}</a></h2>
  ${track(job)}
  ${verdictChips(job)}
  <dl class="facts">
    <dt>Git</dt><dd title="${esc(job.gitBranch)}">${esc(job.gitBranch)}</dd>
    <dt>Neon</dt><dd title="${esc(job.neonBranch)}">${esc(job.neonBranchId ?? '—')}</dd>
    <dt>Preview</dt><dd>${previewLink(job)}</dd>
  </dl>
  ${cardNote(job)}
</article>`;
    })
    .join('');

  const finishedRows = finished
    .map(
      (j) => `<tr class="row-link" data-href="#/jobs/${esc(j.id)}" tabindex="0">
  <td class="mono muted">${esc(j.id.slice(0, 3))}</td><td>${esc(j.title)}</td><td>${statusPill(j)}</td>
  <td class="mono muted">${esc(j.mergeCommit ? j.mergeCommit.slice(0, 8) : '—')}</td><td class="mono muted">${esc(time(j.updatedAt))}</td></tr>`,
    )
    .join('');

  view.innerHTML = `
<div class="page-head">
  <div>
    <h1>Jobs</h1>
    <p>Each job gets a spec, a Git worktree, a Neon branch, three reviews and a preview. You approve or discard.</p>
  </div>
  <div class="summary">
    <span><b>${count('live')}</b><span class="muted">working</span></span>
    <span><b>${count('needs')}</b><span class="muted">need you</span></span>
    <span><b>${count('bad')}</b><span class="muted">failed</span></span>
    <span><b>${finished.filter((j) => j.stage === 'merged').length}</b><span class="muted">merged</span></span>
  </div>
  <button class="btn btn-primary" id="new-jobs">New jobs</button>
</div>
${modelsSection()}
${active.length ? `<div class="board">${cards}</div>` : `<div class="empty"><h2>No jobs running</h2><p>Pick issues or write a short request. Each one becomes a job with its own branch, database and preview.</p><button class="btn btn-primary" id="new-jobs-empty">New jobs</button></div>`}
${finished.length ? `<section class="block"><h2>Finished</h2><table class="list"><thead><tr><th>Job</th><th>Title</th><th>Result</th><th>Merge</th><th>Updated</th></tr></thead><tbody>${finishedRows}</tbody></table></section>` : ''}`;

  for (const id of ['#new-jobs', '#new-jobs-empty']) $(id)?.addEventListener('click', openSubmit);
  for (const btn of view.querySelectorAll('[data-worker]')) btn.addEventListener('click', () => openModelPicker(btn.dataset.worker || null));
  for (const row of view.querySelectorAll('tr.row-link')) {
    const go = () => (location.hash = row.dataset.href);
    row.addEventListener('click', go);
    row.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  }
}

// ------------------------------------------------------------------ models

const workerLabel = (w) =>
  ({ 'spec-writer': 'Spec writer', builder: 'Builder', video: 'Video' })[w] ?? `Review · ${reviewerName(w.replace(/^reviewer-/, ''))}`;

/** What a worker runs with once "default" is filled in from the system default. */
function resolved(worker) {
  const { default: d, workers } = state.meta.models;
  const w = workers[worker];
  return { model: w.model === 'default' ? d.model : w.model, thinking: w.thinking === 'default' ? d.thinking : w.thinking };
}

function modelsSection() {
  const { default: d, workers } = state.meta.models;
  const tile = (worker, label, model, thinking, title) => `<button class="worker${worker ? '' : ' worker-default'}" data-worker="${esc(worker)}" title="${esc(title)}">
  <span class="w-label">${esc(label)}</span>
  <span class="w-model">${model === 'default' ? '<span class="muted">Default</span>' : esc(model)}</span>
  <span class="w-effort">${thinking === 'default' ? 'Default effort' : `${esc(thinking)} effort`}</span></button>`;
  return `<section class="models" aria-labelledby="models-title">
  <div class="models-head"><h2 id="models-title">Models</h2><span class="muted">Workers on Default use the system default. Saving commits factory/models.json to ${esc(state.meta.mainBranch)}.</span></div>
  <div class="workers">
    ${tile('', 'System default', d.model, d.thinking, 'Every worker on Default runs with this model and effort')}
    ${state.meta.workers.map((w) => {
      const r = resolved(w);
      return tile(w, workerLabel(w), workers[w].model, workers[w].thinking, `${workerLabel(w)} runs ${r.model} at ${r.thinking} effort`);
    }).join('')}
  </div>
</section>`;
}

function applyModels(models) {
  state.meta.models = models;
  $('#model').textContent = `${models.default.model} · ${models.default.thinking}`;
  if (state.route.name === 'board') renderBoard();
}

const contextSize = (n) => (n == null ? '' : n >= 1e6 ? `${+(n / 1e6).toFixed(2)}M` : `${Math.round(n / 1000)}K`);

/** Pi's model list is read once per page load; it changes only when Pi's own setup does. */
async function piModels() {
  state.piModels ??= api('/api/pi-models').catch((error) => {
    state.piModels = null;
    throw error;
  });
  return state.piModels;
}

/** Pick a model and effort for one worker, or for the system default when worker is null. */
function openModelPicker(worker) {
  const models = state.meta.models;
  const levels = state.meta.thinkingLevels;
  const isSystem = worker === null;
  const label = isSystem ? 'System default' : workerLabel(worker);
  const pick = { ...(isSystem ? models.default : models.workers[worker]) };
  let list = null; // Pi's models once loaded
  let shown = []; // the options on screen
  let active = 0;

  const dlg = $('#model-dialog');
  dlg.innerHTML = `<form id="model-form">
<div class="d-head"><h2 id="model-title">${esc(label)}</h2><p>${isSystem ? 'Every worker on Default runs with this model and effort.' : `Default uses the system default: ${esc(models.default.model)} at ${esc(models.default.thinking)} effort.`}</p></div>
<div class="d-body">
  <input class="input" id="model-search" type="search" placeholder="Search Pi's models, or type any provider/id" autocomplete="off" spellcheck="false" aria-label="Search models" aria-controls="model-list" autofocus>
  <div class="model-list" id="model-list" role="listbox" aria-label="Pi models"><p class="muted list-note">Loading Pi's models…</p></div>
  <div class="field"><span>Effort</span><div class="effort" id="effort" role="radiogroup" aria-label="Effort"></div></div>
</div>
<div class="d-foot"><span class="pick mono" id="model-pick"></span><button type="button" class="btn" id="model-cancel">Cancel</button><button class="btn btn-primary" id="model-save">Save</button></div>
</form>`;
  const search = $('#model-search');
  const listEl = $('#model-list');

  const levelsFor = (model) => {
    const target = model === 'default' ? models.default.model : model;
    return list?.find((m) => `${m.provider}/${m.id}` === target)?.thinking ?? levels;
  };

  const renderEffort = () => {
    const supported = levelsFor(pick.model);
    const choices = isSystem ? supported : ['default', ...supported];
    if (!choices.includes(pick.thinking)) {
      // Keep the closest level the model supports.
      const want = levels.indexOf(pick.thinking);
      pick.thinking = isSystem ? supported.reduce((a, b) => (Math.abs(levels.indexOf(b) - want) < Math.abs(levels.indexOf(a) - want) ? b : a)) : 'default';
    }
    $('#effort').innerHTML = choices
      .map((t) => `<button type="button" role="radio" aria-checked="${t === pick.thinking}" data-thinking="${esc(t)}">${t === 'default' ? `Default (${esc(models.default.thinking)})` : esc(t)}</button>`)
      .join('');
    for (const b of $('#effort').querySelectorAll('button')) b.addEventListener('click', () => {
      pick.thinking = b.dataset.thinking;
      renderEffort();
    });
    const shownModel = pick.model === 'default' ? `Default (${models.default.model})` : pick.model;
    $('#model-pick').textContent = `${shownModel} · ${pick.thinking === 'default' ? `Default (${models.default.thinking})` : pick.thinking}`;
  };

  const renderList = () => {
    const q = search.value.trim();
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (text) => words.every((w) => text.toLowerCase().includes(w));
    shown = [];
    if (!isSystem && hit(`default ${models.default.model}`)) shown.push({ value: 'default', html: `<span class="id">Default</span><span class="name mono">${esc(models.default.model)}</span><span class="ctx"></span>` });
    for (const m of list ?? []) {
      const value = `${m.provider}/${m.id}`;
      if (hit(`${value} ${m.name}`)) shown.push({ value, html: `<span class="id">${esc(value)}</span><span class="name">${esc(m.name)}</span><span class="ctx mono">${contextSize(m.contextWindow)}</span>` });
    }
    if (q && !/\s/.test(q) && q !== 'default' && !shown.some((o) => o.value === q)) {
      shown.push({ value: q, html: `<span class="id">Use ${esc(q)}</span><span class="name">${list ? 'not in Pi\'s list' : 'as typed'}</span><span class="ctx"></span>` });
    }
    active = Math.min(active, Math.max(0, shown.length - 1));
    const note = list ? '' : listEl.querySelector('.list-note')?.outerHTML ?? '';
    listEl.innerHTML = note + (shown.length
      ? shown.map((o, i) => `<div class="model-opt${i === active ? ' active' : ''}" role="option" id="model-opt-${i}" data-i="${i}" aria-selected="${o.value === pick.model}">${o.html}</div>`).join('')
      : list ? '<p class="muted list-note">No model matches. Type a full provider/id to use it anyway.</p>' : '');
    search.setAttribute('aria-activedescendant', shown.length ? `model-opt-${active}` : '');
    for (const el of listEl.querySelectorAll('.model-opt')) el.addEventListener('click', () => choose(Number(el.dataset.i)));
  };

  const choose = (i) => {
    if (!shown[i]) return;
    pick.model = shown[i].value;
    active = i;
    renderList();
    renderEffort();
  };

  const move = (by) => {
    if (!shown.length) return;
    active = (active + by + shown.length) % shown.length;
    for (const el of listEl.querySelectorAll('.model-opt')) el.classList.toggle('active', Number(el.dataset.i) === active);
    search.setAttribute('aria-activedescendant', `model-opt-${active}`);
    $(`#model-opt-${active}`)?.scrollIntoView({ block: 'nearest' });
  };

  search.addEventListener('input', () => {
    active = 0;
    renderList();
  });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      move(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(active);
    }
  });
  $('#model-cancel').addEventListener('click', () => dlg.close());
  $('#model-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const next = structuredClone(models);
    if (isSystem) next.default = { ...pick };
    else next.workers[worker] = { ...pick };
    $('#model-save').disabled = true;
    try {
      applyModels(await api('/api/models', next));
      dlg.close();
      toast(`${label}: ${pick.model === 'default' ? 'Default' : pick.model} · ${pick.thinking === 'default' ? 'Default effort' : `${pick.thinking} effort`}. Committed factory/models.json.`);
    } catch (error) {
      toast(error.message, true);
      $('#model-save').disabled = false;
    }
  });

  renderList();
  renderEffort();
  dlg.showModal();
  piModels()
    .then((models) => {
      list = models;
      renderList();
      active = Math.max(0, shown.findIndex((o) => o.value === pick.model));
      move(0); // highlight the current choice and scroll it into view
      renderEffort();
    })
    .catch((error) => {
      listEl.innerHTML = `<p class="list-note alert alert-bad">Could not list Pi's models: ${esc(error.message)}. You can still type a provider/id.</p>`;
      renderList();
    });
}

// ------------------------------------------------------------------ job detail

function actionsFor(job) {
  const b = [];
  if (job.stage === 'ready') {
    const busy = recording(job);
    const wait = busy ? ' disabled title="Waits for the video recording to finish"' : '';
    b.push(`<a class="btn" href="${esc(job.previewUrl)}" target="_blank" rel="noopener">Open preview</a>`);
    b.push(busy
      ? `<button class="btn" disabled>Recording video…</button>`
      : `<button class="btn" data-act="video" title="Record a video of the preview showing this feature">${job.videos.length ? 'Record again' : 'Record video'}</button>`);
    b.push(`<button class="btn" data-act="update"${wait || ` title="Merge ${esc(state.meta.mainBranch)} into this job; the builder resolves conflicts"`}>Update from ${esc(state.meta.mainBranch)}</button>`);
    b.push(`<button class="btn btn-primary" data-act="approve"${wait}>Approve and merge</button>`);
  }
  if (job.stage === 'spec-approval') b.push(`<button class="btn btn-primary" data-act="approve-spec">Approve spec</button>`);
  if (job.stage === 'failed' && ['spec', 'review', 'preview'].includes(job.failedIn)) b.push(`<button class="btn btn-primary" data-act="retry" title="Resume this job from the ${esc(job.failedIn)} stage">Retry</button>`);
  if (!['merged', 'discarded', 'discarding', 'approving'].includes(job.stage)) b.push(`<button class="btn btn-danger" data-act="discard">Discard</button>`);
  return b.join('');
}

function renderJobShell(job) {
  const tab = state.route.tab;
  const sessions = job.sessions.length;
  view.innerHTML = `
<a class="back" href="#/">← All jobs</a>
<div class="detail-head" id="job-head"></div>
<div id="job-alert"></div>
<nav class="tabs" role="tablist">
  ${[['overview', 'Overview'], ['spec', 'Spec'], ['video', `Video<span class="count" data-count="videos">${job.videos.length || ''}</span>`], ['conversations', `Conversations<span class="count" data-count="sessions">${sessions}</span>`], ['activity', 'Activity']]
    .map(([id, label]) => `<a class="tab" role="tab" aria-selected="${tab === id}" href="#/jobs/${esc(job.id)}/${id}">${label}</a>`)
    .join('')}
</nav>
<div id="job-body"></div>`;
  renderJobHead(job);
  renderJobBody(job, true);
}

function renderJobHead(job) {
  $('#job-head').innerHTML = `
<div>
  <div class="ids"><span class="mono muted">${esc(job.id)}</span>${statusPill(job)}</div>
  <h1>${esc(job.title)}</h1>
</div>
<div class="actions">${actionsFor(job)}</div>`;
  for (const btn of $('#job-head').querySelectorAll('[data-act]')) btn.addEventListener('click', () => act(job.id, btn.dataset.act));
  let alert = '';
  if (job.error) alert = `<div class="alert alert-bad"><b>${job.stage === 'failed' ? `Failed in ${esc(job.failedIn ?? 'unknown stage')}` : 'Problem'}:</b> ${esc(job.error)}</div>`;
  else if (job.stage === 'ready') {
    const outstanding = Object.entries(lastRound(job)?.reviews ?? {}).filter(([, r]) => r.verdict === 'CHANGES').map(([n]) => reviewerName(n));
    alert = `<div class="alert alert-needs"><b>Your decision.</b> Inspect the preview at ${esc(job.previewUrl)}, then approve to merge into ${esc(state.meta.mainBranch)}${job.migration ? ` and apply ${esc(job.migration)} to the main database` : ''}, or discard.${outstanding.length ? ` Still requesting changes: ${esc(outstanding.join(', '))}.` : ''}${recording(job) ? ' A video is recording: approve and update wait for it.' : ''}</div>`;
  }
  $('#job-alert').innerHTML = alert;
  const sessionCount = view.querySelector('[data-count="sessions"]');
  if (sessionCount) sessionCount.textContent = job.sessions.length;
  const videoCount = view.querySelector('[data-count="videos"]');
  if (videoCount) videoCount.textContent = job.videos.length || '';
}

function renderJobBody(job, fresh) {
  const tab = state.route.tab;
  const body = $('#job-body');
  if (tab === 'overview') body.innerHTML = overview(job);
  if (tab === 'spec') body.innerHTML = `<div class="panel md">${job.spec ? md(job.spec) : '<p class="muted">The spec writer has not finished yet.</p>'}</div>`;
  if (tab === 'video') {
    // Re-render only when the takes change, so a playing video is not reset by unrelated job updates.
    const sig = JSON.stringify([job.stage, job.videos, jobHead(job)]);
    if (fresh || body.dataset.sig !== sig) {
      body.innerHTML = videoTab(job);
      body.dataset.sig = sig;
      $('[data-act="video"]', body)?.addEventListener('click', () => act(job.id, 'video'));
    }
  } else delete body.dataset.sig;
  if (tab === 'activity') body.innerHTML = `<div class="panel"><ol class="timeline">${[...job.activity].reverse().map((a) => `<li><time>${esc(time(a.at))}</time><span class="${a.level === 'error' ? 'err' : ''}">${esc(a.text)}</span></li>`).join('')}</ol></div>`;
  if (tab === 'conversations') {
    if (fresh || !$('#items')) renderConversations(job);
    else renderSessionList(job);
  }
}

function overview(job) {
  const roundsHtml = [...job.rounds]
    .reverse()
    .map((r) => {
      const reasons = { initial: 'First build', review: 'Rework after review', checks: 'Fix after failed checks', update: `Update from ${state.meta.mainBranch}` };
      const reviews = Object.entries(r.reviews)
        .map(([name, rv]) => `<div class="review">
  <div class="review-head"><span class="name">${esc(reviewerName(name))}</span><span class="verdict v-${rv.verdict}"><span class="dot"></span><b>${esc(VERDICT_LABEL[rv.verdict])}</b></span></div>
  ${rv.report ? `<details><summary>Report</summary><div class="md">${md(rv.report)}</div></details>` : ''}
  ${rv.session ? `<a href="#/jobs/${esc(job.id)}/conversations/${esc(rv.session)}" class="mono" style="font-size:12px">conversation →</a>` : ''}
</div>`)
        .join('');
      const checks = { pending: 'Waiting', running: 'Running', passed: 'Passed', failed: 'Failed' }[r.checks.status];
      const checksKind = { pending: 'idle', running: 'live', passed: 'good', failed: 'bad' }[r.checks.status];
      return `<div class="round">
  <div class="round-head"><h3>Round ${r.n}</h3><span class="muted">${esc(reasons[r.reason])}</span>${r.build.commit ? `<span class="mono muted">${esc(r.build.commit.slice(0, 8))}</span>` : ''}
    <span class="status s-${checksKind}"><span class="dot"></span>Checks ${esc(checks)}</span>
    ${r.build.session ? `<a href="#/jobs/${esc(job.id)}/conversations/${esc(r.build.session)}" class="mono" style="font-size:12px">builder conversation →</a>` : ''}</div>
  ${r.build.summary ? `<details><summary>Builder summary</summary><div class="md">${md(r.build.summary)}</div></details>` : ''}
  ${r.build.files.length ? `<details><summary>${r.build.files.length} changed file${r.build.files.length === 1 ? '' : 's'}</summary><pre class="out">${esc(r.build.files.join('\n'))}</pre></details>` : ''}
  ${r.checks.output ? `<details><summary>Migration and check output</summary><pre class="out">${esc(r.checks.output)}</pre></details>` : ''}
  <div class="reviews">${reviews}</div>
</div>`;
    })
    .join('');

  const usage = job.sessions.reduce((a, s) => ({ input: a.input + s.usage.input, output: a.output + s.usage.output, cost: a.cost + s.usage.cost }), { input: 0, output: 0, cost: 0 });
  return `<div class="grid-2">
<div>
  <div class="panel">
    <h2>Job</h2>
    <dl class="facts">
      <dt>Stage</dt><dd>${esc(job.stage)}</dd>
      <dt>Git branch</dt><dd>${esc(job.gitBranch)}</dd>
      <dt>Worktree</dt><dd>${esc(job.worktree)}</dd>
      <dt>Neon branch</dt><dd>${esc(job.neonBranch)}${job.neonBranchId ? `<br><span class="muted">${esc(job.neonBranchId)}</span>` : ''}</dd>
      <dt>Expires</dt><dd>${esc(job.expiresAt ?? '—')}</dd>
      <dt>Preview</dt><dd>${previewLink(job, false)}</dd>
      <dt>Migration</dt><dd>${esc(job.migration ?? (job.rounds.length ? 'none' : '—'))}</dd>
      <dt>Tokens</dt><dd>${tokens(usage.input)} in · ${tokens(usage.output)} out${dollars(usage.cost, 2)}</dd>
      <dt>Merge</dt><dd>${esc(job.mergeCommit ?? '—')}</dd>
      <dt>Source</dt><dd>${esc(job.source ?? 'typed request')}</dd>
      <dt>Started</dt><dd>${esc(new Date(job.createdAt).toLocaleString('en-CA'))}</dd>
    </dl>
  </div>
  <div class="panel"><h2>Request</h2><div class="md">${md(job.request)}</div></div>
</div>
<div class="panel">
  <h2>Builds and reviews</h2>
  ${track(job)}
  <div style="height:14px"></div>
  ${roundsHtml || '<p class="muted">No build yet. The builder starts once the spec and the workspace are ready.</p>'}
</div>
</div>`;
}

// ------------------------------------------------------------------ video

const videoUrl = (job, take) => `/api/jobs/${encodeURIComponent(job.id)}/videos/${take.n}.mp4`;
const takeLinks = (job, take) =>
  [
    take.status === 'done' ? `<a href="${esc(videoUrl(job, take))}" download="${esc(`${job.id}-video-${take.n}.mp4`)}">Download</a>` : '',
    job.sessions.some((s) => s.key === take.session) ? `<a href="#/jobs/${esc(job.id)}/conversations/${esc(take.session)}">Conversation →</a>` : '',
    `<a href="/api/jobs/${esc(job.id)}/logs/video-${take.n}" target="_blank" rel="noopener">Command log</a>`,
  ].filter(Boolean).join('');

/** The running or failed take: its steps, a live timer and where to watch it. */
function takeProgress(job, take) {
  if (take.status === 'failed') {
    return `<div class="alert alert-bad"><b>Take ${take.n} failed:</b> ${esc(take.error)}</div>
<div class="video-links">${takeLinks(job, take)}</div>`;
  }
  const at = VIDEO_STEPS.findIndex(([s]) => s === take.status);
  const steps = VIDEO_STEPS.map(([, label], i) => `<li class="${i < at ? 'done' : i === at ? 'now' : ''}">${label}</li>`).join('');
  const doing = {
    opening: 'Checking agent-browser and ffmpeg, then opening the preview in a headless browser.',
    recording: 'Pi is showing the feature in the browser. Every action streams live in the conversation.',
    trimming: 'ffmpeg is cutting the pauses out of the recording.',
  }[take.status];
  return `<div class="video-progress">
  <div class="video-progress-head"><span class="status s-live"><span class="dot"></span>Take ${take.n}</span><span class="mono muted" data-since="${esc(take.startedAt)}">${esc(elapsed(take.startedAt))}</span></div>
  <ol class="video-steps">${steps}</ol>
  <p class="muted">${esc(doing)}</p>
  <div class="video-links">${takeLinks(job, take)}</div>
</div>`;
}

function videoTab(job) {
  const take = currentTake(job);
  const latest = [...job.videos].reverse().find((d) => d.status === 'done');
  const head = jobHead(job);
  const older = (d) => d.commit && head && d.commit !== head;
  const canRecord = job.stage === 'ready' && !recording(job);
  const record = canRecord ? `<button class="btn" data-act="video">${job.videos.length ? 'Record again' : 'Record video'}</button>` : '';

  let main;
  if (!job.videos.length) {
    main = `<div class="empty video-empty"><h2>No video yet</h2>
  <p>${job.stage === 'ready'
    ? 'Record a short video of the preview: Pi shows the feature in a headless browser while it records, and the pauses are cut out.'
    : 'A video can be recorded once the preview is ready.'}${!state.meta.video.enabled ? ' Videos are off for this repo: Record video shows how to set them up.' : state.meta.video.recordEveryJob ? ' This factory records every job as soon as its preview is ready.' : ''}</p>${record}</div>`;
  } else {
    main = `${take.status !== 'done' ? takeProgress(job, take) : ''}
${latest ? `<figure class="video-player">
  <video controls preload="metadata" src="${esc(videoUrl(job, latest))}"></video>
  <figcaption>
    <div class="video-caption"><b>Take ${latest.n}</b>${latest !== take ? ' <span class="muted">· the newest finished take</span>' : ''}${older(latest) ? ' <span class="older">older build</span>' : ''}<span class="mono muted">${esc((latest.commit ?? '').slice(0, 8))}</span></div>
    ${latest.summary ? `<p>${esc(latest.summary)}</p>` : ''}
    <div class="video-links">${takeLinks(job, latest)}</div>
  </figcaption>
</figure>` : ''}`;
  }

  const rows = [...job.videos].reverse().map((d) => {
    const kind = { opening: 'live', recording: 'live', trimming: 'live', done: 'good', failed: 'bad' }[d.status];
    return `<tr><td class="mono">${d.n}</td><td><span class="status s-${kind}"><span class="dot"></span>${esc(d.status)}</span></td>
  <td class="mono muted">${esc((d.commit ?? '—').slice(0, 8))}${older(d) ? ' <span class="older">older build</span>' : ''}</td>
  <td class="mono muted">${esc(time(d.startedAt))}</td><td class="mono muted">${d.endedAt ? esc(elapsed(d.startedAt, d.endedAt)) : `<span data-since="${esc(d.startedAt)}">${esc(elapsed(d.startedAt))}</span>`}</td>
  <td><div class="video-links">${takeLinks(job, d)}</div></td></tr>`;
  }).join('');

  return `<div class="panel video-panel">
  <div class="video-head"><h2>Video</h2>${job.videos.length ? record : ''}</div>
  ${main}
</div>
${job.videos.length ? `<div class="panel"><h2>Takes</h2><p class="muted video-note">Every take is kept. The newest one supersedes the others.</p>
<table class="list"><thead><tr><th>Take</th><th>Status</th><th>Commit</th><th>Started</th><th>Took</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}`;
}

/** Live timers on the page: anything marked data-since counts up every second. */
setInterval(() => {
  for (const el of document.querySelectorAll('[data-since]')) el.textContent = elapsed(el.dataset.since);
}, 1000);

// ------------------------------------------------------------------ conversations

function sessionLabel(s) {
  if (s.role === 'spec-writer') return 'Spec writer';
  if (s.role === 'builder') return 'Builder';
  if (s.role === 'video') return `Video · take ${s.round}`;
  return `Reviewer · ${reviewerName(s.role.replace(/^reviewer-/, ''))}`;
}

function renderSessionList(job) {
  const current = state.route.session;
  $('#sessions').innerHTML = job.sessions
    .map((s) => `<button class="session-btn" data-key="${esc(s.key)}" aria-current="${s.key === current}">
  <span class="session-dot ${s.status}" title="${esc(s.status)}"></span><span class="label">${esc(sessionLabel(s))}</span><span class="round">${s.round && s.role !== 'video' ? `r${s.round}` : ''}</span></button>`)
    .join('') || '<p class="muted">No sessions yet.</p>';
  for (const btn of $('#sessions').querySelectorAll('button')) btn.addEventListener('click', () => (location.hash = `#/jobs/${job.id}/conversations/${btn.dataset.key}`));
  const meta = job.sessions.find((s) => s.key === current);
  $('#session-meta').innerHTML = meta
    ? `<span class="status s-${{ running: 'live', done: 'good', failed: 'bad' }[meta.status]}"><span class="dot"></span>${esc({ running: 'Live', done: 'Finished', failed: 'Failed' }[meta.status])}</span>
       <span class="mono">${esc(meta.model)} · ${esc(meta.thinking)}</span><span>Read-only view</span>
       <span class="mono">${tokens(meta.usage.input)} in · ${tokens(meta.usage.output)} out</span><span class="mono">${esc(elapsed(meta.startedAt, meta.endedAt))}</span>`
    : '';
}

async function renderConversations(job) {
  if (!state.route.session && job.sessions.length) state.route.session = job.sessions[job.sessions.length - 1].key;
  $('#job-body').innerHTML = `<div class="convo"><nav class="sessions" id="sessions" aria-label="Pi sessions"></nav>
<div><div class="readonly" id="session-meta"></div><div class="items" id="items"></div></div></div>`;
  renderSessionList(job);
  const key = state.route.session;
  if (!key) return ($('#items').innerHTML = '<p class="blank">Sessions appear here as soon as a role starts.</p>');
  const items = await api(`/api/jobs/${job.id}/sessions/${key}`);
  if (state.route.session !== key) return;
  state.transcripts.set(`${job.id}/${key}`, items);
  $('#items').innerHTML = '';
  for (const item of items) appendItem(item);
  if (!items.length) $('#items').innerHTML = '<p class="blank">Waiting for the session to start…</p>';
  window.scrollTo({ top: document.body.scrollHeight });
}

function toolTarget(name, args) {
  if (!args || typeof args !== 'object') return '';
  return args.command ?? args.path ?? args.file_path ?? args.pattern ?? JSON.stringify(args);
}

function appendItem(item) {
  const items = $('#items');
  if (!items) return;
  $('.blank', items)?.remove();
  const nearBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 120;
  if (item.type === 'tool_result') {
    const el = document.getElementById(`tool-${item.id}`);
    if (el) {
      const st = $('.tstate', el);
      st.className = `tstate ${item.isError ? 'err' : 'ok'}`;
      st.textContent = `${item.isError ? 'error' : 'done'}${item.durationMs != null ? ` · ${item.durationMs < 1000 ? `${item.durationMs}ms` : `${(item.durationMs / 1000).toFixed(1)}s`}` : ''}`;
      $('details', el).insertAdjacentHTML('beforeend', `<div class="meta" style="margin-top:8px">Result</div><pre class="out">${esc(item.output || '(no output)')}</pre>`);
      return;
    }
  }
  if (item.type === 'assistant') $('#streaming')?.remove();
  const el = document.createElement('div');
  switch (item.type) {
    case 'prompt':
      el.className = 'item prompt';
      el.innerHTML = `<details><summary class="who" style="display:block">Prompt from the factory · ${esc(item.text.length.toLocaleString('en-CA'))} characters</summary><pre style="margin-top:8px">${esc(item.text)}</pre></details>`;
      break;
    case 'assistant':
      el.className = 'item assistant';
      el.innerHTML = `<div class="who"><span>Pi</span><span>${esc(time(item.at))}</span></div>
        ${item.thinking ? `<details><summary>Thinking</summary><div class="thinking">${esc(item.thinking)}</div></details>` : ''}
        ${item.text ? `<div class="md">${md(item.text)}</div>` : ''}
        ${item.error ? `<div class="alert alert-bad" style="margin:8px 0 0">${esc(item.error)}</div>` : ''}`;
      if (!item.text && !item.thinking && !item.error) return;
      break;
    case 'tool_call':
      el.className = 'item tool';
      el.id = `tool-${item.id}`;
      el.innerHTML = `<details><summary class="tool-line" style="display:flex"><span class="tname">${esc(item.name)}</span><span class="targ">${esc(toolTarget(item.name, item.args))}</span><span class="tstate run">running</span></summary>
        <div class="meta" style="margin-top:8px">Arguments</div><pre class="out">${esc(JSON.stringify(item.args, null, 2))}</pre></details>`;
      break;
    case 'tool_result':
      el.className = 'item tool';
      el.innerHTML = `<div class="tool-line"><span class="tname">${esc(item.name)}</span><span class="targ">result</span></div><pre class="out">${esc(item.output)}</pre>`;
      break;
    case 'note':
      el.className = `item note ${item.level}`;
      el.textContent = item.text;
      break;
    case 'result':
      el.className = `item result ${item.status}`;
      el.innerHTML = `<span>${esc(item.status === 'done' ? 'Session finished' : `Session failed: ${item.text}`)}</span><span class="mono">${tokens(item.usage.input)} in · ${tokens(item.usage.output)} out${dollars(item.usage.cost, 3)}</span>`;
      break;
    default:
      return;
  }
  const streaming = $('#streaming');
  if (streaming && item.type !== 'assistant') items.insertBefore(el, streaming);
  else items.append(el);
  if (nearBottom) window.scrollTo({ top: document.body.scrollHeight });
}

/** A streaming reply: each event carries the block's full redacted text so far. */
function appendDelta({ kind, text }) {
  const items = $('#items');
  if (!items) return;
  let el = $('#streaming');
  if (!el) {
    el = document.createElement('div');
    el.id = 'streaming';
    el.className = 'item assistant streaming';
    el.innerHTML = `<div class="who"><span>Pi · writing</span></div><div class="thinking" hidden></div><div class="md"></div>`;
    $('.blank', items)?.remove();
    items.append(el);
  }
  const nearBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 120;
  const target = kind === 'thinking' ? $('.thinking', el) : $('.md', el);
  target.hidden = false;
  if (kind === 'thinking') target.textContent = text;
  else target.innerHTML = md(text);
  if (nearBottom) window.scrollTo({ top: document.body.scrollHeight });
}

// ------------------------------------------------------------------ actions and dialogs

function confirmDialog({ title, body, confirm }) {
  const dlg = $('#confirm-dialog');
  dlg.innerHTML = `<form method="dialog"><div class="d-head"><h2 id="confirm-title">${esc(title)}</h2></div><div class="d-body">${body}</div>
    <div class="d-foot"><button class="btn" value="cancel">Cancel</button><button class="btn btn-danger-solid" value="ok">${esc(confirm)}</button></div></form>`;
  dlg.showModal();
  return new Promise((resolve) => dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true }));
}

/** While video.enabled is off the server answers 412 with the setup prompt for a coding agent. */
async function recordVideo(id) {
  const res = await fetch(`/api/jobs/${id}/video`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const data = await res.json();
  if (res.status === 412) return openSetup(data);
  if (!res.ok) return toast(data.error ?? `Request failed (${res.status})`, true);
  toast(`Recording a video of ${id}`);
  if (state.route.name === 'job' && state.route.id === id && state.route.tab !== 'video') location.hash = `#/jobs/${id}/video`;
}

function openSetup({ setupPrompt }) {
  const dlg = $('#setup-dialog');
  dlg.innerHTML = `<form method="dialog">
<div class="d-head"><h2 id="setup-title">Set up videos</h2><p>Videos are off for this repo. Paste this prompt into your coding agent: it follows the setup guide that came with the factory, installs agent-browser and ffmpeg, turns videos on and restarts the factory. Then choose Record video again.</p></div>
<div class="d-body">
  <label class="field"><span>Prompt</span><textarea class="input mono setup-prompt" readonly rows="9">${esc(setupPrompt)}</textarea></label>
</div>
<div class="d-foot"><button class="btn" value="close">Close</button><button type="button" class="btn btn-primary" id="setup-copy">Copy prompt</button></div>
</form>`;
  $('#setup-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(setupPrompt);
      $('#setup-copy').textContent = 'Copied';
    } catch (error) {
      $('.setup-prompt', dlg).select();
      toast(`Could not copy: ${error.message}. The prompt is selected; copy it by hand.`, true);
    }
  });
  dlg.showModal();
}

async function act(id, verb) {
  if (verb === 'video') {
    try {
      await recordVideo(id);
    } catch (error) {
      toast(error.message, true);
    }
    return;
  }
  const job = state.jobs.get(id);
  if (verb === 'discard') {
    const ok = await confirmDialog({
      title: `Discard ${id}?`,
      body: `<p style="margin:0">This stops ${job.stage === 'ready' ? 'the preview' : 'the running work'} and deletes the worktree, the Git branch <code class="mono">${esc(job.gitBranch)}</code> and the Neon branch <code class="mono">${esc(job.neonBranch)}</code> with its data. The code is not merged. The job's transcripts stay here.</p>`,
      confirm: 'Discard job',
    });
    if (!ok) return;
  }
  try {
    await api(`/api/jobs/${id}/${verb}`, {});
    toast({ approve: `Merging ${id}`, discard: `Discarding ${id}`, update: `Updating ${id} from ${state.meta.mainBranch}`, 'approve-spec': `Spec approved for ${id}`, retry: `Retrying ${id}` }[verb]);
  } catch (error) {
    toast(error.message, true);
  }
}

async function openSubmit() {
  const dlg = $('#submit-dialog');
  dlg.innerHTML = `<form><div class="d-head"><h2 id="submit-title">New jobs</h2><p>Every request becomes its own job. They run side by side.</p></div><div class="d-body"><p class="muted">Loading issues…</p></div></form>`;
  dlg.showModal();
  let issues = [];
  try {
    issues = await api('/api/issues');
  } catch (error) {
    toast(error.message, true);
  }
  const active = new Set([...state.jobs.values()].filter((j) => !['merged', 'discarded', 'failed'].includes(j.stage)).map((j) => j.source));
  dlg.innerHTML = `<form id="submit-form">
<div class="d-head"><h2 id="submit-title">New jobs</h2><p>Every request becomes its own job. They run side by side.</p></div>
<div class="d-body">
  ${issues.length ? `<div class="field"><span>Issues</span><div class="issues">${issues
    .map((i) => `<label class="issue"><input type="checkbox" name="issue" value="${esc(i.path)}" ${active.has(i.path) ? 'disabled' : ''}><span><span class="t">${esc(i.title)}</span><br><span class="p">${esc(i.path)}${active.has(i.path) ? ' · already running' : ''}</span></span></label>`)
    .join('')}</div></div>` : ''}
  <label class="field"><span>Request</span><textarea class="input" name="text" placeholder="A short feature request. The first line becomes the title."></textarea><small>Optional. Adds one more job.</small></label>
</div>
<div class="d-foot"><button type="button" class="btn" id="submit-cancel">Cancel</button><button class="btn btn-primary" id="submit-go">Start jobs</button></div>
</form>`;
  const form = $('#submit-form');
  const go = $('#submit-go');
  const update = () => {
    const n = form.querySelectorAll('input[name=issue]:checked').length + (form.text.value.trim() ? 1 : 0);
    go.textContent = n ? `Start ${n} job${n === 1 ? '' : 's'}` : 'Start jobs';
    go.disabled = n === 0;
  };
  form.addEventListener('input', update);
  update();
  $('#submit-cancel').addEventListener('click', () => dlg.close());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const requests = [...form.querySelectorAll('input[name=issue]:checked')].map((c) => {
      const issue = issues.find((i) => i.path === c.value);
      return { text: issue.text, source: issue.path };
    });
    if (form.text.value.trim()) requests.push({ text: form.text.value.trim() });
    go.disabled = true;
    try {
      const { jobs } = await api('/api/jobs', { requests });
      dlg.close();
      toast(`Started ${jobs.join(', ')}`);
    } catch (error) {
      toast(error.message, true);
      go.disabled = false;
    }
  });
}

// ------------------------------------------------------------------ routing and live updates

function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'jobs' && parts[1]) return { name: 'job', id: parts[1], tab: parts[2] ?? 'overview', session: parts[3] ?? null };
  return { name: 'board' };
}

function render() {
  renderFloor();
  const r = state.route;
  if (r.name === 'job') {
    const job = state.jobs.get(r.id);
    if (!job) {
      view.innerHTML = `<a class="back" href="#/">← All jobs</a><div class="empty"><h2>No job ${esc(r.id)}</h2><p>It may have been removed by a clean.</p></div>`;
      return;
    }
    document.title = `${job.id} · Software Factory`;
    renderJobShell(job);
  } else {
    document.title = `${state.meta?.app ?? ''} · Software Factory`;
    renderBoard();
  }
}

function onJob(job) {
  state.jobs.set(job.id, job);
  renderFloor();
  const r = state.route;
  if (r.name === 'board') renderBoard();
  else if (r.name === 'job' && r.id === job.id) {
    renderJobHead(job);
    if (r.tab !== 'conversations') renderJobBody(job, false);
    else renderSessionList(job);
  }
}

function connect() {
  const conn = $('#conn');
  const es = new EventSource('/api/events');
  es.addEventListener('open', async () => {
    conn.hidden = true;
    await loadState();
    render();
  });
  es.addEventListener('error', () => {
    conn.hidden = false;
  });
  es.addEventListener('job', (e) => onJob(JSON.parse(e.data)));
  es.addEventListener('models', (e) => applyModels(JSON.parse(e.data)));
  es.addEventListener('item', (e) => {
    const { job, session, item } = JSON.parse(e.data);
    const r = state.route;
    if (r.name === 'job' && r.id === job && r.tab === 'conversations' && r.session === session) appendItem(item);
  });
  es.addEventListener('delta', (e) => {
    const d = JSON.parse(e.data);
    const r = state.route;
    if (r.name === 'job' && r.id === d.job && r.tab === 'conversations' && r.session === d.session) appendDelta(d);
  });
}

async function loadState() {
  const s = await api('/api/state');
  state.meta = s;
  state.jobs = new Map(s.jobs.map((j) => [j.id, j]));
  if (!state.seen.size) for (const id of state.jobs.keys()) state.seen.add(id);
  $('#app-name').textContent = s.app;
  $('#repo').textContent = s.repo;
  $('#main-branch').textContent = s.mainBranch;
  $('#model').textContent = `${s.models.default.model} · ${s.models.default.thinking}`;
}

window.addEventListener('hashchange', () => {
  const prev = state.route;
  state.route = parseRoute();
  if (prev.name === 'job' && state.route.name === 'job' && prev.id === state.route.id && prev.tab === 'conversations' && state.route.tab === 'conversations') {
    renderConversations(state.jobs.get(state.route.id));
    return;
  }
  render();
  window.scrollTo({ top: 0 });
});

state.route = parseRoute();
loadState()
  .then(render)
  .catch((error) => {
    view.innerHTML = `<div class="alert alert-bad"><b>Could not load the factory state:</b> ${esc(error.message)}</div>`;
  });
connect();
