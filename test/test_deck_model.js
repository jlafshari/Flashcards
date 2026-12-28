// Decks in the data model: converting what was saved before they existed, and keeping them apart
const { createApp, assert, assertEquals, test, finish } = require('./real-app.js');

const oldCard = { id: 1, bulgarian: 'Да', english: 'Yes', category: 'Basics', createdAt: '2026-01-01T00:00:00.000Z', buried: false };

test('cards saved before decks move into a Bulgarian deck under the new side names', () => {
    const app = createApp([oldCard]);
    assertEquals(app.cards.map(c => [c.front, c.back, c.deckId]), [['Да', 'Yes', 'bulgarian']]);
    assert(!('bulgarian' in app.cards[0]), 'old name removed');
    assertEquals(app.decks.map(d => d.name), ['Bulgarian']);
    assert(!localStorage.getItem('flashcards').includes('"english"'), 'saved copy converted');
});

test('a saved bg-en / en-bg direction is renamed', () => {
    localStorage.clear();
    localStorage.setItem('flashcards', '[]');
    localStorage.setItem('studyDirection', 'en-bg');
    assertEquals(new FlashcardApp().direction, 'back-front');
});

test('changes still waiting to sync are converted when the app loads', () => {
    localStorage.clear();
    localStorage.setItem('account:a:pendingOps', JSON.stringify([
        { kind: 'card', method: 'POST', path: '/cards', body: { clientId: 1, bulgarian: 'Да', english: 'Yes' } },
        { kind: 'card', method: 'PATCH', path: '/cards/1', body: { english: 'Yeah' } }
    ]));
    const [created, patched] = new ApiStorageAdapter(new ApiClient('https://api.test', async () => 't'), 'a').queue;
    assertEquals([created.body.front, created.body.back, created.body.deckId], ['Да', 'Yes', 'bulgarian']);
    assertEquals(patched.body, { english: 'Yeah', back: 'Yeah' });
});

test('only the open deck\'s cards are listed and studied', () => {
    const app = createApp([oldCard]);
    app.decks.push({ id: 'm', name: 'Math', type: 'math', front: { name: 'Question', code: '' }, back: { name: 'Answer', code: '' } });
    app.cards.push({ id: 2, deckId: 'm', front: '7 × 8', back: '56', category: '7 times table', buried: false });
    app.selectDeck('m');
    assertEquals(app.getFilteredCardsByCategory().map(c => c.id), [2]);
    assertEquals(app.getCategories(), ['7 times table']);
});

finish();
