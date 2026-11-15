const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/Users/joergmolt/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const languages = require('../lib/global-languages').languages;
const base = process.env.PREVIEW_URL || 'http://localhost:4337';
(async () => {
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  try {
    const page = await browser.newPage();
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({width, height:900});
      for (const {code} of languages) {
        await page.goto(`${base}/?lang=${code}&stage=4&skipIntro=1`);
        const link = page.locator('[data-sp-contact]');
        assert.ok(await link.isVisible(), `${code}: contact hidden at ${width}`);
        assert.ok((await link.innerText()).trim());
        assert.ok(await page.locator('.sp-header').evaluate(e => e.scrollWidth <= e.clientWidth + 1), `${code}: header overflow at ${width}`);
        await link.click();
        await page.waitForSelector('.sp-contact-open #contactForm');
        assert.equal(await page.evaluate(() => history.state.stage), 4);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('.sp-contact-open'));
        assert.ok(await link.evaluate(e => e === document.activeElement));
      }
      await page.screenshot({path:`/tmp/swe-contact-header-${width}.png`});
    }
    for (const {code} of languages) {
      await page.goto(`${base}/vision?lang=${code}`);
      const link = page.locator('[data-sp-contact]');
      assert.ok(await link.isVisible());
      assert.ok((await link.innerText()).trim());
      const target = new URL(await link.getAttribute('href'), base);
      assert.equal(target.hash, '#contact');
      assert.equal(target.searchParams.get('lang'), code);
    }
    console.log('Header contact: 16 languages, four widths, dialog close/focus/stage and Vision links passed.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });
