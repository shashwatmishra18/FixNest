// CI uses the runner's Chrome and a temporary install of playwright-core.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');

async function run() {
    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    try {
        for (const width of [320, 390, 1280]) {
            const page = await browser.newPage({ viewport: { width, height: 850 } });
            const errors = [];
            page.on('pageerror', error => errors.push(error.message));
            await page.goto(pathToFileURL(path.resolve('preview/index.html')).href);
            const primary = page.locator('#primary');
            async function verify(status, count) {
                assert.equal(await page.locator('#status').textContent(), status);
                assert.equal(await page.locator('#history time').count(), count);
                assert.equal(await page.locator('#history [aria-current="step"]').count(), Number(count > 0));
                assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px overflow at ${status}`);
                if (count) assert.equal(await page.locator('#history li').nth(count - 1).getAttribute('aria-current'), 'step');
            }
            await verify('Draft', 0);
            await primary.press('Enter');
            await verify('Open', 1);
            const first = await page.locator('#history time').getAttribute('datetime');
            await page.locator('[data-role="2"]').click();
            await verify('Waiting', 0);
            assert.equal(await page.locator('#history').innerHTML(), '');
            assert.equal(await page.locator('#fields').innerHTML(), '');
            await primary.click();
            assert.match(await page.locator('#help').textContent(), /Your turn.*Manager/);
            await primary.click();
            await verify('Assigned', 2);
            await primary.click();
            assert.match(await page.locator('#help').textContent(), /Your turn.*Technician/);
            await primary.click();
            await verify('In progress', 3);
            await primary.click();
            await verify('Done', 4);
            await primary.click();
            await verify('Done', 4);
            assert.equal(await page.locator('#history time').first().getAttribute('datetime'), first);
            await page.locator('#reset').click();
            await verify('Draft', 0);
            assert.deepEqual(errors, []);
            console.log('Walkthrough passed at width', width);
            await page.close();
        }
    } finally {
        await browser.close();
    }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
