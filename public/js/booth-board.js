(function (root, factory) {
  const reader = typeof module === 'object' && module.exports
    ? require('./booth-leaderboard.js')
    : root.BoothLeaderboard;
  const api = factory(reader);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    root.BoothBoard = api;
    if (root.document) api.mount(root.document, root.window || root);
  }
})(typeof globalThis === 'object' ? globalThis : this, function (leaderboard) {
  'use strict';

  const FILENAME = 'cloud9-sound-challenge-top10.csv';

  function mount(document, view) {
    const list = document.getElementById('leaderboard-list');
    const readStatus = document.getElementById('read-status');
    const downloadStatus = document.getElementById('download-status');
    const refreshButton = document.getElementById('refresh-board');
    const downloadButton = document.getElementById('download-csv');

    function render(snapshot) {
      list.replaceChildren();
      downloadButton.disabled = snapshot.status !== 'ok' || snapshot.rows.length === 0;
      if (snapshot.status !== 'ok') {
        const item = document.createElement('li');
        item.className = 'empty';
        item.textContent = 'Scores cannot be displayed.';
        list.append(item);
        readStatus.dataset.state = 'error';
        readStatus.textContent = snapshot.status === 'unavailable'
          ? 'Scores are unavailable because browser storage could not be read. Use Refresh after access is restored.'
          : snapshot.reason === 'root'
            ? 'The saved score data has an invalid format. It has not been changed; use Refresh to try again.'
            : 'The saved score JSON is malformed. It has not been changed; use Refresh to try again.';
        return;
      }

      if (snapshot.rows.length === 0) {
        const item = document.createElement('li');
        item.className = 'empty';
        item.textContent = snapshot.warning ? 'No valid saved scores to display.' : 'No completed challenges yet.';
        list.append(item);
      } else {
        snapshot.rows.forEach((row, index) => {
          const item = document.createElement('li');
          const rank = document.createElement('span');
          const score = document.createElement('strong');
          rank.className = 'rank';
          rank.textContent = `#${index + 1}`;
          score.className = 'score';
          score.textContent = `${row.score} pts`;
          item.append(rank, score);
          list.append(item);
        });
      }

      readStatus.dataset.state = snapshot.warning ? 'warning' : 'ok';
      if (snapshot.warning) {
        readStatus.textContent = 'Showing valid scores only; some saved rows were malformed or duplicated. Saved data was not changed.';
      } else if (snapshot.rows.length === 0) {
        readStatus.textContent = 'Scores are readable. The current challenge board is empty.';
      } else {
        readStatus.textContent = 'Scores are up to date from this browser’s saved challenge board.';
      }
    }

    function refresh() {
      let storage;
      try { storage = view.localStorage; }
      catch (_) { storage = null; }
      downloadStatus.textContent = '';
      delete downloadStatus.dataset.state;
      const snapshot = leaderboard.readSnapshot(storage);
      render(snapshot);
      return snapshot;
    }

    function exportCsv() {
      const snapshot = refresh();
      if (snapshot.status !== 'ok' || snapshot.rows.length === 0) return;

      let objectUrl = null;
      let urlApi = null;
      let anchor = null;
      try {
        urlApi = view.URL;
        if (!view.Blob || !urlApi || typeof urlApi.createObjectURL !== 'function' || typeof urlApi.revokeObjectURL !== 'function') {
          throw new Error('Local downloads are unavailable');
        }
        const blob = new view.Blob([leaderboard.serializeCsv(snapshot.rows)], { type: 'text/csv;charset=utf-8' });
        objectUrl = urlApi.createObjectURL(blob);
        anchor = document.createElement('a');
        anchor.href = objectUrl;
        anchor.download = FILENAME;
        anchor.hidden = true;
        document.body.append(anchor);
        anchor.click();
        downloadStatus.dataset.state = 'ok';
        downloadStatus.textContent = 'Top 10 CSV download started.';
      } catch (_) {
        downloadStatus.dataset.state = 'error';
        downloadStatus.textContent = 'The CSV download could not be created. Your saved scores were not changed; try again.';
      } finally {
        if (anchor && typeof anchor.remove === 'function') anchor.remove();
        if (objectUrl && urlApi) {
          try { urlApi.revokeObjectURL(objectUrl); } catch (_) {}
        }
      }
    }

    function onStorage(event) {
      if (event && (event.key === leaderboard.STORAGE_KEY || event.key === null)) refresh();
    }
    function onPageShow() { refresh(); }

    refreshButton.addEventListener('click', refresh);
    downloadButton.addEventListener('click', exportCsv);
    view.addEventListener('storage', onStorage);
    view.addEventListener('pageshow', onPageShow);
    refresh();

    return {
      refresh,
      destroy() {
        refreshButton.removeEventListener('click', refresh);
        downloadButton.removeEventListener('click', exportCsv);
        view.removeEventListener('storage', onStorage);
        view.removeEventListener('pageshow', onPageShow);
      }
    };
  }

  return { mount, FILENAME };
});