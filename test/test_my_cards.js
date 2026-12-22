// Tests the My cards tab against the real FlashcardApp in ../app.js: search, topic chips,
// the add/edit form, skipping, delete with Undo, and when the API hears about a delete.
const { createApp, captureAlerts, captureToasts, test, assert, assertEquals, finish, mockDOM } = require('./real-app.js');

const alerts = captureAlerts();
const toasts = captureToasts();

// Timers wait until the test runs them, so the Undo window can be stepped through
let timers = [];
global.setTimeout = (fn) => { timers.push(fn); return timers.length; };
global.clearTimeout = (id) => { if (id) timers[id - 1] = null; };
function runTimers() {
    const due = timers;
    timers = [];
    due.forEach(fn => fn && fn());
}

function setFormInputs(bulgarian, english) {
    mockDOM['bulgarian-input'].value = bulgarian;
    mockDOM['english-input'].value = english;
}

function visible(app) {
    return app.getVisibleCards().map(card => card.english);
}

// A storage that records what would be sent to the API
function recordDeletes(app) {
    const deletes = [];
    const original = app.storage.deleteCard.bind(app.storage);
    app.storage.deleteCard = (id, cards) => {
        deletes.push(id);
        return original(id, cards);
    };
    return deletes;
}

function deck() {
    const app = createApp();
    app.addCard('Здравей', 'Hello', 'Greetings');
    app.addCard('Благодаря', 'Thank you', 'Basic Phrases');
    app.addCard('Добро утро', 'Good morning', 'Greetings');
    app.addCard('Как си?', 'How are you?', '');
    timers = [];
    toasts.length = 0;
    return app;
}

// --- finding cards ---

test('search matches the Bulgarian or the English, ignoring case', () => {
    const app = deck();
    app.cardSearch = 'GOOD';
    assertEquals(visible(app), ['Good morning']);
    app.cardSearch = 'благ';
    assertEquals(visible(app), ['Thank you']);
    app.cardSearch = '   ';
    assertEquals(visible(app).length, 4);
});

test('a topic chip filters the list, and works with the search', () => {
    const app = deck();
    app.cardsTopic = 'Greetings';
    assertEquals(visible(app), ['Hello', 'Good morning']);
    app.cardSearch = 'hel';
    assertEquals(visible(app), ['Hello']);
    app.cardsTopic = '';
    app.cardSearch = '';
    assertEquals(visible(app), ['How are you?'], 'the No topic chip shows cards without one');
});

test('the My cards topic does not change the topics picked for studying', () => {
    const app = deck();
    app.cardsTopic = 'Greetings';
    app.updateManageTab();
    assertEquals(app.activeCategories, []);
});

test('the topic filter goes back to All when its last card is deleted', () => {
    const app = deck();
    app.cardsTopic = 'Basic Phrases';
    app.deleteCard(app.cards.find(c => c.english === 'Thank you').id);
    assertEquals(app.cardsTopic, null);
});

test('the count shows how many cards there are and how many are skipped', () => {
    const app = deck();
    app.buryCard(app.cards[0].id);
    app.updateManageTab();
    assertEquals(mockDOM['card-count'].textContent, '4 cards · 1 skipped');
});

// --- the add/edit form ---

test('Save card adds the card with the picked topic and closes the panel', () => {
    const app = deck();
    app.openAddCard();
    assertEquals(app.cardFormOpen, true);
    app.formTopic = 'Greetings';
    setFormInputs(' Довиждане ', ' Goodbye ');
    app.saveCardForm(false);
    const card = app.cards[app.cards.length - 1];
    assertEquals([card.bulgarian, card.english, card.category], ['Довиждане', 'Goodbye', 'Greetings']);
    assertEquals(app.cardFormOpen, false);
    assertEquals(mockDOM['bulgarian-input'].value, '', 'the form is cleared');
    assertEquals(toasts, ['Card added']);
});

test('Save and add another keeps the panel open and the topic picked', () => {
    const app = deck();
    app.openAddCard();
    app.formTopic = 'Greetings';
    setFormInputs('Да', 'Yes');
    app.saveCardForm(true);
    assertEquals(app.cardFormOpen, true);
    assertEquals(app.formTopic, 'Greetings');
    assertEquals(mockDOM['english-input'].value, '');
});

test('a typed new topic is used instead of the picked chip', () => {
    const app = deck();
    app.openAddCard();
    app.formTopic = 'Greetings';
    app.newTopicOpen = true;
    mockDOM['category-input'].value = ' Food ';
    setFormInputs('Хляб', 'Bread');
    app.saveCardForm(false);
    assertEquals(app.cards[app.cards.length - 1].category, 'Food');
    assertEquals(app.newTopicOpen, false);
    assert(app.getCategories().includes('Food'), 'the new topic becomes a chip');
});

test('opening Add a card while a topic is filtered picks that topic', () => {
    const app = deck();
    app.cardsTopic = 'Basic Phrases';
    app.openAddCard();
    assertEquals(app.formTopic, 'Basic Phrases');
});

test('empty fields show an error on the form instead of an alert', () => {
    const app = deck();
    app.openAddCard();
    setFormInputs('Да', '');
    const before = app.cards.length;
    app.saveCardForm(false);
    assertEquals(app.cards.length, before);
    assertEquals(app.cardFormError, 'Fill in both the Bulgarian and the English.');
    assertEquals(mockDOM['card-form-error'].hidden, false);
    assertEquals(alerts, []);
});

test('a card cannot be saved without a topic', () => {
    const app = deck();
    app.openAddCard();
    app.formTopic = '';
    setFormInputs('Да', 'Yes');
    const before = app.cards.length;
    assertEquals(app.saveCardForm(false), null);
    assertEquals(app.cards.length, before, 'nothing is added');
    assertEquals(app.cardFormError, 'Choose a topic for this card.');
    assertEquals(mockDOM['card-form-error'].textContent, 'Choose a topic for this card.');
    assertEquals(mockDOM['card-form-error'].hidden, false);
    assertEquals(app.cardFormOpen, true, 'the panel stays open');
    assertEquals(mockDOM['bulgarian-input'].value, 'Да', 'what was typed is kept');
});

test('an empty new topic name is not accepted as a topic', () => {
    const app = deck();
    app.openAddCard();
    app.formTopic = 'Greetings';
    app.newTopicOpen = true;
    mockDOM['category-input'].value = '   ';
    setFormInputs('Да', 'Yes');
    const before = app.cards.length;
    app.saveCardForm(false);
    assertEquals(app.cards.length, before);
    assertEquals(app.cardFormError, 'Type a name for the new topic.');
});

test('editing a card that has no topic needs one before it saves', () => {
    const app = deck();
    const card = app.cards.find(c => c.english === 'How are you?');
    app.startEditCard(card.id);
    setFormInputs('Как си?', 'How are you doing?');
    app.saveCardForm();
    assertEquals(card.english, 'How are you?', 'unchanged until a topic is picked');
    assertEquals(app.editingCardId, card.id, 'still editing');
    app.formTopic = 'Questions';
    app.saveCardForm();
    assertEquals([card.english, card.category], ['How are you doing?', 'Questions']);
});

test('with no topics yet the form opens the new topic field', () => {
    const app = createApp();
    app.openAddCard();
    assertEquals(app.newTopicOpen, true);
    mockDOM['category-input'].value = 'Food';
    setFormInputs('Хляб', 'Bread');
    app.saveCardForm(false);
    assertEquals(app.cards.map(c => c.category), ['Food']);
});

test('editing a card fills the form, and Save changes updates it without adding one', () => {
    const app = deck();
    const card = app.cards[0];
    app.startEditCard(card.id);
    assertEquals(app.cardFormOpen, true);
    assertEquals(mockDOM['bulgarian-input'].value, 'Здравей');
    assertEquals(app.formTopic, 'Greetings');
    app.formTopic = 'Basic Phrases';
    setFormInputs('Здрасти', 'Hi');
    app.saveCardForm();
    assertEquals([card.bulgarian, card.english, card.category], ['Здрасти', 'Hi', 'Basic Phrases']);
    assertEquals(app.cards.length, 4);
    assertEquals(app.editingCardId, null);
    assertEquals(toasts, ['Card updated']);
});

test('cancelling an edit leaves the card unchanged', () => {
    const app = deck();
    const card = app.cards[0];
    app.startEditCard(card.id);
    setFormInputs('x', 'y');
    app.cancelEdit();
    assertEquals(card.english, 'Hello');
    assertEquals(app.editingCardId, null);
    assertEquals(mockDOM['bulgarian-input'].value, '');
});

// --- skipping ---

test('Skip for now and Bring back into study toggle the card and say so', () => {
    const app = deck();
    const card = app.cards[0];
    app.toggleSkip(card.id);
    assertEquals(card.buried, true);
    app.toggleSkip(card.id);
    assertEquals(card.buried, false);
    assertEquals(toasts, ['Card skipped for now', 'Card is back in study']);
});

test('the phone actions panel edits, skips and deletes the card it was opened for', () => {
    const app = deck();
    const card = app.cards[1];
    app.openSheet('actions', card.id);
    app.handleSheetAction('skip');
    assertEquals(card.buried, true);
    assertEquals(app.sheet, null, 'the panel closes');
    app.openSheet('actions', card.id);
    app.handleSheetAction('edit');
    assertEquals(app.editingCardId, card.id);
    assertEquals(app.sheet, null);
    app.cancelEdit();
    app.openSheet('actions', card.id);
    app.handleSheetAction('delete');
    assert(!app.cards.includes(card), 'the card is gone');
});

// --- delete with Undo ---

test('delete removes the card at once but tells the API only when the message goes', () => {
    const app = deck();
    const deletes = recordDeletes(app);
    const card = app.cards[1];
    app.deleteCardWithUndo(card.id);
    assert(!app.cards.includes(card), 'removed from the list straight away');
    assert(!JSON.parse(localStorage.getItem('flashcards')).some(c => c.id === card.id), 'and from the saved copy');
    assertEquals(deletes, [], 'not sent yet');
    assertEquals(toasts, ['Card deleted']);
    runTimers();
    assertEquals(deletes, [card.id], 'sent once the message has gone');
    assertEquals(app.pendingDelete, null);
});

test('Undo puts the card back where it was and nothing is sent', () => {
    const app = deck();
    const deletes = recordDeletes(app);
    const order = app.cards.map(c => c.id);
    app.deleteCardWithUndo(order[1]);
    app.undoToast();
    assertEquals(app.cards.map(c => c.id), order);
    assertEquals(JSON.parse(localStorage.getItem('flashcards')).map(c => c.id), order);
    runTimers();
    assertEquals(deletes, []);
});

test('a second delete sends the first one straight away', () => {
    const app = deck();
    const deletes = recordDeletes(app);
    const [a, b] = app.cards;
    app.deleteCardWithUndo(a.id);
    app.deleteCardWithUndo(b.id);
    assertEquals(deletes, [a.id]);
    app.undoToast();
    assert(app.cards.includes(b), 'Undo brings back the latest one');
    assert(!app.cards.includes(a), 'the first stays deleted');
});

test('another message replacing the Undo message sends the delete', () => {
    const app = deck();
    const deletes = recordDeletes(app);
    const card = app.cards[0];
    app.deleteCardWithUndo(card.id);
    app.toggleSkip(app.cards[0].id);
    assertEquals(deletes, [card.id]);
});

test('account data arriving during the Undo window does not bring the card back', () => {
    const app = deck();
    const card = app.cards[0];
    app.deleteCardWithUndo(card.id);
    app.account = { id: 'acc', name: 'Family' };
    app.applyRemoteState({ cards: app.cards.concat([card]).map(c => ({ ...c, id: c.id })) });
    assert(!app.cards.some(c => c.id === card.id), 'still deleted');
    app.account = null;
});

test('deleting the card being edited closes the editor', () => {
    const app = deck();
    const card = app.cards[0];
    app.startEditCard(card.id);
    app.deleteCardWithUndo(card.id);
    assertEquals(app.editingCardId, null);
});

// --- Replace all my cards ---

test('Replace all my cards asks first, showing how many cards will go', () => {
    const app = deck();
    app.askReplace();
    assertEquals(app.sheet.kind, 'confirm');
    assert(mockDOM['cards-sheet-body'].innerHTML.includes('all 4 of your cards'), 'shows the count');
    assert(mockDOM['cards-sheet-body'].innerHTML.includes('Download a backup first'), 'suggests a backup');
    app.handleSheetAction('close');
    assertEquals(app.sheet, null);
    assertEquals(app.cards.length, 4, 'Cancel changes nothing');
});

test('Choose file in the confirmation opens the file picker in replace mode', () => {
    const app = deck();
    let clicked = 0;
    mockDOM['import-file-input'].click = () => { clicked++; };
    app.askReplace();
    app.handleSheetAction('choose-replace');
    assertEquals(clicked, 1);
    assertEquals(mockDOM['import-file-input'].dataset.mode, 'replace');
});

test('the My cards tab uses no alert() or confirm()', () => {
    const source = require('fs').readFileSync(require('path').join(__dirname, '../app.js'), 'utf8');
    assert(!/\balert\(/.test(source), 'no alert() in app.js');
    assert(!/\bconfirm\(/.test(source), 'no confirm() in app.js');
});

finish();
