const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const questions = require('../public/booth/questions.json');
const { createBoothSession, STORAGE_KEY, PREVIOUS_STORAGE_KEY, SLOT_MS, RUN_MS } = require('../public/js/booth-session.js');
const { readSnapshot } = require('../public/js/booth-leaderboard.js');
const { createRound } = require('../public/js/booth-round.js');
const { createServer } = require('../tools/booth-preview.cjs');

function makeHarness(options = {}) {
  let time = 0;
  let nextRunId = 1;
  let nextTimerId = 1;
  const timers = new Map();
  const session = createBoothSession({
    fixtures: questions,
    now: () => time,
    storage: options.storage,
    random: options.random || (() => 1),
    makeRound: options.makeRound,
    makeRunId: options.makeRunId || (() => `run-${nextRunId++}`),
    setTimer(callback, delay) {
      const id = nextTimerId++;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    }
  });

  return {
    session,
    timers,
    setTime(value) {
      time = value;
    },
    advance(milliseconds) {
      time += milliseconds;
    },
    fireNextTimer() {
      const entry = timers.entries().next().value;
      assert.ok(entry, 'expected a scheduled timer');
      timers.delete(entry[0]);
      entry[1].callback();
    }
  };
}

function createStorage() {
  const values = new Map();
  let writes = 0;
  return {
    storage: {
      getItem(key) {
        return values.has(key) ? values.get(key) : null;
      },
      setItem(key, value) {
        writes += 1;
        values.set(key, value);
      }
    },
    values,
    get writes() {
      return writes;
    }
  };
}

test('all six original fixtures have four distinct choices and one cue match', () => {
  assert.equal(questions.length, 6);
  for (const fixture of questions) {
    assert.equal(fixture.choices.length, 4, fixture.id);
    assert.ok(Number.isInteger(fixture.answerIndex), fixture.id);
    assert.equal(new Set(fixture.choices.map((choice) => choice.steps.join(','))).size, 4, fixture.id);
    assert.ok(fixture.choices.every((choice) => choice.steps.length === fixture.beatCount), fixture.id);
    const cueSteps = fixture.notes.map((note) => Math.round(note.time / fixture.stepMs)).sort((a, b) => a - b);
    const matchingChoices = fixture.choices.filter((choice) => {
      const choiceSteps = choice.steps.flatMap((on, index) => on ? [index] : []);
      return JSON.stringify(choiceSteps) === JSON.stringify(cueSteps);
    });
    assert.equal(matchingChoices.length, 1, fixture.id);
    assert.deepEqual(fixture.choices[fixture.answerIndex].steps.flatMap((on, index) => on ? [index] : []), cueSteps, fixture.id);
  }
  assert.equal(STORAGE_KEY, 'cloud9.booth.v2.leaderboard');
  assert.equal(PREVIOUS_STORAGE_KEY, 'cloud9.booth.v1.leaderboard');
});

test('answers score once per slot, cap at 600, and late answers are ignored', () => {
  const harness = makeHarness();
  const { session } = harness;
  const started = session.start();

  for (let index = 0; index < questions.length; index += 1) {
    harness.setTime(index * SLOT_MS + 100);
    session.tick();
    assert.equal(session.answer(questions[index].answerIndex, started.runId).accepted, true);
    assert.equal(session.answer(questions[index].answerIndex, started.runId).accepted, false);
  }

  harness.setTime(RUN_MS + 1);
  assert.equal(session.answer(0, started.runId).accepted, false);
  const snapshot = session.getSnapshot();
  assert.equal(snapshot.phase, 'complete');
  assert.equal(snapshot.score, 600);
  assert.equal(snapshot.leaderboard[0].score, 600);
});

test('a delayed timer callback finalizes from the monotonic deadline', () => {
  const harness = makeHarness();
  const { session } = harness;
  session.start();
  harness.setTime(RUN_MS + 25_000);

  harness.fireNextTimer();
  assert.equal(session.getSnapshot().phase, 'complete');
  assert.equal(session.getSnapshot().remainingMs, 0);
  assert.equal(session.getSnapshot().score, 0);
});

test('completion at 90 seconds happens once and ignores subsequent stale callbacks', () => {
  const harness = makeHarness();
  const { session } = harness;
  let completions = 0;
  session.subscribe((snapshot) => {
    if (snapshot.phase === 'complete') completions += 1;
  });
  session.start();
  harness.setTime(RUN_MS);
  session.tick();
  session.tick();

  assert.equal(session.getSnapshot().phase, 'complete');
  assert.equal(completions, 1);
  assert.equal(session.getSnapshot().leaderboard.length, 1);
});

test('replay rejects actions carrying the previous run ID', () => {
  const harness = makeHarness();
  const first = harness.session.start();
  harness.session.interrupt('test');
  const second = harness.session.start();

  assert.notEqual(first.runId, second.runId);
  assert.equal(harness.session.answer(questions[0].answerIndex, first.runId).accepted, false);
  assert.equal(harness.session.getSnapshot().score, 0);
  assert.equal(harness.session.getSnapshot().phase, 'active');
});

test('interrupting an attempt never adds it to ranked results', () => {
  const harness = makeHarness();
  const started = harness.session.start();
  harness.session.answer(questions[0].answerIndex, started.runId);
  harness.session.interrupt('hidden');

  assert.equal(harness.session.getSnapshot().phase, 'interrupted');
  assert.equal(harness.session.getSnapshot().leaderboard.length, 0);
});

test('manual stop is unranked and replay starts a fresh timed attempt', () => {
  const harness = makeHarness();
  const first = harness.session.start();
  harness.session.answer(questions[0].answerIndex, first.runId, 0);
  harness.setTime(3000);
  harness.session.interrupt('manual');
  const stopped = harness.session.getSnapshot();
  assert.equal(stopped.phase, 'interrupted');
  assert.equal(stopped.interruptionReason, 'manual');
  assert.equal(stopped.leaderboard.length, 0);
  assert.equal(harness.timers.size, 0);
  const replay = harness.session.start();
  assert.notEqual(replay.runId, first.runId);
  assert.equal(replay.deadline, 3000 + RUN_MS);
  assert.equal(replay.score, 0);
  assert.deepEqual(replay.answers, Array(6).fill(null));
});

test('completed results persist once per run ID and a fresh session never resumes a run', () => {
  const backing = createStorage();
  const harness = makeHarness({ storage: backing.storage, makeRunId: () => 'unique-run' });
  const started = harness.session.start();
  harness.setTime(RUN_MS);
  harness.session.tick();
  harness.session.tick();

  assert.equal(backing.writes, 1);
  assert.equal(harness.session.getSnapshot().leaderboard[0].runId, started.runId);

  const refreshed = makeHarness({ storage: backing.storage, makeRunId: () => 'next-run' });
  assert.equal(refreshed.session.getSnapshot().phase, 'ready');
  assert.equal(refreshed.session.getSnapshot().leaderboard.length, 1);
  assert.equal(refreshed.session.getSnapshot().runId, null);
  const next = refreshed.session.start();
  assert.notEqual(next.runId, started.runId);
  assert.equal(backing.writes, 1);
});

test('unavailable storage falls back to a usable session-only leaderboard', () => {
  const unavailableStorage = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('blocked'); }
  };
  const harness = makeHarness({ storage: unavailableStorage });
  harness.session.start();
  harness.setTime(RUN_MS);
  harness.session.tick();

  const snapshot = harness.session.getSnapshot();
  assert.equal(snapshot.phase, 'complete');
  assert.equal(snapshot.persistenceAvailable, false);
  assert.equal(snapshot.leaderboard.length, 1);
});

test('wrong answers and unanswered slots earn zero and stale slot input is rejected', () => {
  const harness = makeHarness();
  const run = harness.session.start();
  assert.equal(harness.session.answer((questions[0].answerIndex + 1) % 4, run.runId, 0).correct, false);
  harness.setTime(SLOT_MS);
  assert.equal(harness.session.answer(questions[1].answerIndex, run.runId, 0).accepted, false);
  harness.setTime(RUN_MS);
  harness.session.tick();
  assert.equal(harness.session.getSnapshot().score, 0);
});

test('a stale timer cannot interfere with the next run timer', () => {
  const harness = makeHarness();
  harness.session.start();
  const staleCallback = harness.timers.values().next().value.callback;
  harness.session.interrupt('hidden');
  harness.session.start();
  staleCallback();
  assert.equal(harness.timers.size, 1);
  harness.session.interrupt('hidden');
  assert.equal(harness.timers.size, 0);
});

test('write failures keep results in memory and duplicate IDs do not create rows', () => {
  const backing = createStorage();
  const first = makeHarness({ storage: backing.storage, makeRunId: () => 'same-id' });
  first.session.start();
  first.setTime(RUN_MS);
  first.session.tick();
  const second = makeHarness({ storage: backing.storage, makeRunId: () => 'same-id' });
  second.session.start();
  second.setTime(RUN_MS);
  second.session.tick();
  assert.equal(second.session.getSnapshot().leaderboard.length, 1);
  assert.equal(backing.writes, 1);

  const failing = makeHarness({ storage: { getItem() { return null; }, setItem() { throw new Error('quota'); } } });
  failing.session.start();
  failing.setTime(RUN_MS);
  failing.session.tick();
  assert.equal(failing.session.getSnapshot().persistenceAvailable, false);
  assert.equal(failing.session.getSnapshot().leaderboard.length, 1);
});

test('leaderboard contains only the ten highest completed results', () => {
  let sequence = 0;
  const harness = makeHarness({ makeRunId: () => `run-${sequence++}` });
  for (let run = 0; run < 12; run += 1) {
    const startTime = run * (RUN_MS + 1);
    harness.setTime(startTime);
    const started = harness.session.start();
    for (let slot = 0; slot < run % 7; slot += 1) {
      harness.setTime(startTime + slot * SLOT_MS + 1);
      harness.session.answer(questions[slot].answerIndex, started.runId, slot);
    }
    harness.setTime(startTime + RUN_MS);
    harness.session.tick();
  }
  const board = harness.session.getSnapshot().leaderboard;
  assert.equal(board.length, 10);
  assert.deepEqual(board.map((row) => row.score), [600, 500, 400, 400, 300, 300, 200, 200, 100, 100]);
});

test('preview serves only the exact allowed assets with suitable MIME types', async (t) => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  function request(path, method = 'GET') {
    return new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path, method }, (response) => {
        response.resume();
        response.on('end', () => resolve(response));
      });
      req.on('error', reject);
      req.end();
    });
  }
  for (const [path, contentType] of [
    ['/booth.html', 'text/html'], ['/css/booth.css', 'text/css'],
    ['/leaderboard.html', 'text/html'], ['/css/leaderboard.css', 'text/css'],
    ['/js/booth-leaderboard.js', 'text/javascript'], ['/js/booth-board.js', 'text/javascript'],
    ['/js/audio-engine.js', 'text/javascript'], ['/js/booth.js', 'text/javascript'],
    ['/js/booth-session.js', 'text/javascript'], ['/js/booth-round.js', 'text/javascript'],
    ['/js/booth-practice.js', 'text/javascript'], ['/js/booth-soundcheck.js', 'text/javascript'],
    ['/js/booth-review.js', 'text/javascript'],
    ['/booth/questions.json', 'application/json']
  ]) {
    const response = await request(path);
    assert.equal(response.statusCode, 200, path);
    assert.ok(response.headers['content-type'].startsWith(contentType), path);
  }
  for (const path of ['/admin.html', '/.env', '/data/questions.json', '/../package.json', '/%2e%2e/package.json', '/js/host.js']) {
    assert.equal((await request(path)).statusCode, 404, path);
  }
  assert.equal((await request('/booth.html', 'POST')).statusCode, 405);
  assert.equal((await request('/booth.html', 'HEAD')).statusCode, 200);
});

test('a round is generated once per start and remains fixed through ticks and answers', () => {
  let generated = 0;
  const harness = makeHarness({
    makeRound() {
      generated += 1;
      return createRound(questions, () => generated === 1 ? 1 : 0);
    }
  });
  const first = harness.session.start();
  const originalRound = first.round;
  harness.advance(1200);
  assert.strictEqual(harness.session.tick().round, originalRound);
  const answer = originalRound[0].answerIndex;
  assert.equal(harness.session.answer(answer, first.runId, 0).accepted, true);
  assert.strictEqual(harness.session.getSnapshot().round, originalRound);
  harness.session.interrupt('manual');

  const second = harness.session.start();
  assert.equal(generated, 2);
  assert.notStrictEqual(second.round, originalRound);
  assert.notDeepEqual(second.round.map((fixture) => fixture.id), originalRound.map((fixture) => fixture.id));
});

test('scoring follows shuffled fixtures and remapped answers for a complete 90-second run', () => {
  const harness = makeHarness({ random: () => 0 });
  const run = harness.session.start();
  assert.notDeepEqual(run.round.map((fixture) => fixture.id), questions.map((fixture) => fixture.id));
  for (let index = 0; index < run.round.length; index += 1) {
    harness.setTime(index * SLOT_MS + 1);
    assert.equal(harness.session.answer(run.round[index].answerIndex, run.runId, index).correct, true);
  }
  harness.setTime(RUN_MS);
  harness.session.tick();
  assert.equal(harness.session.getSnapshot().score, 600);
  assert.equal(harness.session.getSnapshot().phase, 'complete');
});

test('v2 writes are isolated from the v1 sentinel and previous scores keep their original order', () => {
  const backing = createStorage();
  const sentinel = ' [ { "runId" : "prototype", "score" : 300 } ] ';
  backing.values.set(PREVIOUS_STORAGE_KEY, sentinel);
  const harness = makeHarness({ storage: backing.storage });
  const previous = harness.session.getSnapshot().previousLeaderboard;
  assert.deepEqual(previous.map((row) => row.runId), ['prototype']);
  const started = harness.session.start();
  harness.setTime(RUN_MS);
  harness.session.tick();

  assert.equal(backing.values.get(PREVIOUS_STORAGE_KEY), sentinel);
  assert.equal(backing.values.has(STORAGE_KEY), true);
  assert.equal(backing.writes, 1);
  assert.equal(harness.session.getSnapshot().leaderboard[0].runId, started.runId);
});

test('malformed current storage falls back to a session-only board without touching previous scores', () => {
  const backing = createStorage();
  const sentinel = '{not valid json';
  backing.values.set(STORAGE_KEY, sentinel);
  backing.values.set(PREVIOUS_STORAGE_KEY, JSON.stringify([{ runId: 'legacy', score: 100 }, { runId: 'legacy-2', score: 500 }]));
  const harness = makeHarness({ storage: backing.storage });
  harness.session.start();
  harness.setTime(RUN_MS);
  harness.session.tick();

  const state = harness.session.getSnapshot();
  assert.equal(state.persistenceAvailable, false);
  assert.equal(state.leaderboard.length, 1);
  assert.deepEqual(state.previousLeaderboard.map((row) => row.runId), ['legacy', 'legacy-2']);
  assert.equal(backing.values.get(STORAGE_KEY), sentinel);
  assert.equal(backing.values.get(PREVIOUS_STORAGE_KEY), JSON.stringify([{ runId: 'legacy', score: 100 }, { runId: 'legacy-2', score: 500 }]));
  assert.equal(backing.writes, 0);
});

test('session and audience share deterministic v2 normalization without rewriting saved bytes', () => {
  const backing = createStorage();
  const currentRaw = ' [ { "runId" : "first-duplicate", "score" : 100 }, { "runId" : "first-duplicate", "score" : 600 }, { "runId" : "high", "score" : 600 }, { "runId" : "invalid-step", "score" : 250 }, { "runId" : "middle", "score" : 500 } ] ';
  const previousRaw = ' [ { "runId" : "old-board", "score" : 300 } ] ';
  backing.values.set(STORAGE_KEY, currentRaw);
  backing.values.set(PREVIOUS_STORAGE_KEY, previousRaw);
  const audience = readSnapshot(backing.storage);
  const session = makeHarness({ storage: backing.storage }).session.getSnapshot();
  assert.equal(audience.status, 'ok');
  assert.equal(audience.warning, true);
  assert.deepEqual(session.leaderboard, audience.rows);
  assert.deepEqual(audience.rows, [
    { runId: 'high', score: 600 },
    { runId: 'middle', score: 500 },
    { runId: 'first-duplicate', score: 100 }
  ]);
  assert.deepEqual(session.previousLeaderboard.map((row) => row.runId), ['old-board']);
  assert.equal(backing.values.get(STORAGE_KEY), currentRaw);
  assert.equal(backing.values.get(PREVIOUS_STORAGE_KEY), previousRaw);
  assert.equal(backing.writes, 0);
});

test('reset preserves both boards and stored bytes without creating a run or touching storage', () => {
  const raw = ' [ { "runId" : "saved", "score" : 300 } ] ';
  const previous = ' [ { "runId" : "old", "score" : 200 } ] ';
  const values = new Map([[STORAGE_KEY, raw], [PREVIOUS_STORAGE_KEY, previous]]);
  let reads = 0;
  let writes = 0;
  let ids = 0;
  let rounds = 0;
  const storage = {
    getItem(key) { reads += 1; return values.get(key) || null; },
    setItem(key, value) { writes += 1; values.set(key, value); }
  };
  const harness = makeHarness({ storage, makeRunId: () => `new-${++ids}`, makeRound: () => { rounds += 1; return createRound(questions, () => 1); } });
  const { session } = harness;
  const initial = session.getSnapshot();
  const initialReads = reads;
  assert.equal(session.resetToReady(), true);
  assert.deepEqual(session.getSnapshot(), initial);
  assert.equal(ids, 0);
  assert.equal(rounds, 0);
  const run = session.start();
  assert.equal(session.resetToReady(), false);
  assert.equal(session.getSnapshot().phase, 'active');
  session.answer(run.round[0].answerIndex, run.runId);
  const stale = harness.timers.values().next().value.callback;
  session.interrupt('manual');
  assert.equal(session.resetToReady(), true);
  const ready = session.getSnapshot();
  assert.equal(ready.phase, 'ready');
  assert.equal(ready.runId, null);
  assert.equal(ready.round, null);
  assert.equal(ready.deadline, 0);
  assert.equal(ready.remainingMs, RUN_MS);
  assert.equal(ready.questionIndex, 0);
  assert.equal(ready.score, 0);
  assert.deepEqual(ready.answers, Array(6).fill(null));
  assert.equal(ready.interruptionReason, '');
  assert.deepEqual(ready.leaderboard, initial.leaderboard);
  assert.deepEqual(ready.previousLeaderboard, initial.previousLeaderboard);
  assert.equal(reads, initialReads);
  assert.equal(writes, 0);
  assert.equal(values.get(STORAGE_KEY), raw);
  assert.equal(values.get(PREVIOUS_STORAGE_KEY), previous);
  stale();
  assert.equal(session.getSnapshot().phase, 'ready');
  const fresh = session.start();
  assert.notEqual(fresh.runId, run.runId);
  assert.notStrictEqual(fresh.round, run.round);
  stale();
  assert.equal(harness.timers.size, 1);
  assert.equal(session.getSnapshot().runId, fresh.runId);
  assert.equal(ids, 2);
  assert.equal(rounds, 2);
});

test('reset after completion retains persisted and session-only scores', () => {
  for (const storage of [createStorage().storage, { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } }]) {
    const harness = makeHarness({ storage });
    const started = harness.session.start();
    harness.setTime(RUN_MS);
    harness.session.tick();
    const ended = harness.session.getSnapshot();
    assert.equal(ended.phase, 'complete');
    assert.equal(ended.leaderboard[0].runId, started.runId);
    assert.equal(harness.session.resetToReady(), true);
    const ready = harness.session.getSnapshot();
    assert.deepEqual(ready.leaderboard, ended.leaderboard);
    assert.equal(ready.persistenceAvailable, ended.persistenceAvailable);
    assert.equal(ready.remainingMs, RUN_MS);
  }
});

test('a stale timer cannot affect a later run even if a run ID is reused', () => {
  const harness = makeHarness({ makeRunId: () => 'same-id' });
  harness.session.start();
  const stale = harness.timers.values().next().value.callback;
  harness.session.interrupt('manual');
  harness.session.resetToReady();
  harness.session.start();
  stale();
  assert.equal(harness.timers.size, 1);
  assert.equal(harness.session.getSnapshot().phase, 'active');
  assert.equal(harness.session.getSnapshot().score, 0);
});