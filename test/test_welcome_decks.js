// The welcome, starter and math decks, and switching, renaming and deleting decks
const { createApp, assert, assertEquals, test, finish } = require('./real-app.js');

function newBrowser() {
    localStorage.clear();
    return new FlashcardApp();
}

test('the welcome opens in a new browser, and not again once closed', () => {
    const app = newBrowser();
    assert(app.welcome && !app.welcome.reopened, 'opens on a first run');
    app.closeWelcome();
    assert(!new FlashcardApp().welcome, 'stays closed');
});

test('someone who already has cards does not get the welcome', () => {
    const app = createApp([{ id: 1, front: 'Да', back: 'Yes', category: '', createdAt: '2026-01-01T00:00:00.000Z' }]);
    assertEquals(app.welcome, null);
});

test('choosing Bulgarian makes a deck with the 10 starter cards in three topics', () => {
    const app = newBrowser();
    app.welcome.step = 'language';
    app.createWelcomeDeck();
    assertEquals(app.currentDeck().front, { name: 'Bulgarian', code: 'bg-BG' });
    assertEquals(app.deckCards().length, 10);
    assertEquals(app.getCategories(), ['Basic Phrases', 'Greetings', 'Questions']);
    assertEquals(new FlashcardApp().deckCards().length, 10, 'saved');
});

test('a typed language starts empty; a known one gets its speech code', () => {
    const app = newBrowser();
    Object.assign(app.welcome, { step: 'language', other: 'Klingon' });
    app.createWelcomeDeck();
    assertEquals([app.currentDeck().name, app.currentDeck().front.code, app.deckCards().length], ['Klingon', '', 0]);
    app.openWelcome(true);
    Object.assign(app.welcome, { step: 'language', other: 'amharic' });
    app.createWelcomeDeck();
    assertEquals(app.currentDeck().front, { name: 'Amharic', code: 'am-ET' });
});

test('both sides cannot be the same language', () => {
    const app = newBrowser();
    Object.assign(app.welcome, { step: 'language', back: 'Bulgarian' });
    assertEquals(app.createWelcomeDeck(), null);
    assertEquals(app.decks.length, 0);
});

test('each math operation adds 100 facts with a topic per number', () => {
    const app = newBrowser();
    Object.assign(app.welcome, { step: 'math', operations: new Set(['addition', 'subtraction', 'multiplication', 'division']) });
    app.createWelcomeDeck();
    assertEquals(app.deckCards().length, 400);
    assertEquals(app.getCategories().length, 40);
    const topic = name => app.deckCards().filter(c => c.category === name).map(c => `${c.front}=${c.back}`);
    assertEquals(topic('7 times table')[7], '7 × 8=56');
    assertEquals(topic('Taking away 3')[0], '4 − 3=1');
    assertEquals(topic('Dividing by 4')[2], '12 ÷ 4=3');
});

test('a math deck always shows the question first', () => {
    const app = newBrowser();
    app.setDirection('back-front');
    app.welcome.step = 'math';
    app.createWelcomeDeck();
    assertEquals(app.studyDirection(), 'front-back');
    assertEquals(app.direction, 'back-front', 'the language preference is kept');
});

test('changing decks resets the topics and ends the session', () => {
    const app = newBrowser();
    app.welcome.step = 'language';
    const bulgarian = app.createWelcomeDeck();
    app.openWelcome(true);
    app.welcome.step = 'math';
    app.createWelcomeDeck();
    app.setDeck(bulgarian.id);
    app.setActiveCategories(['Greetings']);
    app.startSession();
    app.setDeck(app.decks[1].id);
    assertEquals([app.inSession, app.activeCategories.length, app.getFilteredCardsByCategory().length], [false, 0, 100]);
});

test('deck names stay unique, and a second deck of a kind gets a number', () => {
    const app = newBrowser();
    app.welcome.step = 'math';
    app.createWelcomeDeck();
    app.openWelcome(true);
    app.welcome.step = 'math';
    app.createWelcomeDeck();
    assertEquals(app.decks.map(d => d.name), ['Math', 'Math 2']);
    assert(app.renameDeck(app.decks[1].id, 'math').error, 'clash refused');
    assertEquals(app.renameDeck(app.decks[1].id, ' Times ').name, 'Times');
});

test('deleting a deck removes its cards and leaves the others', () => {
    const app = newBrowser();
    app.welcome.step = 'language';
    const bulgarian = app.createWelcomeDeck();
    app.openWelcome(true);
    app.welcome.step = 'math';
    const math = app.createWelcomeDeck();
    app.deleteDeck(math.id);
    assertEquals([app.deckId, app.cards.length], [bulgarian.id, 10]);
    app.deleteDeck(bulgarian.id);
    assertEquals([app.deckId, app.cards.length, new FlashcardApp().decks.length], [null, 0, 0]);
});

finish();
