const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const root = path.join(__dirname, '..');
const FILES = [
  'booth.html', 'leaderboard.html', 'css/booth.css', 'css/leaderboard.css',
  'js/audio-engine.js', 'js/booth-round.js', 'js/booth-leaderboard.js',
  'js/booth-board.js', 'js/booth-session.js', 'js/booth-practice.js',
  'js/booth-soundcheck.js', 'js/booth-review.js', 'js/booth.js', 'booth/questions.json',
];
const PUBLISHED = [...FILES, 'index.html', 'build-manifest.json', '.nojekyll'];

function listFiles(directory, prefix = '') {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const relative = prefix + entry.name;
    return entry.isDirectory() ? listFiles(path.join(directory, entry.name), relative + '/') : [relative];
  });
}

function buildPublic() {
  const output = path.join(root, 'docs');
  const unexpected = listFiles(output).filter(file => !PUBLISHED.includes(file));
  if (unexpected.length) throw new Error(`Unexpected files in publication directory: ${unexpected.join(', ')}`);
  const records = [];
  for (const file of FILES) {
    let content = Buffer.from(fs.readFileSync(path.join(root, 'public', file), 'utf8').replace(/\r\n/g, '\n'));
    if (file.endsWith('.html')) {
      content = Buffer.from(content.toString('utf8').replace(/\b(src|href)="\/(?!\/)/g, '$1="./'));
    }
    if (file === 'js/booth.js') {
      const source = content.toString('utf8');
      const needle = "fetch('/booth/questions.json')";
      if (source.split(needle).length !== 2) throw new Error('Expected one local question request.');
      content = Buffer.from(source.replace(needle, "fetch('./booth/questions.json')"));
    }
    const target = path.join(output, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    records.push({ path: file, sha256: createHash('sha256').update(content).digest('hex') });
  }
  const index = fs.readFileSync(path.join(output, 'booth.html'));
  fs.writeFileSync(path.join(output, 'index.html'), index);
  records.push({ path: 'index.html', sha256: createHash('sha256').update(index).digest('hex') });
  fs.writeFileSync(path.join(output, '.nojekyll'), '');
  const manifest = { version: '0.1.0', files: records };
  fs.writeFileSync(path.join(output, 'build-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

if (require.main === module) console.log(JSON.stringify({ built: true, files: buildPublic().files.length }));
module.exports = { buildPublic, FILES, PUBLISHED, listFiles };
