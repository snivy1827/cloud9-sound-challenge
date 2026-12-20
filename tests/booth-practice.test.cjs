const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createPracticeController } = require('../public/js/booth-practice.js');
const sessionModule = require('../public/js/booth-session.js');
const soundcheckModule = require('../public/js/booth-soundcheck.js');
const reviewModule = require('../public/js/booth-review.js');
const fixtures = require('../public/booth/questions.json');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

test('practice supports wrong-answer retry and correct explanation without ranked state', () => {
  const practice = createPracticeController();
  assert.equal(practice.enter().mode, 'practice');
  const preparation = practice.beginPreparation();
  assert.equal(practice.completePreparation(preparation), true);
  assert.equal(practice.answer(2, 1).correct, false);
  assert.equal(practice.getSnapshot().phase, 'playing');
  assert.match(practice.getSnapshot().feedback, /try another pattern/i);
  assert.equal(practice.answer(1, 1).correct, true);
  assert.equal(practice.getSnapshot().phase, 'correct');
  assert.match(practice.getSnapshot().feedback, /filled squares/i);
  assert.equal(Object.hasOwn(practice.getSnapshot(), 'score'), false);
  assert.equal(Object.hasOwn(practice.getSnapshot(), 'leaderboard'), false);
});

test('exiting during preparation invalidates stale completion and never enters a ranked mode', () => {
  const practice = createPracticeController();
  practice.enter();
  const preparation = practice.beginPreparation();
  practice.exit();

  assert.equal(practice.completePreparation(preparation), false);
  assert.equal(practice.getSnapshot().mode, 'start');
  assert.equal(practice.getSnapshot().phase, 'idle');
});

test('stale async practice playback is stopped after exit and cannot change mode', async () => {
  const practice = createPracticeController();
  practice.enter();
  practice.completePreparation(practice.beginPreparation());
  const audio = deferred();
  let stopped = 0;
  const playback = practice.playCue(() => audio.promise, () => { stopped += 1; });

  practice.startChallenge();
  audio.resolve({ source: {} });

  assert.equal(await playback, false);
  assert.equal(stopped, 1);
  assert.equal(practice.getSnapshot().mode, 'challenge');
});

test('interrupted preparation is recoverable only after an explicit new preparation', () => {
  const practice = createPracticeController();
  practice.enter();
  const stalePreparation = practice.beginPreparation();
  practice.interrupt();

  assert.equal(practice.completePreparation(stalePreparation), false);
  assert.equal(practice.getSnapshot().phase, 'ready');
  assert.match(practice.getSnapshot().feedback, /interrupted/i);
  const retry = practice.beginPreparation();
  assert.equal(practice.completePreparation(retry), true);
  assert.equal(practice.getSnapshot().phase, 'playing');
});

async function createUiHarness(unlockResults, initialStorage = [], audioOverrides = {}) {
  class Element {
    constructor(id) {
      this.id = id;
      this.children = [];
      this.listeners = {};
      this.classList = { add() {} };
      this.style = {};
      this.hidden = false;
      this.disabled = false;
    }
    addEventListener(type, listener) { this.listeners[type] = listener; }
    setAttribute() {}
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    get childElementCount() { return this.children.length; }
    click() { if (!this.disabled && this.listeners.click) return this.listeners.click({}); }
  }
  const elements = new Map();
  const get = (id) => {
    if (!elements.has(id)) elements.set(id, new Element(id));
    return elements.get(id);
  };
  let unlockCount = 0;
  let starts = 0;
  let writes = 0;
  let time = 0;
  const values = new Map(initialStorage);
  const documentListeners = {};
  let session;
  const audio = {
    cancelScheduled() {},
    setSampleMap() {},
    unlock() { const result = unlockResults[unlockCount++]; return result ? result() : Promise.resolve(true); },
    getContext() { return { state: 'running' }; },
    renderSequenceToBuffer() { return Promise.resolve({ buffer: {} }); },
    playRenderedBufferAtEpoch() { return Promise.resolve({}); },
    ...audioOverrides
  };
  const document = {
    hidden: false,
    getElementById: get,
    createElement: () => new Element(),
    createTextNode: (text) => ({ textContent: text }),
    addEventListener(type, listener) { documentListeners[type] = listener; }
  };
  const window = {
    RhythmAudioEngine: audio,
    BoothPractice: { createPracticeController },
    BoothSoundcheck: soundcheckModule,
    BoothReview: reviewModule,
    BoothSession: {
      ...sessionModule,
      createBoothSession(options) {
        session = sessionModule.createBoothSession({
          ...options,
          now: () => time,
          makeRunId: () => `ui-run-${starts + 1}`,
          setTimer: () => 1,
          clearTimer() {}
        });
        const start = session.start;
        session.start = () => { starts += 1; return start(); };
        return session;
      }
    },
    localStorage: {
      getItem(key) { return values.has(key) ? values.get(key) : null; },
      setItem(key, value) { writes += 1; values.set(key, value); }
    },
    addEventListener() {}
  };
  const context = vm.createContext({
    window, document, performance: { now: () => 0 },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(fixtures) }),
    console
  });
  vm.runInContext(fs.readFileSync(require.resolve('../public/js/booth.js'), 'utf8'), context);
  await new Promise((resolve) => setImmediate(resolve));

  return {
    get,
    get session() { return session; },
    get starts() { return starts; },
    get writes() { return writes; },
    press(key) { documentListeners.keydown({ key, preventDefault() {} }); },
    setTime(value) { time = value; },
    values
  };
}

test('actual booth UI can go back while challenge audio is pending and start again', async () => {
  const unlock = deferred();
  const nextUnlock = deferred();
  const ui = await createUiHarness([() => unlock.promise, () => nextUnlock.promise]);
  const { get } = ui;

  get('practice-open').click();
  assert.equal(get('practice').hidden, false);
  const pending = get('practice-to-challenge').click();
  assert.equal(get('practice').hidden, false, 'Back remains available during challenge preparation');
  get('practice-back').click();
  assert.equal(get('intro').hidden, false);
  assert.equal(get('start').disabled, false);
  assert.equal(get('practice-open').disabled, false);
  assert.equal(get('restart').disabled, false);

  const next = get('start').click();
  assert.equal(get('start').disabled, true);
  unlock.resolve(true);
  await pending;
  assert.equal(ui.starts, 0, 'cancelled preparation must not start a ranked run');
  assert.equal(ui.writes, 0);
  assert.equal(ui.session.getSnapshot().phase, 'ready');
  assert.equal(get('start').disabled, true, 'stale cleanup must not re-enable a newer pending start');

  nextUnlock.resolve(true);
  await next;
  assert.equal(ui.starts, 1, 'a new explicit start must still work');
  assert.equal(ui.session.getSnapshot().phase, 'active');
  assert.equal(get('play').hidden, false);
  assert.equal(ui.writes, 0);
});

test('actual booth practice supports keyboard retry without timers or leaderboard writes', async () => {
  const sentinel = ' [ { "runId": "old", "score": 100 } ] ';
  const ui = await createUiHarness([], [[sessionModule.PREVIOUS_STORAGE_KEY, sentinel]]);
  const { get } = ui;
  get('practice-open').click();
  await get('practice-enable').click();
  assert.equal(get('practice-activity').hidden, false);
  ui.press('2');
  assert.match(get('practice-feedback').textContent, /try another pattern/i);
  ui.press('1');
  assert.match(get('practice-feedback').textContent, /correct/i);
  assert.equal(ui.session.getSnapshot().phase, 'ready');
  assert.equal(ui.starts, 0);
  assert.equal(ui.writes, 0);
  assert.equal(ui.values.get(sessionModule.PREVIOUS_STORAGE_KEY), sentinel);
  get('practice-back').click();
  assert.equal(get('intro').hidden, false);
  assert.equal(ui.session.getSnapshot().phase, 'ready');
  await get('start').click();
  ui.setTime(sessionModule.RUN_MS);
  ui.session.tick();
  assert.equal(ui.writes, 1);
  assert.equal(ui.values.has(sessionModule.STORAGE_KEY), true);
  assert.equal(ui.values.get(sessionModule.PREVIOUS_STORAGE_KEY), sentinel);
});

test('challenge audio failure from practice is visible and retryable without a ranked run', async () => {
  const ui = await createUiHarness([() => Promise.reject(new Error('blocked'))]);
  const { get } = ui;
  get('practice-open').click();
  await get('practice-to-challenge').click();
  assert.equal(get('practice').hidden, false);
  assert.match(get('practice-message').textContent, /sound could not be enabled/i);
  assert.equal(get('practice-to-challenge').disabled, false);
  assert.equal(ui.starts, 0);
  assert.equal(ui.writes, 0);
  await get('practice-to-challenge').click();
  assert.equal(ui.session.getSnapshot().phase, 'active');
  assert.equal(ui.starts, 1);
});

test('actual booth UI prevents suspended stale practice playback from creating a source after switching modes', async () => {
  const resume = deferred();
  let playbackCalls = 0;
  let practiceSourcesCreated = 0;
  const ui = await createUiHarness([], [], {
    async playRenderedBufferAtEpoch(rendered, options) {
      playbackCalls += 1;
      if (playbackCalls === 1) {
        await resume.promise;
        options.getNowEpochMs();
        practiceSourcesCreated += 1;
      }
      return {};
    }
  });
  const { get } = ui;
  get('practice-open').click();
  const pendingPractice = get('practice-enable').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(playbackCalls, 1);
  await get('practice-to-challenge').click();
  assert.equal(ui.session.getSnapshot().phase, 'active');
  resume.resolve();
  await pendingPractice;
  assert.equal(practiceSourcesCreated, 0);
  assert.equal(ui.session.getSnapshot().phase, 'active');
  assert.equal(ui.writes, 0);
});

test('actual booth UI keeps completed scores and shows recoverable replay audio failure', async () => {
  const ui = await createUiHarness([() => Promise.resolve(true), () => Promise.reject(new Error('blocked'))]);
  const { get } = ui;
  await get('start').click();
  ui.setTime(sessionModule.RUN_MS);
  ui.session.tick();
  const saved = ui.values.get(sessionModule.STORAGE_KEY);
  const board = JSON.stringify(ui.session.getSnapshot().leaderboard);
  assert.equal(ui.writes, 1);

  await get('restart').click();
  assert.equal(get('result').hidden, false);
  assert.match(get('result-description').textContent, /sound could not be enabled/i);
  assert.equal(get('restart').disabled, false);
  assert.equal(ui.values.get(sessionModule.STORAGE_KEY), saved);
  assert.equal(JSON.stringify(ui.session.getSnapshot().leaderboard), board);
  assert.equal(ui.writes, 1);

  await get('restart').click();
  assert.equal(ui.session.getSnapshot().phase, 'active');
  assert.equal(ui.starts, 2);
  assert.equal(ui.writes, 1);
});