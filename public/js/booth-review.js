(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BoothReview = factory();
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  function copyPattern(choice) {
    if (!choice || !Array.isArray(choice.steps) || choice.steps.length === 0 ||
        !choice.steps.every((step) => step === 0 || step === 1 || typeof step === 'boolean')) return null;
    return choice.steps.map((step) => step === 1 || step === true);
  }

  function copyNotes(notes) {
    if (!Array.isArray(notes) || notes.length === 0) return null;
    const copied = [];
    for (const note of notes) {
      if (!note || typeof note !== 'object' ||
          !(typeof note.pitch === 'string' && note.pitch.trim() || Number.isFinite(note.midiNote)) ||
          !Number.isFinite(note.time) || note.time < 0 ||
          !Number.isFinite(note.duration) || note.duration <= 0) return null;
      const copy = { time: note.time, duration: note.duration };
      if (typeof note.pitch === 'string' && note.pitch.trim()) copy.pitch = note.pitch;
      if (Number.isFinite(note.midiNote)) copy.midiNote = note.midiNote;
      copied.push(copy);
    }
    return copied;
  }

  function projectCompletedRound(state) {
    if (!state || state.phase !== 'complete' || !Array.isArray(state.round) || state.round.length !== 6 ||
        !Array.isArray(state.answers) || state.answers.length !== 6) return null;

    const rows = [];
    for (let index = 0; index < 6; index += 1) {
      const fixture = state.round[index];
      if (!fixture || !Array.isArray(fixture.choices) || fixture.choices.length !== 4 ||
          !Number.isInteger(fixture.answerIndex) || fixture.answerIndex < 0 || fixture.answerIndex >= 4) return null;
      const patterns = fixture.choices.map(copyPattern);
      const notes = copyNotes(fixture.notes);
      if (patterns.some((pattern) => pattern === null) || !notes) return null;

      const answer = state.answers[index];
      let choiceIndex = null;
      let status = 'No answer';
      if (answer !== null) {
        if (!answer || !Number.isInteger(answer.choiceIndex) || answer.choiceIndex < 0 || answer.choiceIndex >= 4 ||
            typeof answer.correct !== 'boolean' || answer.correct !== (answer.choiceIndex === fixture.answerIndex)) return null;
        choiceIndex = answer.choiceIndex;
        status = answer.correct ? 'Correct' : 'Incorrect';
      }

      rows.push({
        rhythmNumber: index + 1,
        status,
        chosenPatternIndex: choiceIndex === null ? null : choiceIndex + 1,
        chosenPattern: choiceIndex === null ? null : patterns[choiceIndex],
        matchingPatternIndex: fixture.answerIndex + 1,
        matchingPattern: patterns[fixture.answerIndex],
        notes
      });
    }
    return rows;
  }

  function stopSource(source) {
    if (!source) return;
    try { source.stop(); } catch (_) {}
    try { source.disconnect(); } catch (_) {}
  }

  function createReplayController(options) {
    const audio = options.audio;
    const getRendered = options.getRendered;
    const now = options.now;
    const onStatus = options.onStatus || (() => {});
    let generation = 0;
    let context = null;
    let source = null;
    let ended = null;
    let stateChanged = null;
    let status = 'ready';
    let rhythmNumber = null;

    function update(value, rhythm = rhythmNumber) {
      status = value;
      rhythmNumber = rhythm;
      onStatus(value, rhythmNumber);
    }

    function dispose(stop) {
      if (context && stateChanged) context.removeEventListener('statechange', stateChanged);
      context = null;
      stateChanged = null;
      if (source) {
        if (ended) source.removeEventListener('ended', ended);
        if (stop) stopSource(source);
        else {
          try { source.disconnect(); } catch (_) {}
        }
      }
      source = null;
      ended = null;
    }

    function stop() {
      generation += 1;
      dispose(true);
      update('stopped', null);
    }

    async function play(fixture, number) {
      generation += 1;
      const expected = generation;
      dispose(true);
      update('preparing', number);
      try {
        if (!fixture || !Array.isArray(fixture.notes) || fixture.notes.length === 0) throw new Error('Review cue unavailable');
        audio.setSampleMap({});
        const unlocked = await audio.unlock();
        if (expected !== generation) return false;
        if (!unlocked) throw new Error('Audio blocked');

        const playContext = audio.getContext();
        if (!playContext || playContext.state !== 'running') throw new Error('Audio stopped');
        context = playContext;
        stateChanged = () => {
          if (expected !== generation || context !== playContext || playContext.state === 'running') return;
          generation += 1;
          dispose(true);
          update('failed', number);
        };
        playContext.addEventListener('statechange', stateChanged);

        const rendered = await getRendered(fixture);
        if (expected !== generation) return false;
        const result = await audio.playRenderedBufferAtEpoch(rendered, {
          startEpochMs: now(),
          getNowEpochMs: () => {
            if (expected !== generation) throw new Error('Stale review audio');
            return now();
          }
        });
        if (expected !== generation) {
          stopSource(result && result.source);
          return false;
        }
        if (!result || !result.source || result.skipped || playContext.state !== 'running') {
          stopSource(result && result.source);
          throw new Error('Playback unavailable');
        }

        source = result.source;
        ended = () => {
          if (expected !== generation || context !== playContext || source !== result.source) return;
          generation += 1;
          dispose(false);
          update('finished', number);
        };
        source.addEventListener('ended', ended);
        update('playing', number);
        return true;
      } catch (_) {
        if (expected === generation) {
          generation += 1;
          dispose(true);
          update('failed', number);
        }
        return false;
      }
    }

    return { play, stop, getStatus: () => status };
  }

  return { projectCompletedRound, createReplayController };
});