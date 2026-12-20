const test = require('node:test');
const assert = require('node:assert/strict');
const fixtures = require('../public/booth/questions.json');
const { createRound } = require('../public/js/booth-round.js');

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function cueSteps(fixture) {
  return fixture.notes.map((note) => Math.round(note.time / fixture.stepMs)).sort((a, b) => a - b);
}

function matchingChoices(fixture) {
  const cue = cueSteps(fixture);
  return fixture.choices.filter((choice) => JSON.stringify(choice.steps.flatMap((on, index) => on ? [index] : [])) === JSON.stringify(cue));
}

test('one hundred deterministic rounds preserve six fixtures and remap every shuffled answer', () => {
  const original = JSON.parse(JSON.stringify(fixtures));
  const originalIds = new Set(fixtures.map((fixture) => fixture.id));

  for (let iteration = 1; iteration <= 100; iteration += 1) {
    const round = createRound(fixtures, seededRandom(iteration));
    assert.equal(round.length, 6);
    assert.equal(new Set(round.map((fixture) => fixture.id)).size, 6);
    assert.deepEqual(new Set(round.map((fixture) => fixture.id)), originalIds);
    for (const fixture of round) {
      assert.equal(fixture.choices.length, 4, fixture.id);
      assert.equal(new Set(fixture.choices.map((choice) => choice.steps.join(','))).size, 4, fixture.id);
      assert.equal(matchingChoices(fixture).length, 1, fixture.id);
      assert.deepEqual(fixture.choices[fixture.answerIndex].steps.flatMap((on, index) => on ? [index] : []), cueSteps(fixture), fixture.id);
    }
  }

  assert.deepEqual(fixtures, original);
});

test('random-source extremes are bounded to valid Fisher–Yates indexes', () => {
  const extremeValues = [-Infinity, -1, 0, 1, Infinity, NaN];
  let index = 0;
  const round = createRound(fixtures, () => extremeValues[index++ % extremeValues.length]);

  assert.equal(round.length, 6);
  assert.equal(new Set(round.map((fixture) => fixture.id)).size, 6);
  for (const fixture of round) {
    assert.equal(fixture.choices.length, 4);
    assert.equal(matchingChoices(fixture).length, 1);
    assert.deepEqual(fixture.choices[fixture.answerIndex].steps.flatMap((on, step) => on ? [step] : []), cueSteps(fixture));
  }
});

test('generated rounds are detached from source fixtures and later generations', () => {
  const original = JSON.parse(JSON.stringify(fixtures));
  const active = createRound(fixtures, seededRandom(12));
  const activeCopy = JSON.parse(JSON.stringify(active));
  createRound(fixtures, seededRandom(99));

  assert.deepEqual(active, activeCopy);
  assert.deepEqual(fixtures, original);
  assert.notStrictEqual(active[0], fixtures[0]);
  assert.notStrictEqual(active[0].choices[0].steps, fixtures[0].choices[0].steps);
});