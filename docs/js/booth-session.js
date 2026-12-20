(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./booth-round.js'), require('./booth-leaderboard.js'));
  else root.BoothSession = factory(root.BoothRound, root.BoothLeaderboard);
})(typeof globalThis === 'object' ? globalThis : this, function (roundModule, leaderboardModule) {
  'use strict';

  const STORAGE_KEY = 'cloud9.booth.v2.leaderboard';
  const PREVIOUS_STORAGE_KEY = 'cloud9.booth.v1.leaderboard';
  const { readSnapshot, normalizeRows } = leaderboardModule;
  const SLOT_MS = 15000;
  const RUN_MS = 6 * SLOT_MS;

  function defaultRunId() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
  }

  function createBoothSession(options) {
    const fixtures = options.fixtures;
    const now = options.now || (() => performance.now());
    const makeRunId = options.makeRunId || defaultRunId;
    const makeRound = options.makeRound || (() => roundModule.createRound(fixtures, options.random || Math.random));
    const setTimer = options.setTimer || setTimeout;
    const clearTimer = options.clearTimer || clearTimeout;
    const storage = options.storage;
    const listeners = new Set();
    let persistenceAvailable = Boolean(storage);
    let leaderboard = [];
    let previousLeaderboard = [];
    let timer = null;
    let timerGeneration = 0;
    let phase = 'ready';
    let runId = null;
    let deadline = 0;
    let remainingMs = RUN_MS;
    let questionIndex = 0;
    let score = 0;
    let answers = Array(6).fill(null);
    let round = null;
    let interruptionReason = '';

    try {
      if (storage) {
        const saved = readSnapshot(storage);
        leaderboard = saved.rows;
        if (saved.status !== 'ok') persistenceAvailable = false;
      }
    } catch (_) {
      persistenceAvailable = false;
    }

    try {
      if (storage) {
        const saved = JSON.parse(storage.getItem(PREVIOUS_STORAGE_KEY) || '[]');
        if (Array.isArray(saved)) {
          previousLeaderboard = saved.filter((row) => row && typeof row.runId === 'string' && Number.isFinite(row.score) && row.score >= 0 && row.score <= 600).slice(0, 10);
        }
      }
    } catch (_) {}

    function snapshot() {
      return {
        phase, runId, deadline, remainingMs, questionIndex, score, round,
        answers: answers.slice(), interruptionReason,
        leaderboard: leaderboard.map((row) => ({ ...row })),
        previousLeaderboard: previousLeaderboard.map((row) => ({ ...row })), persistenceAvailable
      };
    }

    function notify() {
      const state = snapshot();
      listeners.forEach((listener) => listener(state));
    }

    function stopTimer() {
      if (timer !== null) clearTimer(timer);
      timer = null;
    }

    function finish() {
      if (phase !== 'active') return;
      stopTimer();
      remainingMs = 0;
      phase = 'complete';
      if (!leaderboard.some((row) => row.runId === runId)) {
        leaderboard = normalizeRows([...leaderboard, { runId, score }]);
        if (persistenceAvailable) {
          try { storage.setItem(STORAGE_KEY, JSON.stringify(leaderboard)); }
          catch (_) { persistenceAvailable = false; }
        }
      }
      notify();
    }

    function tick(expectedRunId = runId) {
      if (phase !== 'active' || expectedRunId !== runId) return snapshot();
      const currentTime = now();
      remainingMs = Math.max(0, deadline - currentTime);
      if (remainingMs <= 0) {
        finish();
        return snapshot();
      }
      questionIndex = Math.min(5, Math.floor((RUN_MS - remainingMs) / SLOT_MS));
      notify();
      return snapshot();
    }

    function schedule(expectedRunId) {
      stopTimer();
      const expectedGeneration = timerGeneration;
      timer = setTimer(() => {
        if (phase !== 'active' || expectedRunId !== runId || expectedGeneration !== timerGeneration) return;
        timer = null;
        tick(expectedRunId);
        if (phase === 'active' && expectedRunId === runId) schedule(expectedRunId);
      }, 100);
    }

    function start() {
      stopTimer();
      timerGeneration += 1;
      runId = makeRunId();
      round = makeRound();
      if (!Array.isArray(round) || round.length !== 6) throw new TypeError('A booth session requires a six-fixture round.');
      round.forEach((fixture) => {
        fixture.notes.forEach((note) => Object.freeze(note));
        fixture.choices.forEach((choice) => {
          Object.freeze(choice.steps);
          Object.freeze(choice);
        });
        Object.freeze(fixture.notes);
        Object.freeze(fixture.choices);
        Object.freeze(fixture);
      });
      Object.freeze(round);
      deadline = now() + RUN_MS;
      remainingMs = RUN_MS;
      questionIndex = 0;
      score = 0;
      answers = Array(6).fill(null);
      interruptionReason = '';
      phase = 'active';
      notify();
      if (phase === 'active') schedule(runId);
      return snapshot();
    }

    function answer(choiceIndex, expectedRunId, expectedQuestionIndex = questionIndex) {
      if (phase !== 'active' || expectedRunId !== runId) return { accepted: false };
      tick(expectedRunId);
      if (phase !== 'active' || expectedQuestionIndex !== questionIndex || !Number.isInteger(choiceIndex) || choiceIndex < 0 || choiceIndex > 3 || answers[questionIndex] !== null) return { accepted: false };
      const correct = choiceIndex === round[questionIndex].answerIndex;
      answers[questionIndex] = { choiceIndex, correct };
      if (correct) score += 100;
      notify();
      return { accepted: true, correct };
    }

    function interrupt(reason) {
      if (phase !== 'active') return;
      stopTimer();
      phase = 'interrupted';
      interruptionReason = reason || 'interrupted';
      notify();
    }

    function resetToReady() {
      if (phase === 'active') return false;
      if (phase === 'ready') return true;
      stopTimer();
      timerGeneration += 1;
      phase = 'ready';
      runId = null;
      deadline = 0;
      remainingMs = RUN_MS;
      questionIndex = 0;
      score = 0;
      answers = Array(6).fill(null);
      round = null;
      interruptionReason = '';
      notify();
      return true;
    }

    return {
      start, tick, answer, interrupt, resetToReady, getSnapshot: snapshot,
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
    };
  }

  return { createBoothSession, STORAGE_KEY, PREVIOUS_STORAGE_KEY, SLOT_MS, RUN_MS };
});