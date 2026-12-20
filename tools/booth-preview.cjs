const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const publicDirectory = path.join(__dirname, '..', 'public');
const assets = new Map([
  ['/', ['booth.html', 'text/html; charset=utf-8']],
  ['/booth.html', ['booth.html', 'text/html; charset=utf-8']],
  ['/leaderboard.html', ['leaderboard.html', 'text/html; charset=utf-8']],
  ['/css/booth.css', ['css/booth.css', 'text/css; charset=utf-8']],
  ['/css/leaderboard.css', ['css/leaderboard.css', 'text/css; charset=utf-8']],
  ['/js/booth.js', ['js/booth.js', 'text/javascript; charset=utf-8']],
  ['/js/booth-round.js', ['js/booth-round.js', 'text/javascript; charset=utf-8']],
  ['/js/booth-leaderboard.js', ['js/booth-leaderboard.js', 'text/javascript; charset=utf-8']],
  ['/js/booth-board.js', ['js/booth-board.js', 'text/javascript; charset=utf-8']],
  ['/js/booth-session.js', ['js/booth-session.js', 'text/javascript; charset=utf-8']],
  ['/js/booth-practice.js', ['js/booth-practice.js', 'text/javascript; charset=utf-8']],
  ['/js/booth-soundcheck.js', ['js/booth-soundcheck.js', 'text/javascript; charset=utf-8']],
  ['/js/booth-review.js', ['js/booth-review.js', 'text/javascript; charset=utf-8']],
  ['/js/audio-engine.js', ['js/audio-engine.js', 'text/javascript; charset=utf-8']],
  ['/booth/questions.json', ['booth/questions.json', 'application/json; charset=utf-8']]
]);

function createServer() {
  return http.createServer((request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' });
      response.end();
      return;
    }
    const pathname = (request.url || '').split('?')[0];
    const asset = assets.get(pathname);
    if (!asset) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Not found');
      return;
    }
    fs.readFile(path.join(publicDirectory, asset[0]), (error, content) => {
      if (error) {
        response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        response.end('Unable to read local asset');
        return;
      }
      response.writeHead(200, { 'Content-Type': asset[1], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      response.end(request.method === 'HEAD' ? undefined : content);
    });
  });
}

if (require.main === module) {
  const port = process.env.BOOTH_PORT ? Number(process.env.BOOTH_PORT) : 31920;
  if (!Number.isInteger(port) || port < 1 || port > 65535 || port === 3000) {
    console.error('BOOTH_PORT must be a port from 1 to 65535 other than 3000.');
    process.exitCode = 1;
  } else {
    const server = createServer();
    server.on('error', (error) => { console.error(`Booth preview failed: ${error.message}`); process.exitCode = 1; });
    server.listen(port, '127.0.0.1', () => console.log(`Booth preview: http://127.0.0.1:${port}/booth.html`));
  }
}

module.exports = { createServer };