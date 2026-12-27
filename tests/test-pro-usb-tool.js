const { launchBrowser } = require('./lib/playwright');
const { BASE_URL, fixture, TMP } = require('./lib/config');

(async () => {
  const browser = await launchBrowser();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto(BASE_URL + '/');
  await page.waitForFunction(() => document.querySelectorAll('#driveSelect option').length > 1);
  const defaultFs = await page.evaluate(() => document.getElementById('fsSelect').value);
  const defaultAdvice = await page.evaluate(() => document.getElementById('carAdvice').textContent);
  await page.selectOption('#carSelect', '特斯拉');
  const teslaFs = await page.evaluate(() => document.getElementById('fsSelect').value);
  const teslaAdvice = await page.evaluate(() => document.getElementById('carAdvice').textContent);
  await page.selectOption('#carSelect', '大众');
  const seriesCount = await page.evaluate(() => document.querySelectorAll('#seriesSelect option').length - 1);
  await page.selectOption('#seriesSelect', 'ID系列');
  const idFs = await page.evaluate(() => document.getElementById('fsSelect').value);
  const idAdvice = await page.evaluate(() => document.getElementById('carAdvice').textContent);
  const disabledBefore = await page.evaluate(() => document.getElementById('formatDriveBtn').disabled);
  await page.check('#formatConfirm');
  const disabledAfter = await page.evaluate(() => document.getElementById('formatDriveBtn').disabled);
  const driveText = await page.evaluate(() => document.getElementById('driveSelect').options[1].textContent);

  console.log('PAGE_ERRORS=' + JSON.stringify(errors));
  console.log('DEFAULT_FS=' + defaultFs + ' TESLA_FS=' + teslaFs + ' SERIES=' + seriesCount + ' ID_FS=' + idFs + ' ID_ADVICE=' + idAdvice + ' BTN_BEFORE=' + disabledBefore + ' BTN_AFTER=' + disabledAfter + ' DRIVE=' + driveText);
  await browser.close();
  if (errors.length > 0 || defaultFs !== 'FAT32' || teslaFs !== 'exFAT' || seriesCount < 3 || idFs !== 'exFAT' || !idAdvice.includes('ID系列') || disabledBefore !== true || disabledAfter !== false) {
    process.exitCode = 1;
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
