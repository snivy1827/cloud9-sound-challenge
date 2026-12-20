const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const leaderboard = require('../public/js/booth-leaderboard.js');
const sessionModule = require('../public/js/booth-session.js');
const practiceModule = require('../public/js/booth-practice.js');
const soundcheckModule = require('../public/js/booth-soundcheck.js');
const reviewModule = require('../public/js/booth-review.js');
const fixtures = require('../public/booth/questions.json');

const { STORAGE_KEY, parseSnapshot, readSnapshot, normalizeRows, serializeCsv } = leaderboard;
const OLD_KEY = sessionModule.PREVIOUS_STORAGE_KEY;

test('pure snapshots distinguish missing, invalid JSON/root, blocked and valid empty data', () => {
  assert.deepEqual(parseSnapshot(null), { status: 'ok', reason: null, rows: [], warning: false });
  assert.deepEqual(parseSnapshot('[]'), { status: 'ok', reason: null, rows: [], warning: false });
  for (const raw of ['', '{bad', 'undefined']) {
    assert.equal(parseSnapshot(raw).status, 'invalid');
    assert.equal(parseSnapshot(raw).reason, 'json');
  }
  for (const raw of ['null', '{}', 'true', '1', '"text"']) {
    assert.equal(parseSnapshot(raw).status, 'invalid');
    assert.equal(parseSnapshot(raw).reason, 'root');
  }
  assert.equal(readSnapshot(null).status, 'unavailable');
  assert.equal(readSnapshot({ getItem() { throw new Error('blocked'); } }).status, 'unavailable');
});

test('normalization validates rows, keeps first valid duplicate, stable ties, top ten and source immutability', () => {
  const rows = [
    null, {}, { runId: '', score: 100 }, { runId: 'invalid-first', score: 101 },
    { runId: 'invalid-first', score: 300, secret: '=formula' },
    { runId: 'invalid-first', score: 600 }, { runId: 'negative', score: -100 },
    { runId: 'above', score: 700 }, { runId: 'decimal', score: 100.5 },
    { runId: 'text', score: '600' }, { runId: 'maximum', score: 600 },
    ...Array.from({ length: 12 }, (_, i) => ({ runId: `tie-${i}`, score: 500 })),
    { runId: 'zero', score: 0 }
  ];
  const before = JSON.stringify(rows);
  const snapshot = parseSnapshot(before);
  assert.equal(snapshot.status, 'ok');
  assert.equal(snapshot.warning, true);
  assert.equal(snapshot.rows.length, 10);
  assert.deepEqual(snapshot.rows.map((row) => row.runId), ['maximum', ...Array.from({ length: 9 }, (_, i) => `tie-${i}`)]);
  assert.deepEqual(normalizeRows(rows), snapshot.rows);
  assert.equal(JSON.stringify(rows), before);
  assert.deepEqual(normalizeRows([{ runId: 'invalid-first', score: 101 }, { runId: 'invalid-first', score: 300 }, { runId: 'invalid-first', score: 600 }]), [{ runId: 'invalid-first', score: 300 }]);
  assert.deepEqual(normalizeRows([{ runId: 'zero', score: 0 }, { runId: 'top', score: 600 }]), [{ runId: 'top', score: 600 }, { runId: 'zero', score: 0 }]);
  assert.equal(serializeCsv([{ runId: '=HIDDEN', score: 100 }, { runId: 'secret', score: 600 }]), 'Rank,Score\r\n1,600\r\n2,100');
});

class Element {
  constructor(tag = 'div') {
    this.tag = tag;
    this.children = [];
    this.listeners = new Map();
    this.dataset = {};
    this.style = {};
    this.classList = { add() {} };
    this.hidden = false;
    this.disabled = false;
    this.textContent = '';
    this.parent = null;
  }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(handler);
  }
  removeEventListener(type, handler) {
    if (!this.listeners.has(type)) return;
    this.listeners.get(type).delete(handler);
    if (this.listeners.get(type).size === 0) this.listeners.delete(type);
  }
  append(...children) { children.forEach((child) => { child.parent = this; this.children.push(child); }); }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this); this.parent = null; }
  setAttribute() {}
  get childElementCount() { return this.children.length; }
  click() {
    if (!this.disabled && this.listeners.has('click')) {
      let result;
      this.listeners.get('click').forEach((handler) => { result = handler({}); });
      return result;
    }
  }
}

function boardHarness(initial = []) {
  const elements = new Map();
  const get = (id) => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  const values = new Map(initial);
  const listeners = new Map();
  const writes = [];
  const downloads = [];
  const revoked = [];
  let reads = 0;
  let blocked = false;
  let getterBlocked = false;
  let downloadFailure = false;
  const storage = {
    getItem(key) { reads += 1; if (blocked) throw new Error('blocked'); return values.has(key) ? values.get(key) : null; },
    setItem(...args) { writes.push(['setItem', ...args]); },
    removeItem(...args) { writes.push(['removeItem', ...args]); },
    clear(...args) { writes.push(['clear', ...args]); }
  };
  const document = {
    body: new Element('body'),
    getElementById: get,
    createElement(tag) {
      const element = new Element(tag);
      if (tag === 'a') element.click = () => {
        if (downloadFailure) throw new Error('download blocked');
        downloads.push({ href: element.href, filename: element.download });
      };
      return element;
    }
  };
  const blobs = [];
  const view = {
    document,
    get localStorage() { if (getterBlocked) throw new Error('blocked getter'); return storage; },
    Blob: class Blob {
      constructor(parts, options) { this.parts = parts; this.options = options; blobs.push(this); }
    },
    URL: {
      createObjectURL(blob) { assert.ok(blobs.includes(blob)); return `blob:test-${blobs.length}`; },
      revokeObjectURL(url) { revoked.push(url); }
    },
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    removeEventListener(type, listener) {
      if (!listeners.has(type)) return;
      listeners.get(type).delete(listener);
      if (listeners.get(type).size === 0) listeners.delete(type);
    },
    setTimeout() { throw new Error('unexpected timer'); },
    fetch() { throw new Error('unexpected network'); },
    Audio() { throw new Error('unexpected audio'); }
  };
  view.window = view;
  const context = vm.createContext(view);
  vm.runInContext(fs.readFileSync(require.resolve('../public/js/booth-leaderboard.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('../public/js/booth-board.js'), 'utf8'), context);
  return {
    get, values, listeners, writes, downloads, revoked, blobs, document, view,
    get reads() { return reads; },
    setBlocked(value) { blocked = value; },
    setGetterBlocked(value) { getterBlocked = value; },
    setDownloadFailure(value) { downloadFailure = value; },
    dispatch(type, event = {}) { if (listeners.has(type)) listeners.get(type).forEach((listener) => listener(event)); }
  };
}

test('actual audience page reacts only to relevant events and never mutates either storage key', () => {
  const raw = ' [ { "runId" : "one", "score" : 100 }, { "runId" : "two", "score" : 600 } ] ';
  const old = ' [ { "runId" : "old", "score" : 500 } ] ';
  const ui = boardHarness([[STORAGE_KEY, raw], [OLD_KEY, old]]);
  const { get } = ui;
  assert.equal(ui.reads, 1);
  assert.deepEqual(get('leaderboard-list').children.map((li) => li.children.map((child) => child.textContent)), [['#1', '600 pts'], ['#2', '100 pts']]);
  assert.equal(get('download-csv').disabled, false);
  assert.equal(ui.blobs.length, 0);
  ui.dispatch('storage', { key: OLD_KEY });
  ui.dispatch('storage', { key: 'other' });
  assert.equal(ui.reads, 1);
  ui.dispatch('storage', { key: STORAGE_KEY });
  ui.dispatch('storage', { key: null });
  ui.dispatch('pagehide');
  ui.dispatch('pageshow');
  get('refresh-board').click();
  assert.equal(ui.reads, 5);
  assert.equal(ui.values.get(STORAGE_KEY), raw);
  assert.equal(ui.values.get(OLD_KEY), old);
  assert.deepEqual(ui.writes, []);
  assert.equal(ui.downloads.length, 0);
});

test('actual audience page distinguishes empty, malformed, blocked and partial data and recovers on refresh', () => {
  const ui = boardHarness();
  const { get } = ui;
  assert.match(get('read-status').textContent, /empty/i);
  assert.match(get('leaderboard-list').children[0].textContent, /no completed/i);
  assert.equal(get('download-csv').disabled, true);
  ui.values.set(STORAGE_KEY, '{bad');
  ui.dispatch('storage', { key: STORAGE_KEY });
  assert.match(get('read-status').textContent, /malformed/i);
  assert.match(get('leaderboard-list').children[0].textContent, /cannot be displayed/i);
  assert.equal(get('download-csv').disabled, true);
  ui.values.set(STORAGE_KEY, '{}');
  get('refresh-board').click();
  assert.match(get('read-status').textContent, /invalid format/i);
  ui.setBlocked(true);
  get('refresh-board').click();
  assert.match(get('read-status').textContent, /unavailable/i);
  assert.equal(get('download-csv').disabled, true);
  ui.setBlocked(false);
  ui.setGetterBlocked(true);
  ui.dispatch('pageshow');
  assert.match(get('read-status').textContent, /unavailable/i);
  ui.setGetterBlocked(false);
  const partial = ' [ { "runId":"valid", "score": 300 }, { "runId":"bad", "score": 200.5 } ] ';
  ui.values.set(STORAGE_KEY, partial);
  get('refresh-board').click();
  assert.match(get('read-status').textContent, /valid scores only/i);
  assert.equal(get('read-status').dataset.state, 'warning');
  assert.equal(get('leaderboard-list').children[0].children[1].textContent, '300 pts');
  assert.equal(get('download-csv').disabled, false);
  assert.equal(ui.values.get(STORAGE_KEY), partial);
  assert.deepEqual(ui.writes, []);
});

test('CSV export rereads and redraws latest valid rows, releases resources and recovers from download failure', () => {
  const raw = ' [ { "runId":"=bad-id", "score":100 } ] ';
  const old = ' [ { "runId":"old", "score":500 } ] ';
  const ui = boardHarness([[STORAGE_KEY, raw], [OLD_KEY, old]]);
  const latest = ' [ { "runId":"=formula", "score":100 }, { "runId":"secret", "score":600 }, { "runId":"bad", "score":125 } ] ';
  ui.values.set(STORAGE_KEY, latest);
  ui.get('download-csv').click();
  assert.equal(ui.blobs.length, 1);
  assert.equal(ui.blobs[0].parts[0], 'Rank,Score\r\n1,600\r\n2,100');
  assert.equal(ui.blobs[0].options.type, 'text/csv;charset=utf-8');
  assert.deepEqual(ui.downloads, [{ href: 'blob:test-1', filename: 'cloud9-sound-challenge-top10.csv' }]);
  assert.deepEqual(ui.revoked, ['blob:test-1']);
  assert.equal(ui.document.body.children.length, 0);
  assert.deepEqual(ui.get('leaderboard-list').children.map((li) => li.children[1].textContent), ['600 pts', '100 pts']);
  assert.equal(ui.values.get(STORAGE_KEY), latest);
  assert.equal(ui.values.get(OLD_KEY), old);
  ui.setDownloadFailure(true);
  ui.get('download-csv').click();
  assert.match(ui.get('download-status').textContent, /could not be created/i);
  assert.deepEqual(ui.revoked, ['blob:test-1', 'blob:test-2']);
  assert.equal(ui.document.body.children.length, 0);
  ui.setDownloadFailure(false);
  ui.get('download-csv').click();
  assert.match(ui.get('download-status').textContent, /download started/i);
  assert.deepEqual(ui.revoked, ['blob:test-1', 'blob:test-2', 'blob:test-3']);
  ui.values.set(STORAGE_KEY, '[]');
  ui.get('download-csv').click();
  assert.equal(ui.get('download-csv').disabled, true);
  assert.equal(ui.get('download-status').textContent, '');
  assert.equal(ui.blobs.length, 3);
  assert.equal(ui.values.get(STORAGE_KEY), '[]');
  assert.equal(ui.values.get(OLD_KEY), old);
  assert.deepEqual(ui.writes, []);
});

test('audience listeners can be detached without side effects', () => {
  const ui = boardHarness();
  assert.deepEqual([...ui.listeners.keys()].sort(), ['pageshow', 'storage']);
  const controller = ui.view.BoothBoard.mount(ui.document, ui.view);
  assert.equal(ui.listeners.get('storage').size, 2);
  assert.equal(ui.listeners.get('pageshow').size, 2);
  assert.equal(ui.get('refresh-board').listeners.get('click').size, 2);
  assert.equal(ui.get('download-csv').listeners.get('click').size, 2);
  controller.destroy();
  assert.equal(ui.listeners.get('storage').size, 1);
  assert.equal(ui.listeners.get('pageshow').size, 1);
  assert.equal(ui.get('refresh-board').listeners.get('click').size, 1);
  assert.equal(ui.get('download-csv').listeners.get('click').size, 1);
  const reads = ui.reads;
  ui.dispatch('storage', { key: STORAGE_KEY });
  assert.equal(ui.reads, reads + 1);
  assert.deepEqual(ui.writes, []);
});

test('audience HTML loads only the shared reader and board scripts', () => {
  const html = fs.readFileSync(require.resolve('../public/leaderboard.html'), 'utf8');
  assert.deepEqual([...html.matchAll(/<script\s+defer\s+src="([^"]+)"/g)].map((match) => match[1]), ['/js/booth-leaderboard.js', '/js/booth-board.js']);
  assert.doesNotMatch(html, /audio-engine|booth-session|booth-round|booth-practice|booth\/questions|https?:\/\//i);
  const booth = fs.readFileSync(require.resolve('../public/booth.html'), 'utf8');
  assert.match(booth, /href="\/leaderboard\.html" target="_blank" rel="noopener"/);
  assert.doesNotMatch(html, /booth-review/i);
  assert.match(booth, /<script defer src="\/js\/booth-review\.js"><\/script>/);
});

test('game link is limited to idle/result and normal hidden-tab interruption is preserved', async () => {
  const elements = new Map();
  const get = (id) => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  const documentListeners = new Map();
  const document = {
    hidden: false,
    getElementById: get,
    createElement: (tag) => new Element(tag),
    createTextNode: (text) => ({ textContent: text }),
    addEventListener(type, listener) { documentListeners.set(type, listener); }
  };
  let resolveUnlock;
  let unlock = () => Promise.resolve(true);
  let gameSession;
  const window = {
    RhythmAudioEngine: {
      cancelScheduled() {}, setSampleMap() {}, unlock: () => unlock(), getContext: () => ({ state: 'running' }),
      renderSequenceToBuffer: () => Promise.resolve({}), playRenderedBufferAtEpoch: () => Promise.resolve({})
    },
    BoothPractice: practiceModule,
    BoothSoundcheck: soundcheckModule,
    BoothReview: reviewModule,
    BoothSession: {
      ...sessionModule,
      createBoothSession(options) {
        gameSession = sessionModule.createBoothSession({ ...options, now: () => 0, makeRunId: () => 'test-run', setTimer: () => 1, clearTimer() {} });
        return gameSession;
      }
    },
    localStorage: { getItem() { return null; }, setItem() {} },
    addEventListener() {}
  };
  const context = vm.createContext({ window, document, performance: { now: () => 0 }, fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(fixtures) }) });
  vm.runInContext(fs.readFileSync(require.resolve('../public/js/booth.js'), 'utf8'), context);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(get('live-board-entry').hidden, false, 'idle');
  get('practice-open').click();
  assert.equal(get('live-board-entry').hidden, true, 'practice');
  get('practice-back').click();
  assert.equal(get('live-board-entry').hidden, false, 'idle after practice');
  unlock = () => new Promise((resolve) => { resolveUnlock = resolve; });
  const pending = get('start').click();
  assert.equal(get('live-board-entry').hidden, true, 'pending preparation');
  resolveUnlock(true);
  await pending;
  assert.equal(gameSession.getSnapshot().phase, 'active');
  assert.equal(get('live-board-entry').hidden, true, 'active game');
  document.hidden = true;
  documentListeners.get('visibilitychange')();
  assert.equal(gameSession.getSnapshot().phase, 'interrupted');
  assert.equal(gameSession.getSnapshot().interruptionReason, 'hidden');
  assert.equal(get('live-board-entry').hidden, false, 'ended result');
  document.hidden = false;
  unlock = () => Promise.resolve(false);
  const failedReplay = get('restart').click();
  assert.equal(get('live-board-entry').hidden, true, 'pending replay');
  await failedReplay;
  assert.equal(gameSession.getSnapshot().phase, 'interrupted');
  assert.equal(get('live-board-entry').hidden, false, 'result after failed preparation');
});