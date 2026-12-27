const { launchBrowser } = require('./lib/playwright');
const { BASE_URL, fixture, TMP } = require('./lib/config');

(async () => {
  const browser = await launchBrowser();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto(BASE_URL + '/');
  const browseExists = await page.evaluate(() => {
    const btn = document.getElementById('browseFolderBtn');
    return !!btn && btn.textContent === '选择文件夹';
  });
  const result = await page.evaluate(async () => {
    const dt = new DataTransfer();
    dt.items.add(new File(['not music'], 'notes.txt', { type: 'text/plain' }));
    dt.items.add(new File(['audio'], 'song.wav', { type: 'audio/wav' }));
    const evt = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt });
    document.dispatchEvent(evt);
    await new Promise((r) => setTimeout(r, 100));
    return {
      rows: document.querySelectorAll('.file').length,
      names: Array.from(document.querySelectorAll('.file .name')).map((n) => n.textContent),
    };
  });

  console.log('PAGE_ERRORS=' + JSON.stringify(errors));
  console.log('BROWSE_BUTTON=' + browseExists);
  console.log('ROWS=' + result.rows + ' NAMES=' + JSON.stringify(result.names));
  await browser.close();
  if (errors.length > 0 || !browseExists || result.rows !== 1 || result.names[0] !== 'song.wav') process.exitCode = 1;
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
