// Exercise the actual Next.js app and PostgreSQL, separately from the static demo.
// Only run against the isolated database seeded by the verification workflow.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright-core');

const origin = 'http://127.0.0.1:3104';
const title = 'Kitchen tap leak ' + randomUUID().slice(0, 8);
const errors = [];

async function signIn(browser, account, dashboard, width) {
    const page = await browser.newPage({ baseURL: origin, viewport: { width, height: 860 } });
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/login', { waitUntil: 'networkidle' });
    await page.locator('#login-email').fill(account + '@test.com');
    await page.locator('#login-password').fill('password123');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(origin + dashboard);
    return page;
}

async function openTicket(page, dashboard) {
    await page.goto(dashboard);
    const link = page.getByRole('link').filter({ hasText: title });
    await link.click();
    await page.getByRole('heading', { name: title }).waitFor();
}

async function verify(page, label, count, guidance) {
    const timeline = page.getByRole('region', { name: 'Repair timeline' });
    const active = timeline.locator('[aria-current="step"]');
    await active.getByText(label, { exact: true }).waitFor();
    assert.equal(await active.count(), 1);
    assert.match(await timeline.getByRole('status').innerText(), guidance);
    const dates = await timeline.locator('time').evaluateAll(nodes => nodes.map(n => Date.parse(n.dateTime)));
    assert.equal(dates.length, count);
    assert.ok(dates.every(Number.isFinite));
    assert.deepEqual(dates, dates.slice().sort((a, b) => a - b));
    assert.ok(await timeline.evaluate(el => el.scrollWidth <= el.clientWidth), 'Timeline must fit its container');
    console.log('Verified', label, count, 'timestamps at', page.viewportSize().width, 'px');
}

async function walkthrough(browser) {
    const tenant = await signIn(browser, 'tenant', '/dashboard', 375);
    await tenant.goto('/tickets/new');
    await tenant.locator('#issue-title').fill(title);
    await tenant.locator('#issue-description').fill('Water drips from the fictional kitchen tap.');
    await tenant.getByRole('button', { name: 'Submit request' }).click();
    await tenant.waitForURL(origin + '/dashboard');
    await openTicket(tenant, '/dashboard');
    await verify(tenant, 'Reported', 1, /manager will assign/);

    const manager = await signIn(browser, 'manager', '/manager/dashboard', 1280);
    const tech = await signIn(browser, 'tech', '/tech/dashboard', 390);
    await tech.getByRole('link').filter({ hasText: 'Broken AC' }).waitFor();
    assert.equal(await tech.getByRole('link').filter({ hasText: title }).count(), 0);
    await openTicket(manager, '/manager/dashboard');
    await verify(manager, 'Reported', 1, /Choose a technician/);
    await manager.locator('#technician').selectOption({ label: 'Demo Tech' });
    await manager.getByRole('button', { name: 'Assign ticket', exact: true }).click();
    await verify(manager, 'Assigned', 2, /reassign/);

    await openTicket(tech, '/tech/dashboard');
    await verify(tech, 'Assigned', 2, /Start work/);
    await tech.getByRole('button', { name: 'Start work', exact: true }).click();
    await verify(tech, 'In progress', 3, /final notes/);
    await tech.getByRole('button', { name: 'Complete request', exact: true }).click();
    await verify(tech, 'Completed', 4, /No further action/);

    // The tenant has kept the original detail page open throughout the repair.
    await tenant.bringToFront();
    await tenant.locator('[aria-current="step"]').getByText('Completed', { exact: true }).waitFor({ timeout: 45000 });
    await verify(tenant, 'Completed', 4, /Contact your manager/);
    await manager.reload();
    await verify(manager, 'Completed', 4, /Reopen the ticket/);
    manager.once('dialog', dialog => dialog.accept());
    await manager.getByRole('button', { name: 'Reopen ticket', exact: true }).click();
    await verify(manager, 'Reopened', 5, /Choose a technician/);
    await tech.reload();
    await tech.getByText('Could not load ticket details', { exact: true }).waitFor();
    assert.equal(await tech.getByRole('region', { name: 'Repair timeline' }).count(), 0);
    manager.once('dialog', dialog => dialog.accept());
    await manager.getByRole('button', { name: 'Cancel ticket', exact: true }).click();
    await verify(manager, 'Cancelled', 6, /Cancellation is final/);
    assert.equal(await manager.getByText('Pending', { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
}

async function check() {
    assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Use the disposable GitHub Actions job only');
    const db = new URL(process.env.DATABASE_URL);
    assert.equal(db.host, '127.0.0.1:55432');
    assert.equal(db.pathname, '/fixnest_demo');
    assert.equal(db.search, '?schema=public');
    const server = spawn(process.execPath, ['.next/standalone/server.js'], {
        env: { ...process.env, HOSTNAME: '127.0.0.1', PORT: '3104' }, stdio: 'inherit',
    });
    const closed = once(server, 'close');
    let browser;
    try {
        for (let attempt = 0; attempt < 100; attempt++) {
            assert.equal(server.exitCode, null, 'Standalone server stopped');
            if (await fetch(origin + '/login').then(response => response.ok, () => false)) break;
            await delay(200);
        }
        assert.equal(server.exitCode, null);
        browser = await chromium.launch({ channel: 'chrome' });
        await walkthrough(browser);
        console.log('PASS: three isolated browser sessions, live updates and revoked access');
    } finally {
        try { await browser?.close(); }
        finally { server.kill(); await closed; }
    }
}

check().catch(error => { console.error(error); process.exitCode = 1; });
