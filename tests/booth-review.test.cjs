const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const reviewModule = require('../public/js/booth-review.js');
const roundModule = require('../public/js/booth-round.js');
const sessionModule = require('../public/js/booth-session.js');
const practiceModule = require('../public/js/booth-practice.js');
const soundcheckModule = require('../public/js/booth-soundcheck.js');
const fixtures = require('../public/booth/questions.json');

const { projectCompletedRound, createReplayController } = reviewModule;

test('review controls precede the rows within the expanded section, below handoff', () => {
  const html = fs.readFileSync(require.resolve('../public/booth.html'), 'utf8');
  const handoff = html.indexOf('id="next-player"');
  const details = html.match(/<details id="review-details">([\s\S]*?)<\/details>/);
  assert.ok(details);
  assert.ok(handoff >= 0 && handoff < details.index);
  const content = details[1];
  assert.match(content, /<div class="review-controls">[\s\S]*?id="review-stop"[\s\S]*?id="review-status"[\s\S]*?<\/div>\s*<ol class="review-rows" id="review-rows">/);
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function flush() { return new Promise((resolve) => setImmediate(resolve)); }

class Target {
  constructor() { this.listeners = new Map(); }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener); }
  dispatch(type, event = {}) { for (const listener of [...(this.listeners.get(type) || [])]) listener(event); }
  count(type) { return this.listeners.get(type)?.size || 0; }
}

class Source extends Target {
  constructor() { super(); this.stops = 0; this.disconnects = 0; }
  stop() { this.stops += 1; }
  disconnect() { this.disconnects += 1; }
}

function makeReplayAudio(overrides = {}) {
  const context = new Target();
  context.state = 'running';
  const calls = { unlock: 0, context: 0, render: 0, play: 0, sampleMaps: [] };
  const sources = [];
  const audio = {
    setSampleMap(map) { calls.sampleMaps.push(map); },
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
    ...overrides
  };
  return { audio, calls, context, sources };
}

function makeRoundState(run) {
  const round = roundModule.createRound(fixtures, run.random);
  const answers = round.map((fixture, index) => {
    if (index % 3 === 2) return null;
    const choiceIndex = index % 3 === 0 ? fixture.answerIndex : (fixture.answerIndex + 1) % 4;
    return { choiceIndex, correct: choiceIndex === fixture.answerIndex };
  });
  return { phase: 'complete', runId: `private-run-${run.number}`, round, answers };
}

test('projection follows each shuffled round and remapped choices without exposing or mutating fixtures', () => {
  let seed = 1207;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const originalFixtures = JSON.stringify(fixtures);
  const seenOrders = new Set();

  for (let number = 0; number < 20; number += 1) {
    const state = makeRoundState({ number, random });
    const order = state.round.map((fixture) => fixture.id).join(',');
    seenOrders.add(order);
    const before = JSON.stringify(state);
    const rows = projectCompletedRound(state);

    assert.equal(rows.length, 6);
    assert.deepEqual(rows.map((row) => row.rhythmNumber), [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(rows.map((row) => row.status), ['Correct', 'Incorrect', 'No answer', 'Correct', 'Incorrect', 'No answer']);
    rows.forEach((row, index) => {
      const fixture = state.round[index];
      const answer = state.answers[index];
      assert.equal(row.chosenPatternIndex, answer === null ? null : answer.choiceIndex + 1);
      assert.equal(row.matchingPatternIndex, fixture.answerIndex + 1);
      assert.deepEqual(row.chosenPattern, answer === null ? null : fixture.choices[answer.choiceIndex].steps.map(Boolean));
      assert.deepEqual(row.matchingPattern, fixture.choices[fixture.answerIndex].steps.map(Boolean));
      assert.deepEqual(row.notes, fixture.notes);
      assert.notStrictEqual(row.matchingPattern, fixture.choices[fixture.answerIndex].steps);
      assert.notStrictEqual(row.notes, fixture.notes);
      assert.equal(Object.hasOwn(row, 'id'), false);
      assert.equal(Object.hasOwn(row, 'runId'), false);
    });
    assert.equal(JSON.stringify(state), before);
  }

  assert.ok(seenOrders.size > 1, 'test rounds include differing fixture order');
  assert.equal(JSON.stringify(fixtures), originalFixtures);
});

test('projection rejects non-completed, missing, malformed, and inconsistent session data safely', () => {
  const state = makeRoundState({ number: 1, random: () => 0.37 });
  assert.equal(projectCompletedRound(null), null);
  assert.equal(projectCompletedRound({ ...state, phase: 'active' }), null);
  assert.equal(projectCompletedRound({ ...state, phase: 'interrupted' }), null);
  assert.equal(projectCompletedRound({ ...state, round: null }), null);
  assert.equal(projectCompletedRound({ ...state, round: state.round.slice(0, 5) }), null);
  assert.equal(projectCompletedRound({ ...state, answers: state.answers.slice(0, 5) }), null);
  assert.equal(projectCompletedRound({ ...state, round: state.round.map((fixture, index) => index ? fixture : { ...fixture, notes: [] }) }), null);
  assert.equal(projectCompletedRound({ ...state, answers: state.answers.map((answer, index) => index ? answer : { choiceIndex: 4, correct: false }) }), null);
  assert.equal(projectCompletedRound({ ...state, answers: state.answers.map((answer, index) => index ? answer : { choiceIndex: state.round[0].answerIndex, correct: false }) }), null);
});

test('replay is inert until explicit play, then reports natural end and removes listeners', async () => {
  const { audio, calls, context, sources } = makeReplayAudio();
  const statuses = [];
  const cue = { notes: [{ pitch: 'C5', time: 0, duration: 120 }] };
  const controller = createReplayController({ audio, getRendered: (fixture) => audio.renderSequenceToBuffer(fixture.notes), now: () => 42, onStatus: (...status) => statuses.push(status) });

  assert.equal(controller.getStatus(), 'ready');
  assert.equal(calls.unlock, 0);
  assert.equal(calls.context, 0);
  assert.equal(calls.render, 0);
  assert.equal(calls.play, 0);
  assert.equal(await controller.play(cue, 3), true);
  assert.equal(controller.getStatus(), 'playing');
  assert.equal(sources.length, 1);
  assert.equal(context.count('statechange'), 1);
  assert.equal(sources[0].count('ended'), 1);
  sources[0].dispatch('ended');
  assert.equal(controller.getStatus(), 'finished');
  assert.equal(sources[0].disconnects, 1);
  assert.equal(sources[0].count('ended'), 0);
  assert.equal(context.count('statechange'), 0);
  assert.deepEqual(statuses.map(([status]) => status), ['preparing', 'playing', 'finished']);
  assert.equal(Object.keys(calls.sampleMaps[0]).length, 0);
});

for (const stage of ['unlock', 'render', 'play']) {
  test(`stop during ${stage} cancels pending work and disposes any late source`, async () => {
    const pending = deferred();
    const { audio, calls, context } = makeReplayAudio();
    let playOptions;
    if (stage === 'unlock') audio.unlock = () => { calls.unlock += 1; return pending.promise; };
    if (stage === 'render') audio.renderSequenceToBuffer = () => { calls.render += 1; return pending.promise; };
    if (stage === 'play') audio.playRenderedBufferAtEpoch = (_rendered, options) => {
      calls.play += 1;
      playOptions = options;
      options.getNowEpochMs();
      return pending.promise;
    };
    const states = [];
    const controller = createReplayController({ audio, getRendered: (fixture) => audio.renderSequenceToBuffer(fixture.notes), now: () => 10, onStatus: (status) => states.push(status) });
    const operation = controller.play({ notes: [{ pitch: 'D5', time: 0, duration: 80 }] }, 1);
    await flush();
    controller.stop();
    const lateSource = new Source();
    pending.resolve(stage === 'unlock' ? true : stage === 'render' ? { buffer: {} } : { source: lateSource });
    await operation;

    assert.equal(controller.getStatus(), 'stopped');
    assert.equal(states.at(-1), 'stopped');
    assert.equal(context.count('statechange'), 0);
    if (stage === 'unlock') assert.equal(calls.render, 0);
    if (stage === 'render') assert.equal(calls.play, 0);
    if (stage === 'play') {
      assert.equal(lateSource.stops, 1);
      assert.equal(lateSource.disconnects, 1);
      assert.throws(() => playOptions.getNowEpochMs(), /stale/i);
    }
  });
}

test('replacement replay, current failures, retry, and context suspension stay generation guarded', async () => {
  const pendingPlay = deferred();
  const { audio, calls, context, sources } = makeReplayAudio();
  let unlockCount = 0;
  let renderCount = 0;
  let playCount = 0;
  audio.unlock = () => { calls.unlock += 1; return Promise.resolve(++unlockCount !== 1); };
  audio.renderSequenceToBuffer = () => {
    calls.render += 1;
    if (++renderCount === 1) return Promise.reject(new Error('render failed'));
    return Promise.resolve({ buffer: {} });
  };
  audio.playRenderedBufferAtEpoch = (_rendered, options) => {
    calls.play += 1;
    options.getNowEpochMs();
    if (++playCount === 1) return Promise.reject(new Error('play failed'));
    if (playCount === 2) return pendingPlay.promise;
    const source = new Source();
    sources.push(source);
    return Promise.resolve({ source });
  };
  const controller = createReplayController({ audio, getRendered: (fixture) => audio.renderSequenceToBuffer(fixture.notes), now: () => 1 });
  const cue = { notes: [{ pitch: 'E5', time: 0, duration: 90 }] };

  assert.equal(await controller.play(cue, 1), false);
  assert.equal(controller.getStatus(), 'failed', 'unlock failure is recoverable');
  assert.equal(await controller.play(cue, 1), false);
  assert.equal(controller.getStatus(), 'failed', 'render failure is recoverable');
  assert.equal(await controller.play(cue, 1), false);
  assert.equal(controller.getStatus(), 'failed', 'play failure is recoverable');

  const old = controller.play(cue, 1);
  await flush();
  const replacement = controller.play(cue, 2);
  assert.equal(await replacement, true);
  const currentSource = sources.at(-1);
  const lateSource = new Source();
  pendingPlay.resolve({ source: lateSource });
  await old;
  assert.equal(lateSource.stops, 1);
  assert.equal(lateSource.disconnects, 1);
  assert.equal(currentSource.stops, 0);
  assert.equal(controller.getStatus(), 'playing');
  assert.equal(context.count('statechange'), 1);

  context.state = 'suspended';
  context.dispatch('statechange');
  assert.equal(controller.getStatus(), 'failed');
  assert.equal(currentSource.stops, 1);
  assert.equal(currentSource.disconnects, 1);
  assert.equal(context.count('statechange'), 0);
  context.state = 'running';
  assert.equal(await controller.play(cue, 4), true);
  const lastSource = sources.at(-1);
  controller.stop();
  assert.equal(lastSource.stops, 1);
  assert.equal(context.count('statechange'), 0);
});

class Element extends Target {
  constructor() {
    super();
    this.children = [];
    this.attributes = {};
    this.style = {};
    this.classList = { add() {} };
    this.hidden = false;
    this.disabled = false;
    this.open = false;
    this.value = '';
    this._textContent = '';
  }
  get textContent() { return this._textContent + this.children.map((child) => child.textContent || '').join(''); }
  set textContent(value) { this._textContent = String(value); this.children = []; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this._textContent = ''; this.children = children; }
  get childElementCount() { return this.children.length; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  focus() { this.focused = true; }
  click() {
    if (this.disabled) return undefined;
    let result;
    for (const listener of [...(this.listeners.get('click') || [])]) result = listener({ preventDefault() {} });
    return result;
  }
}

async function createUiHarness() {
  const { audio, calls, context, sources } = makeReplayAudio();
  const document = new Target();
  document.hidden = false;
  const elements = new Map();
  const get = (id) => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  document.getElementById = get;
  document.createElement = () => new Element();
  document.createTextNode = (text) => ({ textContent: String(text) });
  const window = new Target();
  const values = new Map([
    [sessionModule.STORAGE_KEY, ' [ { "runId" : "saved", "score" : 200 } ] '],
    [sessionModule.PREVIOUS_STORAGE_KEY, ' [ { "runId" : "old", "score" : 300 } ] ']
  ]);
  let writes = 0;
  let time = 0;
  let starts = 0;
  let session;
  window.RhythmAudioEngine = audio;
  window.BoothReview = reviewModule;
  window.BoothSoundcheck = soundcheckModule;
  window.BoothPractice = practiceModule;
  window.BoothSession = {
    ...sessionModule,
    createBoothSession(options) {
      session = sessionModule.createBoothSession({
        ...options,
        now: () => time,
        makeRunId: () => `review-run-${++starts}`,
        makeRound: () => roundModule.createRound(fixtures, () => starts % 2 ? 0 : 0.42),
        setTimer: () => 1,
        clearTimer() {}
      });
      return session;
    }
  };
  window.localStorage = {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { writes += 1; values.set(key, value); }
  };
  const sandbox = vm.createContext({ window, document, performance: { now: () => time }, fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(fixtures) }) });
  vm.runInContext(fs.readFileSync(require.resolve('../public/js/booth.js'), 'utf8'), sandbox);
  await flush();
  return {
    get, document, window, audio, calls, context, sources, values,
    get session() { return session; },
    get writes() { return writes; },
    get starts() { return starts; },
    setTime(value) { time = value; },
    setUnlock(value) { audio.unlock = value; }
  };
}

async function completeRun(ui, startId = 'start') {
  await ui.get(startId).click();
  await flush();
  const state = ui.session.getSnapshot();
  assert.equal(state.phase, 'active');
  const startedAt = state.deadline - sessionModule.RUN_MS;
  state.round.forEach((fixture, index) => {
    ui.setTime(startedAt + index * sessionModule.SLOT_MS + 1);
    if (index % 3 === 0) ui.session.answer(fixture.answerIndex, state.runId, index);
    if (index % 3 === 1) ui.session.answer((fixture.answerIndex + 1) % 4, state.runId, index);
  });
  ui.setTime(startedAt + sessionModule.RUN_MS);
  ui.session.tick();
  await flush();
  assert.equal(ui.session.getSnapshot().phase, 'complete');
}

test('actual booth shows one completed shuffled review, no autoplay or score/storage side effects', async () => {
  const ui = await createUiHarness();
  const { get, document, calls, values } = ui;
  const beforeFirstCompletion = [...values];
  assert.equal(get('round-review').hidden, true, 'idle has no review');
  get('practice-open').click();
  assert.equal(get('round-review').hidden, true, 'practice has no review');
  get('practice-back').click();
  await completeRun(ui);

  const completed = ui.session.getSnapshot();
  const expected = projectCompletedRound(completed);
  const rows = get('review-rows').children;
  assert.equal(get('round-review').hidden, false);
  assert.equal(get('review-details').open, false, 'review starts collapsed');
  assert.equal(rows.length, 6);
  assert.deepEqual(rows.map((row) => row.children[0].textContent), expected.map((row) => `Rhythm ${row.rhythmNumber} · ${row.status}`));
  assert.equal(rows.map((row) => row.textContent).join(' ').includes('No answer'), true);
  assert.equal(rows.map((row) => row.textContent).join(' ').includes('fixture'), false);
  const playCalls = calls.play;
  const contextCalls = calls.context;
  get('review-details').open = true;
  get('review-details').dispatch('toggle');
  assert.equal(calls.play, playCalls, 'expanding is silent');
  assert.equal(calls.context, contextCalls, 'expanding does not create/use audio context');
  let prevented = false;
  document.dispatch('keydown', { key: '1', preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.deepEqual(ui.session.getSnapshot().answers, completed.answers);

  const writesAfterCompletion = ui.writes;
  const valuesAfterCompletion = [...values];
  const startCount = ui.starts;
  assert.ok(valuesAfterCompletion.some(([key]) => key === sessionModule.STORAGE_KEY));
  assert.deepEqual(valuesAfterCompletion.find(([key]) => key === sessionModule.PREVIOUS_STORAGE_KEY), beforeFirstCompletion.find(([key]) => key === sessionModule.PREVIOUS_STORAGE_KEY));
  assert.equal(get('next-player').disabled, false);
  assert.equal(get('restart').disabled, false);
  assert.equal(ui.starts, startCount);

  get('review-rows').children[0].children.at(-1).click();
  await flush();
  assert.equal(get('review-status').textContent, 'Review sound: playing rhythm 1.');
  get('review-stop').click();
  assert.equal(get('review-status').textContent, 'Review sound: stopped.');
  assert.equal(ui.writes, writesAfterCompletion);
  assert.deepEqual([...values], valuesAfterCompletion);
});

test('actual booth excludes interrupted rounds, restores the same collapsed review after retry failure, and clears on handoff', async () => {
  const ui = await createUiHarness();
  const { get } = ui;
  assert.equal(get('round-review').hidden, true);
  await completeRun(ui);
  const savedRun = ui.session.getSnapshot().runId;
  const oldRows = get('review-rows').children.map((row) => row.textContent);

  const retryUnlock = deferred();
  ui.setUnlock(() => retryUnlock.promise);
  const retry = get('restart').click();
  assert.equal(get('round-review').hidden, true, 'old review hides during preparation');
  assert.equal(get('review-details').open, false);
  retryUnlock.resolve(false);
  await retry;
  assert.equal(ui.session.getSnapshot().runId, savedRun);
  assert.equal(get('round-review').hidden, false, 'unchanged completed result returns');
  assert.equal(get('review-details').open, false);
  assert.deepEqual(get('review-rows').children.map((row) => row.textContent), oldRows);
  ui.setUnlock(() => Promise.resolve(true));

  get('next-player').click();
  assert.equal(get('round-review').hidden, true);
  assert.equal(get('review-rows').children.length, 0);
  assert.equal(ui.session.getSnapshot().phase, 'ready');

  await completeRun(ui);
  assert.notEqual(ui.session.getSnapshot().runId, savedRun);
  assert.equal(get('round-review').hidden, false);
  assert.equal(get('review-rows').children.length, 6);

  get('next-player').click();
  await get('practice-open').click();
  assert.equal(get('round-review').hidden, true, 'practice never exposes a prior review');
  await get('practice-enable').click();
  assert.equal(get('round-review').hidden, true);
  get('practice-back').click();
  await get('start').click();
  await flush();
  assert.equal(ui.session.getSnapshot().phase, 'active');
  get('end-attempt').click();
  assert.equal(ui.session.getSnapshot().phase, 'interrupted');
  assert.equal(get('round-review').hidden, true, 'interrupted results do not reveal patterns');
});

test('actual booth makes review and sound check exclusive; close, hidden and pagehide stop only review audio', async () => {
  const ui = await createUiHarness();
  const { get, document, sources, context } = ui;
  await completeRun(ui);

  await get('soundcheck-play').click();
  const checkSource = sources.at(-1);
  assert.equal(get('soundcheck-status').textContent, 'Sound check: playing.');
  get('review-details').open = true;
  get('review-details').dispatch('toggle');
  get('review-rows').children[2].children.at(-1).click();
  await flush();
  const reviewSource = sources.at(-1);
  assert.equal(checkSource.stops, 1, 'starting review stops sound check');
  assert.equal(reviewSource.stops, 0);
  assert.equal(context.count('statechange'), 1);

  await get('soundcheck-play').click();
  const secondCheckSource = sources.at(-1);
  assert.equal(reviewSource.stops, 1, 'starting sound check stops review');
  assert.equal(secondCheckSource.stops, 0);

  get('review-details').open = false;
  get('review-details').dispatch('toggle');
  assert.equal(secondCheckSource.stops, 0, 'closing review does not stop sound check audio');

  get('review-details').open = true;
  get('review-details').dispatch('toggle');
  get('review-rows').children[0].children.at(-1).click();
  await flush();
  const nextReviewSource = sources.at(-1);
  assert.equal(secondCheckSource.stops, 1, 'starting review cancels the active sound check');
  get('review-details').open = false;
  get('review-details').dispatch('toggle');
  assert.equal(nextReviewSource.stops, 1, 'closing review stops its cue');

  get('review-details').open = true;
  get('review-details').dispatch('toggle');
  get('review-rows').children[1].children.at(-1).click();
  await flush();
  const hiddenReviewSource = sources.at(-1);
  document.hidden = true;
  document.dispatch('visibilitychange');
  assert.equal(hiddenReviewSource.stops, 1);
  assert.equal(ui.session.getSnapshot().phase, 'complete', 'hidden cleanup preserves completed data');
  assert.equal(get('round-review').hidden, false);
  assert.equal(get('review-details').open, false);
  document.hidden = false;

  get('review-details').open = true;
  get('review-details').dispatch('toggle');
  get('review-rows').children[0].children.at(-1).click();
  await flush();
  const pagehideSource = sources.at(-1);
  ui.window.dispatch('pagehide');
  assert.equal(pagehideSource.stops, 1);
  assert.equal(ui.session.getSnapshot().phase, 'complete');
  assert.equal(context.count('statechange'), 0);
});

test('stale replay completion after Play again cannot stop the newer game source', async () => {
  const ui = await createUiHarness();
  const { get, audio, sources } = ui;
  await completeRun(ui);
  const deferredReplay = deferred();
  const originalPlay = audio.playRenderedBufferAtEpoch;
  let pending = true;
  audio.playRenderedBufferAtEpoch = (rendered, options) => {
    if (pending && options.startEpochMs === ui.session.getSnapshot().deadline) {
      pending = false;
      options.getNowEpochMs();
      return deferredReplay.promise;
    }
    return originalPlay(rendered, options);
  };
  get('review-details').open = true;
  get('review-details').dispatch('toggle');
  get('review-rows').children[0].children.at(-1).click();
  await flush();
  assert.equal(get('review-status').textContent, 'Review sound: preparing rhythm 1…');

  await get('restart').click();
  await flush();
  const gameSource = sources.at(-1);
  const lateSource = new Source();
  deferredReplay.resolve({ source: lateSource });
  await flush();
  assert.equal(lateSource.stops, 1);
  assert.equal(lateSource.disconnects, 1);
  assert.equal(gameSource.stops, 0, 'late review result cannot stop new gameplay audio');
  assert.equal(ui.session.getSnapshot().phase, 'active', 'Play again starts the next run');
});