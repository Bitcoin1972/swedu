const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const content = require('../content/contact-services.json');
(async () => {
 const browser = await chromium.launch({executablePath: process.env.CHROME_PATH, headless:true});
 const page = await browser.newPage();
 try {
  for (const width of [1440,390]) {
   await page.setViewportSize({width,height:1000});
   await page.goto((process.env.SWE_TEST_URL || 'http://localhost:4340')+'/?lang=de&skipIntro=1');
   await page.locator('[data-sp-contact]').click();
   await page.waitForSelector('.sp-contact-open');
   await page.locator('input[name=name]').fill('Preview Test');
   await page.locator('textarea[name=message]').fill('Preserve this draft.');
   for (let i=0;i<6;i++) {
    await page.locator(`[data-contact-service="${i}"]`).click();
    assert.equal(await page.locator('.sp-contact-detail h2').textContent(),content.locales.de.items[i][0]);
    assert.equal(await page.locator('select[name=type]').inputValue(),content.services[i].type);
    assert.equal(await page.locator('textarea[name=message]').inputValue(),'Preserve this draft.');
   }
   await page.locator('[data-contact-service="0"]').click();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   await page.screenshot({path:`docs/contact-services-${width}.png`});
   await page.keyboard.press('Escape');
   assert.equal(await page.locator('.sp-contact-open').count(),0);
  }
  console.log('Contact services: desktop/mobile selection, draft retention, overflow and return passed.');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
