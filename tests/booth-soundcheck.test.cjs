const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const soundcheckModule = require('../public/js/booth-soundcheck.js');
const sessionModule = require('../public/js/booth-session.js');
const practiceModule = require('../public/js/booth-practice.js');
const reviewModule = require('../public/js/booth-review.js');
const fixtures = require('../public/booth/questions.json');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function flush() { return new Promise((resolve) => setImmediate(resolve)); }

class Target {
  constructor() { this.listeners = new Map(); }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  dispatch(type, event = {}) { for (const fn of [...(this.listeners.get(type) || [])]) fn(event); }
  count(type) { return this.listeners.get(type)?.size || 0; }
}

class Source extends Target {
  constructor() { super(); this.stops = 0; this.disconnects = 0; }
  stop() { this.stops += 1; }
  disconnect() { this.disconnects += 1; }
}

function makeAudio() {
  const context = new Target();
  context.state = 'running';
  const calls = { unlock: 0, render: 0, play: 0, context: 0, cancel: 0 };
  const sources = [];
  const audio = {
    setSampleMap(map) { assert.equal(Object.keys(map).length, 0); },
    unlock() { calls.unlock += 1; return Promise.resolve(true); },
    getContext() { calls.context += 1; return context; },
    renderSequenceToBuffer(notes) { calls.render += 1; calls.notes = notes; return Promise.resolve({ buffer: {} }); },
    playRenderedBufferAtEpoch(_rendered, options) {
      calls.play += 1;
      options.getNowEpochMs();
      const source = new Source();
      sources.push(source);
      return Promise.resolve({ source });
    },
    cancelScheduled() { calls.cancel += 1; }
  };
  return { audio, calls, context, sources };
}

test('explicit sound check plays a short neutral cue and cleans up on natural end and reuse', async () => {
  const { audio, calls, context, sources } = makeAudio();
  const states = [];
  const check = soundcheckModule.createSoundcheck({ audio, now: () => 123, onStatus: (state) => states.push(state) });
  assert.equal(check.getStatus(), 'ready');
  assert.equal(calls.context, 0);
  assert.equal(calls.unlock, 0);
  await check.play();
  assert.equal(check.getStatus(), 'playing');
  assert.equal(calls.notes.length, 4);
  assert.equal(new Set(calls.notes.map((note) => note.pitch)).size, 1);
  assert.ok(calls.notes[3].time + calls.notes[3].duration < 2000);
  assert.equal(context.count('statechange'), 1);
  assert.equal(sources[0].count('ended'), 1);
  sources[0].dispatch('ended');
  assert.equal(check.getStatus(), 'finished');
  assert.equal(sources[0].disconnects, 1);
  assert.equal(sources[0].count('ended'), 0);
  assert.equal(context.count('statechange'), 0);
  await check.play();
  await check.play();
  assert.equal(sources[1].stops, 1);
  assert.equal(sources[1].disconnects, 1);
  assert.equal(context.count('statechange'), 1);
  check.stop();
  assert.equal(sources[2].stops, 1);
  assert.equal(context.count('statechange'), 0);
  assert.equal(calls.cancel, 0);
  assert.deepEqual(states.slice(0, 3), ['preparing', 'playing', 'finished']);
});

for (const stage of ['unlock', 'render', 'play']) {
  test(`stop during ${stage} ignores late completion and errors`, async () => {
    const { audio, calls, context } = makeAudio();
    const pending = deferred();
    let playOptions;
    if (stage === 'unlock') audio.unlock = () => { calls.unlock += 1; return pending.promise; };
    if (stage === 'render') audio.renderSequenceToBuffer = () => { calls.render += 1; return pending.promise; };
    if (stage === 'play') audio.playRenderedBufferAtEpoch = (_rendered, options) => { calls.play += 1; playOptions = options; return pending.promise; };
    const check = soundcheckModule.createSoundcheck({ audio, now: () => 123 });
    const operation = check.play();
    await flush();
    check.stop();
    const late = new Source();
    pending.resolve(stage === 'unlock' ? true : stage === 'render' ? { buffer: {} } : { source: late });
    await operation;
    assert.equal(check.getStatus(), 'stopped');
    assert.equal(context.count('statechange'), 0);
    if (stage === 'unlock') assert.equal(calls.render, 0);
    if (stage === 'render') assert.equal(calls.play, 0);
    if (stage === 'play') {
      assert.equal(late.stops, 1);
      assert.equal(late.disconnects, 1);
      assert.throws(() => playOptions.getNowEpochMs(), /stale/i);
    }
    const rejected = deferred();
    audio.unlock = () => rejected.promise;
    const stale = check.play();
    check.stop();
    rejected.reject(new Error('late failure'));
    await stale;
    assert.equal(check.getStatus(), 'stopped');
  });
}

test('current failures and context interruptions are recoverable; stale failures cannot affect newer playback', async () => {
  const { audio, context, sources } = makeAudio();
  const staleUnlock = deferred();
  let first = true;
  audio.unlock = () => { if (first) { first = false; return staleUnlock.promise; } return Promise.resolve(true); };
  const check = soundcheckModule.createSoundcheck({ audio, now: () => 123 });
  const old = check.play();
  await check.play();
  staleUnlock.reject(new Error('old failure'));
  await old;
  assert.equal(check.getStatus(), 'playing');
  assert.equal(sources[0].stops, 0);
  context.state = 'suspended';
  context.dispatch('statechange');
  assert.equal(check.getStatus(), 'failed');
  assert.equal(sources[0].stops, 1);
  assert.equal(context.count('statechange'), 0);
  context.state = 'running';
  audio.renderSequenceToBuffer = () => Promise.reject(new Error('render failure'));
  await check.play();
  assert.equal(check.getStatus(), 'failed');
  assert.equal(context.count('statechange'), 0);
  audio.renderSequenceToBuffer = () => Promise.resolve({ buffer: {} });
  await check.play();
  assert.equal(check.getStatus(), 'playing');
  check.stop();
});

test('unlock and playback failures remain retryable without leaked listeners', async () => {
  const { audio, context } = makeAudio();
  const unlock = audio.unlock;
  const play = audio.playRenderedBufferAtEpoch;
  const check = soundcheckModule.createSoundcheck({ audio, now: () => 123 });
  audio.unlock = () => Promise.resolve(false);
  await check.play();
  assert.equal(check.getStatus(), 'failed');
  audio.unlock = unlock;
  audio.playRenderedBufferAtEpoch = () => Promise.reject(new Error('play failed'));
  await check.play();
  assert.equal(check.getStatus(), 'failed');
  assert.equal(context.count('statechange'), 0);
  audio.playRenderedBufferAtEpoch = play;
  await check.play();
  assert.equal(check.getStatus(), 'playing');
  check.stop();
});

class Element extends Target {
  constructor() {
    super();
    this.children = [];
    this.style = {};
    this.classList = { add() {} };
    this.hidden = false;
    this.disabled = false;
    this.open = false;
    this.textContent = '';
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  get childElementCount() { return this.children.length; }
  setAttribute() {}
  focus() { this.focused = true; }
  click() { if (!this.disabled) { let result; for (const fn of this.listeners.get('click') || []) result = fn({}); return result; } }
}

async function uiHarness() {
  const { audio, calls, context, sources } = makeAudio();
  const document = new Target();
  document.hidden = false;
  const elements = new Map();
  const get = (id) => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  document.getElementById = get;
  document.createElement = () => new Element();
  document.createTextNode = (text) => ({ textContent: text });
  const window = new Target();
  const values = new Map([
    [sessionModule.STORAGE_KEY, ' [ { "runId" : "saved", "score" : 200 } ] '],
    [sessionModule.PREVIOUS_STORAGE_KEY, ' [ { "runId" : "old", "score" : 300 } ] ']
  ]);
  let reads = 0;
  let writes = 0;
  let time = 0;
  let starts = 0;
  let session;
  window.RhythmAudioEngine = audio;
  window.BoothSoundcheck = soundcheckModule;
  window.BoothPractice = practiceModule;
  window.BoothReview = reviewModule;
  window.BoothSession = {
    ...sessionModule,
    createBoothSession(options) {
      session = sessionModule.createBoothSession({ ...options, now: () => time, makeRunId: () => `run-${++starts}`, setTimer: () => 1, clearTimer() {} });
      return session;
    }
  };
  window.localStorage = {
    getItem(key) { reads += 1; return values.get(key) || null; },
    setItem(key, value) { writes += 1; values.set(key, value); }
  };
  const sandbox = vm.createContext({ window, document, performance: { now: () => 123 }, fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(fixtures) }) });
  vm.runInContext(fs.readFileSync(require.resolve('../public/js/booth.js'), 'utf8'), sandbox);
  await flush();
  return { get, document, window, audio, calls, context, sources, values, get session() { return session; }, get reads() { return reads; }, get writes() { return writes; }, get starts() { return starts; }, setTime(value) { time = value; } };
}

test('actual booth: no autoplay; sound check cancels before practice and late source cannot affect practice', async () => {
  const ui = await uiHarness();
  const { get, audio, calls, values } = ui;
  const saved = [...values];
  assert.equal(calls.context, 0);
  assert.equal(calls.unlock, 0);
  assert.equal(get('soundcheck').hidden, false);
  const late = deferred();
  const originalPlay = audio.playRenderedBufferAtEpoch;
  audio.playRenderedBufferAtEpoch = () => late.promise;
  const pending = get('soundcheck-play').click();
  await flush();
  get('practice-open').click();
  assert.equal(get('soundcheck').hidden, true);
  assert.equal(get('next-player').disabled, true);
  audio.playRenderedBufferAtEpoch = originalPlay;
  await get('practice-enable').click();
  await flush();
  const practiceSource = ui.sources[0];
  const lateSource = new Source();
  late.resolve({ source: lateSource });
  await pending;
  assert.equal(lateSource.stops, 1);
  assert.equal(lateSource.disconnects, 1);
  assert.equal(practiceSource.stops, 0);
  assert.equal(ui.session.getSnapshot().phase, 'ready');
  assert.equal(ui.starts, 0);
  assert.equal(ui.writes, 0);
  assert.deepEqual([...values], saved);
});

test('actual booth: preparation, challenge, interrupted and completed handoff preserve saved boards', async () => {
  const ui = await uiHarness();
  const { get, audio, values } = ui;
  const saved = [...values];
  const delayed = deferred();
  const originalPlay = audio.playRenderedBufferAtEpoch;
  audio.playRenderedBufferAtEpoch = () => delayed.promise;
  const pending = get('soundcheck-play').click();
  await flush();
  audio.playRenderedBufferAtEpoch = originalPlay;
  const unlocking = deferred();
  const originalUnlock = audio.unlock;
  audio.unlock = () => unlocking.promise;
  const start = get('start').click();
  assert.equal(get('soundcheck').hidden, true);
  assert.equal(get('next-player').disabled, true);
  audio.unlock = originalUnlock;
  unlocking.resolve(true);
  await start;
  await flush();
  assert.equal(ui.session.getSnapshot().phase, 'active');
  assert.equal(get('soundcheck').hidden, true);
  const gameSource = ui.sources[0];
  const lateSource = new Source();
  delayed.resolve({ source: lateSource });
  await pending;
  assert.equal(lateSource.stops, 1);
  assert.equal(gameSource.stops, 0);
  get('end-attempt').click();
  assert.equal(get('result').hidden, false);
  assert.equal(get('soundcheck').hidden, false);
  assert.equal(get('next-player').disabled, false);
  get('soundcheck-details').open = true;
  const reads = ui.reads;
  get('next-player').click();
  assert.equal(get('intro').hidden, false);
  assert.equal(get('start').focused, true);
  assert.equal(get('soundcheck-details').open, false);
  assert.equal(get('choices').children.length, 0);
  assert.equal(get('time').textContent, '90');
  assert.equal(ui.session.getSnapshot().phase, 'ready');
  assert.equal(ui.reads, reads);
  assert.equal(ui.writes, 0);
  assert.deepEqual([...values], saved);
  await get('start').click();
  ui.setTime(sessionModule.RUN_MS);
  ui.session.tick();
  assert.equal(ui.session.getSnapshot().phase, 'complete');
  const completed = [...values];
  assert.equal(ui.writes, 1);
  await get('soundcheck-play').click();
  get('next-player').click();
  assert.equal(ui.session.getSnapshot().phase, 'ready');
  assert.equal(ui.writes, 1);
  assert.deepEqual([...values], completed);
});

test('actual booth: hidden and pagehide cancel checks without starting or ranking', async () => {
  const ui = await uiHarness();
  const { get, document, window, sources } = ui;
  await get('soundcheck-play').click();
  document.hidden = true;
  document.dispatch('visibilitychange');
  assert.equal(sources[0].stops, 1);
  assert.match(get('soundcheck-status').textContent, /stopped/i);
  document.hidden = false;
  await get('soundcheck-play').click();
  window.dispatch('pagehide');
  assert.equal(sources[1].stops, 1);
  assert.equal(ui.session.getSnapshot().phase, 'ready');
  assert.equal(ui.starts, 0);
  assert.equal(ui.writes, 0);
});