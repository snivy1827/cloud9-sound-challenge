(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const audio = window.RhythmAudioEngine;
  const { createBoothSession, SLOT_MS, RUN_MS } = window.BoothSession;
  const { createPracticeController } = window.BoothPractice;
  const { projectCompletedRound, createReplayController } = window.BoothReview;
  const practice = createPracticeController();
  const renderedByFixtureId = new Map();
  const renderingByFixtureId = new Map();
  const activeSources = new Set();
  let fixtures;
  let session;
  let operationGeneration = 0;
  let audioGeneration = 0;
  let shownQuestion = -1;
  let shownRunId = null;
  let shownAnswer = null;
  let boardSignature = null;
  let challengePreparing = false;
  let reviewInitialized = false;
  let reviewRunId = null;
  let reviewRows = null;
  let reviewRound = null;
  const startButton = $('start');
  const practiceOpenButton = $('practice-open');
  const practiceEnableButton = $('practice-enable');
  const soundcheck = window.BoothSoundcheck.createSoundcheck({
    audio,
    now: () => performance.now(),
    onStatus(status) {
      const messages = {
        ready: 'ready.', preparing: 'preparing…', playing: 'playing.',
        finished: 'test finished.', stopped: 'stopped.',
        failed: 'failed. Check audio permissions and output, then press Play test sound to retry.'
      };
      $('soundcheck-status').textContent = `Sound check: ${messages[status]}`;
    }
  });
  const review = createReplayController({
    audio,
    now: () => performance.now(),
    getRendered: (fixture) => renderedFor(fixture),
    onStatus(status, rhythmNumber) {
      const messages = {
        ready: 'ready.', preparing: `preparing rhythm ${rhythmNumber}…`,
        playing: `playing rhythm ${rhythmNumber}.`, finished: `finished rhythm ${rhythmNumber}.`,
        stopped: 'stopped.', failed: 'failed. Press a replay button to retry.'
      };
      $('review-status').textContent = `Review sound: ${messages[status] || 'ready.'}`;
    }
  });

  function drawBoard(state) {
    const signature = JSON.stringify([state.leaderboard, state.previousLeaderboard, state.persistenceAvailable]);
    if (signature === boardSignature) return;
    boardSignature = signature;
    const board = $('leaderboard');
    board.replaceChildren();
    if (!state.leaderboard.length) {
      const empty = document.createElement('li');
      empty.textContent = 'Be the first to play!';
      board.append(empty);
    }
    state.leaderboard.forEach((row, index) => {
      const li = document.createElement('li');
      const rank = document.createElement('span');
      const points = document.createElement('strong');
      rank.textContent = `#${index + 1}`;
      points.textContent = `${row.score} pts`;
      li.append(rank, points);
      board.append(li);
    });
    const previousBoard = $('previous-leaderboard');
    previousBoard.replaceChildren();
    if (!state.previousLeaderboard.length) {
      const empty = document.createElement('li');
      empty.textContent = 'No previous prototype scores.';
      previousBoard.append(empty);
    }
    state.previousLeaderboard.forEach((row) => {
      const li = document.createElement('li');
      const label = document.createElement('span');
      const points = document.createElement('strong');
      label.textContent = 'Prototype score';
      points.textContent = `${row.score} pts`;
      li.append(label, points);
      previousBoard.append(li);
    });
    $('storage-status').textContent = state.persistenceAvailable
      ? 'Shuffled challenge scores stay in this browser on this device.'
      : 'Current scores are session-only and disappear on refresh because storage is unavailable.';
  }

  function drawChoices(state) {
    const fixture = state.round[state.questionIndex];
    const previousAnswer = state.answers[state.questionIndex];
    const choices = $('choices');
    choices.replaceChildren();
    fixture.choices.forEach((choice, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'choice';
      button.disabled = previousAnswer !== null;
      if (previousAnswer && previousAnswer.choiceIndex === index) button.classList.add('selected');
      button.setAttribute('aria-label', `Pattern ${index + 1}: ${choice.steps.map((on) => on ? 'sound' : 'pause').join(', ')}`);
      const number = document.createElement('span');
      number.className = 'choice-number';
      number.textContent = String(index + 1);
      const beats = document.createElement('span');
      beats.className = 'beats';
      beats.setAttribute('aria-hidden', 'true');
      choice.steps.forEach((on) => {
        const beat = document.createElement('span');
        beat.className = on ? 'beat on' : 'beat';
        beats.append(beat);
      });
      button.append(number, beats);
      button.addEventListener('click', () => session.answer(index, state.runId, state.questionIndex));
      choices.append(button);
    });
    $('feedback').textContent = previousAnswer
      ? (previousAnswer.correct ? 'Correct! +100 points. Wait for the next rhythm.' : 'Not quite. Wait for the next rhythm.')
      : 'Listen, then choose one pattern.';
  }

  function drawReviewPattern(container, labelText, patternIndex, steps) {
    const line = document.createElement('div');
    line.className = 'review-pattern';
    const label = document.createElement('span');
    label.className = 'review-pattern-label';
    label.textContent = patternIndex === null
      ? `${labelText}: No answer`
      : `${labelText}: Pattern ${patternIndex} (${steps.map((on) => on ? 'sound' : 'pause').join(', ')})`;
    line.append(label);
    if (steps) {
      const beats = document.createElement('span');
      beats.className = 'beats';
      beats.setAttribute('aria-hidden', 'true');
      steps.forEach((on) => {
        const beat = document.createElement('span');
        beat.className = on ? 'beat on' : 'beat';
        beats.append(beat);
      });
      line.append(beats);
    }
    container.append(line);
  }

  function drawReviewRows(rows) {
    const list = $('review-rows');
    list.replaceChildren();
    rows.forEach((row, index) => {
      const item = document.createElement('li');
      item.className = 'review-row';
      const heading = document.createElement('h3');
      heading.textContent = `Rhythm ${row.rhythmNumber} · ${row.status}`;
      item.append(heading);
      drawReviewPattern(item, 'Chosen pattern', row.chosenPatternIndex, row.chosenPattern);
      drawReviewPattern(item, 'Matching pattern', row.matchingPatternIndex, row.matchingPattern);
      const replay = document.createElement('button');
      replay.type = 'button';
      replay.className = 'secondary';
      replay.textContent = `Replay rhythm ${row.rhythmNumber}`;
      replay.setAttribute('aria-label', `Replay rhythm ${row.rhythmNumber}`);
      replay.addEventListener('click', () => {
        if (challengePreparing || !session || !reviewRound || !reviewRows ||
            practice.getSnapshot().mode !== 'challenge' || session.getSnapshot().phase !== 'complete' ||
            reviewRunId !== session.getSnapshot().runId) return;
        soundcheck.stop();
        cancelAudio();
        review.play(reviewRound[index], row.rhythmNumber);
      });
      item.append(replay);
      list.append(item);
    });
  }

  function clearReviewRows() {
    reviewInitialized = false;
    reviewRunId = null;
    reviewRows = null;
    reviewRound = null;
    $('review-details').open = false;
    $('review-rows').replaceChildren();
  }

  function closeReview() {
    $('review-details').open = false;
    review.stop();
  }

  function renderReview(state, mode) {
    if (mode === 'challenge' && state.phase === 'complete' && !challengePreparing) {
      if (!reviewInitialized || reviewRunId !== state.runId) {
        reviewRows = projectCompletedRound(state);
        reviewRound = reviewRows ? state.round : null;
        reviewRunId = state.runId;
        reviewInitialized = true;
        if (reviewRows) drawReviewRows(reviewRows);
        else $('review-rows').replaceChildren();
      }
    } else if (state.phase !== 'complete' || mode !== 'challenge') {
      clearReviewRows();
    }

    const available = !challengePreparing && mode === 'challenge' && state.phase === 'complete' && Boolean(reviewRows);
    $('round-review').hidden = !available;
    if (!available) $('review-details').open = false;
    if (challengePreparing) $('review-details').open = false;
  }

  function stopResult(result) {
    const source = result && result.source;
    if (!source) return;
    activeSources.delete(source);
    try { source.stop(); } catch (_) {}
    try { source.disconnect(); } catch (_) {}
  }

  function cancelAudio() {
    audioGeneration += 1;
    try { audio.cancelScheduled(); } catch (_) {}
    activeSources.forEach((source) => {
      try { source.stop(); } catch (_) {}
      try { source.disconnect(); } catch (_) {}
    });
    activeSources.clear();
  }

  function rememberResult(result) {
    if (!result || !result.source) return;
    activeSources.add(result.source);
    result.source.addEventListener('ended', () => activeSources.delete(result.source), { once: true });
  }

  function renderedFor(fixture) {
    if (renderedByFixtureId.has(fixture.id)) return Promise.resolve(renderedByFixtureId.get(fixture.id));
    if (renderingByFixtureId.has(fixture.id)) return renderingByFixtureId.get(fixture.id);
    const pending = audio.renderSequenceToBuffer(fixture.notes).then((rendered) => {
      renderedByFixtureId.set(fixture.id, rendered);
      return rendered;
    }).finally(() => renderingByFixtureId.delete(fixture.id));
    renderingByFixtureId.set(fixture.id, pending);
    return pending;
  }

  async function prepareAllBuffers() {
    await Promise.all(fixtures.map((fixture) => renderedFor(fixture)));
  }

  function challengeCueIsCurrent(state, expectedOperation, expectedAudio) {
    const current = session.getSnapshot();
    return operationGeneration === expectedOperation && audioGeneration === expectedAudio &&
      practice.getSnapshot().mode === 'challenge' && current.phase === 'active' &&
      current.runId === state.runId && current.questionIndex === state.questionIndex;
  }

  async function playChallengeCue(state, repeat) {
    const fixture = state.round && state.round[state.questionIndex];
    if (!fixture) return;
    cancelAudio();
    const expectedAudio = audioGeneration;
    const expectedOperation = operationGeneration;
    if (!challengeCueIsCurrent(state, expectedOperation, expectedAudio)) return;
    try {
      if (audio.getContext().state !== 'running') throw new Error('Audio is not running');
      const rendered = await renderedFor(fixture);
      if (!challengeCueIsCurrent(state, expectedOperation, expectedAudio)) return;
      const target = repeat ? performance.now() : state.deadline - RUN_MS + state.questionIndex * SLOT_MS + 250;
      const result = await audio.playRenderedBufferAtEpoch(rendered, {
        startEpochMs: target,
        getNowEpochMs: () => {
          if (!challengeCueIsCurrent(state, expectedOperation, expectedAudio)) throw new Error('Stale challenge audio');
          return performance.now();
        }
      });
      if (!challengeCueIsCurrent(state, expectedOperation, expectedAudio)) {
        stopResult(result);
        return;
      }
      if (audio.getContext().state !== 'running') {
        stopResult(result);
        session.interrupt('audio');
        return;
      }
      rememberResult(result);
    } catch (_) {
      if (challengeCueIsCurrent(state, expectedOperation, expectedAudio)) session.interrupt('audio');
    }
  }

  function drawPracticeChoices(fixture, state) {
    const choices = $('practice-choices');
    if (choices.childElementCount !== fixture.choices.length) {
      choices.replaceChildren();
      fixture.choices.forEach((choice, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'choice';
        button.setAttribute('aria-label', `Pattern ${index + 1}: ${choice.steps.map((on) => on ? 'sound' : 'pause').join(', ')}`);
        const number = document.createElement('span');
        number.className = 'choice-number';
        number.textContent = String(index + 1);
        const beats = document.createElement('span');
        beats.className = 'beats';
        beats.setAttribute('aria-hidden', 'true');
        choice.steps.forEach((on) => {
          const beat = document.createElement('span');
          beat.className = on ? 'beat on' : 'beat';
          beats.append(beat);
        });
        button.append(number, beats);
        button.addEventListener('click', () => {
          practice.answer(index, fixture.answerIndex);
          renderPractice();
        });
        choices.append(button);
      });
    }
    Array.from(choices.children).forEach((button) => { button.disabled = state.phase === 'correct'; });
  }

  function renderPractice() {
    const state = practice.getSnapshot();
    const isPreparing = state.phase === 'preparing' || challengePreparing;
    const isPlaying = state.phase === 'playing' || state.phase === 'correct';
    practiceEnableButton.hidden = isPlaying;
    practiceEnableButton.disabled = isPreparing;
    practiceEnableButton.textContent = isPreparing ? 'Preparing practice…' : 'Enable sound & begin practice →';
    $('practice-to-challenge').disabled = challengePreparing;
    $('practice-activity').hidden = !isPlaying;
    $('practice-message').textContent = challengePreparing ? 'Enabling sound and preparing the challenge…' : (isPlaying ? '' : state.feedback);
    $('practice-feedback').textContent = state.feedback;
    if (isPlaying && fixtures) drawPracticeChoices(fixtures[0], state);
  }

  async function playPracticeCue() {
    const state = practice.getSnapshot();
    if (state.mode !== 'practice' || (state.phase !== 'playing' && state.phase !== 'correct')) return;
    const fixture = fixtures[0];
    cancelAudio();
    const expectedAudio = audioGeneration;
    try {
      if (audio.getContext().state !== 'running') throw new Error('Audio is not running');
      await practice.playCue(async () => {
        if (!practice.isCurrent(state.generation) || audioGeneration !== expectedAudio) return null;
        const rendered = await renderedFor(fixture);
        if (!practice.isCurrent(state.generation) || audioGeneration !== expectedAudio) return null;
        const result = await audio.playRenderedBufferAtEpoch(rendered, {
          startEpochMs: performance.now(),
          getNowEpochMs: () => {
            if (!practice.isCurrent(state.generation) || audioGeneration !== expectedAudio) throw new Error('Stale practice audio');
            return performance.now();
          }
        });
        if (!practice.isCurrent(state.generation) || audioGeneration !== expectedAudio) {
          stopResult(result);
          return result;
        }
        rememberResult(result);
        return result;
      }, stopResult);
      renderPractice();
    } catch (_) {
      if (practice.isCurrent(state.generation)) {
        practice.interrupt();
        renderPractice();
      }
    }
  }

  function renderAvailability(state, mode) {
    const soundcheckAvailable = !challengePreparing && mode !== 'practice' && state.phase !== 'active';
    $('soundcheck').hidden = !soundcheckAvailable;
    $('soundcheck-play').disabled = !soundcheckAvailable;
    $('soundcheck-stop').disabled = !soundcheckAvailable;
    $('next-player').disabled = challengePreparing || mode === 'practice' || (state.phase !== 'complete' && state.phase !== 'interrupted');
  }

  function render(state) {
    drawBoard(state);
    const mode = practice.getSnapshot().mode;
    $('live-board-entry').hidden = challengePreparing || mode === 'practice' || state.phase === 'active';
    $('intro').hidden = mode === 'practice' || state.phase !== 'ready';
    $('practice').hidden = mode !== 'practice';
    $('play').hidden = mode !== 'challenge' || state.phase !== 'active';
    $('result').hidden = mode === 'practice' || (state.phase !== 'complete' && state.phase !== 'interrupted');
    renderReview(state, mode);
    renderAvailability(state, mode);
    if (mode === 'practice') renderPractice();
    if (mode === 'challenge' && state.phase === 'active') {
      $('question').textContent = `Rhythm ${state.questionIndex + 1} / 6`;
      $('time').textContent = String(Math.ceil(state.remainingMs / 1000));
      $('score').textContent = String(state.score);
      const elapsed = (RUN_MS - state.remainingMs) / 1000;
      $('progress').setAttribute('aria-valuenow', String(Math.floor(elapsed)));
      $('progress-fill').style.width = `${100 * elapsed / 90}%`;
      const answer = state.answers[state.questionIndex];
      if (shownRunId !== state.runId || shownQuestion !== state.questionIndex || shownAnswer !== answer) {
        const newQuestion = shownRunId !== state.runId || shownQuestion !== state.questionIndex;
        shownRunId = state.runId;
        shownQuestion = state.questionIndex;
        shownAnswer = answer;
        drawChoices(state);
        if (newQuestion) playChallengeCue(state, false);
      }
    } else if (mode !== 'practice' && (state.phase === 'complete' || state.phase === 'interrupted')) {
      cancelAudio();
      shownRunId = null;
      shownQuestion = -1;
      shownAnswer = null;
      const completed = state.phase === 'complete';
      $('result-eyebrow').textContent = completed ? 'CHALLENGE COMPLETE' : 'CHALLENGE INTERRUPTED';
      $('result-title').textContent = completed ? 'Nice listening!' : 'Let’s try again.';
      $('result-description').textContent = completed ? 'Your score' : (state.interruptionReason === 'manual' ? 'You ended this attempt. It was not ranked. Start again when you are ready.' : state.interruptionReason === 'audio' ? 'Sound stopped. Enable sound and restart; this attempt was not ranked.' : 'The page was hidden or left. Restart to play; this attempt was not ranked.');
      $('final-score').hidden = !completed;
      if (completed) {
        $('final-score').replaceChildren(document.createTextNode(`${state.score} `));
        const maximum = document.createElement('span');
        maximum.textContent = '/ 600';
        $('final-score').append(maximum);
      }
    }
  }

  async function startChallenge() {
    if (challengePreparing || !session) return;
    closeReview();
    soundcheck.stop();
    const startingMode = practice.getSnapshot().mode;
    const fromPractice = startingMode === 'practice';
    challengePreparing = true;
    const currentGeneration = ++operationGeneration;
    if (fromPractice) practice.interrupt();
    startButton.disabled = true;
    practiceOpenButton.disabled = true;
    $('restart').disabled = true;
    $('start-message').textContent = 'Enabling sound and preparing rhythms…';
    cancelAudio();
    render(session.getSnapshot());
    try {
      audio.setSampleMap({});
      if (!(await audio.unlock())) throw new Error('Audio was blocked');
      if (currentGeneration !== operationGeneration || document.hidden) return;
      await prepareAllBuffers();
      if (currentGeneration !== operationGeneration || document.hidden) return;
      if (audio.getContext().state !== 'running') throw new Error('Audio was blocked');
      practice.startChallenge();
      session.start();
    } catch (_) {
      if (currentGeneration === operationGeneration) {
        if (startingMode === 'start') practice.exit();
        $('start-message').textContent = 'Sound could not be enabled. Check browser audio permissions and volume, then press start to try again.';
        render(session.getSnapshot());
        if (fromPractice) $('practice-message').textContent = 'Sound could not be enabled. Check browser audio permissions and volume, then try again.';
        else if (session.getSnapshot().phase === 'complete' || session.getSnapshot().phase === 'interrupted') {
          $('result-description').textContent = 'Sound could not be enabled. Your previous result is unchanged; press Play again to retry.';
        }
      }
    } finally {
      if (currentGeneration === operationGeneration) {
        resetChallengePreparation();
        const state = session.getSnapshot();
        renderReview(state, practice.getSnapshot().mode);
        renderAvailability(state, practice.getSnapshot().mode);
      }
    }
  }

  function resetChallengePreparation() {
    challengePreparing = false;
    $('live-board-entry').hidden = !session || practice.getSnapshot().mode === 'practice' || session.getSnapshot().phase === 'active';
    startButton.disabled = !session;
    practiceOpenButton.disabled = !session;
    $('restart').disabled = false;
    $('practice-to-challenge').disabled = false;
    practiceEnableButton.disabled = false;
    practiceEnableButton.textContent = 'Enable sound & begin practice →';
  }

  async function beginPractice() {
    if (challengePreparing) return;
    closeReview();
    const expectedGeneration = practice.beginPreparation();
    if (expectedGeneration === null) return;
    cancelAudio();
    renderPractice();
    try {
      audio.setSampleMap({});
      if (!(await audio.unlock())) throw new Error('Audio was blocked');
      if (!practice.isCurrent(expectedGeneration) || document.hidden) return;
      await prepareAllBuffers();
      if (!practice.isCurrent(expectedGeneration) || document.hidden) return;
      if (audio.getContext().state !== 'running') throw new Error('Audio was blocked');
      if (practice.completePreparation(expectedGeneration)) {
        render(session.getSnapshot());
        await playPracticeCue();
      }
    } catch (_) {
      if (practice.failPreparation(expectedGeneration)) render(session.getSnapshot());
    } finally {
      renderPractice();
    }
  }

  function enterPractice() {
    if (challengePreparing) return;
    closeReview();
    soundcheck.stop();
    operationGeneration += 1;
    cancelAudio();
    practice.enter();
    $('practice-choices').replaceChildren();
    render(session.getSnapshot());
  }

  function leavePractice() {
    closeReview();
    operationGeneration += 1;
    resetChallengePreparation();
    cancelAudio();
    practice.exit();
    render(session.getSnapshot());
  }

  function interrupt() {
    closeReview();
    soundcheck.stop();
    operationGeneration += 1;
    resetChallengePreparation();
    cancelAudio();
    if (practice.getSnapshot().mode === 'practice') {
      practice.interrupt();
      render(session.getSnapshot());
    } else if (practice.getSnapshot().mode === 'challenge') {
      if (session) session.interrupt('hidden');
      if (session && session.getSnapshot().phase === 'ready') {
        $('start-message').textContent = 'The page was hidden. Press start to try again.';
      }
      if (session) render(session.getSnapshot());
    }
  }

  startButton.addEventListener('click', startChallenge);
  practiceOpenButton.addEventListener('click', enterPractice);
  practiceEnableButton.addEventListener('click', beginPractice);
  $('practice-replay').addEventListener('click', playPracticeCue);
  $('practice-to-challenge').addEventListener('click', startChallenge);
  $('practice-back').addEventListener('click', leavePractice);
  $('restart').addEventListener('click', startChallenge);
  $('soundcheck-play').addEventListener('click', () => {
    if (!session || document.hidden || $('soundcheck').hidden || challengePreparing) return;
    closeReview();
    return soundcheck.play();
  });
  $('soundcheck-stop').addEventListener('click', () => soundcheck.stop());
  $('next-player').addEventListener('click', () => {
    if (!session || challengePreparing || practice.getSnapshot().mode === 'practice') return;
    const phase = session.getSnapshot().phase;
    if (phase !== 'complete' && phase !== 'interrupted') return;
    closeReview();
    soundcheck.stop();
    operationGeneration += 1;
    cancelAudio();
    practice.exit();
    $('soundcheck-details').open = false;
    $('choices').replaceChildren();
    $('feedback').textContent = 'Listen, then choose one pattern.';
    $('score').textContent = '0';
    $('time').textContent = '90';
    $('question').textContent = 'Rhythm 1 / 6';
    $('progress').setAttribute('aria-valuenow', '0');
    $('progress-fill').style.width = '0%';
    $('final-score').replaceChildren();
    clearReviewRows();
    $('result-eyebrow').textContent = '';
    $('result-title').textContent = '';
    $('result-description').textContent = '';
    $('start-message').textContent = 'Turn up your volume. Sound starts only after you choose an action.';
    session.resetToReady();
    startButton.focus();
  });
  $('end-attempt').addEventListener('click', () => {
    closeReview();
    cancelAudio();
    if (session) session.interrupt('manual');
  });
  $('replay-sound').addEventListener('click', () => {
    const state = session.tick();
    if (state.phase === 'active') playChallengeCue(state, true);
  });
  $('review-stop').addEventListener('click', () => review.stop());
  $('review-details').addEventListener('toggle', () => {
    if (!$('review-details').open) review.stop();
  });
  document.addEventListener('keydown', (event) => {
    if (!session || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!/^[1-4]$/.test(event.key)) return;
    if ($('review-details').open) {
      event.preventDefault();
      return;
    }
    if (practice.getSnapshot().mode === 'practice') {
      event.preventDefault();
      const state = practice.getSnapshot();
      if (state.phase === 'playing' || state.phase === 'correct') practice.answer(Number(event.key) - 1, fixtures[0].answerIndex);
      renderPractice();
      return;
    }
    const state = session.getSnapshot();
    if (state.phase === 'active') {
      event.preventDefault();
      session.answer(Number(event.key) - 1, state.runId, state.questionIndex);
    }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) interrupt(); });
  window.addEventListener('pagehide', interrupt);

  startButton.disabled = true;
  practiceOpenButton.disabled = true;
  fetch('./booth/questions.json').then((response) => {
    if (!response.ok) throw new Error('Questions unavailable');
    return response.json();
  }).then((data) => {
    fixtures = data;
    let storage;
    try { storage = window.localStorage; } catch (_) { storage = null; }
    session = createBoothSession({ fixtures, storage });
    session.subscribe(render);
    render(session.getSnapshot());
    startButton.disabled = false;
    practiceOpenButton.disabled = false;
  }).catch(() => {
    $('start-message').textContent = 'Could not load the local rhythms. Check the preview server and refresh this page.';
  });
})();