const fs = require('node:fs');
const path = require('node:path');
const { launchBrowser } = require('./lib/playwright');
const { BASE_URL, fixture, TMP } = require('./lib/config');

(async () => {
  const browser = await launchBrowser();
  const page = await browser.newPage();
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  const tmpRoot = TMP;
  const inputDir = path.join(tmpRoot, 'watch-test-in');
  const outputDir = path.join(tmpRoot, 'watch-test-out');
  fs.rmSync(inputDir, { recursive: true, force: true });
  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(inputDir, { recursive: true });
  const samples = [
    ['test-tone.mp3', 'watch-sample-01.mp3'],
    ['test-tone.wav', 'watch-sample-02.wav'],
    ['test-tone.wv', 'watch-sample-03.wv'],
    ['test.ncm', 'watch-sample-04.ncm'],
    ['test.qmc0', 'watch-sample-05.qmc0'],
    ['test.uc', 'watch-sample-06.uc'],
  ];
  for (const [sourceName, targetName] of samples) {
    fs.copyFileSync(fixture(sourceName), path.join(inputDir, targetName));
  }

  await page.goto(BASE_URL + '/');
  await page.waitForFunction(() => document.querySelectorAll('#appSelect option').length > 1);
  const appCount = await page.evaluate(() => document.querySelectorAll('#appSelect option').length - 1);

  await page.fill('#watchPath', inputDir);
  await page.fill('#outputPath', outputDir);
  await page.check('#autoConvert');
  await page.click('#scanBtn');
  await page.waitForFunction(
    () => document.querySelectorAll('.badge.done').length === 6,
    { timeout: 120000 }
  );

  const scanState = await page.evaluate(() => ({
    scanDisabled: document.getElementById('scanBtn').disabled,
    stopDisabled: document.getElementById('stopScanBtn').disabled,
  }));
  const doneNames = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.file')).filter((row) => row.querySelector('.badge.done')).map((row) => row.querySelector('.name').textContent)
  );
  await page.click('#selectAllBtn');
  const allChecked = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.file input[type=checkbox]')).every((c) => c.checked)
  );
  await page.click('#deselectAllBtn');
  const noneChecked = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.file input[type=checkbox]')).every((c) => !c.checked)
  );
  await page.click('#stopScanBtn');
  const stopState = await page.evaluate(() => ({
    scanDisabled: document.getElementById('scanBtn').disabled,
    stopDisabled: document.getElementById('stopScanBtn').disabled,
  }));

  console.log('PAGE_ERRORS=' + JSON.stringify(errors));
  console.log('APPS=' + appCount + ' DONE=' + doneNames.length + ' SCAN_ON=' + JSON.stringify(scanState) + ' ALL_CHECKED=' + allChecked + ' NONE_CHECKED=' + noneChecked + ' STOPPED=' + JSON.stringify(stopState));
  console.log('DONE_NAMES=' + JSON.stringify(doneNames));
  const hasEncrypted = doneNames.some((n) => /\.(ncm|uc|qmc0)$/i.test(n));
  const pass = errors.length === 0 && appCount >= 1 && doneNames.length === 6 && hasEncrypted && allChecked === true && noneChecked === true && stopState.scanDisabled === false && stopState.stopDisabled === true;
  console.log('PASS=' + pass);
  await browser.close();
  if (!pass) process.exitCode = 1;
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
