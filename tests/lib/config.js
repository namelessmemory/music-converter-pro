const path = require('node:path');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const APP_ROOT = path.join(PROJECT_ROOT, 'app', 'MusicConverter_Pro');
const APP_NODE = path.join(APP_ROOT, 'node', 'node.exe');
const FIXTURES = path.join(__dirname, '..', 'fixtures');
const TMP = path.join(__dirname, '..', 'tmp');
const BASE_URL = (process.env.MC_BASE_URL || 'http://127.0.0.1:17890').replace(/\/+$/, '');

function fixture(name) {
  return path.join(FIXTURES, name);
}

module.exports = { PROJECT_ROOT, APP_ROOT, APP_NODE, FIXTURES, TMP, BASE_URL, fixture };
