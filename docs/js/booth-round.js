(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BoothRound = factory();
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  function boundedIndex(random, length) {
    let value;
    try { value = Number(random()); } catch (_) { value = 0; }
    if (!Number.isFinite(value)) value = 0;
    value = Math.max(0, Math.min(1 - Number.EPSILON, value));
    return Math.floor(value * length);
  }

  function shuffle(items, random) {
    for (let index = items.length - 1; index > 0; index -= 1) {
      const swapIndex = boundedIndex(random, index + 1);
      [items[index], items[swapIndex]] = [items[swapIndex], items[index]];
    }
    return items;
  }

  function copyFixture(fixture) {
    return {
      ...fixture,
      notes: fixture.notes.map((note) => ({ ...note })),
      choices: fixture.choices.map((choice) => ({
        ...choice,
        steps: choice.steps.slice()
      }))
    };
  }

  function createRound(fixtures, random = Math.random) {
    if (!Array.isArray(fixtures) || fixtures.length !== 6) {
      throw new TypeError('A booth round requires exactly six fixtures.');
    }
    if (typeof random !== 'function') throw new TypeError('The random source must be a function.');

    const round = fixtures.map(copyFixture);
    shuffle(round, random);
    round.forEach((fixture) => {
      if (!Number.isInteger(fixture.answerIndex) || fixture.answerIndex < 0 || fixture.answerIndex >= fixture.choices.length) {
        throw new TypeError(`Fixture ${fixture.id} has an invalid answer index.`);
      }
      const correctChoice = fixture.choices[fixture.answerIndex];
      shuffle(fixture.choices, random);
      fixture.answerIndex = fixture.choices.indexOf(correctChoice);
    });
    return round;
  }

  return { createRound, shuffle };
});