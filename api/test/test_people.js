import { test, assert, assertEquals, finish, makeApp, sampleSession } from './helpers.js';

const { request, raw } = await makeApp();

await test('GET /bootstrap has an empty people list for a new account', async () => {
    const res = await request('GET', '/bootstrap', { token: 'alice' });
    assertEquals(res.json.people, []);
});

await test('PUT /people stores the list, trimmed, and /bootstrap returns it', async () => {
    const res = await request('PUT', '/people', { token: 'alice', body: { people: [' Maria ', 'Ivan'] } });
    assertEquals(res.status, 200);
    assertEquals(res.json, { people: ['Maria', 'Ivan'] });
    const boot = await request('GET', '/bootstrap', { token: 'alice' });
    assertEquals(boot.json.people, ['Maria', 'Ivan']);
});

await test('PUT /people replaces the whole list, and each account has its own', async () => {
    await request('PUT', '/people', { token: 'bob', body: { people: ['Bob Jr'] } });
    await request('PUT', '/people', { token: 'alice', body: { people: ['Maria'] } });
    assertEquals((await request('GET', '/bootstrap', { token: 'alice' })).json.people, ['Maria']);
    assertEquals((await request('GET', '/bootstrap', { token: 'bob' })).json.people, ['Bob Jr']);
    await request('PUT', '/people', { token: 'alice', body: { people: [] } });
    assertEquals((await request('GET', '/bootstrap', { token: 'alice' })).json.people, [], 'can be emptied');
});

await test('PUT /people validates names like addUser(): non-empty, unique ignoring case, not Guest', async () => {
    const bad = [
        { people: 'Maria' },
        { people: [''] },
        { people: ['   '] },
        { people: [5] },
        { people: ['Maria', 'maria'] },
        { people: ['guest'] },
        { people: ['x'.repeat(101)] },
        { people: Array.from({ length: 51 }, (_, i) => `Person ${i}`) },
        {},
        []
    ];
    for (const body of bad) {
        const res = await request('PUT', '/people', { token: 'alice', body });
        assertEquals(res.status, 400, `rejects ${JSON.stringify(body).slice(0, 60)}`);
    }
});

await test('POST /people/rename changes the list and that person\'s sessions together', async () => {
    await request('PUT', '/people', { token: 'alice', body: { people: ['Maria', 'Ivan'] } });
    await request('POST', '/sessions', { token: 'alice', body: sampleSession({ clientId: 'a1', user: 'Maria' }) });
    await request('POST', '/sessions', { token: 'alice', body: sampleSession({ clientId: 'a2', user: 'Maria' }) });
    await request('POST', '/sessions', { token: 'alice', body: sampleSession({ clientId: 'a3', user: 'Ivan' }) });
    await request('POST', '/sessions', { token: 'alice', body: sampleSession({ clientId: 'a4' }) });
    await request('POST', '/sessions', { token: 'bob', body: sampleSession({ clientId: 'b1', user: 'Maria' }) });

    const res = await request('POST', '/people/rename', { token: 'alice', body: { from: 'Maria', to: 'Mariya' } });
    assertEquals(res.status, 200);
    assertEquals(res.json, { people: ['Mariya', 'Ivan'] }, 'keeps its place in the list');

    const boot = await request('GET', '/bootstrap', { token: 'alice' });
    assertEquals(boot.json.people, ['Mariya', 'Ivan']);
    const byId = Object.fromEntries(boot.json.studySessions.map(s => [s.clientId, s.user]));
    assertEquals(byId.a1, 'Mariya');
    assertEquals(byId.a2, 'Mariya');
    assertEquals(byId.a3, 'Ivan');
    assertEquals(byId.a4, 'Guest');

    const stored = await raw.sessions();
    assertEquals(stored.find(s => s.clientId === 'b1').user, 'Maria', 'another account\'s sessions are untouched');
});

await test('POST /people/rename may change only the letter case of a name', async () => {
    const res = await request('POST', '/people/rename', { token: 'alice', body: { from: 'Ivan', to: 'IVAN' } });
    assertEquals(res.status, 200);
    assertEquals(res.json.people, ['Mariya', 'IVAN']);
});

await test('POST /people/rename refuses a taken name, Guest, an unknown person and bad bodies', async () => {
    let res = await request('POST', '/people/rename', { token: 'alice', body: { from: 'Mariya', to: 'ivan' } });
    assertEquals(res.status, 409, 'name taken ignoring case');
    res = await request('POST', '/people/rename', { token: 'alice', body: { from: 'Guest', to: 'Someone' } });
    assertEquals(res.status, 400, 'Guest cannot be renamed');
    res = await request('POST', '/people/rename', { token: 'alice', body: { from: 'Mariya', to: 'Guest' } });
    assertEquals(res.status, 400, 'nobody can be renamed to Guest');
    res = await request('POST', '/people/rename', { token: 'alice', body: { from: 'Nobody', to: 'Someone' } });
    assertEquals(res.status, 404);
    res = await request('POST', '/people/rename', { token: 'alice', body: { from: 'Mariya', to: '  ' } });
    assertEquals(res.status, 400);
    res = await request('POST', '/people/rename', { token: 'alice', body: { from: 'Mariya' } });
    assertEquals(res.status, 400);
    res = await request('POST', '/people/rename', { token: 'bob', body: { from: 'Mariya', to: 'X' } });
    assertEquals(res.status, 404, 'bob has no Mariya');
    const boot = await request('GET', '/bootstrap', { token: 'alice' });
    assertEquals(boot.json.people, ['Mariya', 'IVAN'], 'nothing changed by the refused requests');
});

await test('removing a person from the list keeps their sessions', async () => {
    await request('PUT', '/people', { token: 'alice', body: { people: ['IVAN'] } });
    const boot = await request('GET', '/bootstrap', { token: 'alice' });
    assertEquals(boot.json.people, ['IVAN']);
    assert(boot.json.studySessions.some(s => s.user === 'Mariya'), 'Mariya\'s time still there');
});

await test('the people routes need a token', async () => {
    assertEquals((await request('PUT', '/people', { body: { people: [] } })).status, 401);
    assertEquals((await request('POST', '/people/rename', { body: { from: 'a', to: 'b' } })).status, 401);
});

await finish();
