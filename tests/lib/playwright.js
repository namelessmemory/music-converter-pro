const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

function launchBrowser() {
  const options = { headless: true };
  if (process.env.EDGE_PATH) {
    options.executablePath = process.env.EDGE_PATH;
  } else {
    options.channel = process.env.BROWSER_CHANNEL || 'msedge';
  }
  return chromium.launch(options);
}

module.exports = { chromium, launchBrowser };
