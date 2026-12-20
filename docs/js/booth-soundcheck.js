(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BoothSoundcheck = factory();
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  function createSoundcheck(options) {
    const audio = options.audio;
    const now = options.now;
    const onStatus = options.onStatus || (() => {});
    const notes = [0, 350, 700, 1050].map((time) => ({ pitch: 'F5', time, duration: 120 }));
    let generation = 0;
    let source = null;
    let context = null;
    let ended = null;
    let stateChanged = null;
    let status = 'ready';

    function update(value) {
      status = value;
      onStatus(value);
    }

    function dispose(stop) {
      if (context && stateChanged) context.removeEventListener('statechange', stateChanged);
      context = null;
      stateChanged = null;
      if (source) {
        if (ended) source.removeEventListener('ended', ended);
        if (stop) { try { source.stop(); } catch (_) {} }
        try { source.disconnect(); } catch (_) {}
      }
      source = null;
      ended = null;
    }

    function stop() {
      generation += 1;
      dispose(true);
      update('stopped');
    }

    async function play() {
      generation += 1;
      const expected = generation;
      dispose(true);
      update('preparing');
      try {
        audio.setSampleMap({});
        const unlocked = await audio.unlock();
        if (expected !== generation) return;
        if (!unlocked) throw new Error('Audio blocked');
        context = audio.getContext();
        if (context.state !== 'running') throw new Error('Audio stopped');
        stateChanged = () => {
          if (expected !== generation || context.state === 'running') return;
          generation += 1;
          dispose(true);
          update('failed');
        };
        context.addEventListener('statechange', stateChanged);
        const rendered = await audio.renderSequenceToBuffer(notes);
        if (expected !== generation) return;
        const result = await audio.playRenderedBufferAtEpoch(rendered, {
          startEpochMs: now(),
          getNowEpochMs: () => {
            if (expected !== generation) throw new Error('Stale sound check');
            return now();
          }
        });
        if (expected !== generation) {
          if (result && result.source) {
            try { result.source.stop(); } catch (_) {}
            try { result.source.disconnect(); } catch (_) {}
          }
          return;
        }
        if (!result || !result.source || context.state !== 'running') {
          if (result && result.source) {
            try { result.source.stop(); } catch (_) {}
            try { result.source.disconnect(); } catch (_) {}
          }
          throw new Error('Playback unavailable');
        }
        source = result.source;
        ended = () => {
          if (expected !== generation) return;
          generation += 1;
          dispose(false);
          update('finished');
        };
        source.addEventListener('ended', ended);
        update('playing');
      } catch (_) {
        if (expected !== generation) return;
        generation += 1;
        dispose(true);
        update('failed');
      }
    }

    return { play, stop, getStatus: () => status };
  }

  return { createSoundcheck };
});