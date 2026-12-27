const { launchBrowser } = require('./lib/playwright');
const { BASE_URL, fixture, TMP } = require('./lib/config');

(async () => {
  const browser = await launchBrowser();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto(BASE_URL + '/');
  await page.waitForFunction(() => document.querySelectorAll('#sourceDriveRoot option').length >= 3);

  const rootOptions = await page.evaluate(() => ({
    source: Array.from(document.querySelectorAll('#sourceDriveRoot option')).map((option) => ({ value: option.value, text: option.textContent })),
    output: Array.from(document.querySelectorAll('#outputDriveRoot option')).map((option) => ({ value: option.value, text: option.textContent })),
  }));

  const driveRoot = rootOptions.output.find((option) => option.value)?.value;
  if (!driveRoot) throw new Error('没有可用的可移动盘根目录');
  const drivePrefix = driveRoot.slice(0, 2);

  await page.selectOption('#outputDriveRoot', driveRoot);
  const outputRoot = await page.inputValue('#outputPath');
  await page.fill('#watchPath', drivePrefix);
  await page.locator('#watchPath').blur();
  const normalizedSourceRoot = await page.inputValue('#watchPath');
  await page.fill('#watchPath', '');

  await page.evaluate(async () => {
    const files = [
      new File(['one'], 'drag-one.kgma', { type: 'application/octet-stream' }),
      new File(['two'], 'drag-two.flac', { type: 'audio/flac' }),
      new File(['three'], 'drag-three.wav', { type: 'audio/wav' }),
    ];
    const transfer = new DataTransfer();
    files.forEach((file) => transfer.items.add(file));
    Array.from(transfer.items).forEach((item, index) => {
      Object.defineProperty(item, 'webkitGetAsEntry', {
        value: () => ({
          isFile: true,
          file: (resolve) => setTimeout(() => resolve(files[index]), 15),
        }),
      });
    });
    document.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
  });
  await page.waitForFunction(() => document.querySelectorAll('.file').length === 3);

  await page.evaluate(() => {
    const files = [
      new File(['four'], 'paste-four.m4a', { type: 'audio/mp4' }),
      new File(['five'], 'paste-five.ape', { type: 'audio/ape' }),
    ];
    const transfer = new DataTransfer();
    files.forEach((file) => transfer.items.add(file));
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: transfer });
    document.dispatchEvent(event);
  });
  await page.waitForFunction(() => document.querySelectorAll('.file').length === 5);

  const result = await page.evaluate(() => ({
    rows: document.querySelectorAll('.file').length,
    names: Array.from(document.querySelectorAll('.file .name')).map((node) => node.textContent),
    status: document.getElementById('status').textContent,
  }));

  console.log('PAGE_ERRORS=' + JSON.stringify(errors));
  console.log('ROOT_OPTIONS=' + JSON.stringify(rootOptions));
  console.log('OUTPUT_ROOT=' + outputRoot + ' NORMALIZED_SOURCE=' + normalizedSourceRoot);
  console.log('RESULT=' + JSON.stringify(result));
  await browser.close();

  const hasDriveRoot = rootOptions.source.some((option) => option.value === driveRoot) &&
    rootOptions.output.some((option) => option.value === driveRoot);
  if (errors.length || !hasDriveRoot || outputRoot !== driveRoot || normalizedSourceRoot !== driveRoot || result.rows !== 5) {
    process.exitCode = 1;
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
