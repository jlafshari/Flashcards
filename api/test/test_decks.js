import { test, assert, assertEquals, finish, makeApp, sampleCard } from './helpers.js';

const { request, repo, raw } = await makeApp();

const math = {
    name: 'Math', type: 'math', front: { name: 'Question' }, back: { name: 'Answer' },
    createdAt: '2026-02-01T00:00:00.000Z'
};
const card = (clientId, extra = {}) => ({
    clientId, front: '7 × 8', back: '56', deckId: 'd-math', category: '', createdAt: '2026-02-01T00:00:00.000Z', ...extra
});
const state = async (token = 'alice') => (await request('GET', '/bootstrap', { token })).json;

// A card stored the way it was before decks: old side names and no deckId
async function insertOldCard(userId, clientId) {
    const { clientId: _c, ...rest } = sampleCard();
    if (repo.db) await repo.cards.insertOne({ userId, clientId, ...rest });
    else repo.cards.push({ userId, clientId, ...rest });
}

await test('bootstrap renames old cards in storage and lists a Bulgarian deck for them', async () => {
    await insertOldCard('auth0|alice', 1);
    const result = await state();
    assertEquals(result.cards[0].front, 'Здравей');
    assertEquals(result.cards[0].back, 'Hello');
    assertEquals(result.cards[0].deckId, 'bulgarian');
    assertEquals(result.cards[0].bulgarian, 'Здравей', 'old name still sent');
    assertEquals(result.decks.map(d => [d.id, d.name, d.front.code]), [['bulgarian', 'Bulgarian', 'bg-BG']]);

    const [stored] = await raw.cards();
    assertEquals(stored.front, 'Здравей');
    assert(!('bulgarian' in stored) && !('english' in stored), 'old fields removed');
});

await test('a patch with old names on an unmigrated card leaves one set of names', async () => {
    await insertOldCard('auth0|alice', 2);
    const res = await request('PATCH', '/cards/2', { token: 'alice', body: { english: 'Hi' } });
    assertEquals(res.status, 200);
    assertEquals([res.json.front, res.json.back], ['Здравей', 'Hi']);
    const stored = (await raw.cards()).find(c => c.clientId === 2);
    assert(!('english' in stored), 'old field removed');
});

await test('PUT /decks/:id creates and renames a deck, and rejects bad ones', async () => {
    let res = await request('PUT', '/decks/d-math', { token: 'alice', body: math });
    assertEquals(res.status, 200);
    assertEquals(res.json.front, { name: 'Question', code: '' });

    res = await request('PUT', '/decks/d-math', { token: 'alice', body: { ...math, name: 'Sums' } });
    assertEquals((await state()).decks.map(d => d.name), ['Bulgarian', 'Sums']);
    assertEquals((await state('bob')).decks, [], 'decks are per account');

    res = await request('PUT', '/decks/d-x', { token: 'alice', body: { ...math, type: 'history' } });
    assertEquals(res.status, 400);
    res = await request('PUT', '/decks/bad.id', { token: 'alice', body: math });
    assertEquals(res.status, 400);
});

await test('replacing one deck leaves the others; an old client only replaces the Bulgarian one', async () => {
    await request('POST', '/cards', { token: 'alice', body: card(10) });
    await request('POST', '/cards/bulk', { token: 'alice', body: { cards: [card(11)], replace: true, deckId: 'd-math' } });
    assertEquals((await state()).cards.map(c => c.clientId).sort((a, b) => a - b), [1, 2, 11]);

    await request('POST', '/cards/bulk', { token: 'alice', body: { cards: [sampleCard({ clientId: 3 })], replace: true } });
    assertEquals((await state()).cards.map(c => c.clientId).sort((a, b) => a - b), [3, 11]);

    await request('POST', '/cards/bulk', { token: 'alice', body: { cards: [card(12)], replace: true, allDecks: true } });
    assertEquals((await state()).cards.map(c => c.clientId), [12]);
});

await test('DELETE /decks/:id removes the deck and its cards only', async () => {
    await request('POST', '/cards', { token: 'alice', body: sampleCard({ clientId: 20 }) });
    let res = await request('DELETE', '/decks/d-math', { token: 'bob' });
    assertEquals(res.status, 404);

    res = await request('DELETE', '/decks/d-math', { token: 'alice' });
    assertEquals(res.status, 204);
    const result = await state();
    assertEquals(result.cards.map(c => c.clientId), [20]);
    assertEquals(result.decks.map(d => d.id), ['bulgarian']);

    await insertOldCard('auth0|alice', 21);
    res = await request('DELETE', '/decks/bulgarian', { token: 'alice' });
    assertEquals(res.status, 204, 'the default deck can be deleted, unmigrated cards included');
    assertEquals((await state()).cards, []);
    assertEquals((await state()).decks, []);
});

await test('POST /migrate uploads decks once, and preferences keep the open deck', async () => {
    const body = {
        decks: [{ ...math, id: 'd-math' }, { id: 'broken' }], cards: [card(30)],
        preferences: { deck: 'd-math', studyDirection: 'en-bg' }
    };
    let res = await request('POST', '/migrate', { token: 'bob', body });
    assertEquals(res.json.imported.decks, 1);
    assertEquals([res.json.preferences.deck, res.json.preferences.studyDirection], ['d-math', 'back-front']);
    res = await request('POST', '/migrate', { token: 'bob', body });
    assertEquals(res.json.imported.decks, 0);
});

await finish();
