// Tests CSV parsing, export, and import against the real FlashcardApp in ../app.js
const { createApp, captureAlerts, captureToasts, test, assert, assertEquals, finish } = require('./real-app.js');

// Results show as in-app messages; alert() must never be called
const alerts = captureAlerts();
const toasts = captureToasts();

// Capture the CSV that exportCards() hands to Blob
let exported = null;
global.Blob = function (parts, options) {
    exported = { text: parts.join(''), type: options.type };
};

// Synchronous FileReader: the "file" is just { text }
global.FileReader = function () {
    this.readAsText = (file) => this.onload({ target: { result: file.text } });
};

function importCsv(app, text, replace = false) {
    toasts.length = 0;
    app.importCards({ text }, replace);
    assertEquals(alerts, [], 'no alert()');
}

function cardFields(app) {
    return app.cards.map(c => [c.back, c.front, c.category]);
}

// --- parseCSV ---

test('parseCSV: simple rows', () => {
    const app = createApp();
    assertEquals(app.parseCSV('a,b,c\nd,e,f'), [['a', 'b', 'c'], ['d', 'e', 'f']]);
});

test('parseCSV: quoted field with comma', () => {
    const app = createApp();
    assertEquals(app.parseCSV('"Hello, world",Здравей'), [['Hello, world', 'Здравей']]);
});

test('parseCSV: escaped quotes inside quoted field', () => {
    const app = createApp();
    assertEquals(app.parseCSV('"say ""hi""",x'), [['say "hi"', 'x']]);
});

test('parseCSV: newline inside quoted field stays in the field', () => {
    const app = createApp();
    assertEquals(app.parseCSV('"line1\nline2",x\ny,z'), [['line1\nline2', 'x'], ['y', 'z']]);
});

test('parseCSV: handles \\r\\n line endings', () => {
    const app = createApp();
    assertEquals(app.parseCSV('a,b\r\nc,d\r\n'), [['a', 'b'], ['c', 'd']]);
});

test('parseCSV: last row without trailing newline is kept', () => {
    const app = createApp();
    assertEquals(app.parseCSV('a,b\nc,d'), [['a', 'b'], ['c', 'd']]);
});

test('parseCSV: skips blank rows and trims unquoted fields', () => {
    const app = createApp();
    assertEquals(app.parseCSV('a , b\n\n  ,  \nc,d\n\n'), [['a', 'b'], ['c', 'd']]);
});

test('parseCSV: empty input gives no rows', () => {
    const app = createApp();
    assertEquals(app.parseCSV(''), []);
});

test('parseCSV: empty middle field is preserved', () => {
    const app = createApp();
    assertEquals(app.parseCSV('a,,c'), [['a', '', 'c']]);
});

// --- escapeCsvField ---

test('escapeCsvField: only quotes fields that need it', () => {
    const app = createApp();
    assertEquals(app.escapeCsvField('plain'), 'plain');
    assertEquals(app.escapeCsvField('a,b'), '"a,b"');
    assertEquals(app.escapeCsvField('say "hi"'), '"say ""hi"""');
    assertEquals(app.escapeCsvField('a\nb'), '"a\nb"');
});

// --- exportCards ---

test('exportCards: says so and exports nothing when there are no cards', () => {
    const app = createApp();
    exported = null;
    toasts.length = 0;
    app.exportCards();
    assertEquals(toasts, ['No cards to back up yet']);
    assertEquals(alerts, []);
    assert(exported === null, 'Should not create a CSV');
});

test('exportCards: writes a header, then front, back, topic and deck per line', () => {
    const app = createApp();
    app.addCard('Здравей', 'Hello', 'Greetings');
    app.addCard('Да', 'Yes', '');
    app.exportCards();
    assertEquals(exported.text.split('\n'), ['Front,Back,Topic,Deck', 'Здравей,Hello,Greetings,Bulgarian', 'Да,Yes,,Bulgarian']);
    assert(exported.type.startsWith('text/csv'), 'Should be a CSV blob');
});

// --- importCards ---

test('importCards: a backup with a header fills each deck it names, making the missing ones', () => {
    const app = createApp();
    importCsv(app, '\uFEFFFront,Back,Topic,Deck\nЗдравей,Hello,Greetings,Bulgarian\n7 × 8,56,7 times table,Math\nHola,Hello,Greetings,Spanish');
    assertEquals(app.decks.map(d => [d.name, d.type, d.front.name]),
        [['Bulgarian', 'language', 'Bulgarian'], ['Math', 'math', 'Question'], ['Spanish', 'language', 'Spanish']]);
    assertEquals(app.cards.map(c => c.front), ['Здравей', '7 × 8', 'Hola']);
});

test('importCards: replacing from an older file only replaces the open deck', () => {
    const app = createApp();
    importCsv(app, 'Front,Back,Topic,Deck\nДа,Yes,,Bulgarian\n2 + 2,4,,Math');
    importCsv(app, 'No,Не', true);
    assertEquals(app.cards.map(c => c.front), ['2 + 2', 'Не']);
});

test('importCards: reads english, bulgarian, category columns', () => {
    const app = createApp();
    importCsv(app, 'Hello,Здравей,Greetings\nYes,Да');
    assertEquals(cardFields(app), [['Hello', 'Здравей', 'Greetings'], ['Yes', 'Да', '']]);
    assertEquals(toasts, ['Added 2 cards from the file']);
});

test('importCards: merge keeps existing cards and skips case-insensitive duplicates', () => {
    const app = createApp();
    app.addCard('Здравей', 'Hello', 'Greetings');
    importCsv(app, 'HELLO,здравей,greetings\nYes,Да,');
    assertEquals(cardFields(app), [['Hello', 'Здравей', 'Greetings'], ['Yes', 'Да', '']]);
    assertEquals(toasts, ['Added 1 card from the file (1 already there)']);
});

test('importCards: same text in a different category is not a duplicate', () => {
    const app = createApp();
    app.addCard('Здравей', 'Hello', 'Greetings');
    importCsv(app, 'Hello,Здравей,Other');
    assertEquals(app.cards.length, 2);
});

test('importCards: leaves out cards that are too long and says how many', () => {
    const app = createApp([]);
    toasts.length = 0;
    importCsv(app, `Hello,Здравей,Greetings\n${'x'.repeat(501)},Да,Basics\nNo,Не,${'t'.repeat(101)}`);
    assertEquals(app.cards.map(card => card.back), ['Hello']);
    assertEquals(toasts, ['Added 1 card from the file. 2 left out for being too long.']);
    importCsv(app, `${'x'.repeat(501)},Да,Basics`);
    assertEquals(toasts[0], 'No cards added: 1 left out for being too long');
});

test('importCards: replace discards existing cards', () => {
    const app = createApp();
    app.addCard('Старо', 'Old', '');
    importCsv(app, 'New,Ново', true);
    assertEquals(cardFields(app), [['New', 'Ново', '']]);
    assertEquals(toasts, ['Replaced your cards with 1 card from the file']);
});

test('importCards: replace with a file of no usable cards keeps the cards you have', () => {
    const app = createApp();
    app.addCard('Старо', 'Old', '');
    importCsv(app, 'onlyone\n,Празно', true);
    assertEquals(cardFields(app), [['Old', 'Старо', '']]);
    assertEquals(toasts.length, 1);
});

test('importCards: merging a file whose cards are all there already says so', () => {
    const app = createApp();
    app.addCard('Да', 'Yes', '');
    importCsv(app, 'Yes,Да');
    assertEquals(app.cards.length, 1);
    assertEquals(toasts, ['No new cards: all 1 are already in your list']);
});

test('importCards: skips rows with fewer than 2 columns or blank fields', () => {
    const app = createApp();
    importCsv(app, 'onlyone\n,Празно\nEmpty,\nGood,Добре');
    assertEquals(cardFields(app), [['Good', 'Добре', '']]);
});

test('importCards: empty file says so and leaves cards untouched', () => {
    const app = createApp();
    app.addCard('Да', 'Yes', '');
    importCsv(app, '');
    assertEquals(toasts, ['That file has no cards in it']);
    assertEquals(app.cards.length, 1);
});

test('importCards: imported cards are saved to storage and get unique ids', () => {
    const app = createApp();
    importCsv(app, 'A,а\nB,б\nC,в');
    assertEquals(JSON.parse(localStorage.getItem('flashcards')).length, 3);
    assertEquals(new Set(app.cards.map(c => c.id)).size, 3, 'ids should be unique');
});

test('importCards: cards added right after an import never reuse an imported id', () => {
    const app = createApp();
    app.addCard('а', 'a');
    importCsv(app, Array.from({ length: 50 }, (_, i) => `E${i},Б${i}`).join('\n'));
    app.addCard('г', 'd');
    app.addCard('д', 'e');
    assertEquals(new Set(app.cards.map(c => c.id)).size, app.cards.length, 'ids should be unique');
});

test('importCards: ids stay unique when importing into a deck that already has later ids', () => {
    const app = createApp();
    app.addCard('а', 'a');
    importCsv(app, 'B,б\nC,в');
    importCsv(app, 'D,г\nE,д');
    assertEquals(new Set(app.cards.map(c => c.id)).size, app.cards.length, 'ids should be unique');
});

// --- round trip ---

test('export then import round-trips tricky text', () => {
    const source = createApp();
    source.addCard('Здравей, свят', 'Hello, world', 'Greet,ings');
    source.addCard('Той каза "да"', 'He said "yes"', '');
    source.addCard('Два\nреда', 'Two\nlines', 'Multi');
    source.exportCards();

    const target = createApp();
    importCsv(target, exported.text, true);
    assertEquals(cardFields(target), cardFields(source));
});

finish();
