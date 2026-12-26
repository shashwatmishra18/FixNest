const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(file, overrides = {}, cache = new Map()) {
    const resolved = path.resolve(file);
    if (cache.has(resolved)) return cache.get(resolved).exports;
    const module = { exports: {} }; cache.set(resolved, module);
    const code = ts.transpileModule(fs.readFileSync(resolved, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    const local = name => {
        if (Object.hasOwn(overrides, name)) return overrides[name];
        if (!name.startsWith('.') && !name.startsWith('@/')) return require(name);
        const base = name.startsWith('@/') ? path.resolve('src', name.slice(2)) : path.resolve(path.dirname(resolved), name);
        return load(base + (fs.existsSync(base + '.ts') ? '.ts' : '.tsx'), overrides, cache);
    };
    new Function('require', 'module', 'exports', code)(local, module, module.exports);
    return module.exports;
}
function nodes(element) {
    if (!element || typeof element !== 'object') return [];
    return [element, ...[element.props?.children].flat(Infinity).flatMap(nodes)];
}
function text(element) {
    if (element == null || typeof element === 'boolean') return '';
    if (typeof element !== 'object') return String(element);
    return [element.props?.children].flat(Infinity).map(text).join(' ');
}
const controls = {
    '@/hooks/use-ticket-query': { useTicketQuery: () => ({ query: '', url: '/api/tickets', change() {} }) },
    'next/link': 'a', 'next/image': 'img',
    './ui/card': { Card: 'article', CardHeader: 'header', CardTitle: 'h2', CardContent: 'div' },
    './ui/button': { Button: 'button' }, './ui/label': { Label: 'label' }, './ui/textarea': { Textarea: 'textarea' },
    './TicketBadges': { TicketBadges: 'badges' },
    './RequestState': { LoadingState: 'loading', ErrorState: 'error' },
};

test('tenant location states explain missing occupancy and structured/legacy ticket context remains visible', () => {
    const overrides = { './RequestState': controls['./RequestState'], '@/hooks/use-resource': { useResource: () => ({ data: { unit: null }, loading: false, error: null }) } };
    const location = load('src/components/TenantLocation.tsx', overrides).TenantLocation;
    assert.match(text(location()), /manager must assign.*Existing tickets/);
    const view = load('src/components/TicketLocation.tsx').TicketLocation;
    assert.match(text(view({ ticket: { property: null, unit: null } })), /Legacy.*preserved/);
    assert.match(text(view({ ticket: { property: { name: 'Rose Court', address: '10 Rose Street' }, unit: { identifier: '4B' } } })), /Rose Court.*4B.*10 Rose/);
});

test('new-ticket form disables submission until occupancy loads and never submits a client location ID', async () => {
    let occupancy = { data: { unit: null }, loading: false, error: null, reload() {} }, calls = 0, sent;
    const page = load('src/app/tickets/new/page.tsx', {
        react: { ...require('react'), useState: initial => [initial, () => {}] }, 'next/navigation': { useRouter: () => ({ push() {} }) },
        '@/hooks/use-resource': { useResource: () => occupancy }, '@/hooks/use-toast': { useToast: () => ({ toast() {} }) },
        '@/hooks/use-mutation': { useMutation: () => ({ pending: false, run: action => action() }) },
        '@/lib/client-request': { requestData: async (url, options) => { calls++; sent = JSON.parse(options.body); } },
    }).default;
    for (const state of [{ data: null, loading: true }, { data: { unit: null }, loading: false }, { data: { unit: { id: 'unit' } }, loading: false, error: Error('Offline') }]) {
        occupancy = { ...occupancy, ...state };
        const tree = page(); assert.equal(nodes(tree).find(node => node.type === 'fieldset').props.disabled, true);
        await nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
    }
    assert.equal(calls, 0);
    occupancy = { data: { unit: { id: 'unit', identifier: '4B', property: { name: 'Home' } } }, loading: false, error: null };
    const tree = page(); assert.equal(nodes(tree).find(node => node.type === 'fieldset').props.disabled, false);
    await nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
    assert.equal(calls, 1); assert.equal('propertyId' in sent, false); assert.equal('unitId' in sent, false);
});

test('resource failures exit loading, preserve confirmed data, retry, and ignore stale/unmounted responses', async () => {
    let state, ref, effect, cleanup, resolveOld, calls = 0;
    const react = {
        useState: initial => { state ??= initial; return [state, update => { state = typeof update === 'function' ? update(state) : update; }]; },
        useRef: initial => { ref ??= { current: initial }; return ref; }, useCallback: callback => callback,
        useEffect: callback => { effect = callback; },
    };
    const { useResource } = load('src/hooks/use-resource.ts', { react, '@/lib/client-request': { requestData: async () => {
        calls++; if (calls === 1) throw new Error('Offline'); if (calls === 2) return ['Confirmed'];
        return new Promise(resolve => { resolveOld = resolve; });
    } } });
    let resource = useResource('/api/tickets'); cleanup = effect();
    await new Promise(resolve => setImmediate(resolve)); assert.equal(state.loading, false); assert.equal(state.data, null); assert.ok(state.error);
    resource = useResource('/api/tickets'); await resource.reload(); assert.deepEqual(state.data, ['Confirmed']); assert.equal(state.error, null);
    const pending = resource.reload(); cleanup(); resolveOld(['Stale']); await pending; assert.deepEqual(state.data, ['Confirmed']);
});

test('homepage redirects each authenticated role and presents public entry links', async () => {
    let session = null;
    const home = load('src/app/page.tsx', { 'next/link': 'a', '@/components/ui/button': { Button: 'button' }, '@/lib/auth': { getSession: async () => session }, 'next/navigation': { redirect: target => { throw new Error(target); } } }).default;
    const entry = await home(); assert.match(text(entry), /maintenance|repairs/); assert.deepEqual(nodes(entry).filter(n => n.type === 'a').map(n => n.props.href), ['/login', '/register', '/privacy']);
    for (const [role, target] of [['TENANT', '/dashboard'], ['MANAGER', '/manager/dashboard'], ['TECHNICIAN', '/tech/dashboard']]) { session = { role }; await assert.rejects(home(), error => error.message === target); }
});

test('dashboard loading/errors never masquerade as zero metrics or an empty ticket list', () => {
    let resource = { data: null, loading: true, error: null, reload() {} };
    const dashboard = load('src/components/Dashboard.tsx', { ...controls, '@/hooks/use-resource': { useResource: () => resource } }).Dashboard;
    for (const role of ['TENANT', 'MANAGER', 'TECHNICIAN']) {
        const loading = dashboard({ role }); assert.equal(nodes(loading).filter(n => n.type === 'loading').length, 2); assert.doesNotMatch(text(loading), /no assigned|reported any/);
        resource = { ...resource, loading: false, error: new Error('Offline') }; assert.equal(nodes(dashboard({ role })).filter(n => n.type === 'error').length, 2);
        resource = { ...resource, loading: true, error: null };
    }
    const metrics = { totalSubmitted: 0, pending: 0 };
    const emptyDashboard = load('src/components/Dashboard.tsx', { ...controls, '@/hooks/use-resource': { useResource: url => ({ data: url === '/api/metrics' ? metrics : { tickets: [], total: 0, page: 1, pageSize: 12, totalPages: 1 }, loading: false, error: null }) } }).Dashboard;
    assert.match(text(emptyDashboard({ role: 'TENANT' })), /Total submitted.*0.*Pending.*0.*haven’t reported/);
});

test('detail errors have retry states and no note controls for inaccessible tickets', () => {
    const view = load('src/components/TicketDetailView.tsx', { ...controls, react: { useState: () => ['', () => {}] }, 'next/navigation': { useParams: () => ({ id: 'id' }) }, '@/hooks/use-resource': { useResource: () => ({ data: null, loading: false, error: new Error('Denied'), reload() {} }) }, '@/hooks/use-mutation': { useMutation: () => ({ pending: false, run() {} }) }, '@/hooks/use-toast': { useToast: () => ({ toast() {} }) } }).TicketDetailView;
    for (const role of ['TENANT', 'MANAGER', 'TECHNICIAN']) { const tree = view({ role }); assert.equal(nodes(tree).filter(n => n.type === 'error').length, 1); assert.equal(nodes(tree).filter(n => n.type === 'textarea').length, 0); assert.equal(nodes(tree).filter(n => n.type === 'loading').length, 0); }
});

test('authorized roles can submit notes; successful save clears input and refreshes; completed tickets cannot submit', async () => {
    const ticket = { title: 'Issue', description: 'Description', status: 'ASSIGNED', priority: 'HIGH', createdAt: new Date().toISOString(), tenant: { name: 'Tenant' }, assignedTo: { name: 'Tech' }, images: [], activityLogs: [] };
    let note = 'An update', refreshed = 0, fail = false, failures = 0;
    const sent = [];
    const view = load('src/components/TicketDetailView.tsx', { ...controls, react: { useState: () => [note, value => { note = value; }] }, 'next/navigation': { useParams: () => ({ id: 'ticket' }) }, '@/hooks/use-resource': { useResource: url => ({ data: url?.includes('/users') ? [] : ticket, loading: false, error: null, reload: async () => { refreshed++; } }) }, '@/hooks/use-mutation': { useMutation: () => ({ pending: false, run: async action => { try { await action(); } catch { failures++; } } }) }, '@/hooks/use-toast': { useToast: () => ({ toast() {} }) }, '@/lib/client-request': { requestData: async (url, options) => { if (fail) throw Error('Offline'); sent.push({ url, body: JSON.parse(options.body) }); } } }).TicketDetailView;
    for (const role of ['TENANT', 'MANAGER', 'TECHNICIAN']) {
        note = 'An update'; let tree = view({ role }); const form = nodes(tree).find(n => n.type === 'form' && nodes(n).some(c => c.type === 'textarea'));
        assert.ok(form); await form.props.onSubmit({ preventDefault() {} }); await new Promise(resolve => setImmediate(resolve)); assert.equal(note, '');
    }
    assert.equal(sent.length, 3); assert.equal(refreshed, 3); assert.ok(sent.every(s => s.url === '/api/tickets/ticket/notes' && s.body.note === 'An update'));
    note = 'Keep on failure'; fail = true; const form = nodes(view({ role: 'TENANT' })).find(n => n.type === 'form'); await form.props.onSubmit({ preventDefault() {} }); await new Promise(resolve => setImmediate(resolve)); assert.equal(note, 'Keep on failure'); assert.equal(failures, 1);
    ticket.status = 'DONE'; for (const role of ['TENANT', 'MANAGER', 'TECHNICIAN']) { const tree = view({ role }); assert.equal(nodes(tree).filter(n => n.type === 'textarea').length, 0); assert.match(text(tree), /Notes are closed/); }
});

test('error states distinguish missing tickets, forbidden access and expired sessions without leaking internals', () => {
    const { RequestError } = load('src/lib/client-request.ts');
    const { ErrorState } = load('src/components/RequestState.tsx', { './ui/button': { Button: 'button' }, '@/lib/client-request': { RequestError } });
    for (const [status, message] of [[404, /could not be found/], [403, /do not have access/], [401, /session has expired/], [500, /try again/]]) { const tree = ErrorState({ error: new RequestError('sensitive internal failure', false, status), retry() {} }); assert.match(text(tree), message); assert.doesNotMatch(text(tree), /sensitive/); }
});

test('lifecycle buttons respect roles, require confirmation and submit the displayed ticket version', async () => {
    const ticket = { version: 9, title: 'Issue', status: 'OPEN', priority: 'HIGH', createdAt: new Date().toISOString(), tenant: { name: 'Tenant' }, images: [], activityLogs: [] };
    const sent = []; let confirmed = false;
    const previous = global.window; global.window = { confirm: () => confirmed };
    const view = load('src/components/TicketDetailView.tsx', { ...controls, react: { useState: () => ['', () => {}] }, 'next/navigation': { useParams: () => ({ id: 'ticket' }) }, '@/hooks/use-resource': { useResource: url => ({ data: url?.includes('/users') ? [] : ticket, loading: false, error: null, reload: async () => {} }) }, '@/hooks/use-mutation': { useMutation: () => ({ pending: false, run: action => action() }) }, '@/hooks/use-toast': { useToast: () => ({ toast() {} }) }, '@/lib/client-request': { requestData: async (url, options) => sent.push(JSON.parse(options.body)) } }).TicketDetailView;
    try {
        const button = role => nodes(view({ role })).find(n => n.type === 'button' && text(n) === 'Cancel ticket');
        assert.ok(button('TENANT')); assert.equal(button('TECHNICIAN'), undefined);
        button('TENANT').props.onClick(); await new Promise(resolve => setImmediate(resolve)); assert.equal(sent.length, 0);
        confirmed = true; button('TENANT').props.onClick(); await new Promise(resolve => setImmediate(resolve)); assert.deepEqual(sent[0], { action: 'cancel', expectedVersion: 9 });
        ticket.status = 'ASSIGNED'; assert.equal(button('TENANT'), undefined); assert.ok(button('MANAGER'));
        ticket.status = 'DONE';
        for (const role of ['TENANT', 'TECHNICIAN']) assert.equal(nodes(view({ role })).find(n => n.type === 'button' && text(n) === 'Reopen ticket'), undefined);
        const reopen = nodes(view({ role: 'MANAGER' })).find(n => n.type === 'button' && text(n) === 'Reopen ticket'); reopen.props.onClick(); await new Promise(resolve => setImmediate(resolve)); assert.deepEqual(sent[1], { action: 'reopen', expectedVersion: 9 });
        ticket.status = 'CANCELLED'; for (const role of ['TENANT', 'MANAGER', 'TECHNICIAN']) { assert.equal(nodes(view({ role })).filter(n => n.type === 'textarea').length, 0); assert.equal(button(role), undefined); }
    } finally { global.window = previous; }
});

test('stale detail mutations refresh confirmed state and keep the failed note', async () => {
    const { RequestError } = load('src/lib/client-request.ts'); let refreshed = 0, note = 'Keep me', failure;
    const ticket = { version: 4, title: 'Issue', status: 'ASSIGNED', priority: 'HIGH', createdAt: new Date().toISOString(), tenant: { name: 'Tenant' }, images: [], activityLogs: [] };
    const view = load('src/components/TicketDetailView.tsx', { ...controls, react: { useState: () => [note, value => { note = value; }] }, 'next/navigation': { useParams: () => ({ id: 'ticket' }) }, '@/hooks/use-resource': { useResource: () => ({ data: ticket, loading: false, error: null, reload: async () => { refreshed++; } }) }, '@/hooks/use-mutation': { useMutation: () => ({ pending: false, run: async action => { try { await action(); } catch (error) { failure = error; } } }) }, '@/hooks/use-toast': { useToast: () => ({ toast() {} }) }, '@/lib/client-request': { RequestError, requestData: async () => { throw new RequestError('Refresh', false, 409); } } }).TicketDetailView;
    const form = nodes(view({ role: 'TENANT' })).find(n => n.type === 'form'); form.props.onSubmit({ preventDefault() {} }); await new Promise(resolve => setImmediate(resolve)); assert.equal(refreshed, 1); assert.equal(note, 'Keep me'); assert.equal(failure.status, 409);
});

test('role-specific filters restore URL values after authorized choices load', () => {
    let loading = true;
    const component = load('src/components/TicketFilters.tsx', { ...controls, './ui/input': { Input: 'input' }, '@/hooks/use-ticket-query': { useTicketQuery: () => ({ query: 'propertyId=own-property&status=CANCELLED', change() {} }) }, '@/hooks/use-resource': { useResource: () => ({ loading, data: loading ? null : { properties: [{ id: 'own-property', name: 'Own Property', units: [] }], technicians: [] }, error: null }) } }).TicketFilters;
    const field = role => nodes(component({ role })).find(n => n.props?.id === 'ticket-property');
    assert.equal(field('TENANT'), undefined); assert.equal(field('MANAGER').props.disabled, true); const before = field('MANAGER').key;
    loading = false; assert.notEqual(field('MANAGER').key, before); assert.equal(field('MANAGER').props.defaultValue, 'own-property'); assert.match(text(field('MANAGER')), /Own Property/);
    assert.equal(nodes(component({ role: 'TECHNICIAN' })).find(n => n.props?.id === 'ticket-assignee'), undefined);
});

test('workspace navigation exposes only existing role routes and identifies ticket/property detail sections', () => {
    for (const [role, pathname] of [['MANAGER', '/manager/properties/property-id'], ['TENANT', '/tickets/ticket-id'], ['TECHNICIAN', '/tech/tickets/ticket-id']]) {
        const shell = load('src/components/ApplicationShell.tsx', {
            react: { ...require('react'), useState: initial => [initial, () => {}], useRef: () => ({ current: null }), useEffect() {} },
            'next/link': 'a', 'next/navigation': { usePathname: () => pathname },
            '@/hooks/use-resource': { useResource: () => ({ data: { name: 'QA Account' } }) },
            './NotificationBell': { NotificationBell: 'notifications' }, './LogoutButton': { LogoutButton: 'logout' },
            './ui/dialog': { Dialog: 'dialog', DialogContent: 'dialog-content', DialogTitle: 'dialog-title', DialogDescription: 'dialog-description', DialogTrigger: 'dialog-trigger' },
            './ui/button': { Button: 'button' },
        }).ApplicationShell;
        const tree = shell({ role, children: 'Content' }), links = nodes(tree).filter(node => node.type === 'a');
        const hrefs = links.map(node => node.props.href);
        assert.equal(hrefs.includes('/manager/staff'), role === 'MANAGER');
        assert.equal(hrefs.includes('/manager/properties'), role === 'MANAGER');
        assert.equal(hrefs.includes('/tickets/new'), role === 'TENANT');
        assert.equal(hrefs.includes('/dashboard#your-home'), role === 'TENANT');
        assert.ok(links.some(node => node.props['aria-current'] === 'page'));
        assert.equal(nodes(tree).filter(node => node.type === 'main').length, 1);
        assert.equal(nodes(tree).find(node => node.type === 'main').props.id, 'main-content');
        assert.ok(nodes(tree).some(node => node.props?.['aria-label'] === 'Open navigation'));
    }
});

test('sidebar anchor selection distinguishes home, requests and overview without multiple active destinations', () => {
    for (const [role, hash, expected] of [
        ['TENANT', '#your-home', '/dashboard#your-home'],
        ['TENANT', '#ticket-list-heading', '/dashboard#ticket-list-heading'],
        ['TENANT', '', '/dashboard'],
        ['TENANT', '#unrelated', '/dashboard'],
        ['TECHNICIAN', '#ticket-list-heading', '/tech/dashboard#ticket-list-heading'],
        ['MANAGER', '#ticket-list-heading', '/manager/dashboard#ticket-list-heading'],
    ]) {
        const pathname = role === 'MANAGER' ? '/manager/dashboard' : role === 'TECHNICIAN' ? '/tech/dashboard' : '/dashboard';
        const updates = [];
        const shell = load('src/components/ApplicationShell.tsx', {
            react: { ...require('react'), useState: initial => [typeof initial === 'string' ? hash : initial, value => updates.push(value)], useRef: () => ({ current: null }), useEffect() {} },
            'next/link': 'a', 'next/navigation': { usePathname: () => pathname },
            '@/hooks/use-resource': { useResource: () => ({ data: { name: 'QA Account' } }) },
            './NotificationBell': { NotificationBell: 'notifications' }, './LogoutButton': { LogoutButton: 'logout' },
            './ui/dialog': { Dialog: 'dialog', DialogContent: 'dialog-content', DialogTitle: 'dialog-title', DialogDescription: 'dialog-description', DialogTrigger: 'dialog-trigger' },
            './ui/button': { Button: 'button' },
        }).ApplicationShell;
        const links = nodes(shell({ role, children: 'Content' })).filter(n => n.type === 'a');
        assert.deepEqual([...new Set(links.filter(n => n.props['aria-current'] === 'page').map(n => n.props.href))], [expected]);
        links.find(n => n.props.href === pathname + '#ticket-list-heading').props.onClick();
        assert.deepEqual(updates.slice(-2), ['#ticket-list-heading', false]);
    }
});

test('repair timeline orders recorded changes, labels the current step and gives role-specific guidance', () => {
    const { TicketProgress } = load('src/components/TicketProgress.tsx');
    const stamp = n => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
    const entry = (n, action, role = 'TECHNICIAN') => ({ createdAt: stamp(n), action, user: { role, name: 'Private name' } });
    const ticket = { status: 'ASSIGNED', createdAt: stamp(0), activityLogs: [
        entry(3, 'Note added: Status changed from IN_PROGRESS to DONE'),
        entry(2, 'Ticket assigned to Private name', 'MANAGER'),
        entry(1, 'Ticket created', 'TENANT')
    ] };
    const render = role => TicketProgress({ ticket, role });
    const times = tree => nodes(tree).filter(node => node.type === 'time').map(node => node.props.dateTime);
    const current = tree => nodes(tree).filter(node => node.props?.['aria-current'] === 'step').map(text);
    assert.deepEqual(times(render('TENANT')), [stamp(0), stamp(2)]);
    assert.equal(current(render('TENANT')).length, 1);
    assert.match(current(render('TENANT'))[0], /Assigned/);
    assert.match(text(render('TECHNICIAN')), /Start work when/);
    assert.match(text(render('MANAGER')), /reassign/);
    assert.match(text(render('TENANT')), /assigned technician will start/);
    assert.doesNotMatch(text(render('TENANT')), /Private name|Note added/);
    assert.equal(nodes(render('TENANT')).filter(node => node.type === 'li' && /Pending/.test(text(node))).length, 2);
    ticket.status = 'DONE';
    ticket.activityLogs.unshift(entry(5, 'Status changed from IN_PROGRESS to DONE'), entry(4, 'Status changed from ASSIGNED to IN_PROGRESS'));
    assert.deepEqual(times(render('MANAGER')), [0, 2, 4, 5].map(stamp));
    assert.match(current(render('TECHNICIAN'))[0], /Completed/);
    assert.match(text(render('MANAGER')), /Reopen the ticket/);
    ticket.status = 'OPEN';
    ticket.activityLogs.unshift(entry(6, 'REOPENED from DONE to OPEN; technician assignment cleared', 'MANAGER'));
    assert.match(current(render('TENANT'))[0], /Reopened/);
    assert.match(text(render('MANAGER')), /Choose a technician/);
    ticket.status = 'CANCELLED';
    ticket.activityLogs.unshift(entry(7, 'CANCELLED from OPEN', 'TENANT'));
    assert.match(current(render('TENANT'))[0], /Cancelled.*Tenant/);
    assert.doesNotMatch(text(render('TENANT')), /Pending/);
});

test('reassignment restarts work and missing legacy events never get invented times', () => {
    const { TicketProgress } = load('src/components/TicketProgress.tsx');
    const ticket = { status: 'ASSIGNED', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-03-01T00:00:00Z', activityLogs: [] };
    const render = () => TicketProgress({ ticket, role: 'TECHNICIAN' });
    assert.match(text(render()), /Time unavailable/);
    assert.equal(nodes(render()).filter(n => n.type === 'time').length, 1);
    ticket.activityLogs = [
        { action: 'REASSIGNED from A to B; work returned to ASSIGNED', createdAt: '2026-02-01T00:00:00Z' },
        { action: 'Status changed from ASSIGNED to IN_PROGRESS', createdAt: '2026-01-04T00:00:00Z' },
        { action: 'Ticket assigned to A', createdAt: '2026-01-04T00:00:00Z' },
    ];
    assert.match(text(render()), /Reported.*Assigned.*In progress.*Current.*Reassigned.*Pending.*In progress/);
    assert.doesNotMatch(text(render()), /Time unavailable/);
});

test('visible ticket refresh requests fresh authorized data and removes its timer on cleanup', async () => {
    let calls = 0, refresh, tick, cleared = false, removed = false;
    const effects = [];
    const react = {
        useState: () => [{ data: {}, loading: false, error: null }, () => {}],
        useCallback: fn => fn, useRef: () => ({ current: 0 }), useEffect: fn => effects.push(fn),
    };
    const { useResource } = load('src/hooks/use-resource.ts', { react, '@/lib/client-request': {
        requestData: async url => { assert.equal(url, '/api/tickets/own'); calls++; return {}; }
    } });
    const previousWindow = global.window, previousDocument = global.document;
    try {
        global.window = { setInterval(fn, ms) { tick = fn; assert.equal(ms, 30000); return 7; }, clearInterval(id) { cleared = id === 7; } };
        global.document = { visibilityState: 'hidden', addEventListener(_, fn) { refresh = fn; }, removeEventListener(_, fn) { removed = fn === refresh; } };
        useResource('/api/tickets/own', 30000);
        const cleanups = effects.map(effect => effect());
        await tick(); assert.equal(calls, 1);
        document.visibilityState = 'visible';
        await refresh(); await tick(); assert.equal(calls, 3);
        cleanups.forEach(cleanup => cleanup());
        assert.ok(cleared && removed);
    } finally { global.window = previousWindow; global.document = previousDocument; }
});
