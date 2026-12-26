// CI uses the runner's Chrome and a temporary install of playwright-core.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');

async function checkRoleMarker(page) {
    const roles = page.locator('[data-role]');
    for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ forcedColors: 'active', colorScheme });
        for (const selected of [1, 2, 0]) {
            await roles.nth(selected).click();
            await page.locator('#title').click();
            const states = await roles.evaluateAll(buttons => buttons.map(button => {
                const marker = getComputedStyle(button, '::before');
                return {
                    pressed: button.getAttribute('aria-pressed') === 'true',
                    marked: marker.content !== 'none' && marker.borderBottomStyle === 'solid' &&
                        parseFloat(marker.borderBottomWidth) >= 3 && parseFloat(marker.width) > 0 &&
                        marker.borderBottomColor !== getComputedStyle(button).backgroundColor,
                    focused: button === document.activeElement,
                };
            }));
            assert.deepEqual(states, [0, 1, 2].map(i => ({
                pressed: i === selected, marked: i === selected, focused: false,
            })), colorScheme + ' forced colors, selected role ' + selected);
        }
    }
    await page.emulateMedia({ forcedColors: 'none', colorScheme: 'light' });
}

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
            await checkRoleMarker(page);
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
