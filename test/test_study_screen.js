// Phase 3: summary screen, keeping a session across tabs, and the Family members screen
const { createApp, captureAlerts, test, assert, assertEquals, finish } = require('./real-app.js');

const alerts = captureAlerts();

function sessionApp(count = 3) {
    const app = createApp();
    for (let i = 1; i <= count; i++) app.addCard(`б${i}`, `e${i}`);
    return app;
}

test('finishing a session shows the summary instead of an alert', () => {
    const app = sessionApp(3);
    app.startSession();
    app.markEasy();
    app.markForReview(); // card 2 goes to the end of the deck
    app.markEasy();      // card 3
    app.markEasy();      // card 2 again: the last card
    assertEquals(app.inSession, false);
    assertEquals(alerts.length, 0);
    assertEquals(app.summary.user, 'Guest');
    assertEquals(app.summary.gotIt, 2);
    assertEquals(app.summary.toPractice, 1);
    assertEquals(app.summary.missedCards.map(c => c.english), ['e2']);
});

test('the last card counts when Got it ends the session', () => {
    const app = sessionApp(3);
    app.startSession();
    app.sessionStartTime -= 60000; // sessions with no time in them are not recorded
    app.markEasy();
    app.markEasy();
    app.markEasy();
    assertEquals(app.inSession, false);
    assertEquals(app.reviewedToday, 3);
    assertEquals(app.storage.getItem('reviewedToday'), '3');
    assertEquals(app.studySessions[0].cards, 3);
});

test('practising the missed cards starts a session on just those cards', () => {
    const app = sessionApp(3);
    app.startSession();
    app.markEasy();
    app.markForReview();
    app.markEasy();
    app.markEasy();
    app.practiceMissed();
    assertEquals(app.inSession, true);
    assertEquals(app.summary, null);
    assertEquals(app.sessionCards.map(c => c.english), ['e2']);
});

test('back to start clears the summary', () => {
    const app = sessionApp(1);
    app.startSession();
    app.markEasy();
    assert(app.summary, 'summary shown');
    app.backToStart();
    assertEquals(app.summary, null);
});

test('leaving the study tab keeps the session and stops its clock', () => {
    const app = sessionApp(3);
    app.startSession();
    app.markForReview();
    app.switchTab('manage');
    assertEquals(app.inSession, true);
    assertEquals(app.reviewQueue.length, 1, 'the review queue survives');
    assert(app.sessionPauseStart !== null, 'clock paused');
    app.switchTab('study');
    assertEquals(app.inSession, true);
    assertEquals(app.sessionPauseStart, null, 'clock running again');
});

test('the card limit can be set to 5, 10, 20 or all', () => {
    const app = sessionApp(2);
    app.setCardLimit(5);
    assertEquals(app.cardLimit, 5);
    assertEquals(JSON.parse(JSON.stringify(app.collectPreferences())).cardLimit, 5);
    app.setCardLimit(null);
    assertEquals(app.collectPreferences().cardLimit, null);
});

test('initials come from the first and last word of a name', () => {
    const app = createApp();
    assertEquals(app.initialsFor('Maria'), 'M');
    assertEquals(app.initialsFor('maria lopez'), 'ML');
    assertEquals(app.initialsFor('Ана Мария Петрова'), 'АП');
});

test('adding a person does not switch away from the current one or end a session', () => {
    const app = sessionApp(2);
    app.startSession();
    assertEquals(app.addPerson(' Maria ').name, 'Maria');
    assertEquals(app.currentUser, 'Guest');
    assertEquals(app.inSession, true);
    assert(app.addPerson('MARIA').error, 'duplicate names (ignoring case) are refused');
    assert(app.addPerson('  ').error, 'blank names are refused');
    assert(app.addPerson('guest').error, 'Guest is already taken');
});

test('renaming a person updates their sessions and the current user', () => {
    const app = createApp();
    app.addUser('Maria');
    app.recordStudySession('Maria', 60, 3, Date.now());
    app.recordStudySession('Guest', 30, 1, Date.now());
    assertEquals(app.renameUser('Maria', 'Mia').name, 'Mia');
    assertEquals(app.users, ['Guest', 'Mia']);
    assertEquals(app.currentUser, 'Mia');
    assertEquals(app.studySessions.map(s => s.user), ['Mia', 'Guest']);
    assertEquals(JSON.parse(localStorage.getItem('studyUsers')), ['Guest', 'Mia']);
});

test('rename refuses Guest, blank names and names already used', () => {
    const app = createApp();
    app.addUser('Maria');
    app.addUser('Ivan');
    assert(app.renameUser('Guest', 'Someone').error, 'Guest is fixed');
    assert(app.renameUser('Maria', ' ').error);
    assert(app.renameUser('Maria', 'ivan').error);
    assertEquals(app.renameUser('Maria', 'MARIA').name, 'MARIA', 'a change of case alone is allowed');
});

test('removing a person keeps their time in the Everyone totals', () => {
    const app = createApp();
    app.addUser('Maria');
    app.recordStudySession('Maria', 600, 5, Date.now());
    app.setStatsUser('Maria');
    assertEquals(app.removeUser('Maria'), true);
    assertEquals(app.users, ['Guest']);
    assertEquals(app.currentUser, 'Guest');
    assertEquals(app.statsUser, '__all__');
    assertEquals(app.getStudyStats(7).totalSeconds, 600);
    assertEquals(app.removeUser('Guest'), false);
});

test('a rename or removal is sent to the account when signed in', () => {
    const app = createApp();
    const calls = [];
    const local = app.storage;
    app.storage = {
        isRemote: true,
        getItem: key => local.getItem(key),
        setItem: (key, value) => local.setItem(key, value),
        saveSessions: sessions => local.saveSessions(sessions),
        renamePerson: (from, to) => calls.push(['rename', from, to]),
        savePeople: people => calls.push(['people', people])
    };
    app.users = ['Guest', 'Maria'];
    app.renameUser('Maria', 'Mia');
    app.removeUser('Mia');
    assertEquals(calls, [['rename', 'Maria', 'Mia'], ['people', []]]);
});

finish();
