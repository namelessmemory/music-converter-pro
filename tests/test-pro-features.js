const fs = require('node:fs');
const path = require('node:path');
const { launchBrowser } = require('./lib/playwright');
const { BASE_URL, fixture, TMP } = require('./lib/config');

(async () => {
  const outputDir = path.join(TMP, 'feature-out');
  if (fs.existsSync(outputDir)) fs.rmSync(outputDir, { recursive: true, force: true });

  const browser = await launchBrowser();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto(BASE_URL + '/');
  const lanText = await page.evaluate(() => document.getElementById('lanInfo').textContent);
  await page.click('#themeBtn');
  const darkOn = await page.evaluate(() => document.body.classList.contains('dark'));
  await page.click('#themeBtn');
  const darkOff = await page.evaluate(() => !document.body.classList.contains('dark'));

  await page.fill('#outputPath', outputDir);
  await page.setInputFiles('#fileInput', [
    fixture('test-tone.mp3'),
    fixture('test-tone.wav'),
    fixture('test-tone.wv'),
    fixture('test.ncm'),
    fixture('test.qmc0'),
    fixture('test.uc'),
    fixture('bad.kgg'),
  ]);
  await page.click('#convertBtn');
  await page.waitForFunction(
    () => !document.getElementById('dupModal').hidden || (document.querySelectorAll('.badge.done').length === 6 && document.querySelectorAll('.badge.error').length >= 1),
    { timeout: 120000 }
  );
  const modalOpen = await page.evaluate(() => !document.getElementById('dupModal').hidden);
  const waitState = await page.evaluate(() => ({ modalOpen: !document.getElementById('dupModal').hidden, rows: Array.from(document.querySelectorAll('.file')).map((r) => ({ name: r.querySelector('.name')?.textContent, badge: r.querySelector('.badge')?.textContent })), status: document.getElementById('status').textContent }));
  console.log('WAIT_STATE=' + JSON.stringify(waitState));
  if (modalOpen) await page.click('#dupAllOverwriteBtn');
  await page.waitForFunction(
    () => document.querySelectorAll('.badge.done').length === 6 && document.querySelectorAll('.badge.error').length >= 1,
    { timeout: 120000 }
  );
  const retryCount = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.file'))
      .filter((row) => row.querySelector('.badge.error'))
      .reduce((sum, row) => sum + row.querySelectorAll('button.save-as').length, 0)
  );
  const savedCount = fs.existsSync(outputDir) ? fs.readdirSync(outputDir).filter((n) => n.endsWith('.mp3')).length : 0;
  await page.locator('.file').filter({ hasText: 'bad.kgg' }).locator('button.save-as').nth(1).click();
  const skippedCount = await page.evaluate(() => document.querySelectorAll('.badge.skipped').length);

  console.log('PAGE_ERRORS=' + JSON.stringify(errors));
  console.log('LAN=' + lanText + ' DARK_ON=' + darkOn + ' DARK_OFF=' + darkOff + ' RETRY_SKIP_BUTTONS=' + retryCount + ' SAVED=' + savedCount + ' SKIPPED=' + skippedCount);
  await browser.close();
  if (errors.length > 0 || !lanText.includes('http://') || !darkOn || !darkOff || retryCount !== 2 || savedCount !== 2 || skippedCount !== 1) {
    process.exitCode = 1;
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
