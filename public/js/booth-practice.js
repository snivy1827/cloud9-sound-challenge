(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BoothPractice = factory();
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  function createPracticeController() {
    let mode = 'start';
    let phase = 'idle';
    let generation = 0;
    let playbackGeneration = 0;
    let feedback = '';

    function snapshot() {
      return { mode, phase, generation, feedback };
    }

    function enter() {
      generation += 1;
      playbackGeneration += 1;
      mode = 'practice';
      phase = 'ready';
      feedback = 'Press Enable sound to hear the practice rhythm.';
      return snapshot();
    }

    function beginPreparation() {
      if (mode !== 'practice' || phase === 'preparing') return null;
      generation += 1;
      playbackGeneration += 1;
      phase = 'preparing';
      feedback = 'Enabling sound and preparing the rhythm…';
      return generation;
    }

    function isCurrent(expectedGeneration) {
      return mode === 'practice' && generation === expectedGeneration;
    }

    function completePreparation(expectedGeneration) {
      if (!isCurrent(expectedGeneration) || phase !== 'preparing') return false;
      phase = 'playing';
      feedback = 'Listen, then choose one pattern.';
      return true;
    }

    function failPreparation(expectedGeneration) {
      if (!isCurrent(expectedGeneration) || phase !== 'preparing') return false;
      phase = 'ready';
      feedback = 'Sound could not be enabled. Check browser audio permissions and volume, then try again.';
      return true;
    }

    function answer(choiceIndex, answerIndex) {
      if (mode !== 'practice' || phase !== 'playing' || !Number.isInteger(choiceIndex) || choiceIndex < 0 || choiceIndex > 3) {
        return { accepted: false };
      }
      const correct = choiceIndex === answerIndex;
      if (correct) {
        phase = 'correct';
        feedback = 'Correct! The filled squares match the sounds you heard.';
      } else {
        phase = 'playing';
        feedback = 'Not quite. Listen again or try another pattern.';
      }
      return { accepted: true, correct };
    }

    async function playCue(operation, stopStale) {
      if (mode !== 'practice' || (phase !== 'playing' && phase !== 'correct')) return false;
      const expectedGeneration = generation;
      const expectedPlayback = ++playbackGeneration;
      try {
        const result = await operation();
        if (!isCurrent(expectedGeneration) || expectedPlayback !== playbackGeneration) {
          if (typeof stopStale === 'function') stopStale(result);
          return false;
        }
        return true;
      } catch (_) {
        if (isCurrent(expectedGeneration) && expectedPlayback === playbackGeneration) {
          phase = 'ready';
          feedback = 'Sound stopped. Press Enable sound to try again.';
        }
        return false;
      }
    }

    function interrupt() {
      if (mode !== 'practice') return;
      generation += 1;
      playbackGeneration += 1;
      phase = 'ready';
      feedback = 'Audio was interrupted. Press Enable sound to start again.';
    }

    function exit() {
      generation += 1;
      playbackGeneration += 1;
      mode = 'start';
      phase = 'idle';
      feedback = '';
      return snapshot();
    }

    function startChallenge() {
      generation += 1;
      playbackGeneration += 1;
      mode = 'challenge';
      phase = 'idle';
      feedback = '';
      return snapshot();
    }

    return {
      enter, beginPreparation, isCurrent, completePreparation, failPreparation,
      answer, playCue, interrupt, exit, startChallenge, getSnapshot: snapshot
    };
  }

  return { createPracticeController };
});