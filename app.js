// Flashcard Application
// Data model and state management

const AVATAR_COUNT = 6; // Colours the round initials cycle through
const DEFAULT_USER = 'Guest';       // Profile used until someone adds their own name
const NEW_USER_OPTION = '__new__';  // Sentinel value of the "add a user" option in the picker
const ALL_USERS_OPTION = '__all__'; // Sentinel value of the "all users" option in the stats filter
const STUDY_HISTORY_DAYS = 365;     // How long finished sessions are kept

// Optional account backend. config.js sets window.FLASHCARDS_CONFIG with the Auth0 tenant and
// the API URL; without it the app runs exactly as before, saving only to this browser.
const APP_CONFIG = (typeof window !== 'undefined' && window.FLASHCARDS_CONFIG) || {};
const ACCOUNT_CACHE_PREFIX = 'account:'; // localStorage keys for a signed-in account's cached copy
const PENDING_OPS_KEY = 'pendingOps';    // Changes not yet accepted by the API
const RETRY_BASE_MS = 5000;
const RETRY_MAX_MS = 60000;
const MAX_REQUEST_BYTES = 400000;        // Longer card lists are sent in parts; the API refuses bodies over 1 MB
const TOAST_MS = 5000;                  // How long a message such as "Card deleted · Undo" stays up

// The API refuses anything longer, so nothing longer is accepted here
const MAX_TEXT_LENGTH = 500;     // Each side of a card
const MAX_CATEGORY_LENGTH = 100; // A topic
const MAX_NAME_LENGTH = 100;     // A deck

// Why a card's text is too long to save, or '' when it fits
function tooLongMessage(front, back, category = '') {
    if (front.trim().length > MAX_TEXT_LENGTH || back.trim().length > MAX_TEXT_LENGTH) {
        return `Each side of a card can have at most ${MAX_TEXT_LENGTH} characters.`;
    }
    return category.trim().length > MAX_CATEGORY_LENGTH ? `A topic can have at most ${MAX_CATEGORY_LENGTH} characters.` : '';
}

// Cards saved before decks existed belong to this deck
const DEFAULT_DECK_ID = 'bulgarian';

function defaultDeck() {
    return {
        id: DEFAULT_DECK_ID, name: 'Bulgarian', type: 'language',
        front: { name: 'Bulgarian', code: 'bg-BG' }, back: { name: 'English', code: 'en-US' },
        createdAt: '2026-01-01T00:00:00.000Z'
    };
}

// Languages offered by name. A typed name that matches one still gets its speech voice.
const LANGUAGES = [
    ['Amharic', 'አማርኛ', 'am-ET'], ['Arabic', 'العربية', 'ar-SA'], ['Armenian', 'Հայերեն', 'hy-AM'],
    ['Bulgarian', 'Български', 'bg-BG'], ['Chinese (Mandarin)', '中文', 'zh-CN'], ['English', 'English', 'en-US'],
    ['French', 'Français', 'fr-FR'], ['German', 'Deutsch', 'de-DE'], ['Greek', 'Ελληνικά', 'el-GR'],
    ['Haitian Creole', 'Kreyòl ayisyen', 'ht-HT'], ['Hebrew', 'עברית', 'he-IL'], ['Hindi', 'हिन्दी', 'hi-IN'],
    ['Italian', 'Italiano', 'it-IT'], ['Japanese', '日本語', 'ja-JP'], ['Korean', '한국어', 'ko-KR'],
    ['Polish', 'Polski', 'pl-PL'], ['Portuguese', 'Português', 'pt-BR'], ['Romanian', 'Română', 'ro-RO'],
    ['Russian', 'Русский', 'ru-RU'], ['Serbian', 'Српски', 'sr-RS'], ['Spanish', 'Español', 'es-ES'],
    ['Thai', 'ไทย', 'th-TH'], ['Ukrainian', 'Українська', 'uk-UA'], ['Vietnamese', 'Tiếng Việt', 'vi-VN']
];

function languageSide(name) {
    const known = LANGUAGES.find(language => language[0].toLowerCase() === name.toLowerCase());
    return known ? { name: known[0], code: known[2] } : { name, code: '' };
}

// Ready-made cards for a new language deck with English on the other side: [front, English, topic]
const STARTER_TOPICS = ['Greetings', 'Greetings', 'Greetings', 'Questions', 'Questions', 'Questions',
    'Basic Phrases', 'Basic Phrases', 'Basic Phrases', 'Basic Phrases'];
const STARTER_ENGLISH = ['Hello', 'Goodbye', 'Good morning', 'How are you?', 'What is your name?', 'Where is...?',
    'Thank you', 'Please', 'Yes', 'No'];
const STARTER_WORDS = {
    Bulgarian: ['Здравей', 'Довиждане', 'Добро утро', 'Как си?', 'Как се казваш?', 'Къде е...?', 'Благодаря', 'Моля', 'Да', 'Не'],
    Spanish: ['Hola', 'Adiós', 'Buenos días', '¿Cómo estás?', '¿Cómo te llamas?', '¿Dónde está...?', 'Gracias', 'Por favor', 'Sí', 'No']
};

function starterCards(language) {
    const words = STARTER_WORDS[language] || [];
    return words.map((word, i) => ({ front: word, back: STARTER_ENGLISH[i], category: STARTER_TOPICS[i] }));
}

// Facts with numbers up to 10, one topic per number so a child can start small
const MATH_OPERATIONS = {
    addition: (n, m) => ({ front: `${n} + ${m}`, back: `${n + m}`, category: `Adding ${n}` }),
    subtraction: (n, m) => ({ front: `${n + m} − ${n}`, back: `${m}`, category: `Taking away ${n}` }),
    multiplication: (n, m) => ({ front: `${n} × ${m}`, back: `${n * m}`, category: `${n} times table` }),
    division: (n, m) => ({ front: `${n * m} ÷ ${n}`, back: `${m}`, category: `Dividing by ${n}` })
};

function mathCards(operation) {
    const cards = [];
    for (let n = 1; n <= 10; n++) {
        for (let m = 1; m <= 10; m++) cards.push(MATH_OPERATIONS[operation](n, m));
    }
    return cards;
}

const CSV_HEADER = ['Front', 'Back', 'Topic', 'Deck'];
const WELCOME_SEEN_KEY = 'welcomeSeen'; // Belongs to the browser, not to an account

// The two sides of a card used to be called bulgarian and english
function normalizeCard(card) {
    const { bulgarian, english, ...rest } = card;
    return { ...rest, front: card.front ?? bulgarian ?? '', back: card.back ?? english ?? '', deckId: card.deckId || DEFAULT_DECK_ID };
}

// Sends both sets of side names, so a change is accepted whichever version of the API is running
function withOldNames(fields) {
    const sent = { ...fields };
    const front = fields.front ?? fields.bulgarian;
    const back = fields.back ?? fields.english;
    if (front !== undefined) sent.front = sent.bulgarian = front;
    if (back !== undefined) sent.back = sent.english = back;
    return sent;
}

// The study direction was saved as bg-en / en-bg before decks existed
function normalizeDirection(direction) {
    if (direction === 'bg-en' || direction === 'front-back') return 'front-back';
    if (direction === 'en-bg' || direction === 'back-front') return 'back-front';
    return null;
}

// Everything the app persists goes through one of these. The local adapter is today's
// behaviour: whole arrays rewritten into browser storage. An optional key prefix keeps a
// signed-in account's cached copy apart from the signed-out ("Guest") data.
class LocalStorageAdapter {
    constructor(prefix = '') {
        this.prefix = prefix;
    }

    get isRemote() {
        return false;
    }

    key(name) {
        return this.prefix + name;
    }

    getItem(name) {
        return localStorage.getItem(this.key(name));
    }

    setItem(name, value) {
        localStorage.setItem(this.key(name), value);
    }

    removeItem(name) {
        localStorage.removeItem(this.key(name));
    }

    saveCards(cards) {
        this.setItem('flashcards', JSON.stringify(cards));
    }

    saveSessions(sessions) {
        this.setItem('studySessions', JSON.stringify(sessions));
    }

    saveDecks(decks) {
        this.setItem('decks', JSON.stringify(decks));
    }

    // Card and session changes: `card`/`session` is what changed, the array is the full
    // current state, which is all the local copy needs
    createCard(card, cards) { this.saveCards(cards); return Promise.resolve(true); }
    updateCard(id, fields, cards) { this.saveCards(cards); return Promise.resolve(true); }
    deleteCard(id, cards) { this.saveCards(cards); return Promise.resolve(true); }
    // `deckId` names the one deck whose cards were replaced; null means every deck's
    replaceCards(cards, deckId = null) { this.saveCards(cards); return Promise.resolve(true); }
    saveDeck(deck, decks) { this.saveDecks(decks); return Promise.resolve(true); }
    deleteDeck(id, decks, cards) { this.saveDecks(decks); this.saveCards(cards); return Promise.resolve(true); }
    addCards(newCards, cards) { this.saveCards(cards); return Promise.resolve(true); }
    appendSession(session, sessions) { this.saveSessions(sessions); return Promise.resolve(true); }

    // Preferences are written key by key as they change; nothing more to do locally
    savePreferences(prefs) { return Promise.resolve(true); }

    // The people list and each session's name are already saved with the rest of the local data
    renamePerson(from, to) { return Promise.resolve(true); }

    flush() { return Promise.resolve(true); }

    // Removes every key under this adapter's prefix
    clear() {
        if (!this.prefix || typeof localStorage.key !== 'function') return;
        const doomed = [];
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key && key.startsWith(this.prefix)) doomed.push(key);
        }
        doomed.forEach(key => localStorage.removeItem(key));
    }
}

// What Auth0 answers when only signing in again will help (an expired or revoked refresh token)
const SIGN_IN_AGAIN_ERRORS = ['invalid_grant', 'missing_refresh_token', 'login_required', 'consent_required',
    'interaction_required', 'mfa_required'];

// Thin fetch wrapper for the Flashcards API: adds the bearer token, parses JSON, and turns
// non-2xx responses into errors carrying `status`. Network failures have no status.
class ApiClient {
    constructor(baseUrl, getToken) {
        this.baseUrl = String(baseUrl || '').replace(/\/+$/, '');
        this.getToken = getToken;
    }

    // A refused token is renewed and the request tried once more before anyone is asked to sign in
    async request(method, path, body) {
        try {
            return await this.send(method, path, body);
        } catch (error) {
            if (error.status !== 401) throw error;
            return this.send(method, path, body, true);
        }
    }

    // `renew` asks for a new token instead of the saved one
    async send(method, path, body, renew = false) {
        const token = await this.getToken(renew);
        const headers = { Authorization: `Bearer ${token}` };
        const init = { method, headers };
        if (body !== undefined) {
            headers['Content-Type'] = 'application/json';
            init.body = JSON.stringify(body);
        }
        const response = await fetch(this.baseUrl + path, init);
        if (response.status === 204) return null;
        let data = null;
        try {
            data = await response.json();
        } catch (e) {
            // Non-JSON body (gateway error page); the status code is what matters
        }
        if (!response.ok) {
            const error = new Error((data && data.error) || `Request failed with status ${response.status}`);
            error.status = response.status;
            throw error;
        }
        return data;
    }

    // Server-side or network trouble is worth retrying; a 4xx means the request itself is wrong
    static isTransient(error) {
        return !error || !error.status || error.status >= 500 || error.status === 429 || error.status === 408;
    }

    // The sign-in has ended: trying again cannot work until the person signs in
    static needsSignIn(error) {
        return Boolean(error) && (error.status === 401 || SIGN_IN_AGAIN_ERRORS.includes(error.error));
    }

    // The change no longer applies: its target is gone, or it already arrived. Nothing was lost.
    static isAlreadySettled(error) {
        return error.status === 404 || error.status === 409;
    }
}

// Splits cards, already in the API's shape, into lists small enough for one request each
function cardBatches(cards) {
    const encoder = new TextEncoder();
    const batches = [[]];
    let size = 0;
    cards.forEach(card => {
        const bytes = encoder.encode(JSON.stringify(card)).length + 1;
        if (size > 0 && size + bytes > MAX_REQUEST_BYTES) {
            batches.push([]);
            size = 0;
        }
        batches[batches.length - 1].push(card);
        size += bytes;
    });
    return batches;
}

// Cards and sessions as the API represents them
function toApiCard(card) {
    return {
        clientId: card.id,
        ...withOldNames({ front: card.front ?? card.bulgarian, back: card.back ?? card.english }),
        deckId: card.deckId || DEFAULT_DECK_ID,
        category: card.category || '',
        createdAt: card.createdAt,
        buried: card.buried === true
    };
}

function fromApiCard(card) {
    return {
        id: card.clientId,
        front: card.front ?? card.bulgarian,
        back: card.back ?? card.english,
        deckId: card.deckId || DEFAULT_DECK_ID,
        category: card.category || '',
        createdAt: card.createdAt,
        buried: card.buried === true
    };
}

function toApiSession(session) {
    return {
        clientId: session.id,
        user: session.user || DEFAULT_USER,
        date: session.date,
        startedAt: session.startedAt || null,
        seconds: session.seconds,
        cards: session.cards
    };
}

function fromApiSession(session) {
    return {
        id: session.clientId,
        user: typeof session.user === 'string' && session.user.trim() ? session.user : DEFAULT_USER,
        date: session.date,
        startedAt: session.startedAt || null,
        seconds: Number(session.seconds) || 0,
        cards: Number(session.cards) || 0
    };
}

// Signed-in storage: every change is written to the account's local cache first, then sent
// to the API. Changes the API has not accepted yet wait in a persisted queue and are replayed
// in order, so a dropped connection never loses an edit.
class ApiStorageAdapter extends LocalStorageAdapter {
    // `onRejected(error)` hears about a change the API refused, which is then lost
    constructor(api, accountId, onStatus = () => {}, onRejected = () => {}) {
        super(`${ACCOUNT_CACHE_PREFIX}${accountId}:`);
        this.api = api;
        this.onStatus = onStatus;
        this.onRejected = onRejected;
        this.sending = null; // The change being sent now. It stays first in the queue until it is answered.
        this.queue = this.loadQueue();
        this.flushing = null;
        this.retryTimer = null;
        this.retryDelay = 0;
    }

    get isRemote() {
        return true;
    }

    get pendingCount() {
        return this.queue.length;
    }

    loadQueue() {
        try {
            const parsed = JSON.parse(this.getItem(PENDING_OPS_KEY) || '[]');
            return Array.isArray(parsed) ? parsed.map(op => this.upgradeOp(op)) : [];
        } catch (e) {
            return [];
        }
    }

    // Changes queued before decks existed are converted to the new names
    upgradeOp(op) {
        if (!op || !op.body) return op;
        const card = body => ({ ...withOldNames(body), deckId: body.deckId || DEFAULT_DECK_ID });
        if (op.kind === 'card') {
            return { ...op, body: op.method === 'POST' ? card(op.body) : withOldNames(op.body) };
        }
        if (op.kind === 'cards' && Array.isArray(op.body.cards)) {
            return { ...op, body: { ...op.body, cards: op.body.cards.map(card) } };
        }
        if (op.kind === 'preferences' && normalizeDirection(op.body.studyDirection)) {
            return { ...op, body: { ...op.body, studyDirection: normalizeDirection(op.body.studyDirection) } };
        }
        return op;
    }

    saveQueue() {
        if (this.queue.length > 0) {
            this.setItem(PENDING_OPS_KEY, JSON.stringify(this.queue));
        } else {
            this.removeItem(PENDING_OPS_KEY);
        }
    }

    enqueue(...ops) {
        ops.forEach(op => this.addToQueue(op));
        this.saveQueue();
        return this.flush();
    }

    addToQueue(op) {
        // Only the latest preferences matter, so an unsent one is replaced rather than queued twice
        if (op.kind === 'preferences') {
            this.queue = this.queue.filter(queued => queued === this.sending || queued.kind !== 'preferences');
        }
        // The same goes for the people list, but never across a queued rename: the rename needs
        // the list as it was before it
        if (op.kind === 'people') {
            const lastRename = this.queue.map(queued => queued.kind).lastIndexOf('rename');
            this.queue = this.queue.filter((queued, index) => queued === this.sending || queued.kind !== 'people' || index < lastRename);
        }
        this.queue.push(op);
    }

    createCard(card, cards) {
        super.saveCards(cards);
        return this.enqueue({ kind: 'card', method: 'POST', path: '/cards', body: toApiCard(card) });
    }

    updateCard(id, fields, cards) {
        super.saveCards(cards);
        return this.enqueue({ kind: 'card', method: 'PATCH', path: `/cards/${id}`, body: withOldNames(fields) });
    }

    deleteCard(id, cards) {
        super.saveCards(cards);
        return this.enqueue({ kind: 'card', method: 'DELETE', path: `/cards/${id}` });
    }

    replaceCards(cards, deckId = null) {
        super.saveCards(cards);
        const sent = deckId === null ? cards : cards.filter(card => card.deckId === deckId);
        const scope = deckId === null ? { allDecks: true } : { deckId };
        // The first part replaces the old cards and the rest are added to it
        return this.enqueue(...cardBatches(sent.map(toApiCard)).map((batch, index) => ({
            kind: 'cards', method: 'POST', path: '/cards/bulk',
            body: index === 0 ? { cards: batch, replace: true, ...scope } : { cards: batch }
        })));
    }

    saveDeck(deck, decks) {
        super.saveDecks(decks);
        const { id, ...body } = deck;
        return this.enqueue({ kind: 'deck', method: 'PUT', path: `/decks/${id}`, body });
    }

    // The API deletes the deck's cards along with it
    deleteDeck(id, decks, cards) {
        super.saveDecks(decks);
        super.saveCards(cards);
        return this.enqueue({ kind: 'deck', method: 'DELETE', path: `/decks/${id}` });
    }

    addCards(newCards, cards) {
        super.saveCards(cards);
        if (newCards.length === 0) return Promise.resolve(true);
        return this.enqueue(...cardBatches(newCards.map(toApiCard)).map(batch => (
            { kind: 'cards', method: 'POST', path: '/cards/bulk', body: { cards: batch } })));
    }

    appendSession(session, sessions) {
        super.saveSessions(sessions);
        return this.enqueue({ kind: 'session', method: 'POST', path: '/sessions', body: toApiSession(session) });
    }

    // `people` is everyone studying in this account except Guest, who is built in
    savePeople(people) {
        return this.enqueue({ kind: 'people', method: 'PUT', path: '/people', body: { people } });
    }

    // Renames in the account's list and on that person's sessions together, in one request
    renamePerson(from, to) {
        return this.enqueue({ kind: 'rename', method: 'POST', path: '/people/rename', body: { from, to } });
    }

    savePreferences(prefs) {
        return this.enqueue({ kind: 'preferences', method: 'PUT', path: '/preferences', body: prefs });
    }

    // Sends queued changes in order. Resolves true when the queue is empty, false when the
    // server could not be reached (a retry is then scheduled).
    flush() {
        if (!this.flushing) {
            this.flushing = this.drain().finally(() => {
                this.flushing = null;
            });
        }
        return this.flushing;
    }

    async drain() {
        if (this.retryTimer) {
            clearTimeout(this.retryTimer);
            this.retryTimer = null;
        }
        if (this.queue.length === 0) {
            this.onStatus({ state: 'synced', pending: 0 });
            return true;
        }
        this.onStatus({ state: 'syncing', pending: this.queue.length });
        while (this.queue.length > 0) {
            const op = this.queue[0];
            this.sending = op;
            try {
                await this.api.request(op.method, op.path, op.body);
            } catch (error) {
                this.sending = null;
                if (ApiClient.needsSignIn(error)) {
                    this.onStatus({ state: 'signin', pending: this.queue.length, error });
                    return false;
                }
                if (ApiClient.isTransient(error)) {
                    this.scheduleRetry();
                    this.onStatus({ state: 'offline', pending: this.queue.length, error });
                    return false;
                }
                // The server will never accept this change (for example the card was already
                // deleted on another device); drop it so the changes behind it can go through
                console.error('Change rejected by the server; skipping it', op, error);
                if (!ApiClient.isAlreadySettled(error)) this.onRejected(error);
            }
            this.sending = null;
            this.queue = this.queue.filter(queued => queued !== op);
            this.saveQueue();
        }
        this.retryDelay = 0;
        this.onStatus({ state: 'synced', pending: 0 });
        return true;
    }

    scheduleRetry() {
        this.retryDelay = Math.min(this.retryDelay ? this.retryDelay * 2 : RETRY_BASE_MS, RETRY_MAX_MS);
        this.retryTimer = setTimeout(() => this.flush(), this.retryDelay);
    }

    // Asks the API to delete the account, then forgets this browser's copy of it. Throws, with
    // everything still in place, when the API could not be reached or refused.
    async deleteAccount() {
        if (this.flushing) await this.flushing; // A change on its way must not arrive after the deletion
        const result = await this.api.request('DELETE', '/me');
        clearTimeout(this.retryTimer);
        this.retryTimer = null;
        this.queue = [];
        this.clear();
        return result;
    }

    fetchMe() {
        return this.api.request('GET', '/me');
    }

    bootstrap() {
        return this.api.request('GET', '/bootstrap');
    }

    // Safe to repeat. Too many cards for one request go first in parts, so the account only counts
    // as migrated, which /migrate records, once they have all arrived.
    async migrate(payload) {
        if (cardBatches(payload.cards).length === 1) return this.api.request('POST', '/migrate', payload);
        // Unlike /migrate, /cards/bulk refuses a whole list for one bad card
        const usable = card => Number.isSafeInteger(card.clientId) && card.clientId > 0 &&
            [card.front, card.back].every(side => typeof side === 'string' && side.trim());
        for (const batch of cardBatches(payload.cards.filter(usable))) await this.api.request('POST', '/cards/bulk', { cards: batch });
        return this.api.request('POST', '/migrate', { ...payload, cards: [] });
    }
}

// Wraps the Auth0 SPA SDK (loaded from its CDN by index.html as the `auth0` global).
class AccountAuth {
    constructor(config = APP_CONFIG) {
        this.config = config;
        this.client = null;
        this.user = null;
    }

    // True only when config.js is filled in and the SDK loaded
    get configured() {
        const c = this.config;
        return Boolean(c.AUTH0_DOMAIN && c.AUTH0_CLIENT_ID && c.AUTH0_AUDIENCE && c.API_BASE) &&
            typeof auth0 !== 'undefined' && typeof auth0.createAuth0Client === 'function';
    }

    get accountId() {
        return this.user ? this.user.sub : null;
    }

    get displayName() {
        if (!this.user) return null;
        return this.user.email || this.user.name || this.user.sub;
    }

    redirectUri() {
        return window.location.origin + window.location.pathname;
    }

    // Creates the client and completes a login redirect if we are returning from one
    async init() {
        this.client = await auth0.createAuth0Client({
            domain: this.config.AUTH0_DOMAIN,
            clientId: this.config.AUTH0_CLIENT_ID,
            // Silent renewal in a hidden iframe needs third-party cookies, which browsers block
            // for a github.io origin; refresh tokens work without them
            useRefreshTokens: true,
            cacheLocation: 'localstorage',
            authorizationParams: {
                audience: this.config.AUTH0_AUDIENCE,
                redirect_uri: this.redirectUri()
            }
        });

        const params = new URLSearchParams(window.location.search);
        if (params.has('code') && params.has('state')) {
            try {
                await this.client.handleRedirectCallback();
            } catch (error) {
                console.error('Sign-in could not be completed', error);
            } finally {
                window.history.replaceState({}, document.title, this.redirectUri());
            }
        } else if (params.has('error')) {
            console.error('Sign-in failed:', params.get('error_description') || params.get('error'));
            window.history.replaceState({}, document.title, this.redirectUri());
        }

        this.user = (await this.client.isAuthenticated()) ? await this.client.getUser() : null;
        return this.user;
    }

    login() {
        return this.client.loginWithRedirect();
    }

    logout() {
        this.user = null;
        return this.client.logout({ logoutParams: { returnTo: this.redirectUri() } });
    }

    // Drops this browser's tokens without leaving the page
    async forget() {
        this.user = null;
        await this.client.logout({ openUrl: false });
    }

    getToken(renew = false) {
        return this.client.getTokenSilently(renew ? { cacheMode: 'off' } : undefined);
    }
}

class FlashcardApp {
    constructor() {
        this.cards = [];
        this.currentCardIndex = 0;
        this.reviewedToday = 0;
        this.isFlipped = false;
        this.direction = 'front-back'; // Which side shows first: 'front-back' or 'back-front'
        this.decks = [];    // { id, name, type: 'language'|'math', front: {name, code}, back: {name, code}, createdAt }
        this.deckId = null; // The open deck
        this.deckSheet = null; // The deck picker panel: { view: 'list' | 'manage' | 'delete', deckId }
        this.welcome = null;   // The welcome screen's choices while it is open
        this.symbolField = 'bulgarian-input'; // Where the math symbol buttons type
        this.activeCategories = []; // Empty means show all categories
        this.reviewQueue = []; // Cards marked for review again
        this.lastCardId = 0; // Counter to ensure unique IDs even in rapid succession
        
        // Study session state
        this.inSession = false; // Whether a study session is active
        this.sessionCards = []; // Cards to review in this session (snapshot)
        this.sessionTotalCards = 0; // Number of cards the session started with
        this.sessionReviewedCards = new Set(); // IDs of cards reviewed in current session
        this.sessionStartTime = null; // Timestamp when session starts
        this.totalTimeToday = 0; // Total minutes reviewed today
        this.sessionPausedTime = 0; // Total seconds paused in current session
        this.sessionPauseStart = null; // Timestamp when pause started
        this.sessionUser = null; // Who the active session is being counted for
        this.sessionStartReviewed = 0; // reviewedToday when the session started
        this.sessionGot = new Set(); // Cards marked Got it in this session
        this.sessionMissed = new Set(); // Cards marked Again at least once in this session
        this.sessionSkipped = new Set(); // Cards skipped for now in this session
        this.pauseReasons = new Set(); // Why the session clock is stopped: 'hidden' (page) or 'away' (another tab)
        this.summary = null; // What the summary screen shows after a finished session
        this.activeTab = 'study';
        this.renamingUser = null; // Family members screen: the person being renamed
        this.removingUser = null; // Family members screen: the person awaiting remove confirmation
        
        // Study profiles and history
        this.users = []; // Names of everyone studying on this computer
        this.currentUser = DEFAULT_USER; // Whose time the next session counts towards
        this.studySessions = []; // Finished sessions: { id, user, date, startedAt, seconds, cards }
        this.statsRangeDays = 7; // Range shown on the Stats tab
        this.statsUser = ALL_USERS_OPTION; // User the Stats tab is filtered to
        
        // Session preferences
        this.shuffleEnabled = false; // Whether to shuffle cards before session
        this.cardLimit = null; // Limit for number of cards in session (null = no limit)
        
        // My cards tab
        this.editingCardId = null; // ID of card currently being edited
        this.cardSearch = '';      // Text typed into the My cards search
        this.cardsTopic = null;    // Topic the My cards list is filtered to (null = all)
        this.formTopic = '';       // Topic picked in the add/edit form ('' = none)
        this.newTopicOpen = false; // Whether the form shows the "new topic" field
        this.cardFormOpen = false; // Phones: the add/edit panel is showing
        this.cardFormError = null; // Message shown on the add/edit form, or null
        this.sheet = null;         // Phones: { kind: 'actions' | 'backup' | 'confirm', cardId }
        this.accountSheet = null;  // Delete account: { state: 'ask' | 'deleting' | 'done', error, loginDeleted }
        this.pendingDelete = null; // { card, index }: deleted locally, sent to the API when the Undo message goes
        this.toast = null;         // { text, undo, onDone, timer }

        // Persistence: this browser until someone signs in, then their account's API
        this.storage = new LocalStorageAdapter();
        this.auth = new AccountAuth();
        this.account = null; // { id, name } while signed in
        this.syncStatus = { state: 'local', pending: 0 };

        this.init();
        // With accounts, whether this is a first run is only known once sign-in has been checked
        if (!this.connectAccount()) this.maybeShowWelcome();
    }

    init() {
        this.loadUsers();
        this.loadStudySessions();
        this.loadFromStorage();
        this.loadDecks();
        this.migrateLegacyTodayTime();
        this.loadCategoryPreference();
        this.loadSessionPreferences();
        this.loadStatsPreferences();
        this.setupEventListeners();
        this.updateUI();
    }

    // Data management
    loadFromStorage() {
        const stored = this.storage.getItem('flashcards');
        if (stored) {
            this.cards = this.parseStoredCards(stored).map(normalizeCard);
            this.storage.saveCards(this.cards);
            // Ensure existing cards have buried property
            this.cards.forEach(card => {
                if (card.buried === undefined) {
                    card.buried = false;
                }
            });
            // Keep newly generated ids above every saved id (imports can leave ids ahead of the clock)
            this.lastCardId = this.cards.reduce((max, card) => Math.max(max, Number(card.id) || 0), 0);
        } else {
            // Nothing saved: a new browser, where the welcome offers starter cards, or an account
            // whose deck has not arrived from the API yet
            this.cards = [];
            this.lastCardId = 0;
        }
        
        const reviewDate = this.storage.getItem('reviewDate');
        const today = new Date().toDateString();
        
        if (reviewDate === today) {
            this.reviewedToday = parseInt(this.storage.getItem('reviewedToday') || '0');
            this.totalTimeToday = parseInt(this.storage.getItem('totalTimeToday') || '0');
        } else {
            this.reviewedToday = 0;
            this.totalTimeToday = 0;
            this.storage.setItem('reviewDate', today);
            this.storage.setItem('reviewedToday', '0');
            this.storage.setItem('totalTimeToday', '0');
        }
        
        // Load direction preference
        const savedDirection = normalizeDirection(this.storage.getItem('studyDirection'));
        if (savedDirection) {
            this.direction = savedDirection;
            this.storage.setItem('studyDirection', savedDirection);
        }
    }

    // Decks
    loadDecks() {
        const stored = this.storage.getItem('decks');
        let decks = null;
        try {
            const parsed = JSON.parse(stored);
            if (Array.isArray(parsed)) decks = parsed.filter(deck => deck && deck.id && deck.front && deck.back);
        } catch (e) {
            // Unreadable list: rebuilt from the cards below
        }
        // Someone who used the app before decks existed keeps their cards in a Bulgarian deck
        if (!decks) decks = this.storage.getItem('flashcards') ? [defaultDeck()] : [];
        this.decks = decks;
        this.ensureDecksForCards();
        this.selectDeck(this.storage.getItem('currentDeck'));
        if (decks.length) this.storage.saveDecks(decks);
    }

    // No card is ever left without a deck to show it in
    ensureDecksForCards() {
        const known = new Set(this.decks.map(deck => deck.id));
        this.cards.forEach(card => {
            if (known.has(card.deckId)) return;
            known.add(card.deckId);
            this.decks.push(card.deckId === DEFAULT_DECK_ID ? defaultDeck() : {
                ...defaultDeck(), id: card.deckId, name: 'Recovered cards',
                front: { name: 'Front', code: '' }, back: { name: 'Back', code: '' }
            });
        });
    }

    // Points at `id` if there is such a deck, and at the first deck otherwise
    selectDeck(id) {
        const deck = this.decks.find(d => d.id === id) || this.decks[0];
        this.deckId = deck ? deck.id : null;
    }

    currentDeck() {
        return this.decks.find(deck => deck.id === this.deckId) || null;
    }

    // A deck name that no other deck has: "Math", then "Math 2"
    freeDeckName(name) {
        const taken = new Set(this.decks.map(deck => deck.name.toLowerCase()));
        let candidate = name.slice(0, MAX_NAME_LENGTH);
        for (let n = 2; taken.has(candidate.toLowerCase()); n++) {
            candidate = `${name.slice(0, MAX_NAME_LENGTH - ` ${n}`.length)} ${n}`;
        }
        return candidate;
    }

    // Adds a deck with its starting cards, if any. Does not open it.
    addDeck({ type, name, front, back }, cards = []) {
        const deck = {
            id: `d${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            name: this.freeDeckName(name), type, front, back,
            createdAt: new Date().toISOString()
        };
        this.decks.push(deck);
        this.storage.saveDeck(deck, this.decks);
        if (cards.length > 0) {
            const added = cards.map(card => ({
                id: this.nextCardId(), deckId: deck.id, front: card.front, back: card.back,
                category: card.category || '', createdAt: deck.createdAt, buried: false
            }));
            this.cards.push(...added);
            this.storage.addCards(added, this.cards);
        }
        return deck;
    }

    // Opens a deck. A session and the topic choice belong to the deck that was open.
    setDeck(id) {
        if (!this.decks.some(deck => deck.id === id)) return;
        if (this.inSession) this.endSession();
        this.summary = null;
        this.deckId = id;
        this.showDeckFresh();
    }

    showDeckFresh() {
        this.storage.setItem('currentDeck', this.deckId || '');
        this.activeCategories = [];
        this.categoriesExpanded = false;
        this.storage.setItem('activeCategories', '[]');
        this.cardsTopic = null;
        this.cardSearch = '';
        this.setInputValue('card-search', '');
        this.formTopic = '';
        this.resetCardForm();
        this.reviewQueue = [];
        this.currentCardIndex = 0;
        this.syncPreferences();
        this.updateUI();
    }

    renameDeck(id, name) {
        const deck = this.decks.find(d => d.id === id);
        const trimmed = (name || '').trim();
        if (!deck) return { error: 'That deck is gone.' };
        if (!trimmed) return { error: 'Type a name for the deck.' };
        if (this.decks.some(d => d.id !== id && d.name.toLowerCase() === trimmed.toLowerCase())) {
            return { error: `There is already a deck called ${trimmed}.` };
        }
        deck.name = trimmed;
        this.storage.saveDeck(deck, this.decks);
        this.updateUI();
        return { name: trimmed };
    }

    // The deck goes with all its cards; study time already recorded stays
    deleteDeck(id) {
        if (!this.decks.some(deck => deck.id === id)) return false;
        this.finishToast();
        this.commitPendingDelete();
        const wasOpen = id === this.deckId;
        if (wasOpen && this.inSession) this.endSession();
        if (wasOpen) this.summary = null;
        this.cards = this.cards.filter(card => card.deckId !== id);
        this.decks = this.decks.filter(deck => deck.id !== id);
        this.storage.deleteDeck(id, this.decks, this.cards);
        if (wasOpen) {
            this.selectDeck(null);
            this.showDeckFresh();
        } else {
            this.updateUI();
        }
        return true;
    }

    isMathDeck() {
        const deck = this.currentDeck();
        return !!deck && deck.type === 'math';
    }

    // Math always shows the question first
    studyDirection() {
        return this.isMathDeck() ? 'front-back' : this.direction;
    }

    // What the two sides of the open deck are called, and the speech code of each
    deckSides() {
        const deck = this.currentDeck() || defaultDeck();
        return { front: deck.front, back: deck.back };
    }

    deckInfo(deck) {
        const count = this.deckCards(deck.id).length;
        const what = deck.type === 'math' ? 'Questions and answers' : `${deck.front.name} and ${deck.back.name}`;
        return `${what} · ${count} card${count === 1 ? '' : 's'}`;
    }

    deckIcon(deck) {
        const paths = deck.type === 'math'
            ? '<path d="M4 7h6M7 4v6M14.5 4.5l5 5M19.5 4.5l-5 5M4 17h6M14 17h6M17 14v.1M17 20v.1"></path>'
            : '<circle cx="12" cy="12" r="9"></circle><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"></path>';
        return `<span class="deck-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg></span>`;
    }

    // The picker at the top of Study and My cards
    renderDeckButtons() {
        const deck = this.currentDeck();
        ['study-deck-btn', 'cards-deck-btn'].forEach(id => {
            const button = document.getElementById(id);
            if (!button) return;
            button.hidden = !deck;
            button.innerHTML = deck
                ? `${this.deckIcon(deck)}<span class="deck-text"><span class="deck-name" dir="auto">${this.escapeText(deck.name)}</span><span class="deck-info">${this.escapeText(this.deckInfo(deck))}</span></span><svg class="deck-chevron" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"></path></svg>`
                : '';
            if (deck && button.setAttribute) button.setAttribute('aria-label', `Change deck. ${deck.name} is open.`);
        });
    }

    openDeckSheet(view = 'list', deckId = null) {
        this.deckSheet = { view, deckId };
        this.renderDeckSheet();
        const first = document.querySelector('#deck-sheet .sheet-body input, #deck-sheet .sheet-body button');
        if (first && typeof first.focus === 'function') first.focus();
    }

    closeDeckSheet() {
        if (!this.deckSheet) return;
        this.deckSheet = null;
        this.renderDeckSheet();
    }

    renderDeckSheet() {
        const sheet = document.getElementById('deck-sheet');
        const body = document.getElementById('deck-sheet-body');
        const title = document.getElementById('deck-sheet-title');
        if (!sheet || !body || !title) return;
        const state = this.deckSheet;
        const deck = state && this.decks.find(d => d.id === state.deckId);
        if (!state || (state.view !== 'list' && !deck)) {
            this.deckSheet = null;
            sheet.hidden = true;
            body.innerHTML = '';
            return;
        }
        sheet.hidden = false;

        if (state.view === 'list') {
            title.textContent = 'Your decks';
            body.innerHTML = this.decks.map(d => {
                const open = d.id === this.deckId;
                return `<div class="deck-row"><button type="button" class="deck-option${open ? ' selected' : ''}" aria-pressed="${open}" data-deck-action="pick" data-deck="${this.escapeText(d.id)}">${this.deckIcon(d)}<span class="deck-text"><span class="deck-name" dir="auto">${this.escapeText(d.name)}</span><span class="deck-info">${this.escapeText(this.deckInfo(d))}</span></span></button><button type="button" class="icon-btn" data-deck-action="manage" data-deck="${this.escapeText(d.id)}" aria-label="Rename or delete ${this.escapeText(d.name)}"><svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"></circle><circle cx="12" cy="12" r="2"></circle><circle cx="19" cy="12" r="2"></circle></svg></button></div>`;
            }).join('') + '<button type="button" class="btn btn-primary" data-deck-action="add">Add a deck</button>';
        } else if (state.view === 'manage') {
            title.textContent = deck.name;
            body.innerHTML = `<label class="field">Deck name<input type="text" id="deck-name-input" class="deck-name-input" maxlength="100" value="${this.escapeText(deck.name)}" dir="auto"></label>
                <p id="deck-name-error" class="form-error" role="alert" hidden></p>
                <button type="button" class="btn btn-primary" data-deck-action="rename">Save name</button>
                <button type="button" class="sheet-option danger outlined" data-deck-action="ask-delete">Delete deck…</button>`;
        } else {
            const count = this.deckCards(deck.id).length;
            title.textContent = 'Delete this deck?';
            body.innerHTML = `<p class="sheet-text">This deletes ${this.escapeText(deck.name)} and all ${count} of its card${count === 1 ? '' : 's'}. Your study time stays in Progress.</p>
                <div class="sheet-buttons">
                    <button type="button" class="btn btn-outline" data-deck-action="list">Cancel</button>
                    <button type="button" class="btn btn-danger-solid" data-deck-action="delete">Delete deck</button>
                </div>`;
        }
    }

    handleDeckAction(action, id) {
        const state = this.deckSheet || {};
        switch (action) {
            case 'close': this.closeDeckSheet(); break;
            case 'list': this.openDeckSheet('list'); break;
            case 'pick': this.closeDeckSheet(); if (id !== this.deckId) this.setDeck(id); break;
            case 'manage': this.openDeckSheet('manage', id); break;
            case 'add': this.closeDeckSheet(); this.openWelcome(true); break;
            case 'ask-delete': this.openDeckSheet('delete', state.deckId); break;
            case 'delete': this.deleteDeck(state.deckId); this.openDeckSheet('list'); break;
            case 'rename': {
                const input = document.getElementById('deck-name-input');
                const result = this.renameDeck(state.deckId, input ? input.value : '');
                if (!result.error) {
                    this.openDeckSheet('list');
                    break;
                }
                const error = document.getElementById('deck-name-error');
                if (error) {
                    error.textContent = result.error;
                    error.hidden = false;
                }
                break;
            }
        }
    }

    // Welcome: what the app is for, then a language or math deck with starter cards.
    // It opens by itself only in a browser that has no cards and has not seen it.
    maybeShowWelcome() {
        if (this.cards.length > 0 || new LocalStorageAdapter().getItem(WELCOME_SEEN_KEY)) return false;
        this.openWelcome(false);
        return true;
    }

    openWelcome(reopened) {
        this.closeDeckSheet();
        this.closeSheet();
        this.welcome = {
            reopened, step: 'start', language: 'Bulgarian', other: '', back: 'English',
            starter: true, operations: new Set(['multiplication']), kind: null, deck: null, count: 0, error: ''
        };
        this.setInputValue('welcome-other', '');
        this.setInputValue('welcome-back-language', 'English');
        this.renderWelcome();
        this.focusElement('welcome-title');
    }

    closeWelcome() {
        if (!this.welcome) return;
        this.welcome = null;
        new LocalStorageAdapter().setItem(WELCOME_SEEN_KEY, 'true');
        this.renderWelcome();
    }

    // What "Create" would make from the current choices
    welcomeChoice() {
        const w = this.welcome;
        if (w.step === 'math') {
            const operations = Object.keys(MATH_OPERATIONS).filter(name => w.operations.has(name));
            const cards = operations.reduce((all, name) => all.concat(mathCards(name)), []);
            return {
                deck: { type: 'math', name: 'Math', front: { name: 'Question', code: '' }, back: { name: 'Answer', code: '' } },
                cards
            };
        }
        const typed = w.other.trim();
        const front = languageSide(typed || w.language);
        const back = languageSide(w.back);
        const hasStarter = back.name === 'English' && Boolean(STARTER_WORDS[front.name]);
        return {
            deck: { type: 'language', name: front.name, front, back },
            cards: hasStarter && w.starter ? starterCards(front.name) : [],
            hasStarter,
            error: front.name.toLowerCase() === back.name.toLowerCase() ? 'Pick two different languages.' : ''
        };
    }

    createWelcomeDeck() {
        const choice = this.welcomeChoice();
        if (choice.error) {
            this.welcome.error = choice.error;
            this.renderWelcome();
            return null;
        }
        const deck = this.addDeck(choice.deck, choice.cards);
        this.setDeck(deck.id);
        this.welcome.step = 'ready';
        this.welcome.deck = deck;
        this.welcome.count = choice.cards.length;
        new LocalStorageAdapter().setItem(WELCOME_SEEN_KEY, 'true');
        this.renderWelcome();
        this.focusElement('welcome-ready-title');
        return deck;
    }

    renderWelcome() {
        const overlay = document.getElementById('welcome');
        if (!overlay) return;
        const w = this.welcome;
        overlay.hidden = !w;
        // Nothing behind the welcome can be reached while it is open
        document.querySelectorAll('.app-header, .container').forEach(element => {
            if (element.toggleAttribute) element.toggleAttribute('inert', !!w);
        });
        if (document.body && document.body.classList) document.body.classList.toggle('welcome-open', !!w);
        if (!w) return;

        const set = (id, text) => {
            const element = document.getElementById(id);
            if (element) element.textContent = text;
        };
        const show = (id, visible) => {
            const element = document.getElementById(id);
            if (element) element.hidden = !visible;
        };
        ['start', 'language', 'math', 'ready'].forEach(step => show(`welcome-step-${step}`, w.step === step));
        if (overlay.dataset) overlay.dataset.step = w.step;
        set('welcome-title', w.reopened ? 'How Flashcards works' : 'Welcome to Flashcards');
        set('welcome-ask', w.reopened ? 'Add another deck' : 'What would you like to start with?');
        show('welcome-account', !w.reopened && !this.account && this.auth.configured);

        document.querySelectorAll('[data-language]').forEach(button => {
            button.setAttribute('aria-pressed', String(!w.other.trim() && button.dataset.language === w.language));
        });
        document.querySelectorAll('[data-operation]').forEach(button => {
            button.setAttribute('aria-pressed', String(w.operations.has(button.dataset.operation)));
        });
        if (w.step === 'language' || w.step === 'math') {
            const choice = this.welcomeChoice();
            const count = choice.cards.length;
            const label = `Create ${choice.deck.name} deck${count ? ` · ${count} cards` : ''}`;
            set(`welcome-create-${w.step}`, label);
            if (w.step === 'language') {
                show('welcome-starter-row', choice.hasStarter);
                set('welcome-error', w.error);
                show('welcome-error', !!w.error);
            }
        }
        if (w.step === 'ready') {
            set('welcome-ready-title', `Your ${w.deck.name} deck is ready`);
            set('welcome-ready-text', w.count
                ? `It has ${w.count} cards to start with. You can change them or add your own at any time.`
                : 'It is empty for now. Add a few cards you want to remember.');
            const start = document.getElementById('welcome-start-btn');
            if (start) start.hidden = w.count === 0;
        }
    }

    handleWelcomeClick(button) {
        const w = this.welcome;
        if (!w) return;
        const { welcomeAction, language, operation } = button.dataset;
        if (language) {
            w.language = language;
            w.other = '';
            w.error = '';
            this.setInputValue('welcome-other', '');
        } else if (operation) {
            if (w.operations.has(operation)) w.operations.delete(operation);
            else w.operations.add(operation);
        } else if (welcomeAction === 'language' || welcomeAction === 'math' || welcomeAction === 'start') {
            w.step = welcomeAction;
        } else if (welcomeAction === 'create') {
            this.createWelcomeDeck();
            return;
        } else if (welcomeAction === 'sign-in') {
            this.signIn();
            return;
        } else if (welcomeAction === 'study' || welcomeAction === 'add-card') {
            this.closeWelcome();
            this.switchTab(welcomeAction === 'study' ? 'study' : 'manage');
            if (welcomeAction === 'add-card') this.openAddCard();
            return;
        } else if (welcomeAction === 'close') {
            this.closeWelcome();
            return;
        }
        this.renderWelcome();
    }

    setupDeckListeners() {
        const openPicker = () => this.openDeckSheet();
        this.listen('study-deck-btn', 'click', openPicker);
        this.listen('cards-deck-btn', 'click', openPicker);
        this.listen('add-deck-btn', 'click', () => this.openWelcome(true));
        this.listen('help-btn', 'click', () => this.openWelcome(true));
        this.listen('deck-sheet', 'click', (e) => {
            const button = e.target && e.target.closest ? e.target.closest('[data-deck-action]') : null;
            if (button) this.handleDeckAction(button.dataset.deckAction, button.dataset.deck);
        });
        this.listen('deck-sheet', 'keydown', (e) => {
            if (e.key === 'Enter' && e.target.id === 'deck-name-input') this.handleDeckAction('rename');
        });
        this.listen('welcome', 'click', (e) => {
            const button = e.target && e.target.closest ? e.target.closest('button') : null;
            if (button) this.handleWelcomeClick(button);
        });
        const choose = (key, value) => {
            if (!this.welcome) return;
            this.welcome[key] = value;
            this.welcome.error = '';
            this.renderWelcome();
        };
        this.listen('welcome-other', 'input', (e) => choose('other', e.target.value));
        this.listen('welcome-back-language', 'change', (e) => choose('back', e.target.value));
        this.listen('welcome-starter', 'change', (e) => choose('starter', e.target.checked));

        // Math symbols that phone keyboards bury
        ['bulgarian-input', 'english-input'].forEach(id => this.listen(id, 'focus', () => { this.symbolField = id; }));
        this.listen('math-symbols', 'click', (e) => {
            const button = e.target && e.target.closest ? e.target.closest('[data-symbol]') : null;
            if (button) this.insertSymbol(button.dataset.symbol);
        });

        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            if (this.welcome) this.closeWelcome();
            else this.closeDeckSheet();
        });

        // Voices load after the page does in some browsers
        if (this.speechSupported() && window.speechSynthesis.addEventListener) {
            window.speechSynthesis.addEventListener('voiceschanged', () => this.updateSpeakButton());
        }
    }

    insertSymbol(symbol) {
        const input = document.getElementById(this.symbolField);
        if (!input) return;
        const value = String(input.value || '');
        input.value = value + (value && !value.endsWith(' ') ? ' ' : '') + symbol + ' ';
        this.focusElement(this.symbolField);
    }

    deckCards(deckId = this.deckId) {
        return this.cards.filter(card => (card.deckId || DEFAULT_DECK_ID) === (deckId || DEFAULT_DECK_ID));
    }
    
    parseStoredCards(stored) {
        try {
            const cards = JSON.parse(stored);
            if (Array.isArray(cards)) {
                return cards;
            }
        } catch (e) {
            // Fall through to the unreadable-data handling below
        }
        // Keep the unreadable data so it can be recovered, and start with an empty deck
        // instead of failing to load the app
        this.storage.setItem('flashcardsCorruptBackup', stored);
        console.error('Saved flashcards were unreadable; starting with an empty deck.');
        return [];
    }

    saveToStorage() {
        this.storage.saveCards(this.cards);
    }

    // Study profiles: several people can share one copy of the app, each with their own study time
    loadUsers() {
        // The storage decides whose list this is: this browser's, or a signed-in account's cached copy
        let users = [];
        const stored = this.storage.getItem('studyUsers');
        if (stored) {
            try {
                const parsed = JSON.parse(stored);
                if (Array.isArray(parsed)) {
                    users = parsed
                        .filter(name => typeof name === 'string' && name.trim())
                        .map(name => name.trim());
                }
            } catch (e) {
                // Unreadable list: fall back to the default profile below
            }
        }
        if (users.length === 0 || (this.account && !users.includes(DEFAULT_USER))) {
            users.unshift(DEFAULT_USER); // Guest is built in
        }
        this.users = users;

        const saved = this.storage.getItem('currentUser');
        this.currentUser = this.users.includes(saved) ? saved : this.users[0];
        this.saveUsers();
    }

    saveUsers() {
        this.storage.setItem('studyUsers', JSON.stringify(this.users));
        this.storage.setItem('currentUser', this.currentUser);
    }

    // Everyone studying except Guest, as the account's people list holds them
    people() {
        return this.users.filter(name => name !== DEFAULT_USER);
    }

    // A signed-in account keeps the list on the server so every device sees the same people
    syncPeople() {
        if (this.storage.isRemote) this.storage.savePeople(this.people());
    }

    addUser(name) {
        const trimmed = (name || '').trim();
        if (!trimmed) return null;

        // Names are matched case-insensitively so "Maria" and "maria" stay one person
        const existing = this.users.find(user => user.toLowerCase() === trimmed.toLowerCase());
        const user = existing || trimmed;
        if (!existing) {
            this.users.push(user);
            this.syncPeople();
        }
        this.setCurrentUser(user);
        return user;
    }

    setCurrentUser(name) {
        if (!this.users.includes(name)) return;
        if (name === this.currentUser) {
            this.saveUsers();
            return;
        }
        // The time so far belongs to whoever started the session
        if (this.inSession) {
            this.endSession();
        }
        this.currentUser = name;
        this.saveUsers();
        this.loadTodayTotals();
        this.updateUI();
    }

    // Today's stats belong to one person, so they are recounted from that person's sessions
    loadTodayTotals() {
        const today = this.dateKey(Date.now());
        const todaysSessions = this.studySessions.filter(
            session => session.user === this.currentUser && session.date === today
        );
        this.totalTimeToday = todaysSessions.reduce((total, session) => total + session.seconds, 0);
        this.reviewedToday = todaysSessions.reduce((total, session) => total + session.cards, 0);
        this.storage.setItem('reviewDate', new Date().toDateString());
        this.storage.setItem('reviewedToday', this.reviewedToday.toString());
        this.storage.setItem('totalTimeToday', this.totalTimeToday.toString());
    }

    // Study history
    loadStudySessions() {
        let sessions = [];
        const stored = this.storage.getItem('studySessions');
        if (stored) {
            try {
                const parsed = JSON.parse(stored);
                if (Array.isArray(parsed)) {
                    sessions = parsed.filter(session => session && typeof session.date === 'string');
                }
            } catch (e) {
                // Unreadable history: start a fresh log rather than failing to load the app
                console.error('Saved study history was unreadable; starting a new one.');
            }
        }
        this.studySessions = sessions.map(session => ({
            id: session.id,
            user: typeof session.user === 'string' && session.user.trim() ? session.user.trim() : DEFAULT_USER,
            date: session.date,
            startedAt: session.startedAt || null,
            seconds: Number(session.seconds) || 0,
            cards: Number(session.cards) || 0
        }));

        const loaded = this.studySessions.length;
        this.pruneStudySessions();
        if (this.studySessions.length !== loaded) {
            this.saveStudySessions();
        }
    }

    saveStudySessions() {
        this.storage.saveSessions(this.studySessions);
    }

    recordStudySession(user, seconds, cards, startedAt) {
        if (!(seconds > 0)) return null; // Nothing to show for a session that took no time

        const record = {
            id: `${startedAt}-${this.studySessions.length}`,
            user: user || DEFAULT_USER,
            date: this.dateKey(startedAt),
            startedAt: new Date(startedAt).toISOString(),
            seconds,
            cards: Math.max(0, cards)
        };
        this.studySessions.push(record);
        this.pruneStudySessions();
        this.storage.appendSession(record, this.studySessions);
        return record;
    }

    pruneStudySessions() {
        const cutoff = this.shiftDateKey(-STUDY_HISTORY_DAYS);
        this.studySessions = this.studySessions.filter(session => session.date >= cutoff);
    }

    // Time tracked before study history existed would otherwise disappear from today's stats
    migrateLegacyTodayTime() {
        if (this.storage.getItem('studyHistoryMigrated') === 'true') return;
        this.storage.setItem('studyHistoryMigrated', 'true');

        if (this.studySessions.length === 0 && (this.totalTimeToday > 0 || this.reviewedToday > 0)) {
            const startedAt = Date.now() - this.totalTimeToday * 1000;
            this.studySessions.push({
                id: `legacy-${startedAt}`,
                user: this.currentUser,
                date: this.dateKey(Date.now()),
                startedAt: new Date(startedAt).toISOString(),
                seconds: this.totalTimeToday,
                cards: this.reviewedToday
            });
            this.saveStudySessions();
        }
    }

    // Local calendar day as YYYY-MM-DD, so days sort and compare as plain strings
    dateKey(timestamp) {
        const date = new Date(timestamp);
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${date.getFullYear()}-${month}-${day}`;
    }

    shiftDateKey(dayOffset) {
        const date = new Date();
        date.setHours(12, 0, 0, 0); // Midday, so a daylight-saving shift cannot change the date
        date.setDate(date.getDate() + dayOffset);
        return this.dateKey(date.getTime());
    }

    // Aggregates the last `days` calendar days, ending today
    getStudyStats(days, user = ALL_USERS_OPTION) {
        const dayKeys = [];
        for (let offset = days - 1; offset >= 0; offset--) {
            dayKeys.push(this.shiftDateKey(-offset));
        }

        const inRange = this.studySessions.filter(session => session.date >= dayKeys[0]);
        const matching = user === ALL_USERS_OPTION ? inRange : inRange.filter(session => session.user === user);

        const byDay = new Map(dayKeys.map(date => [date, { date, seconds: 0, cards: 0, sessions: 0 }]));
        matching.forEach(session => {
            const day = byDay.get(session.date);
            if (!day) return;
            day.seconds += session.seconds;
            day.cards += session.cards;
            day.sessions++;
        });

        const byUser = new Map();
        inRange.forEach(session => {
            if (!byUser.has(session.user)) {
                byUser.set(session.user, { user: session.user, seconds: 0, cards: 0, sessions: 0 });
            }
            const totals = byUser.get(session.user);
            totals.seconds += session.seconds;
            totals.cards += session.cards;
            totals.sessions++;
        });

        const totalSeconds = matching.reduce((total, session) => total + session.seconds, 0);
        return {
            days: dayKeys.map(date => byDay.get(date)),
            totalSeconds,
            totalCards: matching.reduce((total, session) => total + session.cards, 0),
            totalSessions: matching.length,
            averageSeconds: Math.round(totalSeconds / days),
            byUser: Array.from(byUser.values()).sort((a, b) => b.seconds - a.seconds)
        };
    }

    // Days in a row with practice. A day not practised yet does not break the run until it is over.
    getStreak(user = ALL_USERS_OPTION) {
        const practised = new Set(this.studySessions
            .filter(session => session.seconds > 0 && (user === ALL_USERS_OPTION || session.user === user))
            .map(session => session.date));

        let offset = practised.has(this.shiftDateKey(0)) ? 0 : -1;
        let streak = 0;
        while (practised.has(this.shiftDateKey(offset))) {
            streak++;
            offset--;
        }
        return streak;
    }

    nextCardId() {
        // Unique ID: the timestamp, or one past the last ID if cards are created within the same ms
        this.lastCardId = Math.max(Date.now(), this.lastCardId + 1);
        return this.lastCardId;
    }

    addCard(front, back, category = '') {
        if (!this.currentDeck()) {
            this.decks.push(defaultDeck());
            this.selectDeck(DEFAULT_DECK_ID);
            this.storage.saveDeck(this.currentDeck(), this.decks);
        }
        const card = {
            id: this.nextCardId(),
            deckId: this.deckId,
            front: front.trim(),
            back: back.trim(),
            category: category.trim(),
            createdAt: new Date().toISOString(),
            buried: false
        };
        
        this.cards.push(card);
        this.storage.createCard(card, this.cards);
        this.updateUI();
        
        return card;
    }

    deleteCard(id) {
        this.cards = this.cards.filter(card => card.id !== id);
        this.storage.deleteCard(id, this.cards);
        
        // Adjust current index if needed
        if (this.currentCardIndex >= this.cards.length) {
            this.currentCardIndex = Math.max(0, this.cards.length - 1);
        }
        
        this.updateUI();
    }

    editCard(id, front, back, category = '') {
        const card = this.cards.find(c => c.id === id);
        if (card) {
            card.front = front.trim();
            card.back = back.trim();
            card.category = category.trim();
            this.storage.updateCard(id, { front: card.front, back: card.back, category: card.category }, this.cards);
            this.updateUI();
        }
    }

    buryCard(id) {
        const card = this.cards.find(c => c.id === id);
        if (card) {
            card.buried = !card.buried;
            this.storage.updateCard(id, { buried: card.buried }, this.cards);
            this.updateUI();
        }
    }

    // Delete from the My cards list: the card goes at once, but the API only hears about it
    // once the "Card deleted · Undo" message has gone, so Undo needs nothing from the server
    deleteCardWithUndo(id) {
        this.commitPendingDelete();
        const index = this.cards.findIndex(card => card.id === id);
        if (index < 0) return;
        const [card] = this.cards.splice(index, 1);
        this.storage.saveCards(this.cards);
        if (this.editingCardId === id) this.resetCardForm();
        if (this.currentCardIndex >= this.cards.length) {
            this.currentCardIndex = Math.max(0, this.cards.length - 1);
        }
        const pending = { card, index };
        this.pendingDelete = pending;
        this.updateUI();
        // Each message acts only on its own delete, never on a newer one
        this.showToast('Card deleted', {
            undo: () => this.undoDelete(pending),
            onDone: () => this.commitPendingDelete(pending)
        });
    }

    // Sends the waiting delete to storage. With `only`, does so only if that delete is still waiting.
    commitPendingDelete(only = null) {
        const pending = this.pendingDelete;
        if (!pending || (only && only !== pending)) return;
        this.pendingDelete = null;
        this.storage.deleteCard(pending.card.id, this.cards);
    }

    undoDelete(only = null) {
        const pending = this.pendingDelete;
        if (!pending || (only && only !== pending)) return;
        this.pendingDelete = null;
        this.cards.splice(Math.min(pending.index, this.cards.length), 0, pending.card);
        this.storage.saveCards(this.cards);
        this.updateUI();
    }

    // Skip for now / Bring back into study, from the My cards list
    toggleSkip(id) {
        const card = this.cards.find(c => c.id === id);
        if (!card) return;
        this.buryCard(id);
        this.showToast(card.buried ? 'Card skipped for now' : 'Card is back in study');
    }

    // The add/edit form: always on screen on wide screens, a panel from the bottom on phones and tablets
    openAddCard() {
        this.resetCardForm();
        if (this.cardsTopic !== null && this.cardsTopic !== '') this.formTopic = this.cardsTopic;
        this.cardFormOpen = true;
        this.updateCardForm();
        this.focusElement('bulgarian-input');
    }

    startEditCard(id) {
        const card = this.cards.find(c => c.id === id);
        if (!card) return;

        this.editingCardId = id;
        this.setInputValue('bulgarian-input', card.front);
        this.setInputValue('english-input', card.back);
        this.setInputValue('category-input', '');
        this.formTopic = card.category || '';
        this.newTopicOpen = false;
        this.cardFormError = null;
        this.cardFormOpen = true;
        this.closeSheet();
        this.updateManageTab();
        const form = document.getElementById('card-form');
        if (form && typeof form.scrollIntoView === 'function') form.scrollIntoView({ block: 'nearest' });
        this.focusElement('bulgarian-input');
    }

    cancelEdit() {
        this.resetCardForm();
        this.updateManageTab();
    }

    // Back to an empty "Add a card" form, closed on phones. The picked topic is kept for the next card.
    resetCardForm() {
        this.editingCardId = null;
        this.setInputValue('bulgarian-input', '');
        this.setInputValue('english-input', '');
        this.setInputValue('category-input', '');
        if (this.newTopicOpen) this.formTopic = '';
        this.newTopicOpen = false;
        this.cardFormError = null;
        this.cardFormOpen = false;
    }

    // The topic the form will save: a typed new topic wins over the picked chip
    formTopicValue() {
        if (this.newTopicOpen) {
            const input = document.getElementById('category-input');
            return input ? String(input.value || '').trim() : '';
        }
        return this.formTopic;
    }

    // Saves the add/edit form. `addAnother` keeps the panel open for the next card.
    saveCardForm(addAnother = false) {
        const bulgarianInput = document.getElementById('bulgarian-input');
        const englishInput = document.getElementById('english-input');
        const bulgarian = String(bulgarianInput.value || '').trim();
        const english = String(englishInput.value || '').trim();
        const category = this.formTopicValue();

        if (!bulgarian || !english) {
            const sides = this.deckSides();
            this.cardFormError = this.isMathDeck()
                ? 'Fill in both the question and the answer.'
                : `Fill in both the ${sides.front.name} and the ${sides.back.name}.`;
            this.updateCardForm();
            this.focusElement(bulgarian ? 'english-input' : 'bulgarian-input');
            return null;
        }

        const tooLong = tooLongMessage(bulgarian, english, category);
        if (tooLong) {
            this.cardFormError = tooLong;
            this.updateCardForm();
            return null;
        }

        // Every card needs a topic, so cards can always be studied and filtered by one
        if (!category) {
            this.cardFormError = this.newTopicOpen ? 'Type a name for the new topic.' : 'Choose a topic for this card.';
            this.updateCardForm();
            if (this.newTopicOpen) {
                this.focusElement('category-input');
            } else {
                const firstTopic = document.querySelector('#form-topics button');
                if (firstTopic && typeof firstTopic.focus === 'function') firstTopic.focus();
            }
            return null;
        }

        if (this.editingCardId !== null) {
            const id = this.editingCardId;
            this.editCard(id, bulgarian, english, category);
            this.resetCardForm();
            this.updateManageTab();
            this.showToast('Card updated');
            return this.cards.find(c => c.id === id) || null;
        }

        const card = this.addCard(bulgarian, english, category);
        this.formTopic = category;
        this.newTopicOpen = false;
        this.cardFormError = null;
        this.setInputValue('bulgarian-input', '');
        this.setInputValue('english-input', '');
        this.setInputValue('category-input', '');
        if (!addAnother) this.cardFormOpen = false;
        this.updateManageTab();
        this.showToast('Card added');
        if (addAnother || !this.isPhone()) this.focusElement('bulgarian-input');
        return card;
    }

    setInputValue(id, value) {
        const input = document.getElementById(id);
        if (input) input.value = value;
    }

    focusElement(id) {
        const element = document.getElementById(id);
        if (element && typeof element.focus === 'function') element.focus();
    }

    // Below this width the add/edit form is a panel that slides up rather than always on screen
    isPhone() {
        return typeof window !== 'undefined' && typeof window.matchMedia === 'function' &&
            window.matchMedia('(max-width: 899px)').matches;
    }

    // Session management
    // `practiceCards` starts a session on exactly those cards (the summary's "Practice the ones I missed")
    startSession(practiceCards = null) {
        // Start actual session with selected options
        let filteredCards = Array.isArray(practiceCards)
            ? practiceCards.filter(card => !card.buried)
            : this.getFilteredCardsByCategory();
        if (filteredCards.length === 0) {
            // The Start button shows 0 cards and is disabled, so there is nothing to start
            return;
        }
        
        if (!Array.isArray(practiceCards)) {
            // Shuffle cards if enabled (before limiting to ensure random selection)
            if (this.shuffleEnabled) {
                filteredCards = this.shuffleArray([...filteredCards]);
            }
            
            // Apply card limit if set
            if (this.cardLimit !== null && this.cardLimit > 0) {
                filteredCards = filteredCards.slice(0, this.cardLimit);
            }
        }
        
        this.summary = null;
        this.inSession = true;
        this.sessionCards = filteredCards; // Snapshot of filtered cards
        this.sessionTotalCards = filteredCards.length;
        this.sessionReviewedCards = new Set();
        this.currentCardIndex = 0;
        this.reviewQueue = []; // Clear review queue for new session
        this.sessionStartTime = Date.now(); // Record start time
        this.sessionPausedTime = 0; // Reset pause tracking
        this.sessionPauseStart = null; // Reset pause tracking
        this.sessionUser = this.currentUser; // This session's time is counted for whoever is selected now
        this.sessionStartReviewed = this.reviewedToday;
        this.sessionGot = new Set();
        this.sessionMissed = new Set();
        this.sessionSkipped = new Set();
        this.pauseReasons = new Set();
        this.resetFlip();
        this.updateUI();
    }

    // Returns the seconds the session counted for
    endSession() {
        let elapsedSeconds = 0;
        // Calculate and save elapsed time if session was active
        if (this.sessionStartTime !== null) {
            this.resumeSession(); // Time spent away is already in sessionPausedTime
            elapsedSeconds = Math.max(0, Math.round((Date.now() - this.sessionStartTime) / 1000) - this.sessionPausedTime);
            this.totalTimeToday += elapsedSeconds;
            this.storage.setItem('totalTimeToday', this.totalTimeToday.toString());
            this.recordStudySession(
                this.sessionUser || this.currentUser,
                elapsedSeconds,
                this.reviewedToday - this.sessionStartReviewed,
                this.sessionStartTime
            );
        }
        
        this.inSession = false;
        this.sessionCards = [];
        this.sessionTotalCards = 0;
        this.sessionReviewedCards = new Set();
        this.reviewQueue = []; // Clear review queue
        this.sessionStartTime = null;
        this.sessionPausedTime = 0; // Reset pause tracking
        this.sessionPauseStart = null; // Reset pause tracking
        this.sessionUser = null;
        this.sessionStartReviewed = 0;
        this.pauseReasons = new Set();
        this.stopSpeaking();
        this.resetFlip();
        this.updateUI();
        return elapsedSeconds;
    }

    // The session clock stops while the page is hidden or another screen is open
    pauseSession(reason) {
        if (!this.inSession) return;
        this.pauseReasons.add(reason);
        if (this.sessionPauseStart === null) {
            this.sessionPauseStart = Date.now();
        }
    }

    // With a reason, only that reason is lifted; the clock restarts once none is left
    resumeSession(reason) {
        if (reason !== undefined) this.pauseReasons.delete(reason);
        else this.pauseReasons.clear();
        if (this.pauseReasons.size === 0 && this.sessionPauseStart !== null) {
            this.sessionPausedTime += Math.round((Date.now() - this.sessionPauseStart) / 1000);
            this.sessionPauseStart = null;
        }
    }

    isSessionComplete() {
        if (!this.inSession) return false;
        
        // Session is complete when all cards have been reviewed
        return this.sessionCards.every(card => this.sessionReviewedCards.has(card.id));
    }

    // Navigation
    nextCard() {
        const filteredCards = this.inSession ? this.getFilteredCards() : this.sessionCards;
        if (this.currentCardIndex < filteredCards.length - 1) {
            this.currentCardIndex++;
            this.resetFlip();
            this.incrementReviewCount();
            this.updateUI();
        } else if (this.inSession) {
            // If we're at the last card in a session, check if session is complete
            if (this.isSessionComplete()) {
                this.showSessionComplete();
            }
        }
    }

    previousCard() {
        if (this.currentCardIndex > 0) {
            this.currentCardIndex--;
            this.resetFlip();
            this.updateUI();
        }
    }

    flipCard() {
        this.isFlipped = !this.isFlipped;
        const flashcard = document.getElementById('flashcard');
        
        if (this.isFlipped) {
            flashcard.classList.add('flipped');
            this.showFeedbackButtons();
        } else {
            flashcard.classList.remove('flipped');
            this.hideFeedbackButtons();
        }
        this.updateSpeakButton();
    }

    resetFlip() {
        this.isFlipped = false;
        const flashcard = document.getElementById('flashcard');
        // Skip the flip-back animation: the card's text changes right after this, and the
        // back would show the next card's answer while it rotated to the front
        flashcard.classList.add('no-transition');
        flashcard.classList.remove('flipped');
        void flashcard.offsetWidth; // Apply the unflipped state before re-enabling the transition
        flashcard.classList.remove('no-transition');
        this.hideFeedbackButtons();
    }

    incrementReviewCount() {
        this.reviewedToday++;
        this.storage.setItem('reviewedToday', this.reviewedToday.toString());
    }

    showFeedbackButtons() {
        document.getElementById('flip-btn').style.display = 'none';
        document.getElementById('next-btn').style.display = 'none';
        document.getElementById('easy-btn').style.display = 'inline-block';
        document.getElementById('review-btn').style.display = 'inline-block';
        document.getElementById('bury-btn').style.display = 'inline-block';
    }

    hideFeedbackButtons() {
        document.getElementById('flip-btn').style.display = '';
        document.getElementById('next-btn').style.display = 'inline-block';
        document.getElementById('easy-btn').style.display = 'none';
        document.getElementById('review-btn').style.display = 'none';
        document.getElementById('bury-btn').style.display = 'none';
    }

    markEasy() {
        // Show animation first, then navigate after animation completes
        this.animateButton('easy-btn');
        
        // Delay navigation to allow animation to complete
        setTimeout(() => {
            // Mark card as reviewed in session
            if (this.inSession) {
                const filteredCards = this.getFilteredCards();
                const currentCard = filteredCards[this.currentCardIndex];
                if (currentCard) {
                    this.sessionReviewedCards.add(currentCard.id);
                    this.sessionGot.add(currentCard.id);
                    this.sessionSkipped.delete(currentCard.id);
                }
                
                // If we're on the last card, end the session
                // (User has reviewed all cards they wanted to review)
                if (this.currentCardIndex === filteredCards.length - 1) {
                    this.incrementReviewCount(); // nextCard() counts every other card
                    this.showSessionComplete();
                    return;
                }
            }
            
            // Card was easy - increment review count and move to next
            this.nextCard();
        }, 300);
    }

    markBuried() {
        // Show animation first, then navigate after animation completes
        this.animateButton('bury-btn');
        
        // Delay navigation to allow animation to complete
        setTimeout(() => {
            if (this.inSession) {
                const filteredCards = this.getFilteredCards();
                const currentCard = filteredCards[this.currentCardIndex];
                
                if (currentCard) {
                    // Mark card as buried
                    currentCard.buried = true;
                    this.storage.updateCard(currentCard.id, { buried: true }, this.cards);
                    
                    // Mark as reviewed
                    this.sessionReviewedCards.add(currentCard.id);
                    this.sessionSkipped.add(currentCard.id);
                    
                    // Remove from session cards
                    this.sessionCards = this.sessionCards.filter(c => c.id !== currentCard.id);
                    
                    // Remove from review queue if present
                    this.reviewQueue = this.reviewQueue.filter(id => id !== currentCard.id);
                    
                    // Reset flip state and increment review count
                    this.resetFlip();
                    this.incrementReviewCount();
                    
                    // Check if there are any cards left
                    const updatedFilteredCards = this.getFilteredCards();
                    if (updatedFilteredCards.length === 0 || this.currentCardIndex >= updatedFilteredCards.length) {
                        // No more cards - end session
                        this.showSessionComplete();
                        return;
                    }
                    
                    // Update UI to show the card now at current index
                    this.updateUI();
                }
            }
        }, 300);
    }

    markForReview() {
        // Show animation first, then navigate after animation completes
        this.animateButton('review-btn');
        
        // Delay navigation to allow animation to complete
        setTimeout(() => {
            if (this.inSession) {
                // In session mode: add to review queue within session
                const filteredCards = this.getFilteredCards();
                const currentCard = filteredCards[this.currentCardIndex];
                
                if (currentCard) {
                    // Check if card is already in the queue before adding it
                    const wasAlreadyQueued = this.reviewQueue.includes(currentCard.id);
                    
                    // Allow cards to be added to review queue multiple times
                    // Each press of "Review Again" adds another instance
                    this.reviewQueue.push(currentCard.id);
                    
                    // Mark as reviewed (we'll see it again at the end)
                    this.sessionReviewedCards.add(currentCard.id);
                    this.sessionMissed.add(currentCard.id);
                    
                    // Reset flip state and increment review count
                    this.resetFlip();
                    this.incrementReviewCount();
                    
                    // Handle index based on whether card was already queued:
                    // - If card was NOT in queue: it moves from non-queued to end, next card slides into current position
                    // - If card WAS in queue: it gets duplicated at end, first occurrence stays, so we need to move forward
                    if (wasAlreadyQueued) {
                        this.currentCardIndex++;
                    }
                    // else: keep currentIndex the same (next card slides into current position)
                    
                    // Check if session should end
                    // Session ends only if we've reviewed all original cards AND there are no more cards ahead
                    const updatedFilteredCards = this.getFilteredCards();
                    const remainingCards = updatedFilteredCards.slice(this.currentCardIndex);
                    if (this.isSessionComplete() && remainingCards.length === 0) {
                        this.showSessionComplete();
                        return;
                    }
                    
                    // Update UI to show the card now at current index
                    this.updateUI();
                } else {
                    // If card doesn't exist, just move to next card
                    this.nextCard();
                }
            } else {
                // Not in session mode: use existing behavior
                const filteredCards = this.getFilteredCards();
                const currentCard = filteredCards[this.currentCardIndex];
                
                if (currentCard) {
                    // Allow cards to be added to review queue multiple times
                    this.reviewQueue.push(currentCard.id);
                    
                    // Move to the next card
                    this.nextCard();
                } else {
                    // If card doesn't exist, just move to next card
                    this.nextCard();
                }
            }
        }, 300);
    }

    animateButton(buttonId) {
        const button = document.getElementById(buttonId);
        button.classList.add('animating');
        
        // Remove animation class after animation completes
        setTimeout(() => {
            button.classList.remove('animating');
        }, 300);
    }

    shuffleArray(array) {
        // Fisher-Yates shuffle algorithm
        const shuffled = [...array];
        for (let i = shuffled.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        return shuffled;
    }

    // Category management
    getCategories() {
        // Get unique categories from all cards
        const categories = new Set();
        this.deckCards().forEach(card => {
            const category = card.category || '';
            categories.add(category);
        });
        // By name, with numbers in order: "2 times table" before "10 times table"
        return Array.from(categories).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    }

    setActiveCategories(categories) {
        this.activeCategories = categories;
        this.storage.setItem('activeCategories', JSON.stringify(categories));
        this.syncPreferences();
        this.currentCardIndex = 0; // Reset to first card when filter changes
        this.reviewQueue = []; // Clear review queue when filter changes
        this.resetFlip();
        this.updateUI();
    }

    // Get cards filtered by category only (ignoring session state)
    getFilteredCardsByCategory() {
        // Filter out buried cards
        const activeCards = this.deckCards().filter(card => !card.buried);
        
        if (this.activeCategories.length === 0) {
            return activeCards;
        } else {
            return activeCards.filter(card => {
                const category = card.category || '';
                return this.activeCategories.includes(category);
            });
        }
    }

    getFilteredCards() {
        // In session mode, return session cards with review queue ordering
        if (this.inSession) {
            // If there are cards in the review queue, reorganize the deck
            if (this.reviewQueue.length > 0) {
                const queuedCardIds = new Set(this.reviewQueue);
                
                // Split into non-queued and queued groups
                const nonQueuedCards = [];
                
                for (const card of this.sessionCards) {
                    if (!queuedCardIds.has(card.id)) {
                        nonQueuedCards.push(card);
                    }
                }
                
                // Build queued cards by iterating through reviewQueue to preserve duplicates
                // Each entry in reviewQueue should result in one card in the final array
                const queuedCards = [];
                for (const cardId of this.reviewQueue) {
                    const card = this.sessionCards.find(c => c.id === cardId);
                    if (card) {
                        queuedCards.push(card);
                    }
                }
                
                // Return non-queued cards first, then queued cards at the end
                return [...nonQueuedCards, ...queuedCards];
            }
            
            return this.sessionCards;
        }
        
        // Get base filtered cards by category
        let filteredCards = this.getFilteredCardsByCategory();
        
        // If there are cards in the review queue, reorganize the deck
        if (this.reviewQueue.length > 0) {
            // Create a Set of queued card IDs for fast lookup
            const queuedCardIds = new Set(this.reviewQueue);
            
            // Split filtered cards into two groups:
            // 1. Cards NOT in the queue (keep in original order)
            // 2. Cards in the queue (will be appended at the end)
            const nonQueuedCards = [];
            const queuedCards = [];
            
            for (const card of filteredCards) {
                if (queuedCardIds.has(card.id)) {
                    queuedCards.push(card);
                } else {
                    nonQueuedCards.push(card);
                }
            }
            
            // Return non-queued cards first, then queued cards at the end
            return [...nonQueuedCards, ...queuedCards];
        }
        
        return filteredCards;
    }

    loadCategoryPreference() {
        const saved = this.storage.getItem('activeCategories');
        if (saved) {
            try {
                this.activeCategories = JSON.parse(saved);
            } catch (e) {
                this.activeCategories = [];
            }
        }
    }

    loadSessionPreferences() {
        const shuffleSaved = this.storage.getItem('shuffleEnabled');
        if (shuffleSaved !== null) {
            this.shuffleEnabled = shuffleSaved === 'true';
        }
        
        const cardLimitSaved = this.storage.getItem('cardLimit');
        if (cardLimitSaved !== null && cardLimitSaved !== '') {
            this.cardLimit = parseInt(cardLimitSaved);
        }
    }

    saveSessionPreferences() {
        this.storage.setItem('shuffleEnabled', this.shuffleEnabled.toString());
        if (this.cardLimit !== null) {
            this.storage.setItem('cardLimit', this.cardLimit.toString());
        } else {
            this.storage.removeItem('cardLimit');
        }
        this.syncPreferences();
    }

    // Preferences as the API stores them (the app's "no filter" is an empty array; the API's is null)
    collectPreferences() {
        return {
            studyDirection: this.direction,
            deck: this.deckId,
            activeCategories: this.activeCategories.length > 0 ? this.activeCategories.slice() : null,
            shuffleEnabled: this.shuffleEnabled,
            cardLimit: this.cardLimit !== null && this.cardLimit > 0 ? this.cardLimit : null,
            statsRangeDays: this.statsRangeDays
        };
    }

    syncPreferences() {
        this.storage.savePreferences(this.collectPreferences());
    }

    // Takes preferences from the API into the app state and the local cache
    applyPreferences(prefs) {
        if (!prefs) return;
        if (prefs.deck && this.decks.some(deck => deck.id === prefs.deck)) {
            this.deckId = prefs.deck;
            this.storage.setItem('currentDeck', this.deckId);
        }
        if (normalizeDirection(prefs.studyDirection)) {
            this.direction = normalizeDirection(prefs.studyDirection);
            this.storage.setItem('studyDirection', this.direction);
        }
        this.activeCategories = Array.isArray(prefs.activeCategories) ? prefs.activeCategories.slice() : [];
        this.storage.setItem('activeCategories', JSON.stringify(this.activeCategories));
        this.shuffleEnabled = prefs.shuffleEnabled === true;
        this.cardLimit = Number.isInteger(prefs.cardLimit) && prefs.cardLimit > 0 ? prefs.cardLimit : null;
        this.storage.setItem('shuffleEnabled', this.shuffleEnabled.toString());
        if (this.cardLimit !== null) {
            this.storage.setItem('cardLimit', this.cardLimit.toString());
        } else {
            this.storage.removeItem('cardLimit');
        }
        this.statsRangeDays = prefs.statsRangeDays === 30 ? 30 : 7;
        this.storage.setItem('statsRangeDays', this.statsRangeDays.toString());
    }

    // UI updates
    updateUI() {
        this.renderDeckButtons();
        this.renderDeckSheet();
        this.updateStudyTab();
        this.updateManageTab();
        this.updateStatsTab();
    }

    // Round initials for each person, in place of the old "Studying as" dropdown
    initialsFor(name) {
        const words = String(name).trim().split(/\s+/).filter(Boolean);
        if (words.length === 0) return '?';
        const letters = words.length === 1 ? Array.from(words[0]).slice(0, 1) : [Array.from(words[0])[0], Array.from(words[words.length - 1])[0]];
        return letters.join('').toUpperCase();
    }

    avatarHtml(name) {
        const index = Math.max(0, this.users.indexOf(name)) % AVATAR_COUNT;
        return `<span class="avatar avatar-${index}" aria-hidden="true">${this.escapeText(this.initialsFor(name))}</span>`;
    }

    updateUserSelect() {
        this.updateAccountBar();

        const chips = document.getElementById('user-chips');
        if (!chips) return;

        chips.innerHTML = this.users.map(user => {
            const selected = user === this.currentUser;
            return `<button type="button" class="chip person-chip${selected ? ' selected' : ''}" role="radio" aria-checked="${selected}" data-user="${this.escapeText(user)}">${this.avatarHtml(user)}<span class="person-name">${this.escapeText(user)}</span></button>`;
        }).join('');
    }

    optionHtml(value, label, selected = false) {
        return `<option value="${this.escapeText(value)}"${selected ? ' selected' : ''}>${this.escapeText(label)}</option>`;
    }

    // escapeHtml() leaves quotes alone, so it cannot be used for attribute values
    escapeText(text) {
        return String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    updateStudyTab() {
        const noCardsMessage = document.getElementById('no-cards-message');
        const cardContainer = document.getElementById('card-container');
        const startSessionBtn = document.getElementById('start-session-btn');
        const endSessionBtn = document.getElementById('end-session-btn');
        const studyOptions = document.getElementById('study-options');
        const statsSection = document.querySelector('.stats');
        const setup = document.getElementById('study-setup');
        const summary = document.getElementById('study-summary');
        const showSetup = !this.inSession && !this.summary;

        if (setup) setup.style.display = showSetup ? 'block' : 'none';
        if (summary) summary.style.display = this.summary ? 'block' : 'none';
        this.updateSessionChrome();
        if (this.summary) this.updateSummary();

        // Always show total filtered cards count (by category), even during sessions
        const displayCount = this.getFilteredCardsByCategory().length;
        document.getElementById('total-cards').textContent = displayCount;
        
        // Update reviewed today with time
        const timeString = this.formatTime(this.totalTimeToday);
        document.getElementById('reviewed-today').textContent = `${this.reviewedToday} cards, ${timeString}`;

        this.updateUserSelect();

        // Check if the open deck has any cards at all
        if (this.deckCards().length === 0) {
            noCardsMessage.style.display = 'block';
            const text = document.getElementById('no-cards-text');
            if (text) {
                text.textContent = this.currentDeck()
                    ? 'No cards in this deck yet! Go to "My cards" to add some.'
                    : 'No decks yet. Add one to start studying.';
            }
            const addDeck = document.getElementById('add-deck-btn');
            if (addDeck) addDeck.hidden = !!this.currentDeck();
            cardContainer.style.display = 'none';
            if (studyOptions) studyOptions.style.display = 'none';
            if (startSessionBtn) startSessionBtn.style.display = 'none';
            if (endSessionBtn) endSessionBtn.style.display = 'none';
            if (statsSection) statsSection.style.display = 'flex';
            return;
        }

        noCardsMessage.style.display = 'none';
        
        if (this.inSession) {
            // State 2: In session - show card and controls, hide options, start button, and stats
            cardContainer.style.display = 'block';
            if (studyOptions) studyOptions.style.display = 'none';
            if (startSessionBtn) startSessionBtn.style.display = 'none';
            if (endSessionBtn) endSessionBtn.style.display = 'inline-block';
            if (statsSection) statsSection.style.display = 'none';
            
            // Update the card display
            this.updateCardDisplay();
        } else {
            // State 1: Initial/Not in session - show options, start button, and stats; hide card
            cardContainer.style.display = 'none';
            if (studyOptions) studyOptions.style.display = 'flex';
            if (startSessionBtn) {
                startSessionBtn.style.display = 'inline-block';
                
                // Update button text based on card limit
                const filteredCount = this.getFilteredCards().length;
                const sessionCount = this.cardLimit !== null && this.cardLimit > 0 
                    ? Math.min(this.cardLimit, filteredCount) 
                    : filteredCount;
                startSessionBtn.textContent = `Start · ${sessionCount} card${sessionCount !== 1 ? 's' : ''}`;
                startSessionBtn.disabled = sessionCount === 0;
            }
            if (endSessionBtn) endSessionBtn.style.display = 'none';
            if (statsSection) statsSection.style.display = 'flex';
            
            // Update category filter display when showing options
            this.updateCategoryFilterDisplay();
            
            this.updateDirectionOptions();
            document.getElementById('direction-front-back').classList.toggle('active', this.direction === 'front-back');
            document.getElementById('direction-back-front').classList.toggle('active', this.direction === 'back-front');
            
            // Update shuffle checkbox and the card limit choice
            this.updateSessionOptionsDisplay();
        }
    }

    updateDirectionOptions() {
        const group = document.getElementById('direction-group');
        if (group) group.hidden = this.isMathDeck();
        const { front, back } = this.deckSides();
        document.getElementById('direction-front-back').textContent = `${front.name} → ${back.name}`;
        document.getElementById('direction-back-front').textContent = `${back.name} → ${front.name}`;
    }

    // The tab bar gets out of the way on phones while a session is on screen
    updateSessionChrome() {
        const body = document.body;
        if (body && body.classList) {
            body.classList.toggle('session-active', this.inSession && this.activeTab === 'study');
        }
    }

    updateSummary() {
        const summary = this.summary;
        const setText = (id, text) => {
            const element = document.getElementById(id);
            if (element) element.textContent = text;
        };
        setText('summary-title', `Nice work, ${summary.user}!`);
        setText('summary-got-it', String(summary.gotIt));
        setText('summary-practice', String(summary.toPractice));
        setText('summary-time', this.formatTime(summary.seconds));
        const practice = document.getElementById('practice-missed-btn');
        if (practice) {
            practice.style.display = summary.toPractice > 0 ? 'block' : 'none';
            practice.textContent = `Practice the ${summary.toPractice} I missed`;
        }
    }

    // What each side of the card on screen is called, with its speech code
    sideLanguages() {
        const sides = this.deckSides();
        return this.studyDirection() === 'front-back'
            ? { front: sides.front, back: sides.back }
            : { front: sides.back, back: sides.front };
    }

    // An empty voice list means the browser is not saying, so the button is offered anyway
    hasVoice(code) {
        if (!code || !this.speechSupported()) return false;
        const synth = window.speechSynthesis;
        const voices = typeof synth.getVoices === 'function' ? synth.getVoices() : [];
        if (!voices || voices.length === 0) return true;
        const language = code.split('-')[0].toLowerCase();
        return voices.some(voice => String(voice.lang).toLowerCase().split(/[-_]/)[0] === language);
    }

    updateSpeakButton() {
        const button = document.getElementById('speak-btn');
        if (!button) return;
        const side = this.sideLanguages()[this.isFlipped ? 'back' : 'front'];
        button.style.display = !this.isMathDeck() && this.hasVoice(side.code) ? '' : 'none';
    }

    speechSupported() {
        return typeof window !== 'undefined' && Boolean(window.speechSynthesis) && typeof SpeechSynthesisUtterance !== 'undefined';
    }

    stopSpeaking() {
        if (this.speechSupported()) window.speechSynthesis.cancel();
    }

    // Reads whichever side of the card is showing, in that side's language
    speakCurrent() {
        if (!this.speechSupported() || !this.inSession) return;
        const side = this.isFlipped ? 'back' : 'front';
        const text = document.getElementById(`card-${side}-text`).textContent;
        if (!text) return;
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = this.sideLanguages()[side].code;
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(utterance);
    }
    
    // Shrinks the text on each side of the card until it fits. Sizes depend on the card's size and
    // the loaded fonts, so this runs again when either changes.
    fitCardText() {
        if (!this.cardFitBound) {
            this.cardFitBound = true;
            if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
                window.addEventListener('resize', () => this.fitCardText());
            }
            if (document.fonts && typeof document.fonts.addEventListener === 'function') {
                document.fonts.addEventListener('loadingdone', () => this.fitCardText());
            }
        }
        this.fitText(document.getElementById('card-front-text'));
        this.fitText(document.getElementById('card-back-text'));
    }

    fitText(element) {
        const MIN_SIZE = 14;
        const side = element && element.parentElement;
        if (!side) return;
        element.style.fontSize = ''; // back to the stylesheet's size
        if (!side.clientHeight) return; // not on screen, so there is nothing to measure

        const padding = getComputedStyle(side);
        const maxHeight = side.clientHeight - parseFloat(padding.paddingTop) - parseFloat(padding.paddingBottom);
        const maxWidth = side.clientWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight);
        // The content is centered, so it spills out of the top too and scrollHeight would miss that.
        // The width is too big when a single word is wider than the card.
        const overflows = () => {
            const height = element.offsetTop + element.offsetHeight - side.firstElementChild.offsetTop;
            return height > maxHeight || element.offsetWidth > maxWidth;
        };

        let size = parseFloat(getComputedStyle(element).fontSize);
        while (size > MIN_SIZE && overflows()) {
            size = Math.max(size - 1, MIN_SIZE);
            element.style.fontSize = `${size}px`;
        }
    }

    updateCardDisplay() {
        // Get filtered cards based on session cards
        const filteredCards = this.inSession ? this.getFilteredCards() : this.sessionCards;
        
        if (filteredCards.length === 0) {
            return;
        }

        // Ensure current index is within bounds
        if (this.currentCardIndex >= filteredCards.length) {
            this.currentCardIndex = 0;
        }

        const currentCard = filteredCards[this.currentCardIndex];
        
        // Update direction buttons
        document.getElementById('direction-front-back').classList.toggle('active', this.direction === 'front-back');
        document.getElementById('direction-back-front').classList.toggle('active', this.direction === 'back-front');
        
        // Update card content based on direction
        const reversed = this.studyDirection() === 'back-front';
        const frontText = reversed ? currentCard.back : currentCard.front;
        const backText = reversed ? currentCard.front : currentCard.back;
        const languages = this.sideLanguages();
        // A math card is headed by its topic ("7 times table") rather than a language
        const heading = side => (this.isMathDeck() && currentCard.category) || languages[side].name;
        document.getElementById('card-front-lang').textContent = heading('front');
        document.getElementById('card-back-lang').textContent = heading('back');
        const langOf = { 'card-front-text': 'front', 'card-back-question': 'front', 'card-back-text': 'back' };
        Object.entries(langOf).forEach(([id, side]) => {
            const element = document.getElementById(id);
            if (element) element.lang = languages[side].code.split('-')[0];
        });
        document.getElementById('card-front-text').textContent = frontText;
        document.getElementById('card-back-text').textContent = backText;
        // The back repeats the question, small, above the answer
        document.getElementById('card-back-question').textContent = frontText;
        this.fitCardText();

        this.updateSpeakButton();
        
        // Update position against the fixed session size. The deck grows when a queued card is
        // reviewed again and shrinks when a card is buried, so count from the end of the deck.
        const total = this.inSession ? this.sessionTotalCards : filteredCards.length;
        const remaining = filteredCards.length - this.currentCardIndex;
        const position = Math.min(Math.max(total - remaining + 1, 1), total);
        document.getElementById('card-position').textContent = `${position} of ${total}`;
        // The bar shows how many cards are done, so it starts empty on the first card
        const percent = total > 0 ? Math.round(((position - 1) / total) * 100) : 0;
        const fill = document.getElementById('session-progress-fill');
        if (fill) fill.style.width = `${percent}%`;
        const bar = document.getElementById('session-progress');
        if (bar && typeof bar.setAttribute === 'function') bar.setAttribute('aria-valuenow', String(percent));

        // Update navigation buttons
        const isLastCard = this.currentCardIndex === filteredCards.length - 1;
        document.getElementById('prev-btn').disabled = this.currentCardIndex === 0;
        document.getElementById('next-btn').disabled = isLastCard;
        // Easy and Review buttons should always be enabled when the card is flipped
        // The session completion logic in markEasy() and markForReview() will handle what happens
    }

    // My cards: heading and count, search, topic chips, the list, and the add/edit form
    updateManageTab() {
        const cards = this.deckCards();
        const total = cards.length;
        const skipped = cards.filter(card => card.buried).length;
        const countElement = document.getElementById('card-count');
        if (countElement) {
            countElement.textContent = `${total} card${total === 1 ? '' : 's'}` + (skipped ? ` · ${skipped} skipped` : '');
        }

        // A topic whose last card has gone can no longer be the filter
        if (this.cardsTopic !== null && !this.getCategories().includes(this.cardsTopic)) {
            this.cardsTopic = null;
        }

        this.updateDeckWording();
        this.renderCardsTopics();
        this.renderCardsList();
        this.updateCardForm();
        this.renderSheet();
    }

    // Names the two sides of the open deck on the form, the list and the search
    updateDeckWording() {
        const math = this.isMathDeck();
        const { front, back } = this.deckSides();
        const set = (id, text) => {
            const element = document.getElementById(id);
            if (element) element.textContent = text;
        };
        set('front-label', front.name);
        set('back-label', back.name);
        set('front-head', front.name);
        set('back-head', back.name);
        const example = (side, bulgarian, english) => side.name === 'Bulgarian' ? `e.g. ${bulgarian}` : side.name === 'English' ? `e.g. ${english}` : '';
        const input = (id, side, placeholder) => {
            const element = document.getElementById(id);
            if (!element) return;
            element.placeholder = placeholder;
            element.lang = side.code.split('-')[0];
        };
        input('bulgarian-input', front, math ? 'e.g. 7 × 8' : example(front, 'Добър ден', 'Good afternoon'));
        input('english-input', back, math ? 'e.g. 56' : example(back, 'Добър ден', 'Good afternoon'));
        const search = document.getElementById('card-search');
        if (search) search.placeholder = math ? 'Search questions or answers' : `Search ${front.name} or ${back.name}`;
        const symbols = document.getElementById('math-symbols');
        if (symbols) symbols.hidden = !math;
        const add = document.getElementById('open-add-card-btn');
        if (add) add.hidden = !this.currentDeck();
        const form = document.getElementById('card-form');
        if (form && form.classList) form.classList.toggle('no-deck', !this.currentDeck());
    }

    topicName(category) {
        return category || 'No topic';
    }

    renderCardsTopics() {
        const container = document.getElementById('cards-topics');
        if (!container) return;
        const categories = this.getCategories();
        // One topic (or none) has nothing to filter
        if (categories.length < 2) {
            container.innerHTML = '';
            container.hidden = true;
            return;
        }
        container.hidden = false;
        const chip = (value, label, count) => {
            const selected = this.cardsTopic === value;
            const data = value === null ? 'data-topic-all="true"' : `data-topic="${this.escapeText(value)}"`;
            return `<button type="button" class="chip${selected ? ' selected' : ''}" aria-pressed="${selected}" ${data}>${this.escapeText(label)} <span class="chip-count">${count}</span></button>`;
        };
        const cards = this.deckCards();
        container.innerHTML = [chip(null, 'All', cards.length)]
            .concat(categories.map(category => chip(category, this.topicName(category),
                cards.filter(card => (card.category || '') === category).length)))
            .join('');
    }

    // The cards the list shows: the picked topic, then the search over both languages
    getVisibleCards() {
        const query = this.cardSearch.trim().toLocaleLowerCase();
        return this.deckCards().filter(card => {
            if (this.cardsTopic !== null && (card.category || '') !== this.cardsTopic) return false;
            if (!query) return true;
            return card.front.toLocaleLowerCase().includes(query) || card.back.toLocaleLowerCase().includes(query);
        });
    }

    renderCardsList() {
        const list = document.getElementById('cards-list');
        if (!list) return;
        const empty = document.getElementById('cards-empty');
        const cards = this.getVisibleCards();

        if (empty) {
            empty.hidden = cards.length > 0;
            empty.textContent = !this.currentDeck() ? 'No decks yet. Add one from the Study tab.'
                : this.deckCards().length === 0 ? 'No cards yet. Add your first card to start studying.'
                : 'No cards match. Try another word or topic.';
        }

        list.innerHTML = cards.map(card => {
            const name = this.escapeText(card.front);
            const skipped = !!card.buried;
            const skipButton = skipped
                ? `<button type="button" class="pill-btn row-only-wide" data-card-action="skip" aria-label="Bring ${name} back into study">Bring back</button>`
                : `<button type="button" class="icon-btn row-only-wide" data-card-action="skip" aria-label="Skip ${name} for now" title="Skip for now"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6v12M15 6v12"></path></svg></button>`;
            return `<li class="card-row${skipped ? ' is-skipped' : ''}" data-id="${card.id}">
                <span class="card-row-bg" dir="auto">${this.escapeHtml(card.front)}${skipped ? ' <span class="skipped-tag">Skipped</span>' : ''}</span>
                <span class="card-row-en" dir="auto">${this.escapeHtml(card.back)}</span>
                <span class="card-row-topic">${card.category ? `<span class="topic-tag">${this.escapeHtml(card.category)}</span>` : ''}</span>
                <span class="card-row-actions">
                    ${skipped ? '' : `<button type="button" class="icon-btn row-only-wide" data-card-action="edit" aria-label="Edit ${name}" title="Edit"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16v4z"></path></svg></button>`}
                    ${skipButton}
                    <button type="button" class="icon-btn danger row-only-wide" data-card-action="delete" aria-label="Delete ${name}" title="Delete"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"></path></svg></button>
                    <button type="button" class="icon-btn row-only-phone" data-card-action="more" aria-label="More actions for ${name}"><svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"></circle><circle cx="12" cy="12" r="2"></circle><circle cx="19" cy="12" r="2"></circle></svg></button>
                </span>
            </li>`;
        }).join('');
    }

    // Shows the add/edit form as it should be: its title, buttons, topic chips and error
    updateCardForm() {
        const form = document.getElementById('card-form');
        if (!form) return;
        const editing = this.editingCardId !== null;
        const title = document.getElementById('card-form-title');
        if (title) title.textContent = editing ? 'Edit card' : this.isMathDeck() ? 'Add a math card' : 'Add a card';
        const save = document.getElementById('add-card-btn');
        if (save) save.innerHTML = editing ? 'Save changes' : 'Save card <kbd class="key-hint">Enter</kbd>';
        const another = document.getElementById('save-another-btn');
        if (another) another.hidden = editing;
        const cancel = document.getElementById('cancel-edit-btn');
        if (cancel) cancel.hidden = !editing;
        const error = document.getElementById('card-form-error');
        if (error) {
            error.hidden = !this.cardFormError;
            error.textContent = this.cardFormError || '';
        }

        const topics = document.getElementById('form-topics');
        const names = this.getCategories().filter(Boolean);
        // With no topics yet, the only way to give a card one is to name a new topic
        if (names.length === 0 && !this.formTopic) this.newTopicOpen = true;
        if (topics) {
            if (this.formTopic && !names.includes(this.formTopic)) names.push(this.formTopic);
            topics.innerHTML = names.map(name => {
                const selected = !this.newTopicOpen && this.formTopic === name;
                return `<button type="button" class="chip chip-sm${selected ? ' selected' : ''}" aria-pressed="${selected}" data-form-topic="${this.escapeText(name)}">${this.escapeText(name)}</button>`;
            }).join('') + `<button type="button" class="chip chip-sm chip-add${this.newTopicOpen ? ' selected' : ''}" aria-pressed="${this.newTopicOpen}" data-form-topic-new="true">+ New topic</button>`;
        }
        const newTopic = document.getElementById('category-input');
        if (newTopic) newTopic.hidden = !this.newTopicOpen;

        if (form.classList) form.classList.toggle('open', this.cardFormOpen);
        const backdrop = document.getElementById('card-form-backdrop');
        if (backdrop && backdrop.classList) backdrop.classList.toggle('open', this.cardFormOpen);
        this.updateSheetLock();
    }

    // Phones: no page scrolling behind an open panel
    updateSheetLock() {
        const body = document.body;
        if (body && body.classList) body.classList.toggle('sheet-open', this.activeTab === 'manage' && (this.cardFormOpen || !!this.sheet));
    }

    openSheet(kind, cardId = null) {
        this.sheet = { kind, cardId };
        this.renderSheet();
        const panel = document.querySelector('#cards-sheet .sheet-body button');
        if (panel && typeof panel.focus === 'function') panel.focus();
    }

    closeSheet() {
        if (!this.sheet) return;
        this.sheet = null;
        this.renderSheet();
    }

    // The panel for one card's actions, Backup & import (phones) and the Replace confirmation
    renderSheet() {
        const sheet = document.getElementById('cards-sheet');
        const body = document.getElementById('cards-sheet-body');
        const title = document.getElementById('cards-sheet-title');
        if (!sheet || !body) return;
        const card = this.sheet && this.sheet.cardId !== null ? this.cards.find(c => c.id === this.sheet.cardId) : null;
        if (!this.sheet || (this.sheet.kind === 'actions' && !card)) {
            this.sheet = null;
            sheet.hidden = true;
            body.innerHTML = '';
            this.updateSheetLock();
            return;
        }

        sheet.hidden = false;
        sheet.dataset.kind = this.sheet.kind;
        const option = (action, label, help = '', extra = '') =>
            `<button type="button" class="sheet-option${extra}" data-sheet-action="${action}"><span class="sheet-option-label">${label}</span>${help ? `<span class="sheet-option-help">${help}</span>` : ''}</button>`;

        if (this.sheet.kind === 'actions') {
            if (title) title.textContent = card.front;
            body.innerHTML = option('edit', 'Edit card') +
                (card.buried
                    ? option('skip', 'Bring back into study', 'It will show up in sessions again.')
                    : option('skip', 'Skip for now', 'Leaves it out of sessions until you bring it back.')) +
                option('delete', 'Delete card', '', ' danger');
        } else if (this.sheet.kind === 'backup') {
            if (title) title.textContent = 'Backup & import';
            body.innerHTML = option('export', 'Download a backup', 'Saves all your cards as a spreadsheet file (CSV).') +
                option('merge', 'Add cards from a file', 'Adds the cards in a CSV file to the ones you have.') +
                '<div class="sheet-divider"></div>' +
                option('replace', 'Replace all my cards', 'Deletes your cards and uses the ones in a file instead.', ' danger outlined');
        } else if (this.sheet.kind === 'confirm') {
            const count = this.cards.length;
            const inDeck = this.deckCards().length;
            const deck = this.currentDeck();
            if (title) title.textContent = 'Replace all your cards?';
            const scope = this.decks.length > 1
                ? `A backup that names decks deletes all ${count} of your cards in every deck. An older file without deck names deletes only the ${inDeck} in ${this.escapeText(deck.name)}. The cards in the file take their place.`
                : `This deletes all ${count} of your card${count === 1 ? '' : 's'} and replaces them with the cards in the file you choose.`;
            body.innerHTML = `<p class="sheet-text">${scope} <button type="button" class="link-btn inline-link" data-sheet-action="export">Download a backup first</button> if you might want them back.</p>
                <div class="sheet-buttons">
                    <button type="button" class="btn btn-outline" data-sheet-action="close">Cancel</button>
                    <button type="button" class="btn btn-danger-solid" data-sheet-action="choose-replace">Choose file</button>
                </div>`;
        }
        this.updateSheetLock();
    }

    // Clicks inside the sheet
    handleSheetAction(action) {
        const id = this.sheet ? this.sheet.cardId : null;
        switch (action) {
            case 'close': this.closeSheet(); break;
            case 'edit': this.startEditCard(id); break;
            case 'skip': this.closeSheet(); this.toggleSkip(id); break;
            case 'delete': this.closeSheet(); this.deleteCardWithUndo(id); break;
            case 'export':
                if (this.sheet && this.sheet.kind === 'backup') this.closeSheet();
                this.exportCards();
                break;
            case 'merge': this.closeSheet(); this.chooseImportFile('merge'); break;
            case 'replace': this.askReplace(); break;
            case 'choose-replace': this.closeSheet(); this.chooseImportFile('replace'); break;
        }
    }

    // Clicks on a row's buttons
    handleCardListClick(e) {
        const button = e.target && e.target.closest ? e.target.closest('[data-card-action]') : null;
        if (!button) return;
        const row = button.closest('[data-id]');
        const id = row ? Number(row.dataset.id) : NaN;
        if (!this.cards.some(card => card.id === id)) return;
        switch (button.dataset.cardAction) {
            case 'edit': this.startEditCard(id); break;
            case 'skip': this.toggleSkip(id); break;
            case 'delete': this.deleteCardWithUndo(id); break;
            case 'more': this.openSheet('actions', id); break;
        }
    }

    askReplace() {
        if (this.cards.length === 0) {
            this.closeSheet();
            this.chooseImportFile('replace');
            return;
        }
        this.openSheet('confirm');
    }

    chooseImportFile(mode) {
        const input = document.getElementById('import-file-input');
        if (!input) return;
        input.dataset.mode = mode;
        input.click();
    }

    // A short message at the bottom of the screen. `undo` adds an Undo button; `onDone` runs once
    // the message goes, whether it timed out or another message replaced it, but not after Undo.
    showToast(text, { undo = null, onDone = null } = {}) {
        this.finishToast();
        const toast = { text, undo, onDone, timer: null };
        this.toast = toast;
        const element = document.getElementById('toast');
        const textElement = document.getElementById('toast-text');
        const undoButton = document.getElementById('toast-undo');
        if (textElement) textElement.textContent = text;
        if (undoButton) undoButton.hidden = !undo;
        if (element) element.hidden = false;
        toast.timer = setTimeout(() => {
            if (this.toast === toast) this.finishToast();
        }, TOAST_MS);
    }

    finishToast() {
        const toast = this.toast;
        if (!toast) return;
        this.toast = null;
        clearTimeout(toast.timer);
        const element = document.getElementById('toast');
        if (element) element.hidden = true;
        if (toast.onDone) toast.onDone();
    }

    undoToast() {
        const toast = this.toast;
        if (!toast || !toast.undo) return;
        toast.onDone = null;
        this.finishToast();
        toast.undo();
    }

    updateCategoryFilterDisplay() {
        const filterContainer = document.getElementById('category-filter');
        if (!filterContainer) return;

        const categories = this.getCategories();
        
        if (categories.length === 0 || (categories.length === 1 && categories[0] === '')) {
            // No categories or only empty category - hide filter
            filterContainer.style.display = 'none';
            return;
        }

        filterContainer.style.display = 'block';
        
        const checkboxesContainer = document.getElementById('category-checkboxes');
        checkboxesContainer.innerHTML = categories.map(category => {
            const displayName = category || 'Uncategorized';
            const isChecked = this.activeCategories.length === 0 || this.activeCategories.includes(category);
            const count = this.deckCards().filter(card => !card.buried && (card.category || '') === category).length;
            return `
                <label class="category-checkbox chip">
                    <input type="checkbox" value="${this.escapeHtml(category)}" ${isChecked ? 'checked' : ''}>
                    <span>${this.escapeHtml(displayName)}</span>
                    <span class="chip-count">${count}</span>
                </label>
            `;
        }).join('');

        // Add event listeners to checkboxes
        checkboxesContainer.querySelectorAll('input[type="checkbox"]').forEach(checkbox => {
            checkbox.addEventListener('change', () => {
                this.handleCategoryFilterChange();
            });
        });

        this.updateCategoryCollapse();
    }

    // Long topic lists show two rows of chips and a toggle for the rest. The summary says how
    // many are selected, since some selected chips may be in the hidden part.
    updateCategoryCollapse() {
        const container = document.getElementById('category-checkboxes');
        const toggle = document.getElementById('category-toggle');
        const summary = document.getElementById('category-summary');
        // Skip where there is no real DOM (the test mocks)
        if (!container || !container.classList || typeof container.classList.add !== 'function' ||
            !toggle || typeof toggle.setAttribute !== 'function') return;

        const total = this.getCategories().length;
        const selected = this.activeCategories.length === 0 ? total : this.activeCategories.length;
        if (summary) summary.textContent = selected < total ? `${selected} of ${total} selected` : '';

        if (!this.categoryCollapseBound) {
            this.categoryCollapseBound = true;
            toggle.addEventListener('click', () => {
                this.categoriesExpanded = !this.categoriesExpanded;
                this.updateCategoryCollapse();
            });
            // Tabbing to a chip in the hidden part opens the list so focus is never lost
            // Not for a mouse click, which focuses the chip too, or when nothing is hidden
            container.addEventListener('focusin', (e) => {
                if (!this.categoriesExpanded && !toggle.hidden && e.target.matches(':focus-visible')) {
                    this.categoriesExpanded = true;
                    this.updateCategoryCollapse();
                }
            });
            if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
                window.addEventListener('resize', () => this.updateCategoryCollapse());
            }
        }

        // Measure with the clamp on, then decide whether a toggle is needed
        container.classList.add('collapsed');
        const overflows = container.scrollHeight > container.clientHeight + 1;
        const needsToggle = overflows || this.categoriesExpanded;
        container.classList.toggle('collapsed', !this.categoriesExpanded);
        toggle.hidden = !needsToggle;
        toggle.setAttribute('aria-expanded', this.categoriesExpanded ? 'true' : 'false');
        toggle.textContent = this.categoriesExpanded ? 'Show fewer' : `Show all ${total} topics`;
    }

    handleCategoryFilterChange() {
        const checkboxes = document.querySelectorAll('#category-checkboxes input[type="checkbox"]');
        const selectedCategories = Array.from(checkboxes)
            .filter(cb => cb.checked)
            .map(cb => cb.value);
        
        // If all are checked or none are checked, show all
        const allCategories = this.getCategories();
        if (selectedCategories.length === 0 || selectedCategories.length === allCategories.length) {
            this.setActiveCategories([]);
        } else {
            this.setActiveCategories(selectedCategories);
        }
    }

    updateSessionOptionsDisplay() {
        const shuffleCheckbox = document.getElementById('shuffle-checkbox');
        if (shuffleCheckbox) {
            shuffleCheckbox.checked = this.shuffleEnabled;
        }

        const options = document.getElementById('limit-options');
        if (options && typeof options.querySelectorAll === 'function') {
            options.querySelectorAll('[data-limit]').forEach(button => {
                const limit = button.dataset.limit === 'all' ? null : parseInt(button.dataset.limit);
                const selected = limit === (this.cardLimit > 0 ? this.cardLimit : null);
                button.classList.toggle('selected', selected);
                if (typeof button.setAttribute === 'function') button.setAttribute('aria-checked', String(selected));
            });
        }
    }

    // `limit` is a number of cards, or null for all of them
    setCardLimit(limit) {
        this.cardLimit = limit > 0 ? limit : null;
        this.saveSessionPreferences();
        this.updateUI();
    }

    // Progress tab
    updateStatsTab() {
        const summary = document.getElementById('stats-summary');
        if (!summary) return;

        this.updateStatsControls();

        const stats = this.getStudyStats(this.statsRangeDays, this.statsUser);
        // Empty means never studied; a quiet week for someone with history shows zeros instead
        const hasData = this.studySessions.some(session =>
            this.statsUser === ALL_USERS_OPTION || session.user === this.statsUser);

        const empty = document.getElementById('stats-empty');
        if (empty) empty.style.display = hasData ? 'none' : 'flex';
        const content = document.getElementById('progress-content');
        if (content) content.style.display = hasData ? '' : 'none';

        summary.innerHTML = [
            this.statTile('Time practiced', this.formatTime(stats.totalSeconds)),
            this.statTile('Cards reviewed', `${stats.totalCards}`),
            this.statTile('Sessions', `${stats.totalSessions}`),
            this.statTile('Daily average', this.formatTime(this.roundToMinute(stats.averageSeconds)))
        ].join('');

        this.renderStreak(stats);
        this.renderStatsChart(stats);
        this.renderStatsUserTable(stats);
    }

    updateStatsControls() {
        const rangeButtons = [
            [document.getElementById('stats-range-7'), 7],
            [document.getElementById('stats-range-30'), 30]
        ];
        rangeButtons.forEach(([button, days]) => {
            if (!button) return;
            const selected = this.statsRangeDays === days;
            if (button.classList) button.classList.toggle('active', selected);
            if (button.setAttribute) button.setAttribute('aria-pressed', String(selected));
        });

        // Everyone set up now. Someone who was removed keeps their time in the Everyone totals only.
        const names = this.users.slice();
        if (this.statsUser !== ALL_USERS_OPTION && !names.includes(this.statsUser)) {
            this.statsUser = ALL_USERS_OPTION;
        }

        const chips = document.getElementById('stats-user-chips');
        if (!chips) return;

        chips.innerHTML = [ALL_USERS_OPTION].concat(names).map(name => {
            const selected = name === this.statsUser;
            const label = name === ALL_USERS_OPTION ? 'Everyone' : name;
            return `<button type="button" class="chip chip-sm${selected ? ' selected' : ''}" role="radio" aria-checked="${selected}" data-user="${this.escapeText(name)}">${this.escapeText(label)}</button>`;
        }).join('');
    }

    renderStreak(stats) {
        const setText = (id, text) => {
            const element = document.getElementById(id);
            if (element) element.textContent = text;
        };
        const practised = stats.days.filter(day => day.seconds > 0).length;
        setText('stats-streak-text', `${this.getStreak(this.statsUser)}-day streak`);
        setText('stats-streak-days', `Practiced ${practised} of the last ${this.statsRangeDays} days`);

        const dots = document.getElementById('stats-streak-dots');
        if (!dots) return;

        const week = stats.days.slice(-7);
        dots.innerHTML = week.map(day => `<span class="streak-day">
                        <span class="streak-dot${day.seconds > 0 ? ' done' : ''}"></span>
                        <span>${this.escapeText(this.formatDayLabel(day.date, 'narrow'))}</span>
                    </span>`).join('');
        if (dots.setAttribute) {
            dots.setAttribute('aria-label', 'Last 7 days: ' + week.map(day =>
                `${this.formatDayLabel(day.date, 'long')} ${day.seconds > 0 ? 'practiced' : 'not practiced'}`).join(', '));
        }
    }

    // An average to the second is more precision than it deserves
    roundToMinute(seconds) {
        return seconds < 60 ? seconds : Math.round(seconds / 60) * 60;
    }

    statTile(label, value) {
        return `<div class="stat-tile">
                    <span class="stat-tile-value">${this.escapeText(value)}</span>
                    <span class="stat-tile-label">${this.escapeText(label)}</span>
                </div>`;
    }

    renderStatsChart(stats) {
        const chart = document.getElementById('stats-chart');
        if (!chart) return;

        const maxSeconds = stats.days.reduce((max, day) => Math.max(max, day.seconds), 0);
        const last = stats.days.length - 1;
        // A long range has no room for a number on every bar, or a label under it
        const isLong = stats.days.length > 10;
        const descriptions = [];

        chart.innerHTML = stats.days.map((day, index) => {
            const height = maxSeconds > 0 ? Math.round((day.seconds / maxSeconds) * 100) : 0;
            let label = '';
            if (index === last) label = 'Today';
            else if (!isLong || index === 0) label = this.formatDayLabel(day.date, isLong ? 'date' : 'short');
            let value = '';
            if (!isLong && day.seconds > 0) {
                value = day.seconds < 60 ? '<1m' : `${Math.round(day.seconds / 60)}m`;
            }
            const description = `${this.formatDayLabel(day.date, 'long')}: ${this.formatTime(day.seconds)}`;
            descriptions.push(description);
            const classes = `chart-bar${day.seconds > 0 ? '' : ' empty'}${index === last ? ' today' : ''}`;
            return `<div class="chart-day" title="${this.escapeText(description)}">
                        <div class="chart-bar-track">
                            <span class="chart-value" style="bottom: ${height}%">${this.escapeText(value)}</span>
                            <div class="${classes}" style="height: ${height}%"></div>
                        </div>
                        <div class="chart-label">${this.escapeText(label)}</div>
                    </div>`;
        }).join('');
        if (chart.classList) chart.classList.toggle('long', isLong);
        if (chart.setAttribute) chart.setAttribute('aria-label', `Time practiced per day. ${descriptions.join(', ')}`);
    }

    renderStatsUserTable(stats) {
        const table = document.getElementById('stats-user-table');
        if (!table) return;

        if (stats.byUser.length === 0) {
            table.innerHTML = '<p class="stats-no-data">No study time in this range yet.</p>';
            return;
        }

        // Bars compare everyone, whoever is picked; the longest fills the width
        const longest = stats.byUser[0].seconds;
        table.innerHTML = stats.byUser.map(entry => `
                <div class="user-row${entry.user === this.statsUser ? ' selected' : ''}">
                    <div class="user-row-head">
                        <span class="user-name">${this.escapeText(entry.user)}</span>
                        <span class="user-time">${this.escapeText(this.formatTime(entry.seconds))}</span>
                    </div>
                    <div class="user-bar"><div class="user-bar-fill" style="width: ${longest > 0 ? Math.round((entry.seconds / longest) * 100) : 0}%"></div></div>
                </div>`).join('');
    }

    // style: 'short' (Mon), 'narrow' (M), 'date' (Nov 16) or 'long' (Mon, Nov 16)
    formatDayLabel(dateKey, style) {
        const [year, month, day] = dateKey.split('-').map(Number);
        const options = {
            short: { weekday: 'short' },
            narrow: { weekday: 'narrow' },
            date: { month: 'short', day: 'numeric' },
            long: { weekday: 'short', month: 'short', day: 'numeric' }
        };
        return new Date(year, month - 1, day).toLocaleDateString(undefined, options[style]);
    }

    setStatsRange(days) {
        this.statsRangeDays = days;
        this.storage.setItem('statsRangeDays', days.toString());
        this.syncPreferences();
        this.updateStatsTab();
    }

    setStatsUser(name) {
        this.statsUser = name;
        this.storage.setItem('statsUser', name);
        this.updateStatsTab();
    }

    loadStatsPreferences() {
        const savedRange = parseInt(this.storage.getItem('statsRangeDays') || '7');
        this.statsRangeDays = savedRange === 30 ? 30 : 7;

        const savedUser = this.storage.getItem('statsUser');
        if (savedUser) {
            this.statsUser = savedUser;
        }
    }

    // Ends the session and shows the summary screen in place of the cards
    showSessionComplete() {
        const user = this.sessionUser || this.currentUser;
        const missedIds = this.sessionMissed;
        const missedCards = this.sessionCards.filter(card => missedIds.has(card.id));
        const gotIt = Array.from(this.sessionGot).filter(id => !missedIds.has(id)).length;

        // endSession() adds the time to today's totals and the study history
        const seconds = this.endSession();
        this.summary = { user, gotIt, toPractice: missedCards.length, seconds, missedCards };
        this.updateUI();
    }

    // Starts a new session on the cards missed in the one that just finished
    practiceMissed() {
        if (!this.summary) return;
        this.startSession(this.summary.missedCards);
    }

    backToStart() {
        this.summary = null;
        this.updateUI();
    }

    formatTime(seconds) {
        if (seconds < 60) {
            return `${seconds} sec`;
        }
        
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        const secs = seconds % 60;
        
        if (hours > 0) {
            if (minutes > 0) {
                return `${hours} hr ${minutes} min`;
            }
            return `${hours} hr`;
        }
        
        if (secs > 0) {
            return `${minutes} min ${secs} sec`;
        }
        return `${minutes} min`;
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    // Import/Export functionality
    exportCards() {
        if (this.cards.length === 0) {
            this.showToast('No cards to back up yet');
            return;
        }

        // Every deck, with a header row that tells these apart from older backups
        const deckNames = new Map(this.decks.map(deck => [deck.id, deck.name]));
        const rows = this.cards.map(card => [card.front, card.back, card.category || '', deckNames.get(card.deckId) || '']);
        const csvContent = [CSV_HEADER, ...rows]
            .map(row => row.map(field => this.escapeCsvField(field)).join(','))
            .join('\n');

        // Create blob and download
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        const url = URL.createObjectURL(blob);
        
        const date = new Date().toISOString().split('T')[0];
        link.setAttribute('href', url);
        link.setAttribute('download', `flashcards-export-${date}.csv`);
        link.style.visibility = 'hidden';
        
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        this.showToast(`Backup of ${this.cards.length} card${this.cards.length === 1 ? '' : 's'} downloaded`);
    }

    escapeCsvField(field) {
        // If field contains comma, quote, or newline, wrap in quotes and escape quotes
        if (field.includes(',') || field.includes('"') || field.includes('\n')) {
            return `"${field.replace(/"/g, '""')}"`;
        }
        return field;
    }

    parseCSV(text) {
        const rows = [];
        let currentRow = [];
        let currentField = '';
        let inQuotes = false;

        for (let i = 0; i < text.length; i++) {
            const char = text[i];
            const nextChar = text[i + 1];

            if (inQuotes) {
                if (char === '"') {
                    if (nextChar === '"') {
                        // Escaped quote
                        currentField += '"';
                        i++; // Skip next quote
                    } else {
                        // End of quoted field
                        inQuotes = false;
                    }
                } else {
                    currentField += char;
                }
            } else {
                if (char === '"') {
                    // Start of quoted field
                    inQuotes = true;
                } else if (char === ',') {
                    // Field separator
                    currentRow.push(currentField.trim());
                    currentField = '';
                } else if (char === '\n') {
                    // Row separator
                    currentRow.push(currentField.trim());
                    if (currentRow.some(field => field !== '')) {
                        rows.push(currentRow);
                    }
                    currentRow = [];
                    currentField = '';
                } else if (char === '\r') {
                    // Skip \r (handle \r\n line endings)
                    continue;
                } else {
                    currentField += char;
                }
            }
        }

        // Add last field and row
        if (currentField !== '' || currentRow.length > 0) {
            currentRow.push(currentField.trim());
            if (currentRow.some(field => field !== '')) {
                rows.push(currentRow);
            }
        }

        return rows;
    }

    validateCardData(english, bulgarian, category = '') {
        return english && bulgarian && 
               typeof english === 'string' && typeof bulgarian === 'string' &&
               english.trim() !== '' && bulgarian.trim() !== '';
    }

    isDuplicate(english, bulgarian, category = '', deckId = this.deckId) {
        return this.deckCards(deckId).some(card => 
            card.back.toLowerCase() === english.toLowerCase() && 
            card.front.toLowerCase() === bulgarian.toLowerCase() &&
            (card.category || '').toLowerCase() === category.toLowerCase()
        );
    }

    // The deck a file's card goes into: the one it names, or the open deck
    findImportDeck(name) {
        if (!name) return this.currentDeck();
        return this.decks.find(deck => deck.name.toLowerCase() === name.toLowerCase()) || null;
    }

    importDeck(name) {
        const found = this.findImportDeck(name);
        if (found) return found;
        if (!name) {
            const deck = defaultDeck();
            this.decks.push(deck);
            this.selectDeck(deck.id);
            this.storage.saveDeck(deck, this.decks);
            return deck;
        }
        // A backup carries only the name, so math and known languages are recognised by it
        if (/^math\b/i.test(name)) {
            return this.addDeck({ type: 'math', name, front: { name: 'Question', code: '' }, back: { name: 'Answer', code: '' } });
        }
        return this.addDeck({ type: 'language', name, front: languageSide(name), back: languageSide('English') });
    }

    importCards(file, replace = false) {
        const reader = new FileReader();
        
        reader.onload = (e) => {
            try {
                const rows = this.parseCSV(e.target.result.replace(/^\uFEFF/, ''));
                // Files without the header are older backups: English, Bulgarian, topic
                const named = rows.length > 0 && CSV_HEADER.every((title, i) =>
                    (rows[0][i] || '').toLowerCase() === title.toLowerCase());
                if (named) rows.shift();

                if (rows.length === 0) {
                    this.showToast('That file has no cards in it');
                    return;
                }

                let skippedCount = 0;
                let tooLongCount = 0;
                const entries = []; // { front, back, category, deckName }

                for (const row of rows) {
                    if (row.length < 2) {
                        continue; // Skip rows with less than 2 columns
                    }

                    const front = named ? row[0] : row[1];
                    const back = named ? row[1] : row[0];
                    const category = row.length >= 3 ? row[2] : ''; // Parse third column as category
                    const deckName = named ? (row[3] || '').slice(0, MAX_NAME_LENGTH).trim() : '';

                    if (!this.validateCardData(back, front, category)) {
                        continue; // Skip invalid cards
                    }
                    if (tooLongMessage(front, back, category)) {
                        tooLongCount++;
                        continue;
                    }

                    const deck = this.findImportDeck(deckName);
                    if (!replace && deck && this.isDuplicate(back, front, category, deck.id)) {
                        skippedCount++;
                        continue; // Skip duplicates when merging
                    }

                    entries.push({ front: front.trim(), back: back.trim(), category: category.trim(), deckName });
                }

                // A file with nothing usable never wipes the cards you have
                const tooLongNote = tooLongCount > 0 ? `${tooLongCount} left out for being too long` : '';
                if (entries.length === 0) {
                    this.showToast(tooLongCount > 0
                        ? `No cards added: ${tooLongNote}`
                        : skippedCount > 0
                        ? `No new cards: all ${skippedCount} are already in your list`
                        : 'No cards found. Each line needs both sides of the card.');
                    return;
                }

                this.commitPendingDelete();
                // Decks the file names that are not here yet are made before their cards arrive
                const newCards = entries.map(entry => ({
                    id: this.nextCardId(),
                    deckId: this.importDeck(entry.deckName).id,
                    front: entry.front,
                    back: entry.back,
                    category: entry.category,
                    createdAt: new Date().toISOString()
                }));
                const importedCount = newCards.length;
                if (replace) {
                    const only = named ? null : this.deckId;
                    this.cards = only === null ? newCards : this.cards.filter(card => card.deckId !== only).concat(newCards);
                    this.storage.replaceCards(this.cards, only);
                } else {
                    this.cards.push(...newCards);
                    this.storage.addCards(newCards, this.cards);
                }

                if (!this.currentDeck()) this.selectDeck(null);
                this.updateUI();

                const plural = importedCount === 1 ? '' : 's';
                let message = replace
                    ? `Replaced your cards with ${importedCount} card${plural} from the file`
                    : `Added ${importedCount} card${plural} from the file`;
                if (skippedCount > 0) {
                    message += ` (${skippedCount} already there)`;
                }
                if (tooLongNote) message += `. ${tooLongNote}.`;
                this.showToast(message);

            } catch (error) {
                this.showToast("Couldn't import that file. Check that it is a CSV backup.");
                console.error('Import error:', error);
            }
        };

        reader.onerror = () => {
            this.showToast("Couldn't read that file");
        };

        reader.readAsText(file);
    }

    // Event listeners
    setupEventListeners() {
        this.setupDeckListeners();

        // Tab switching
        document.querySelectorAll('.tab-button').forEach(button => {
            button.addEventListener('click', () => {
                // The button's own tab name: the click may land on its icon instead
                this.switchTab(button.dataset.tab);
            });
        });

        // Direction switching
        document.getElementById('direction-front-back').addEventListener('click', () => {
            this.setDirection('front-back');
        });

        document.getElementById('direction-back-front').addEventListener('click', () => {
            this.setDirection('back-front');
        });

        // Session management
        const startSessionBtn = document.getElementById('start-session-btn');
        if (startSessionBtn) {
            startSessionBtn.addEventListener('click', () => {
                this.startSession();
            });
        }

        const endSessionBtn = document.getElementById('end-session-btn');
        if (endSessionBtn) {
            endSessionBtn.addEventListener('click', () => {
                this.endSession();
            });
        }

        // Study profile
        const userChips = document.getElementById('user-chips');
        if (userChips) {
            userChips.addEventListener('click', (e) => {
                const chip = e.target.closest ? e.target.closest('[data-user]') : null;
                if (chip) this.handleUserSelect(chip.dataset.user);
            });
        }
        this.listen('add-user-btn', 'click', () => this.showNewUserForm());
        this.listen('manage-people-btn', 'click', () => this.showFamilyScreen());

        const newUserSave = document.getElementById('new-user-save');
        if (newUserSave) {
            newUserSave.addEventListener('click', () => this.confirmNewUser());
        }

        const newUserCancel = document.getElementById('new-user-cancel');
        if (newUserCancel) {
            newUserCancel.addEventListener('click', () => this.hideNewUserForm());
        }

        const newUserInput = document.getElementById('new-user-input');
        if (newUserInput) {
            newUserInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    this.confirmNewUser();
                } else if (e.key === 'Escape') {
                    this.hideNewUserForm();
                }
            });
        }

        // How many cards
        const limitOptions = document.getElementById('limit-options');
        if (limitOptions) {
            limitOptions.addEventListener('click', (e) => {
                const button = e.target.closest ? e.target.closest('[data-limit]') : null;
                if (!button) return;
                this.setCardLimit(button.dataset.limit === 'all' ? null : parseInt(button.dataset.limit));
            });
        }

        // Summary screen
        this.listen('practice-missed-btn', 'click', () => this.practiceMissed());
        this.listen('back-to-start-btn', 'click', () => this.backToStart());

        // Read aloud
        this.listen('speak-btn', 'click', (e) => {
            if (e && e.stopPropagation) e.stopPropagation(); // The button sits on the card, which flips on a click
            this.speakCurrent();
        });

        // Family members screen
        this.listen('family-back-btn', 'click', () => this.switchTab('study'));
        this.listen('family-add-form', 'submit', (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.handleFamilyAdd();
        });
        this.listen('family-confirm-yes', 'click', () => this.confirmRemoveFamilyMember());
        this.listen('family-confirm-no', 'click', () => {
            this.removingUser = null;
            this.renderFamilyScreen();
        });
        const familyList = document.getElementById('family-list');
        if (familyList) {
            familyList.addEventListener('click', (e) => this.handleFamilyListClick(e));
            familyList.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && e.target.matches && e.target.matches('input')) {
                    e.preventDefault();
                    this.saveFamilyRename();
                } else if (e.key === 'Escape' && this.renamingUser !== null) {
                    this.renamingUser = null;
                    this.renderFamilyScreen();
                }
            });
        }

        // Account controls
        this.listen('sign-in-btn', 'click', () => this.signIn());
        this.listen('sign-out-btn', 'click', () => {
            this.toggleAccountMenu(false);
            this.signOut();
        });
        this.listen('delete-account-btn', 'click', () => {
            this.toggleAccountMenu(false);
            this.openDeleteAccount();
        });
        this.listen('account-sheet', 'click', (e) => {
            const button = e.target && e.target.closest ? e.target.closest('[data-account-action]') : null;
            if (!button) return;
            const action = button.dataset.accountAction;
            if (action === 'close') this.closeAccountSheet();
            else if (action === 'export') this.exportCards();
            else if (action === 'delete') this.deleteAccount();
        });
        this.listen('account-sheet', 'input', (e) => {
            const confirm = document.getElementById('delete-account-confirm');
            if (confirm && e.target.id === 'delete-account-word') confirm.disabled = e.target.value.trim().toLowerCase() !== 'delete';
        });
        this.listen('account-menu-btn', 'click', () => this.toggleAccountMenu());
        this.listen('family-members-btn', 'click', () => {
            this.toggleAccountMenu(false);
            this.showFamilyScreen();
        });
        // Close the account menu on a click elsewhere or on Escape
        document.addEventListener('click', (e) => {
            const bar = document.getElementById('account-bar');
            if (bar && bar.contains && !bar.contains(e.target)) this.toggleAccountMenu(false);
        });
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            this.toggleAccountMenu(false);
            this.closeAccountSheet();
        });
        this.listen('sync-retry-btn', 'click', () => (this.syncStatus.state === 'signin' ? this.signIn() : this.resyncAccount()));

        // Progress tab controls
        const range7Btn = document.getElementById('stats-range-7');
        if (range7Btn) {
            range7Btn.addEventListener('click', () => this.setStatsRange(7));
        }

        const range30Btn = document.getElementById('stats-range-30');
        if (range30Btn) {
            range30Btn.addEventListener('click', () => this.setStatsRange(30));
        }

        const statsUserChips = document.getElementById('stats-user-chips');
        if (statsUserChips) {
            statsUserChips.addEventListener('click', (e) => {
                const chip = e.target.closest ? e.target.closest('[data-user]') : null;
                if (chip) this.setStatsUser(chip.dataset.user);
            });
        }
        this.listen('stats-start-btn', 'click', () => this.switchTab('study'));

        // Session options
        const shuffleCheckbox = document.getElementById('shuffle-checkbox');
        if (shuffleCheckbox) {
            shuffleCheckbox.addEventListener('change', (e) => {
                this.shuffleEnabled = e.target.checked;
                this.saveSessionPreferences();
                this.updateUI();
            });
        }

        // Study tab controls
        document.getElementById('flip-btn').addEventListener('click', () => {
            this.flipCard();
        });

        document.getElementById('prev-btn').addEventListener('click', () => {
            this.previousCard();
        });

        document.getElementById('next-btn').addEventListener('click', () => {
            this.nextCard();
        });

        document.getElementById('easy-btn').addEventListener('click', () => {
            this.markEasy();
        });

        document.getElementById('review-btn').addEventListener('click', () => {
            this.markForReview();
        });

        document.getElementById('bury-btn').addEventListener('click', () => {
            this.markBuried();
        });

        // Click on card to flip
        document.getElementById('flashcard').addEventListener('click', () => {
            this.flipCard();
        });

        // Keyboard navigation
        document.addEventListener('keydown', (e) => {
            const activeTab = document.querySelector('.tab-content.active').id;
            const typing = e.target && e.target.matches && e.target.matches('input, textarea, select');
            if (typing || this.welcome || this.deckSheet) return;
            
            // Keyboard shortcuts only work in study tab when in a session
            if (activeTab === 'study-tab' && this.inSession && this.cards.length > 0) {
                if (e.key === 'ArrowLeft') {
                    this.previousCard();
                } else if (e.key === 'ArrowRight') {
                    this.nextCard();
                } else if (e.key === ' ' || e.key === 'Enter') {
                    e.preventDefault();
                    this.flipCard();
                } else if (this.isFlipped) {
                    // Feedback shortcuts only work when card is flipped
                    if (e.key === '1') {
                        e.preventDefault();
                        const easyBtn = document.getElementById('easy-btn');
                        if (!easyBtn.disabled) {
                            this.markEasy();
                        }
                    } else if (e.key === '2') {
                        e.preventDefault();
                        const reviewBtn = document.getElementById('review-btn');
                        if (!reviewBtn.disabled) {
                            this.markForReview();
                        }
                    } else if (e.key === '3') {
                        e.preventDefault();
                        const buryBtn = document.getElementById('bury-btn');
                        if (!buryBtn.disabled) {
                            this.markBuried();
                        }
                    }
                }
            }
        });

        // My cards
        this.listen('card-form', 'submit', (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.saveCardForm(false);
        });
        this.listen('save-another-btn', 'click', () => this.saveCardForm(true));
        this.listen('cancel-edit-btn', 'click', () => this.cancelEdit());
        this.listen('card-form-close', 'click', () => this.cancelEdit());
        this.listen('card-form-backdrop', 'click', () => this.cancelEdit());
        this.listen('open-add-card-btn', 'click', () => this.openAddCard());
        this.listen('open-backup-btn', 'click', () => this.openSheet('backup'));
        this.listen('bulgarian-input', 'keydown', (e) => {
            // Enter in an empty-English form moves on to the English rather than showing an error
            const english = document.getElementById('english-input');
            if (e.key === 'Enter' && english && !String(english.value || '').trim()) {
                e.preventDefault();
                english.focus();
            }
        });
        ['bulgarian-input', 'english-input', 'category-input'].forEach(id => this.listen(id, 'input', () => {
            if (this.cardFormError) {
                this.cardFormError = null;
                this.updateCardForm();
            }
        }));
        this.listen('form-topics', 'click', (e) => {
            const chip = e.target && e.target.closest ? e.target.closest('button') : null;
            if (!chip) return;
            this.cardFormError = null;
            if (chip.dataset.formTopicNew) {
                this.newTopicOpen = !this.newTopicOpen;
                this.updateCardForm();
                if (this.newTopicOpen) this.focusElement('category-input');
                return;
            }
            // A topic is required, so tapping the picked one again keeps it picked
            this.formTopic = chip.dataset.formTopic;
            this.newTopicOpen = false;
            this.updateCardForm();
        });
        this.listen('card-search', 'input', (e) => {
            this.cardSearch = e.target.value || '';
            this.renderCardsList();
        });
        this.listen('cards-topics', 'click', (e) => {
            const chip = e.target && e.target.closest ? e.target.closest('button') : null;
            if (!chip) return;
            this.cardsTopic = chip.dataset.topicAll ? null : chip.dataset.topic;
            this.renderCardsTopics();
            this.renderCardsList();
        });
        this.listen('cards-list', 'click', (e) => this.handleCardListClick(e));
        this.listen('cards-sheet', 'click', (e) => {
            const button = e.target && e.target.closest ? e.target.closest('[data-sheet-action]') : null;
            if (button) this.handleSheetAction(button.dataset.sheetAction);
        });
        this.listen('toast-undo', 'click', () => this.undoToast());
        document.querySelectorAll('[data-backup]').forEach(button => {
            button.addEventListener('click', () => {
                const action = button.dataset.backup;
                if (action === 'export') this.exportCards();
                else if (action === 'merge') this.chooseImportFile('merge');
                else this.askReplace();
            });
        });
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape' || this.activeTab !== 'manage') return;
            if (this.sheet) this.closeSheet();
            else if (this.cardFormOpen || this.editingCardId !== null) this.cancelEdit();
        });

        this.listen('import-file-input', 'change', (e) => {
            const file = e.target.files[0];
            if (file) {
                const mode = e.target.dataset.mode || 'merge';
                this.importCards(file, mode === 'replace');
                // Reset file input so same file can be selected again
                e.target.value = '';
            }
        });

        // Closing the tab mid-session would otherwise lose the time spent in it
        if (typeof window !== 'undefined' && window.addEventListener) {
            window.addEventListener('pagehide', () => {
                this.commitPendingDelete();
                if (this.inSession) {
                    this.endSession();
                }
            });
        }

        // Page visibility change - pause timer when app is inactive
        document.addEventListener('visibilitychange', () => {
            if (this.inSession) {
                if (document.hidden) {
                    this.pauseSession('hidden');
                } else {
                    this.resumeSession('hidden');
                }
            }
        });
    }

    handleUserSelect(value) {
        if (value === NEW_USER_OPTION) {
            this.showNewUserForm();
            return;
        }
        this.setCurrentUser(value);
    }

    showNewUserForm() {
        const form = document.getElementById('new-user-form');
        const input = document.getElementById('new-user-input');
        if (!form || !input) return;

        // The picker goes back to the current user until the new name is confirmed
        this.updateUserSelect();
        form.style.display = 'inline-flex';
        input.value = '';
        input.focus();
    }

    hideNewUserForm() {
        const form = document.getElementById('new-user-form');
        if (form) form.style.display = 'none';
        this.updateUserSelect();
    }

    confirmNewUser() {
        const input = document.getElementById('new-user-input');
        const name = input ? input.value : '';
        if (!name.trim()) {
            // Nothing typed: treat it as a cancel rather than leaving an empty field open
            this.hideNewUserForm();
            return null;
        }

        const user = this.addUser(name);
        this.hideNewUserForm();
        return user;
    }

    listen(elementId, event, handler) {
        const element = document.getElementById(elementId);
        if (element && typeof element.addEventListener === 'function') {
            element.addEventListener(event, handler);
        }
    }

    // Account sync. Without config.js values (or the Auth0 SDK) this is a no-op and the app
    // stays local, exactly as before.
    connectAccount() {
        if (!this.auth.configured) return null;
        return this.startAccountSession().catch(error => {
            console.error('Account sign-in failed', error);
            this.account = null;
            this.setSyncStatus({ state: 'local', pending: 0 });
            this.updateUI();
            this.maybeShowWelcome();
        });
    }

    async startAccountSession() {
        this.setSyncStatus({ state: 'connecting', pending: 0 });
        await this.auth.init();
        if (!this.auth.accountId) {
            this.setSyncStatus({ state: 'local', pending: 0 });
            this.updateUI();
            this.maybeShowWelcome();
            return null;
        }

        const api = new ApiClient(this.auth.config.API_BASE, () => this.auth.getToken());
        const storage = new ApiStorageAdapter(api, this.auth.accountId, status => this.setSyncStatus(status),
            error => this.showToast(`A change could not be saved to your account: ${error.message}`));
        this.account = { id: this.auth.accountId, name: this.auth.displayName };
        // Show the cached copy of this account's data right away, then refresh it from the API
        this.useStorage(storage);
        // Only a synced account with no cards is new; offline, an empty cache proves nothing
        if (await this.resyncAccount()) this.maybeShowWelcome();
        return this.account;
    }

    // Switches persistence and reloads every piece of state from it
    useStorage(storage) {
        // A delete still waiting on its Undo belongs to the storage it was made in
        this.finishToast();
        this.commitPendingDelete();
        if (this.inSession) {
            this.endSession();
        }
        this.storage = storage;
        this.loadUsers();
        this.loadStudySessions();
        this.loadFromStorage();
        this.loadDecks();
        this.loadCategoryPreference();
        this.loadSessionPreferences();
        this.loadStatsPreferences();
        if (this.account) {
            this.statsUser = ALL_USERS_OPTION;
            this.loadTodayTotals();
        }
        this.resetCardForm();
        this.closeSheet();
        this.updateUI();
    }

    // Pushes unsent changes, then takes the account's data from the API
    async resyncAccount() {
        if (!this.account || !this.storage.isRemote) return false;
        this.setSyncStatus({ state: 'syncing', pending: this.storage.pendingCount });
        try {
            const me = await this.storage.fetchMe();
            if (!me.migratedFromLocalAt) {
                await this.migrateLocalData();
            }
            const flushed = await this.storage.flush();
            if (!flushed) return false;
            this.applyRemoteState(await this.storage.bootstrap());
            this.setSyncStatus({ state: 'synced', pending: 0 });
            return true;
        } catch (error) {
            console.error('Could not sync with the account', error);
            const state = ApiClient.needsSignIn(error) ? 'signin' : 'offline';
            this.setSyncStatus({ state, pending: this.storage.pendingCount, error });
            return false;
        }
    }

    // First sign-in: whatever this browser collected in Guest mode becomes the account's data
    async migrateLocalData() {
        const guest = new LocalStorageAdapter();
        const parseList = value => {
            try {
                const parsed = JSON.parse(value || '[]');
                return Array.isArray(parsed) ? parsed : [];
            } catch (e) {
                return [];
            }
        };
        const cards = parseList(guest.getItem('flashcards')).filter(card => card && (card.front ?? card.bulgarian) && (card.back ?? card.english));
        const sessions = parseList(guest.getItem('studySessions')).filter(session => session && typeof session.date === 'string');

        const activeCategories = parseList(guest.getItem('activeCategories'));
        const cardLimit = parseInt(guest.getItem('cardLimit'));
        const people = parseList(guest.getItem('studyUsers'))
            .filter(name => typeof name === 'string' && name.trim() && name.trim() !== DEFAULT_USER)
            .map(name => name.trim());
        const preferences = {
            studyDirection: normalizeDirection(guest.getItem('studyDirection')) || 'front-back',
            deck: guest.getItem('currentDeck') || null,
            activeCategories: activeCategories.length > 0 ? activeCategories : null,
            shuffleEnabled: guest.getItem('shuffleEnabled') === 'true',
            cardLimit: cardLimit > 0 ? cardLimit : null,
            statsRangeDays: parseInt(guest.getItem('statsRangeDays')) === 30 ? 30 : 7
        };

        // Older versions let a card be longer than an account accepts. It stays in this browser's own copy.
        const fitting = cards.filter(card => !tooLongMessage(
            String(card.front ?? card.bulgarian), String(card.back ?? card.english), String(card.category || '')));
        const left = cards.length - fitting.length;
        if (left > 0) {
            this.showToast(`${left} card${left === 1 ? ' is' : 's are'} too long to save to your account. You can still see ${left === 1 ? 'it' : 'them'} here when signed out.`);
        }

        return this.storage.migrate({
            decks: parseList(guest.getItem('decks')),
            cards: fitting.map(toApiCard),
            studySessions: sessions.map(toApiSession),
            people,
            preferences
        });
    }

    applyRemoteState(state) {
        if (!state || !this.account) return;
        this.cards = (state.cards || []).map(fromApiCard);
        // A card deleted moments ago is still on the server until its Undo message goes
        if (this.pendingDelete) {
            this.cards = this.cards.filter(card => card.id !== this.pendingDelete.card.id);
        }
        this.lastCardId = this.cards.reduce((max, card) => Math.max(max, Number(card.id) || 0), 0);
        if (Array.isArray(state.decks)) this.decks = state.decks.slice();
        this.ensureDecksForCards();
        this.selectDeck(this.deckId);
        this.studySessions = (state.studySessions || []).map(fromApiSession);
        this.pruneStudySessions();
        if (Array.isArray(state.people)) {
            this.users = [DEFAULT_USER, ...state.people.filter(name => name !== DEFAULT_USER)];
            if (!this.users.includes(this.currentUser)) this.currentUser = DEFAULT_USER;
            this.saveUsers();
        }
        this.applyPreferences(state.preferences);
        // Cache the account's data so the next load shows it before the API answers
        this.storage.saveCards(this.cards);
        this.storage.saveSessions(this.studySessions);
        this.storage.saveDecks(this.decks);
        this.currentCardIndex = 0;
        this.reviewQueue = [];
        if (this.editingCardId !== null && !this.cards.some(card => card.id === this.editingCardId)) {
            this.resetCardForm();
        }
        this.loadTodayTotals();
        this.updateUI();
        if (this.welcome && !this.welcome.reopened && this.welcome.step !== 'ready' && this.cards.length > 0) {
            this.closeWelcome();
        }
    }

    setSyncStatus(status) {
        this.syncStatus = status || { state: 'local', pending: 0 };
        this.updateAccountBar();
    }

    signIn() {
        if (!this.auth.configured || !this.auth.client) return null;
        return this.auth.login();
    }

    async signOut() {
        if (!this.auth.configured || !this.auth.client) return;
        if (this.inSession) {
            this.endSession();
        }
        if (this.storage.isRemote) {
            const flushed = await this.storage.flush();
            // Keep the cache only while it still holds changes the server has not seen
            if (flushed) this.storage.clear();
        }
        this.account = null;
        return this.auth.logout();
    }

    // Delete account: asks first, and typing the word keeps a child from doing it by accident
    openDeleteAccount() {
        if (!this.account) return;
        this.accountSheet = { state: 'ask', error: '' };
        this.renderAccountSheet();
        this.focusElement('delete-account-word');
    }

    closeAccountSheet() {
        if (!this.accountSheet || this.accountSheet.state === 'deleting') return null;
        const done = this.accountSheet.state === 'done';
        this.accountSheet = null;
        this.renderAccountSheet();
        // The account is gone, so end the sign-in at Auth0 as well
        return done ? this.auth.logout() : null;
    }

    async deleteAccount() {
        if (!this.account || !this.accountSheet || this.accountSheet.state !== 'ask') return;
        this.accountSheet = { state: 'deleting', error: '' };
        this.renderAccountSheet();
        // Settle whatever is still open first, so nothing is written once the account is gone
        this.finishToast();
        this.commitPendingDelete();
        if (this.inSession) this.endSession();
        let result;
        try {
            result = await this.storage.deleteAccount();
        } catch (error) {
            console.error('The account could not be deleted', error);
            this.accountSheet = {
                state: 'ask',
                error: ApiClient.needsSignIn(error)
                    ? 'Your sign-in has expired. Sign in again, then delete your account.'
                    : 'Your account could not be deleted. Check your connection and try again.'
            };
            this.renderAccountSheet();
            return;
        }
        this.account = null;
        try {
            await this.auth.forget();
        } catch (error) {
            console.error('The sign-in could not be cleared', error);
        }
        this.setSyncStatus({ state: 'local', pending: 0 });
        this.useStorage(new LocalStorageAdapter());
        this.accountSheet = { state: 'done', loginDeleted: Boolean(result && result.loginDeleted) };
        this.renderAccountSheet();
        this.focusElement('account-sheet-done');
    }

    renderAccountSheet() {
        const sheet = document.getElementById('account-sheet');
        const body = document.getElementById('account-sheet-body');
        const title = document.getElementById('account-sheet-title');
        if (!sheet || !body || !title) return;
        const state = this.accountSheet;
        sheet.hidden = !state;
        if (!state) {
            body.innerHTML = '';
            return;
        }
        if (state.state === 'done') {
            title.textContent = 'Account deleted';
            const login = state.loginDeleted
                ? ''
                : '<p class="sheet-text">Your login could not be removed automatically. If you sign in with it again, a new, empty account starts.</p>';
            const local = this.cards.length > 0
                ? '<p class="sheet-text">Cards saved in this browser before you signed in are still here.</p>'
                : '';
            body.innerHTML = `<p class="sheet-text">Your cards, study history and family members have been deleted.</p>${login}${local}
                <button type="button" id="account-sheet-done" class="btn btn-primary" data-account-action="close">Done</button>`;
            return;
        }
        const busy = state.state === 'deleting';
        const count = this.cards.length;
        title.textContent = 'Delete your account?';
        body.innerHTML = `<p class="sheet-text">This deletes ${this.escapeText(this.account ? this.account.name : 'your account')} on every device: ${count === 1 ? '1 card' : `all ${count} cards`}, everyone's study history and the family members list. It cannot be undone.</p>
            <p class="sheet-text"><button type="button" class="link-btn inline-link" data-account-action="export"${busy ? ' disabled' : ''}>Download your cards first</button> if you might want them later.</p>
            <label class="field"><span>Type <strong>delete</strong> to confirm</span><input type="text" id="delete-account-word" class="deck-name-input" autocomplete="off" autocapitalize="none" spellcheck="false"${busy ? ' disabled' : ''}></label>
            <p class="form-error" role="alert"${state.error ? '' : ' hidden'}>${this.escapeText(state.error)}</p>
            <div class="sheet-buttons">
                <button type="button" class="btn btn-outline" data-account-action="close"${busy ? ' disabled' : ''}>Cancel</button>
                <button type="button" id="delete-account-confirm" class="btn btn-danger-solid" data-account-action="delete" disabled>${busy ? 'Deleting…' : 'Delete account'}</button>
            </div>`;
    }

    // The account menu in the header. Opens and closes on the button; `open` forces a state.
    toggleAccountMenu(open) {
        const menu = document.getElementById('account-menu');
        const button = document.getElementById('account-menu-btn');
        if (!menu || !button) return;
        const isOpen = open === undefined ? menu.hidden : open;
        menu.hidden = !isOpen;
        button.setAttribute('aria-expanded', String(isOpen));
    }

    updateAccountBar() {
        const bar = document.getElementById('account-bar');
        if (!bar || !bar.style) return;
        if (!this.auth.configured) {
            bar.style.display = 'none';
            return;
        }
        bar.style.display = 'flex';

        const setText = (id, text) => {
            const element = document.getElementById(id);
            if (element) element.textContent = text;
        };
        const show = (id, visible) => {
            const element = document.getElementById(id);
            if (element && element.style) element.style.display = visible ? '' : 'none';
        };

        setText('account-name', this.account ? this.account.name : 'Not signed in');
        show('sign-in-btn', !this.account);
        show('sign-out-btn', Boolean(this.account));
        show('delete-account-btn', Boolean(this.account));

        const status = this.syncStatus || { state: 'local', pending: 0 };
        const waiting = status.pending > 0 ? ` (${status.pending} change${status.pending !== 1 ? 's' : ''} waiting)` : '';
        // A response from the server is a different problem from no response at all
        const serverError = status.error && status.error.status
            ? `Server error ${status.error.status}: ${status.error.message}${waiting}`
            : null;
        const messages = {
            local: this.account ? '' : 'Cards are saved in this browser only',
            connecting: 'Connecting…',
            syncing: 'Syncing…',
            synced: 'Saved to your account',
            signin: `Your sign-in has expired. Sign in again to save${waiting}`,
            offline: serverError || (status.pending > 0
                ? `Offline: ${status.pending} change${status.pending !== 1 ? 's' : ''} waiting`
                : 'Offline: showing your last synced copy')
        };
        setText('sync-status', messages[status.state] || '');
        const statusElement = document.getElementById('sync-status');
        if (statusElement && statusElement.classList) {
            statusElement.classList.toggle('offline', status.state === 'offline' || status.state === 'signin');
        }
        if (statusElement && statusElement.dataset) {
            statusElement.dataset.state = status.state;
        }
        // The header shows the same status in short form on desktop, and the dot colour
        // on the account button comes from data-sync on the bar
        const headerLabels = {
            local: this.account ? '' : 'Saved on this device',
            connecting: 'Connecting…',
            syncing: 'Saving…',
            synced: 'All changes saved',
            signin: 'Sign-in expired',
            offline: 'Offline'
        };
        setText('header-saved', headerLabels[status.state] || '');
        const headerSaved = document.getElementById('header-saved');
        if (headerSaved && headerSaved.dataset) headerSaved.dataset.state = status.state;
        if (bar.dataset) bar.dataset.sync = status.state;
        // Pending changes are normal while a sync is in flight; only warn once one has failed
        const expired = status.state === 'signin';
        show('sync-banner', status.state === 'offline' || expired);
        setText('sync-banner-text', expired ? 'Sign-in expired' : "Can't connect");
        setText('sync-retry-btn', expired ? 'Sign in' : 'Retry');
        const banner = document.getElementById('sync-banner');
        if (banner) {
            banner.title = expired
                ? 'Your changes are kept in this browser and will be sent once you sign in again.'
                : 'Could not reach your account. Your changes are kept in this browser and will be sent when the connection is back.';
        }
    }

    setDirection(direction) {
        // Don't allow direction changes during an active session
        // But allow them when showing options (before session starts)
        if (this.inSession) {
            return;
        }
        
        this.direction = direction;
        this.storage.setItem('studyDirection', direction);
        this.syncPreferences();
        this.reviewQueue = []; // Clear review queue when direction changes
        this.resetFlip();
        this.updateUI();
    }

    switchTab(tabName) {
        // A session in progress is kept while another tab is open; its clock stops until you are back
        if (this.inSession) {
            if (tabName === 'study') {
                this.resumeSession('away');
            } else {
                this.pauseSession('away');
            }
        } else if (tabName !== 'study') {
            this.reviewQueue = [];
        }
        if (this.activeTab === 'manage' && tabName !== 'manage') {
            this.closeSheet();
            if (this.cardFormOpen) this.cancelEdit();
        }
        this.activeTab = tabName;
        if (document.body && document.body.classList) {
            document.body.classList.toggle('tab-manage', tabName === 'manage');
            document.body.classList.toggle('tab-stats', tabName === 'stats');
        }
        
        // Update tab buttons
        document.querySelectorAll('.tab-button').forEach(button => {
            if (button.dataset.tab === tabName) {
                button.classList.add('active');
            } else {
                button.classList.remove('active');
            }
        });

        // Update tab content
        document.querySelectorAll('.tab-content').forEach(content => {
            if (content.id === `${tabName}-tab`) {
                content.classList.add('active');
            } else {
                content.classList.remove('active');
            }
        });

        // Reset flip state when switching to study tab (but keep the card being studied as it was)
        if (tabName === 'study' && !this.inSession) {
            this.resetFlip();
        }

        this.updateSessionChrome();

        // Show the time from the session that just ended
        if (tabName === 'stats') {
            this.updateStatsTab();
        }
        if (tabName === 'family') {
            this.renamingUser = null;
            this.removingUser = null;
            this.renderFamilyScreen();
        }
    }

    // Family members: add, rename and remove the people who study
    showFamilyScreen() {
        this.switchTab('family');
    }

    // Checks a name for a new person or a rename. `ignore` is the person's own current name.
    validatePersonName(name, ignore = null) {
        const trimmed = (name || '').trim();
        if (!trimmed) return { error: 'Type a name first.' };
        const clash = this.users.find(user => user !== ignore && user.toLowerCase() === trimmed.toLowerCase());
        if (clash) return { error: `${clash} is already on the list.` };
        return { name: trimmed };
    }

    // Adds a person without switching to them, so a session in progress carries on
    addPerson(name) {
        const result = this.validatePersonName(name);
        if (result.error) return result;
        this.users.push(result.name);
        this.syncPeople();
        this.saveUsers();
        this.updateUI();
        return result;
    }

    renameUser(from, to) {
        if (from === DEFAULT_USER || !this.users.includes(from)) return { error: 'This person cannot be renamed.' };
        const result = this.validatePersonName(to, from);
        if (result.error) return result;
        const name = result.name;
        if (name === from) return result;

        // The name is also written on every saved session, so their history stays theirs
        this.users = this.users.map(user => (user === from ? name : user));
        this.studySessions.forEach(session => {
            if (session.user === from) session.user = name;
        });
        if (this.currentUser === from) this.currentUser = name;
        if (this.sessionUser === from) this.sessionUser = name;
        if (this.statsUser === from) {
            this.statsUser = name;
            this.storage.setItem('statsUser', name);
        }
        this.saveUsers();
        this.saveStudySessions();
        this.storage.renamePerson(from, name);
        this.updateUI();
        return result;
    }

    // Their past study time stays in the Everyone totals; the name just leaves the lists
    removeUser(name) {
        if (name === DEFAULT_USER || !this.users.includes(name)) return false;
        const wasCurrent = this.currentUser === name;
        this.users = this.users.filter(user => user !== name);
        if (wasCurrent) {
            // Ends their session, if one is running, before switching to Guest
            this.users.unshift(name);
            this.setCurrentUser(DEFAULT_USER);
            this.users = this.users.filter(user => user !== name);
        }
        if (this.statsUser === name) {
            this.statsUser = ALL_USERS_OPTION;
            this.storage.setItem('statsUser', ALL_USERS_OPTION);
        }
        this.saveUsers();
        this.syncPeople();
        this.updateUI();
        return true;
    }

    renderFamilyScreen() {
        const list = document.getElementById('family-list');
        if (!list) return;

        list.innerHTML = this.users.map(user => {
            const name = this.escapeText(user);
            if (user === DEFAULT_USER) {
                return `<li class="family-row">${this.avatarHtml(user)}<span class="family-name">${name}</span><span class="family-built-in">Built in</span></li>`;
            }
            if (this.renamingUser === user) {
                return `<li class="family-row">${this.avatarHtml(user)}<input type="text" class="family-rename-input" value="${name}" maxlength="40" aria-label="New name for ${name}"><button type="button" class="btn btn-primary family-btn" data-action="save-rename">Save</button><button type="button" class="btn btn-secondary family-btn" data-action="cancel-rename">Cancel</button></li>`;
            }
            return `<li class="family-row">${this.avatarHtml(user)}<span class="family-name">${name}</span><button type="button" class="btn btn-secondary family-btn" data-action="rename" data-user="${name}">Rename</button><button type="button" class="btn btn-secondary family-btn family-remove" data-action="remove" data-user="${name}">Remove</button></li>`;
        }).join('');

        const confirmBox = document.getElementById('family-confirm');
        if (confirmBox) {
            confirmBox.hidden = this.removingUser === null;
            const text = document.getElementById('family-confirm-text');
            if (text && this.removingUser !== null) {
                text.textContent = `Remove ${this.removingUser}? Their past study time stays in the Everyone totals on Progress.`;
            }
        }
        this.setFamilyError('');
        const renameInput = list.querySelector ? list.querySelector('.family-rename-input') : null;
        if (renameInput && renameInput.focus) renameInput.focus();
    }

    setFamilyError(message) {
        const error = document.getElementById('family-error');
        if (!error) return;
        error.textContent = message;
        error.hidden = !message;
    }

    handleFamilyListClick(e) {
        const button = e.target.closest ? e.target.closest('[data-action]') : null;
        if (!button) return;
        const action = button.dataset.action;
        if (action === 'rename') {
            this.renamingUser = button.dataset.user;
            this.removingUser = null;
            this.renderFamilyScreen();
        } else if (action === 'cancel-rename') {
            this.renamingUser = null;
            this.renderFamilyScreen();
        } else if (action === 'save-rename') {
            this.saveFamilyRename();
        } else if (action === 'remove') {
            this.removingUser = button.dataset.user;
            this.renamingUser = null;
            this.renderFamilyScreen();
        }
    }

    saveFamilyRename() {
        const input = document.querySelector('.family-rename-input');
        if (this.renamingUser === null || !input) return;
        const result = this.renameUser(this.renamingUser, input.value);
        if (result.error) {
            this.setFamilyError(result.error);
            return;
        }
        this.renamingUser = null;
        this.renderFamilyScreen();
    }

    confirmRemoveFamilyMember() {
        if (this.removingUser !== null) this.removeUser(this.removingUser);
        this.removingUser = null;
        this.renderFamilyScreen();
    }

    handleFamilyAdd() {
        const input = document.getElementById('family-add-input');
        const result = this.addPerson(input ? input.value : '');
        if (result.error) {
            this.setFamilyError(result.error);
            return;
        }
        if (input) {
            input.value = '';
            if (input.focus) input.focus();
        }
        this.renderFamilyScreen();
    }
}

// Initialize app
const app = new FlashcardApp();
