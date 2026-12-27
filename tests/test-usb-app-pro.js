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

  await page.goto(BASE_URL + '/');
  await page.setInputFiles('#fileInput', [
    fixture('test-tone.mp3'),
    fixture('test-tone.wav'),
    fixture('test-tone.wv'),
  ]);
  await page.click('#convertBtn');
  await page.waitForFunction(
    () => document.querySelectorAll('.badge.done').length === 3,
    { timeout: 120000 }
  );

  const saveAsCount = await page.evaluate(() => document.querySelectorAll('.save-as').length);
  const saveAllInfo = await page.evaluate(() => ({
    picker: typeof window.showDirectoryPicker,
    disabled: document.getElementById('saveAllBtn').disabled,
  }));
  const checkboxCount = await page.evaluate(() => document.querySelectorAll('.file input[type=checkbox]').length);

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }),
    page.click('.file a.download'),
  ]);
  const savePath = path.join(TMP, download.suggestedFilename());
  await download.saveAs(savePath);
  const size = require('node:fs').statSync(savePath).size;

  console.log('PAGE_ERRORS=' + JSON.stringify(errors));
  console.log('DONE=3 SAVE_AS=' + saveAsCount + ' SAVE_ALL_DISABLED=' + saveAllInfo.disabled + ' CHECKBOXES=' + checkboxCount);
  console.log('DOWNLOAD=' + download.suggestedFilename() + ' bytes=' + size);
  await browser.close();
  if (errors.length > 0 || size === 0 || saveAsCount !== 3 || saveAllInfo.disabled !== false || checkboxCount !== 3) {
    process.exitCode = 1;
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
