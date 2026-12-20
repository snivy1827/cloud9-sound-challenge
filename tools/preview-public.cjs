const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { PUBLISHED } = require('./build-public.cjs');
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8' };

function createServer(prefix = '/cloud9-sound-challenge/') {
  if (!/^\/[a-zA-Z0-9/_-]*$/.test(prefix) || !prefix.endsWith('/')) throw new Error('Invalid local mount path');
  return http.createServer((request, response) => {
    const pathname = (request.url || '').split('?')[0];
    if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405); response.end(); return; }
    const file = pathname === prefix ? 'index.html' : pathname.startsWith(prefix) ? pathname.slice(prefix.length) : '';
    if (!PUBLISHED.includes(file) || file === '.nojekyll') { response.writeHead(404); response.end('Not found'); return; }
    fs.readFile(path.join(__dirname, '..', 'docs', file), (error, content) => {
      if (error) { response.writeHead(500); response.end('Build unavailable'); return; }
      response.writeHead(200, { 'Content-Type': mime[path.extname(file)], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      response.end(request.method === 'HEAD' ? undefined : content);
    });
  });
}

if (require.main === module) {
  const server = createServer();
  server.listen(31921, '127.0.0.1', () => console.log('Public-build preview: http://127.0.0.1:31921/cloud9-sound-challenge/'));
}
module.exports = { createServer };
