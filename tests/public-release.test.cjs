const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { buildPublic, PUBLISHED, listFiles } = require('../tools/build-public.cjs');
const { createServer } = require('../tools/preview-public.cjs');
const root = path.join(__dirname, '..');

test('public build resolves game, board, assets and questions under a project subpath', async () => {
  buildPublic();
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/cloud9-sound-challenge/`;
  try {
    for (const page of ['', 'booth.html', 'leaderboard.html']) {
      const response = await fetch(new URL(page, base));
      assert.equal(response.status, 200);
      const html = await response.text();
      const links = [...html.matchAll(/\b(?:src|href)="([^"#]+)"/g)].map(match => match[1]);
      assert.ok(links.length > 0);
      for (const link of links) {
        const target = new URL(link, new URL(page, base));
        assert.ok(target.href.startsWith(base), link);
        const asset = await fetch(target);
        assert.equal(asset.status, 200, link);
        if (link.endsWith('.js')) assert.match(asset.headers.get('content-type'), /javascript/);
      }
    }
    const script = await (await fetch(new URL('js/booth.js', base))).text();
    const requests = [...script.matchAll(/\bfetch\('([^']+)'\)/g)].map(match => match[1]);
    assert.deepEqual(requests, ['./booth/questions.json']);
    const questions = await fetch(new URL(requests[0], base));
    assert.equal(questions.status, 200);
    assert.equal((await questions.json()).length, 6);
    for (const forbidden of ['.env', 'server.js', 'data/scores.json', 'admin.html', '../css/booth.css']) {
      assert.equal((await fetch(new URL(forbidden, base))).status, 404, forbidden);
    }
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('published files are explicit, reproducible, and contain no private workspace material', () => {
  const first = buildPublic();
  const second = buildPublic();
  assert.deepEqual(first, second);
  assert.deepEqual(listFiles(path.join(root, 'docs')).sort(), [...PUBLISHED].sort());
  assert.match(fs.readFileSync(path.join(root, 'LICENSE'), 'utf8'), /^MIT License/);
  for (const record of first.files) {
    const content = fs.readFileSync(path.join(root, 'docs', record.path));
    assert.equal(content.includes(Buffer.from('\r\n')), false, 'publication hashes must survive Git newline normalization');
    assert.equal(createHash('sha256').update(content).digest('hex'), record.sha256);
    assert.doesNotMatch(content.toString('utf8'), /[A-Z0-9._%+-]+@(gmail|outlook|hotmail)\.com|[A-Z]:\\Users\\/i);
  }
  const board = fs.readFileSync(path.join(root, 'docs/leaderboard.html'), 'utf8');
  assert.doesNotMatch(board, /booth-review\.js|audio-engine\.js/);
});
