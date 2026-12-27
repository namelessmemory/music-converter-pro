const { launchBrowser } = require('./lib/playwright');
const { BASE_URL, fixture, TMP } = require('./lib/config');

(async () => {
  const browser = await launchBrowser();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto(BASE_URL + '/');
  await page.setInputFiles('#fileInput', [
    fixture('test-tone.wav'),
    fixture('test-tone.wv'),
  ]);
  await page.click('#convertBtn');
  await page.waitForFunction(() => !document.getElementById('pauseBtn').disabled, { timeout: 30000 });
  await page.click('#pauseBtn');
  await page.waitForFunction(() => !document.getElementById('resumeBtn').disabled, { timeout: 30000 });
  const pausedText = await page.evaluate(() => document.getElementById('status').textContent);
  await page.click('#resumeBtn');
  await page.waitForFunction(
    () => document.querySelectorAll('.badge.done').length === 2,
    { timeout: 120000 }
  );

  console.log('PAGE_ERRORS=' + JSON.stringify(errors));
  console.log('PAUSED_TEXT=' + pausedText);
  await browser.close();
  if (errors.length > 0 || !pausedText.includes('暂停')) process.exitCode = 1;
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
