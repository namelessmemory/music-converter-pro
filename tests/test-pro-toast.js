const { launchBrowser } = require('./lib/playwright');
const { BASE_URL, fixture, TMP } = require('./lib/config');

(async () => {
  const browser = await launchBrowser();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto(BASE_URL + '/');
  await page.setInputFiles('#fileInput', [
    fixture('test-tone.mp3'),
    fixture('test-tone.wav'),
    fixture('test-tone.wv'),
    fixture('test.ncm'),
    fixture('test.qmc0'),
    fixture('test.uc'),
  ]);
  await page.click('#convertBtn');
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('全部转换完成'), { timeout: 30000 });
  const toastText = await page.evaluate(() => document.getElementById('toast').textContent);
  const toastVisible = await page.evaluate(() => !document.getElementById('toast').hidden);
  console.log('PAGE_ERRORS=' + JSON.stringify(errors));
  console.log('TOAST=' + toastText + ' VISIBLE=' + toastVisible);
  await browser.close();
  if (errors.length > 0 || !toastText.includes('全部转换完成') || !toastVisible) process.exitCode = 1;
})().catch((err) => { console.error(err); process.exit(1); });
