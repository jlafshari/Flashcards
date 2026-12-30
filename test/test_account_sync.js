// Account sync: the API storage adapter, the pending-change queue, and the sign-in flow,
// all against a recorded fetch mock. The app's signed-out behaviour is covered by the rest
// of the suite; these tests only run the code that config.js would switch on.
const { createApp, assert, assertEquals, mockDOM } = require('./real-app.js');

let passed = 0;
let failed = 0;
async function test(name, fn) {
    try {
        await fn();
        passed++;
        console.log(`✓ ${name}`);
    } catch (error) {
        failed++;
        console.log(`✗ ${name}\n  ${error.stack || error.message}`);
    }
}

// Recording fetch mock. `routes` maps "METHOD /path" to a handler returning {status, body}
// or to an Error to throw (a network failure). Unmatched routes answer 200 {}.
function mockFetch(routes = {}) {
    const calls = [];
    global.fetch = async (url, init = {}) => {
        const method = init.method || 'GET';
        const path = url.replace(/^https?:\/\/[^/]+/, '');
        const call = { method, path, url, headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : undefined };
        calls.push(call);
        const handler = routes[`${method} ${path}`] || routes[`${method} *`];
        let result = { status: 200, body: {} };
        if (typeof handler === 'function') result = await handler(call);
        else if (handler) result = handler;
        if (result instanceof Error) throw result;
        return {
            ok: result.status >= 200 && result.status < 300,
            status: result.status,
            json: async () => {
                if (result.body === undefined) throw new Error('no body');
                return result.body;
            }
        };
    };
    return calls;
}

const sampleCard = { id: 1700000000000, front: 'Здравей', back: 'Hello', deckId: 'bulgarian', category: 'Greetings', createdAt: '2026-01-01T00:00:00.000Z', buried: false };
const apiCard = { clientId: 1700000000000, front: 'Здравей', back: 'Hello', bulgarian: 'Здравей', english: 'Hello', deckId: 'bulgarian', category: 'Greetings', createdAt: '2026-01-01T00:00:00.000Z', buried: false };

function makeAdapter(statuses = []) {
    const api = new ApiClient('https://api.test/', async () => 'tok-123');
    return new ApiStorageAdapter(api, 'auth0|alice', status => statuses.push(status.state));
}

(async function main() {
await test('each card, session and preference change becomes one request with the token', async () => {
    localStorage.clear();
    const calls = mockFetch({ 'POST /cards': { status: 201, body: apiCard }, 'DELETE /cards/1700000000000': { status: 204 } });
    const adapter = makeAdapter();
    const cards = [sampleCard];

    assertEquals(await adapter.createCard(sampleCard, cards), true);
    assertEquals(await adapter.updateCard(sampleCard.id, { buried: true }, cards), true);
    assertEquals(await adapter.deleteCard(sampleCard.id, []), true);
    await adapter.addCards([sampleCard], cards);
    await adapter.replaceCards(cards);
    await adapter.appendSession({ id: 's-1', user: 'alice', date: '2026-11-03', startedAt: '2026-11-03T10:00:00.000Z', seconds: 90, cards: 4 }, []);
    await adapter.savePreferences({ studyDirection: 'en-bg', activeCategories: null, shuffleEnabled: true, cardLimit: null, statsRangeDays: 7 });

    assertEquals(calls.map(c => `${c.method} ${c.path}`), [
        'POST /cards', 'PATCH /cards/1700000000000', 'DELETE /cards/1700000000000',
        'POST /cards/bulk', 'POST /cards/bulk', 'POST /sessions', 'PUT /preferences'
    ]);
    assert(calls.every(c => c.headers.Authorization === 'Bearer tok-123'), 'bearer token on every call');
    assertEquals(calls[0].body, apiCard, 'card sent in API shape (clientId, not id)');
    assertEquals(calls[1].body, { buried: true });
    assertEquals(calls[2].body, undefined, 'DELETE has no body');
    assertEquals(calls[3].body, { cards: [apiCard] }, 'merge import is a bulk add');
    assertEquals(calls[4].body, { cards: [apiCard], replace: true, allDecks: true }, 'replace import replaces');
    assertEquals(calls[5].body, { clientId: 's-1', user: 'alice', date: '2026-11-03', startedAt: '2026-11-03T10:00:00.000Z', seconds: 90, cards: 4 }, 'session says who studied');
    assertEquals(calls[6].body.studyDirection, 'en-bg');
    assertEquals(calls[0].url, 'https://api.test/cards', 'trailing slash on API_BASE handled');
    assertEquals(JSON.parse(localStorage.getItem('account:auth0|alice:flashcards')), cards, 'cache written under the account prefix');
    assertEquals(localStorage.getItem('flashcards'), null, 'guest storage untouched');
});

await test('changes wait in a persisted queue while offline and replay in order later', async () => {
    localStorage.clear();
    const statuses = [];
    let online = false;
    const calls = mockFetch({ 'POST *': () => (online ? { status: 201, body: {} } : new TypeError('Failed to fetch')), 'PATCH *': () => (online ? { status: 200, body: {} } : new TypeError('Failed to fetch')) });
    const adapter = makeAdapter(statuses);

    assertEquals(await adapter.createCard(sampleCard, [sampleCard]), false, 'flush reports failure');
    await adapter.updateCard(sampleCard.id, { back: 'Hi' }, [sampleCard]);
    assertEquals(adapter.pendingCount, 2);
    assertEquals(statuses[statuses.length - 1], 'offline');
    const persisted = JSON.parse(localStorage.getItem('account:auth0|alice:pendingOps'));
    assertEquals(persisted.map(op => `${op.method} ${op.path}`), ['POST /cards', 'PATCH /cards/1700000000000'], 'queue survives in storage');

    // A fresh page load picks the queue up again
    online = true;
    calls.length = 0;
    const later = makeAdapter(statuses);
    assertEquals(later.pendingCount, 2);
    assertEquals(await later.flush(), true);
    assertEquals(calls.map(c => `${c.method} ${c.path}`), ['POST /cards', 'PATCH /cards/1700000000000']);
    assertEquals(later.pendingCount, 0);
    assertEquals(localStorage.getItem('account:auth0|alice:pendingOps'), null, 'queue cleared once sent');
    assertEquals(statuses[statuses.length - 1], 'synced');
});

await test('a change the server rejects outright is dropped so later ones still go through', async () => {
    localStorage.clear();
    const calls = mockFetch({ 'PATCH /cards/999': { status: 404, body: { error: 'Card not found' } }, 'POST /cards': { status: 201, body: apiCard } });
    const adapter = makeAdapter();
    const originalError = console.error;
    console.error = () => {};
    try {
        await adapter.updateCard(999, { english: 'x' }, []);
        assertEquals(await adapter.createCard(sampleCard, [sampleCard]), true);
    } finally {
        console.error = originalError;
    }
    assertEquals(calls.map(c => `${c.method} ${c.path}`), ['PATCH /cards/999', 'POST /cards']);
    assertEquals(adapter.pendingCount, 0);
});

await test('only the latest unsent preferences are kept', async () => {
    localStorage.clear();
    mockFetch({ 'PUT *': () => new TypeError('offline') });
    const adapter = makeAdapter();
    await adapter.savePreferences({ studyDirection: 'bg-en', activeCategories: null, shuffleEnabled: false, cardLimit: null, statsRangeDays: 7 });
    await adapter.savePreferences({ studyDirection: 'en-bg', activeCategories: null, shuffleEnabled: false, cardLimit: null, statsRangeDays: 30 });
    assertEquals(adapter.pendingCount, 1);
    assertEquals(adapter.queue[0].body.statsRangeDays, 30);
});

// Stand-in for AccountAuth once Auth0 has signed someone in
function fakeAuth(user = { sub: 'auth0|alice', email: 'alice@example.com' }) {
    const calls = { login: 0, logout: 0 };
    return {
        calls,
        configured: true,
        config: { API_BASE: 'https://api.test', AUTH0_DOMAIN: 'x', AUTH0_CLIENT_ID: 'x', AUTH0_AUDIENCE: 'x' },
        client: {},
        user,
        get accountId() { return this.user ? this.user.sub : null; },
        get displayName() { return this.user ? (this.user.email || this.user.sub) : null; },
        async init() { return this.user; },
        async getToken() { return 'tok-123'; },
        login() { calls.login++; },
        logout() { calls.logout++; this.user = null; },
        async forget() { calls.forget = (calls.forget || 0) + 1; this.user = null; }
    };
}

await test('without config.js values the app stays local and hides the account bar', async () => {
    const app = createApp([sampleCard]);
    assertEquals(app.auth.configured, false);
    assertEquals(app.connectAccount(), null);
    assertEquals(app.account, null);
    assertEquals(mockDOM['account-bar'].style.display, 'none');
    assertEquals(mockDOM['local-user-controls'].style.display === 'none', false, 'people picker shown');
    assertEquals(JSON.parse(localStorage.getItem('flashcards')).length, 1, 'guest storage still used');
});

await test('first sign-in migrates the guest data, then the account data replaces it', async () => {
    const app = createApp([sampleCard]);
    const today = app.dateKey(Date.now());
    localStorage.setItem('studySessions', JSON.stringify([{ id: 'g-1', user: 'Maria', date: '2026-10-30', startedAt: null, seconds: 60, cards: 2 }]));
    localStorage.setItem('studyUsers', JSON.stringify(['Guest', 'Maria']));
    localStorage.setItem('studyDirection', 'en-bg');
    localStorage.setItem('cardLimit', '12');
    const serverCard = { clientId: 42, bulgarian: 'Не', english: 'No', category: '', createdAt: '2026-02-02T00:00:00.000Z', buried: true };
    const serverState = {
        cards: [serverCard],
        studySessions: [{ clientId: 's-1', user: 'Maria', date: today, startedAt: null, seconds: 120, cards: 3 }],
        people: ['Maria', 'Ivan'],
        preferences: { studyDirection: 'en-bg', activeCategories: ['Food'], shuffleEnabled: true, cardLimit: 5, statsRangeDays: 30 }
    };
    const calls = mockFetch({
        'GET /me': { status: 200, body: { sub: 'auth0|alice', email: 'alice@example.com', migratedFromLocalAt: null } },
        'POST /migrate': { status: 200, body: { ...serverState, imported: {} } },
        'GET /bootstrap': { status: 200, body: serverState }
    });

    app.auth = fakeAuth();
    await app.startAccountSession();

    assertEquals(calls.map(c => `${c.method} ${c.path}`), ['GET /me', 'POST /migrate', 'GET /bootstrap']);
    const migrate = calls[1].body;
    assertEquals(migrate.cards, [apiCard], 'guest cards uploaded in API shape');
    assertEquals(migrate.studySessions, [{ clientId: 'g-1', user: 'Maria', date: '2026-10-30', startedAt: null, seconds: 60, cards: 2 }], 'sessions keep who studied');
    assertEquals(migrate.people, ['Maria'], 'the browser\'s people (not Guest) are uploaded');
    assertEquals(migrate.preferences, { studyDirection: 'back-front', deck: null, activeCategories: null, shuffleEnabled: false, cardLimit: 12, statsRangeDays: 7 });

    assertEquals(app.account, { id: 'auth0|alice', name: 'alice@example.com' });
    assertEquals(app.users, ['Guest', 'Maria', 'Ivan'], 'the account\'s people, Guest first');
    assertEquals(app.currentUser, 'Guest');
    assertEquals(app.cards, [{ id: 42, front: 'Не', back: 'No', deckId: 'bulgarian', category: '', createdAt: '2026-02-02T00:00:00.000Z', buried: true }]);
    assertEquals(app.lastCardId, 42);
    assertEquals(app.studySessions, [{ id: 's-1', user: 'Maria', date: today, startedAt: null, seconds: 120, cards: 3 }]);
    assertEquals(app.totalTimeToday, 0, 'today\'s totals are for the person studying, Guest');
    app.setCurrentUser('Maria');
    assertEquals(app.totalTimeToday, 120, 'and Maria has her own session\'s time');
    assertEquals(app.reviewedToday, 3);
    app.setCurrentUser('Guest');
    assertEquals(app.direction, 'back-front');
    assertEquals(app.activeCategories, ['Food']);
    assertEquals(app.shuffleEnabled, true);
    assertEquals(app.cardLimit, 5);
    assertEquals(app.statsRangeDays, 30);
    assertEquals(app.syncStatus.state, 'synced');

    assertEquals(JSON.parse(localStorage.getItem('account:auth0|alice:flashcards')), app.cards, 'account cache written');
    assertEquals(JSON.parse(localStorage.getItem('flashcards')), [sampleCard], 'guest deck left alone');
    assertEquals(mockDOM['local-user-controls'].style.display === 'none', false, 'people picker stays visible when signed in');
    assertEquals(mockDOM['stats-user-filter'].style.display === 'none', false, 'stats filter stays visible when signed in');
    assertEquals(mockDOM['account-bar'].style.display, 'flex');
    assertEquals(mockDOM['account-name'].textContent, 'alice@example.com');
    assertEquals(mockDOM['sign-in-btn'].style.display, 'none');
    assertEquals(mockDOM['sign-out-btn'].style.display, '');
    assertEquals(mockDOM['sync-status'].textContent, 'Saved to your account');

    // Changes made while signed in go to the API, not to the guest deck
    calls.length = 0;
    const added = app.addCard('Да', 'Yes', 'Basics');
    await app.storage.flush();
    assertEquals(calls.map(c => `${c.method} ${c.path}`), ['POST /cards']);
    assertEquals(calls[0].body.clientId, added.id);
    assert(added.id > 42, 'ids continue above the account\'s highest id');
    assertEquals(JSON.parse(localStorage.getItem('flashcards')), [sampleCard], 'guest deck still untouched');

    app.setDirection('front-back');
    await app.storage.flush();
    assertEquals(calls[calls.length - 1].path, '/preferences');
    assertEquals(calls[calls.length - 1].body, { studyDirection: 'front-back', deck: 'bulgarian', activeCategories: ['Food'], shuffleEnabled: true, cardLimit: 5, statsRangeDays: 30 });
});

await test('an account that already migrated is not migrated again', async () => {
    const app = createApp([sampleCard]);
    const calls = mockFetch({
        'GET /me': { status: 200, body: { sub: 'auth0|alice', migratedFromLocalAt: '2026-11-01T00:00:00.000Z' } },
        'GET /bootstrap': { status: 200, body: { cards: [], studySessions: [], preferences: {} } }
    });
    app.auth = fakeAuth();
    await app.startAccountSession();
    assertEquals(calls.map(c => `${c.method} ${c.path}`), ['GET /me', 'GET /bootstrap']);
    assertEquals(app.cards, [], 'an empty account deck is not seeded with sample cards');
});

await test('when the API is unreachable the cached account copy is shown and a banner appears', async () => {
    const app = createApp([sampleCard]);
    localStorage.setItem('account:auth0|alice:flashcards', JSON.stringify([{ id: 7, bulgarian: 'Кеш', english: 'Cache', category: '', createdAt: '2026-01-01T00:00:00.000Z', buried: false }]));
    mockFetch({ 'GET *': () => new TypeError('Failed to fetch') });
    const originalError = console.error;
    console.error = () => {};
    try {
        app.auth = fakeAuth();
        await app.startAccountSession();
    } finally {
        console.error = originalError;
    }
    assertEquals(app.cards.map(c => c.back), ['Cache']);
    assertEquals(app.syncStatus.state, 'offline');
    assertEquals(mockDOM['sync-banner'].style.display, '');
    assertEquals(mockDOM['sync-status'].textContent, 'Offline: showing your last synced copy');
});

await test('a server-side failure shows the server\'s reason instead of the generic offline text', async () => {
    const app = createApp([sampleCard]);
    mockFetch({ 'GET /me': { status: 503, body: { error: 'Database unavailable: No SRV records found' } } });
    const originalError = console.error;
    console.error = () => {};
    try {
        app.auth = fakeAuth();
        await app.startAccountSession();
    } finally {
        console.error = originalError;
    }
    assertEquals(app.syncStatus.state, 'offline');
    assertEquals(mockDOM['sync-status'].textContent, 'Server error 503: Database unavailable: No SRV records found');
    assertEquals(mockDOM['sync-banner'].style.display, '');
});

await test('signing out sends pending changes, clears the account cache and calls Auth0', async () => {
    const app = createApp([sampleCard]);
    mockFetch({
        'GET /me': { status: 200, body: { migratedFromLocalAt: '2026-11-01T00:00:00.000Z' } },
        'GET /bootstrap': { status: 200, body: { cards: [apiCard], studySessions: [], preferences: {} } },
        'POST /cards': { status: 201, body: {} }
    });
    const auth = fakeAuth();
    app.auth = auth;
    await app.startAccountSession();
    app.addCard('Едно', 'One', '');
    assert(localStorage.getItem('account:auth0|alice:flashcards'), 'cache present before sign-out');

    await app.signOut();
    assertEquals(auth.calls.logout, 1);
    assertEquals(app.account, null);
    assertEquals(localStorage.getItem('account:auth0|alice:flashcards'), null, 'account cache removed');
    assertEquals(JSON.parse(localStorage.getItem('flashcards')), [sampleCard], 'guest deck kept');
});

await test('adding a person while signed in saves the list to the account; loading it does not', async () => {
    const app = createApp([sampleCard]);
    const calls = mockFetch({
        'GET /me': { status: 200, body: { migratedFromLocalAt: '2026-11-01T00:00:00.000Z' } },
        'GET /bootstrap': { status: 200, body: { cards: [], studySessions: [], preferences: {}, people: ['Maria'] } },
        'PUT /people': { status: 200, body: {} }
    });
    app.auth = fakeAuth();
    await app.startAccountSession();
    assertEquals(calls.map(c => `${c.method} ${c.path}`), ['GET /me', 'GET /bootstrap'], 'no people write just from loading');
    assertEquals(app.users, ['Guest', 'Maria']);

    calls.length = 0;
    assertEquals(app.addUser('  Ivan '), 'Ivan');
    assertEquals(app.currentUser, 'Ivan');
    await app.storage.flush();
    assertEquals(calls.map(c => `${c.method} ${c.path}`), ['PUT /people']);
    assertEquals(calls[0].body, { people: ['Maria', 'Ivan'] }, 'Guest is built in, so it is not sent');

    calls.length = 0;
    assertEquals(app.addUser('maria'), 'Maria', 'a name that exists ignoring case is the same person');
    app.setCurrentUser('Guest');
    await app.storage.flush();
    assertEquals(calls.length, 0, 'nothing new to save');
    assertEquals(JSON.parse(localStorage.getItem('account:auth0|alice:studyUsers')), ['Guest', 'Maria', 'Ivan'], 'cached for the next start');
    assertEquals(JSON.parse(localStorage.getItem('studyUsers') || '["Guest"]'), ['Guest'], 'guest list untouched');
});

await test('a session recorded while signed in is sent with the person who studied', async () => {
    const app = createApp([sampleCard]);
    const calls = mockFetch({
        'GET /me': { status: 200, body: { migratedFromLocalAt: '2026-11-01T00:00:00.000Z' } },
        'GET /bootstrap': { status: 200, body: { cards: [apiCard], studySessions: [], preferences: {}, people: ['Maria'] } },
        'POST /sessions': { status: 201, body: {} }
    });
    app.auth = fakeAuth();
    await app.startAccountSession();
    app.setCurrentUser('Maria');
    calls.length = 0;
    const record = app.recordStudySession('Maria', 90, 4, Date.now());
    await app.storage.flush();
    assertEquals(calls.map(c => `${c.method} ${c.path}`), ['POST /sessions']);
    assertEquals(calls[0].body.user, 'Maria');
    assertEquals(calls[0].body.clientId, record.id);
});

await test('a second device gets the same people and per-person time from the account', async () => {
    const app = createApp([sampleCard]);
    const today = app.dateKey(Date.now());
    const sessions = [
        { clientId: 'a', user: 'Maria', date: today, startedAt: null, seconds: 600, cards: 10 },
        { clientId: 'b', user: 'Ivan', date: today, startedAt: null, seconds: 300, cards: 5 },
        { clientId: 'c', date: today, startedAt: null, seconds: 60, cards: 1 }
    ];
    mockFetch({
        'GET /me': { status: 200, body: { migratedFromLocalAt: '2026-11-01T00:00:00.000Z' } },
        'GET /bootstrap': { status: 200, body: { cards: [apiCard], studySessions: sessions, preferences: {}, people: ['Maria', 'Ivan'] } }
    });
    app.auth = fakeAuth();
    await app.startAccountSession();
    assertEquals(app.users, ['Guest', 'Maria', 'Ivan']);
    assertEquals(app.studySessions.map(x => x.user), ['Maria', 'Ivan', 'Guest'], 'a session with no user counts as Guest');
    const stats = app.getStudyStats(7, 'Maria');
    assertEquals(stats.totalSeconds, 600, 'time for one person');
    assertEquals(app.getStudyStats(7, '__all__').totalSeconds, 960, 'Everyone adds them up');
});

await test('a person who was removed on another device is dropped here, but their time stays', async () => {
    const app = createApp([sampleCard]);
    localStorage.setItem('account:auth0|alice:studyUsers', JSON.stringify(['Guest', 'Maria']));
    localStorage.setItem('account:auth0|alice:currentUser', 'Maria');
    mockFetch({
        'GET /me': { status: 200, body: { migratedFromLocalAt: '2026-11-01T00:00:00.000Z' } },
        'GET /bootstrap': { status: 200, body: { cards: [apiCard], preferences: {}, people: [],
            studySessions: [{ clientId: 'a', user: 'Maria', date: app.dateKey(Date.now()), startedAt: null, seconds: 600, cards: 10 }] } }
    });
    app.auth = fakeAuth();
    await app.startAccountSession();
    assertEquals(app.users, ['Guest']);
    assertEquals(app.currentUser, 'Guest', 'falls back to Guest when the current person is gone');
    assertEquals(app.getStudyStats(7, '__all__').totalSeconds, 600, 'Maria\'s time still counts for Everyone');
});

await test('an older API without a people list leaves this browser\'s list alone', async () => {
    const app = createApp([sampleCard]);
    localStorage.setItem('account:auth0|alice:studyUsers', JSON.stringify(['Guest', 'Maria']));
    mockFetch({
        'GET /me': { status: 200, body: { migratedFromLocalAt: '2026-11-01T00:00:00.000Z' } },
        'GET /bootstrap': { status: 200, body: { cards: [apiCard], studySessions: [], preferences: {} } }
    });
    app.auth = fakeAuth();
    await app.startAccountSession();
    assertEquals(app.users, ['Guest', 'Maria']);
});

await test('queued people changes: the latest list wins, but never across a rename', async () => {
    localStorage.clear();
    mockFetch({ '* *': () => new TypeError('offline'), 'PUT *': () => new TypeError('offline'), 'POST *': () => new TypeError('offline') });
    const adapter = makeAdapter();
    await adapter.savePeople(['Maria']);
    await adapter.savePeople(['Maria', 'Ivan']);
    assertEquals(adapter.queue.map(op => op.kind), ['people']);
    assertEquals(adapter.queue[0].body, { people: ['Maria', 'Ivan'] }, 'only the latest unsent list is kept');

    await adapter.renamePerson('Maria', 'Mariya');
    assertEquals(adapter.queue[1], { kind: 'rename', method: 'POST', path: '/people/rename', body: { from: 'Maria', to: 'Mariya' } });
    await adapter.savePeople(['Mariya', 'Ivan', 'Dora']);
    assertEquals(adapter.queue.map(op => op.kind), ['people', 'rename', 'people'], 'the earlier list stays so the rename finds Maria');
    await adapter.savePeople(['Mariya', 'Ivan', 'Dora', 'Eli']);
    assertEquals(adapter.queue.map(op => op.kind), ['people', 'rename', 'people']);
    assertEquals(adapter.queue[2].body.people.length, 4);
});

// Runs `fn` with console.error silenced, for tests of requests that fail
async function quietly(fn) {
    const originalError = console.error;
    console.error = () => {};
    try { return await fn(); } finally { console.error = originalError; }
}

const prefs = days => ({ studyDirection: 'front-back', activeCategories: null, shuffleEnabled: false, cardLimit: null, statsRangeDays: days });
const manyCards = count => Array.from({ length: count }, (_, i) => ({ ...sampleCard, id: 1700000000000 + i, front: `Добро утро ${i}` }));
const bytes = call => new TextEncoder().encode(JSON.stringify(call.body)).length;

await test('a change made while preferences or people are being sent is not lost', async () => {
    for (const save of ['savePreferences', 'savePeople']) {
        localStorage.clear();
        let answerFirst;
        const first = new Promise(resolve => { answerFirst = resolve; });
        let puts = 0;
        const calls = mockFetch({ 'PUT *': async () => { if (++puts === 1) await first; return { status: 200, body: {} }; } });
        const adapter = makeAdapter();
        const values = save === 'savePeople' ? [['Maria'], ['Maria', 'Ivan']] : [prefs(7), prefs(30)];
        adapter[save](values[0]);
        await new Promise(resolve => setImmediate(resolve));
        adapter.createCard(sampleCard, [sampleCard]);
        const done = adapter[save](values[1]);
        answerFirst();
        assertEquals(await done, true);
        assertEquals(calls.map(c => c.method), ['PUT', 'POST', 'PUT'], save);
        assertEquals(calls[2].body, save === 'savePeople' ? { people: values[1] } : values[1], 'the newest value is sent last');
    }
});

await test('long card lists are sent in parts the API accepts, and only the first part replaces', async () => {
    localStorage.clear();
    const calls = mockFetch();
    const adapter = makeAdapter();
    const cards = manyCards(5000);
    await adapter.addCards(cards, cards);
    assert(calls.length > 1, 'more than one request');
    assert(calls.every(c => bytes(c) < 1000000), 'each under the 1 MB limit');
    assertEquals(calls.flatMap(c => c.body.cards.map(card => card.clientId)), cards.map(c => c.id), 'every card once, in order');

    calls.length = 0;
    await adapter.replaceCards(cards);
    assertEquals(calls.map(c => c.body.replace === true), calls.map((c, i) => i === 0));
    assertEquals(calls.reduce((sum, c) => sum + c.body.cards.length, 0), 5000);

    calls.length = 0;
    await adapter.replaceCards([]);
    assertEquals(calls.map(c => c.body), [{ cards: [], replace: true, allDecks: true }], 'an empty list still replaces');
});

await test('a first sign-in with thousands of cards uploads them in parts before migrating', async () => {
    const cards = manyCards(5000);
    const app = createApp([...cards, { ...sampleCard, id: 'bad' }]);
    const calls = mockFetch({ 'GET /me': { status: 200, body: { migratedFromLocalAt: null } }, 'GET /bootstrap': { status: 200, body: { cards: [] } } });
    app.auth = fakeAuth();
    await app.startAccountSession();
    const uploads = calls.filter(c => c.path === '/cards/bulk');
    assertEquals(uploads.reduce((sum, c) => sum + c.body.cards.length, 0), 5000);
    assert(calls.every(c => !c.body || bytes(c) < 1000000));
    assertEquals(calls.map(c => c.path).slice(-2), ['/migrate', '/bootstrap'], 'migrating is recorded last');
});

await test('cards too long for an account stay in the browser, and the person is told', async () => {
    const app = createApp([sampleCard, { ...sampleCard, id: 5, front: 'x'.repeat(501) }]);
    const toasts = [];
    app.showToast = text => toasts.push(text);
    const calls = mockFetch({ 'GET /me': { status: 200, body: { migratedFromLocalAt: null } } });
    app.auth = fakeAuth();
    await app.startAccountSession();
    assertEquals(calls.find(c => c.path === '/migrate').body.cards, [apiCard]);
    assert(/^1 card is too long/.test(toasts[0]), toasts[0]);
    assertEquals(JSON.parse(localStorage.getItem('flashcards')).length, 2, 'browser copy kept');
});

await test('a refused token is renewed once, and the change goes through', async () => {
    localStorage.clear();
    const renewals = [];
    const api = new ApiClient('https://api.test', async renew => { renewals.push(renew); return renew ? 'new' : 'old'; });
    const adapter = new ApiStorageAdapter(api, 'auth0|alice');
    const calls = mockFetch({ 'POST /cards': c => (c.headers.Authorization === 'Bearer new' ? { status: 201, body: {} } : { status: 401, body: {} }) });
    assertEquals(await adapter.createCard(sampleCard, [sampleCard]), true);
    assertEquals(calls.length, 2);
    assertEquals(renewals, [false, true]);
});

await test('an expired sign-in keeps the changes, asks for sign-in, and sends them afterwards', async () => {
    const expired = Object.assign(new Error('Unknown or invalid refresh token.'), { error: 'invalid_grant' });
    for (const how of ['token', '401']) {
        const app = createApp([]);
        let ended = false;
        const answer = () => (ended && how === '401' ? { status: 401, body: { error: 'Invalid token' } } : { status: 200, body: {} });
        mockFetch({
            'GET /me': { status: 200, body: { migratedFromLocalAt: '2026-11-01T00:00:00.000Z' } },
            'GET /bootstrap': { status: 200, body: { cards: [], preferences: {} } },
            'POST *': answer,
            'PUT *': answer
        });
        const auth = fakeAuth();
        auth.getToken = async () => { if (ended && how === 'token') throw expired; return 'tok-123'; };
        app.auth = auth;
        await app.startAccountSession();
        ended = true;
        app.addCard('Да', 'Yes', 'Basics');
        assertEquals(await app.storage.flush(), false, how);
        assertEquals(app.storage.queue.map(op => op.kind), ['deck', 'card'], 'the card and its new deck are still waiting');
        assertEquals(app.storage.retryTimer, null, 'no pointless retries');
        assertEquals(app.syncStatus.state, 'signin');
        assertEquals(mockDOM['sync-banner'].style.display, '');
        assertEquals(mockDOM['sync-banner-text'].textContent, 'Sign-in expired');
        assertEquals(mockDOM['sync-retry-btn'].textContent, 'Sign in');

        ended = false;
        assertEquals(await app.resyncAccount(), true);
        assertEquals(app.storage.pendingCount, 0);
        assertEquals(mockDOM['sync-banner'].style.display, 'none');
    }
});

await test('opening the app with an expired sign-in asks for sign-in, but no network does not', async () => {
    for (const [error, state] of [[Object.assign(new Error('gone'), { error: 'missing_refresh_token' }), 'signin'], [new TypeError('Failed to fetch'), 'offline']]) {
        const app = createApp([]);
        mockFetch();
        app.auth = fakeAuth();
        app.auth.getToken = async () => { throw error; };
        await quietly(() => app.startAccountSession());
        assertEquals(app.syncStatus.state, state);
    }
});

await test('a change the API refuses is reported, unless it was already settled', async () => {
    for (const [status, reported] of [[400, 1], [413, 1], [404, 0], [409, 0]]) {
        localStorage.clear();
        const rejected = [];
        mockFetch({ 'POST /cards': { status, body: { error: 'no' } } });
        const adapter = new ApiStorageAdapter(new ApiClient('https://api.test', async () => 't'), 'a', () => {}, e => rejected.push(e.message));
        await quietly(() => adapter.createCard(sampleCard, [sampleCard]));
        assertEquals(rejected.length, reported, `status ${status}`);
    }
});

// A signed-in app with one card, ready to delete its account
async function signedInApp(routes = {}) {
    const app = createApp([]);
    const calls = mockFetch({
        'GET /me': { status: 200, body: { migratedFromLocalAt: '2026-11-01T00:00:00.000Z' } },
        'GET /bootstrap': { status: 200, body: { cards: [apiCard], studySessions: [], preferences: {}, people: ['Maria'] } },
        ...routes
    });
    app.auth = fakeAuth();
    await app.startAccountSession();
    calls.length = 0;
    return { app, calls };
}
const accountKeys = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter(key => key.startsWith('account:'));

await test('deleting the account clears this browser\'s copy and ends the sign-in', async () => {
    const { app, calls } = await signedInApp({ 'DELETE /me': { status: 200, body: { deleted: true, loginDeleted: true } } });
    await app.deleteAccount();
    assertEquals(calls, [], 'nothing happens without the confirmation open');
    app.openDeleteAccount();
    assert(/cannot be undone/.test(mockDOM['account-sheet-body'].innerHTML));
    app.deleteCardWithUndo(sampleCard.id); // still waiting on its Undo message
    await app.deleteAccount();
    assertEquals(calls[calls.length - 1].path, '/me', 'the deletion is the last request');
    assertEquals(app.account, null);
    assertEquals(app.storage.isRemote, false);
    assertEquals(app.auth.calls.forget, 1);
    assertEquals(accountKeys(), []);
    assertEquals(app.accountSheet, { state: 'done', loginDeleted: true });
    assert(!/could not be removed/.test(mockDOM['account-sheet-body'].innerHTML));
    app.closeAccountSheet();
    assertEquals(app.auth.calls.logout, 1);
});

await test('when the login could not be removed, the person is told', async () => {
    const { app } = await signedInApp({ 'DELETE /me': { status: 200, body: { deleted: true, loginDeleted: false } } });
    app.openDeleteAccount();
    await app.deleteAccount();
    assert(/login could not be removed/.test(mockDOM['account-sheet-body'].innerHTML));
});

await test('a deletion that fails leaves the account as it was', async () => {
    for (const [answer, message] of [[new TypeError('Failed to fetch'), /Check your connection/], [{ status: 401, body: {} }, /sign-in has expired/]]) {
        const { app } = await signedInApp({ 'DELETE /me': () => answer });
        app.openDeleteAccount();
        await quietly(() => app.deleteAccount());
        assertEquals(app.accountSheet.state, 'ask');
        assert(message.test(app.accountSheet.error), app.accountSheet.error);
        assertEquals(app.cards.length, 1);
        assertEquals(app.storage.isRemote, true);
        assert(accountKeys().length > 0, 'cached copy kept');
    }
});

await test('card text that is too long is refused by the form, for new cards and edits', async () => {
    const app = createApp([sampleCard]);
    const fill = (front, back) => {
        document.getElementById('bulgarian-input').value = front;
        document.getElementById('english-input').value = back;
        app.formTopic = 'Greetings';
        app.newTopicOpen = false;
    };
    fill('x'.repeat(501), 'Hello');
    assertEquals(app.saveCardForm(), null);
    assert(/at most 500/.test(app.cardFormError), app.cardFormError);
    app.startEditCard(sampleCard.id);
    fill('Здравей', 'x'.repeat(501));
    assertEquals(app.saveCardForm(), null);
    assertEquals(app.cards, [sampleCard], 'nothing changed');
    fill('Здравей', 'x'.repeat(500));
    assert(app.saveCardForm(), '500 is fine');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
})();
