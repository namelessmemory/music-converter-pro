const fs = require('node:fs');
const path = require('node:path');
const { launchBrowser } = require('./lib/playwright');
const { BASE_URL, fixture, TMP } = require('./lib/config');

(async () => {
  const out = path.join(TMP, 'dup-out');
  if (fs.existsSync(out)) fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.copyFileSync(fixture('test-tone.mp3'), path.join(out, 'test-tone.mp3'));

  const apiAsk = await fetch(BASE_URL + '/api/convert-path', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: fixture('test-tone.wav'), output: out, onDuplicate: 'ask' }),
  });
  const apiAskJson = await apiAsk.json();
  const apiOver = await fetch(BASE_URL + '/api/convert-path', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: fixture('test-tone.wav'), output: out, onDuplicate: 'overwrite' }),
  });
  const overOk = apiOver.status === 200;

  const browser = await launchBrowser();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto(BASE_URL + '/');
  await page.fill('#outputPath', out);
  await page.setInputFiles('#fileInput', [fixture('test-tone.wv')]);
  await page.click('#convertBtn');
  await page.waitForFunction(() => !document.getElementById('dupModal').hidden, { timeout: 30000 });
  const modalText = await page.evaluate(() => document.querySelector('.dup-name').textContent);
  await page.click('#dupAllSkipBtn');
  await page.waitForFunction(() => document.querySelectorAll('.badge.skipped').length === 1, { timeout: 10000 });

  await page.setInputFiles('#fileInput', [fixture('test-tone.wav')]);
  await page.click('#convertBtn');
  await page.waitForFunction(() => !document.getElementById('dupModal').hidden, { timeout: 30000 });
  await page.click('#dupAllOverwriteBtn');
  await page.waitForFunction(() => document.querySelectorAll('.badge.done').length === 1, { timeout: 30000 });

  console.log('PAGE_ERRORS=' + JSON.stringify(errors));
  console.log('API_ASK=' + apiAsk.status + ' ' + apiAskJson.code + ' ' + apiAskJson.outputName + ' OVERWRITE_OK=' + overOk + ' MODAL=' + modalText);
  await browser.close();
  if (errors.length > 0 || apiAsk.status !== 409 || apiAskJson.code !== 'DUPLICATE' || !overOk || !modalText.includes('test-tone.mp3')) process.exitCode = 1;
})().catch((err) => { console.error(err); process.exit(1); });
