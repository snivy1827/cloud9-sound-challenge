(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BoothLeaderboard = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  const STORAGE_KEY = 'cloud9.booth.v2.leaderboard';
  const MAX_SCORE = 600;
  const SCORE_STEP = 100;
  const MAX_ENTRIES = 10;

  function inspectRows(rows) {
    const seen = new Set();
    const candidates = [];
    let warning = false;

    rows.forEach((row, index) => {
      if (!row || typeof row !== 'object' || Array.isArray(row) ||
          typeof row.runId !== 'string' || row.runId.length === 0 ||
          !Number.isInteger(row.score) || row.score < 0 || row.score > MAX_SCORE || row.score % SCORE_STEP !== 0) {
        warning = true;
        return;
      }
      // The first valid row for a run ID wins; valid ties retain their input order.
      if (seen.has(row.runId)) {
        warning = true;
        return;
      }
      seen.add(row.runId);
      candidates.push({ row: { runId: row.runId, score: row.score }, index });
    });

    candidates.sort((left, right) => right.row.score - left.row.score || left.index - right.index);
    return { rows: candidates.slice(0, MAX_ENTRIES).map((entry) => entry.row), warning };
  }

  function normalizeRows(rows) {
    return Array.isArray(rows) ? inspectRows(rows).rows : [];
  }

  function parseSnapshot(raw) {
    if (raw === null) return { status: 'ok', reason: null, rows: [], warning: false };
    if (typeof raw !== 'string') return { status: 'invalid', reason: 'json', rows: [], warning: false };

    let parsed;
    try { parsed = JSON.parse(raw); }
    catch (_) { return { status: 'invalid', reason: 'json', rows: [], warning: false }; }
    if (!Array.isArray(parsed)) return { status: 'invalid', reason: 'root', rows: [], warning: false };

    const result = inspectRows(parsed);
    return { status: 'ok', reason: null, rows: result.rows, warning: result.warning };
  }

  function readSnapshot(storage) {
    if (!storage || typeof storage.getItem !== 'function') {
      return { status: 'unavailable', reason: 'storage', rows: [], warning: false };
    }
    try { return parseSnapshot(storage.getItem(STORAGE_KEY)); }
    catch (_) { return { status: 'unavailable', reason: 'storage', rows: [], warning: false }; }
  }

  function serializeCsv(rows) {
    const normalized = normalizeRows(rows);
    return ['Rank,Score', ...normalized.map((row, index) => `${index + 1},${row.score}`)].join('\r\n');
  }

  return { STORAGE_KEY, MAX_ENTRIES, normalizeRows, parseSnapshot, readSnapshot, serializeCsv };
});