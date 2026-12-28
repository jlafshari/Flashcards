// Request validation. Every function returns a cleaned copy of the input (trimmed strings,
// coerced numbers, unknown fields dropped) or throws a ValidationError that the app turns
// into a 400 response. The rules mirror what the browser app enforces in validateCardData().

export const MAX_TEXT_LENGTH = 500;
export const MAX_CATEGORY_LENGTH = 100;
export const MAX_BULK_CARDS = 10000;
export const MAX_BODY_BYTES = 1_000_000;
export const STUDY_DIRECTIONS = ['front-back', 'back-front'];
const OLD_DIRECTIONS = { 'bg-en': 'front-back', 'en-bg': 'back-front' }; // sent by older copies of the site
export const DECK_TYPES = ['language', 'math'];
export const DEFAULT_DECK_ID = 'bulgarian'; // Cards saved before decks existed belong to this deck
export const MAX_DECKS = 50;
export const STATS_RANGES = [7, 30];
export const MAX_CARD_LIMIT = 10000;
export const DEFAULT_USER = 'Guest'; // The built-in person; sessions saved without a user count as Guest
export const MAX_NAME_LENGTH = 100;
export const MAX_PEOPLE = 50;

export class ValidationError extends Error {
    constructor(message) {
        super(message);
        this.name = 'ValidationError';
    }
}

function textField(value, field, { required = true, max = MAX_TEXT_LENGTH } = {}) {
    if (value === undefined || value === null) {
        if (required) throw new ValidationError(`${field} is required`);
        return '';
    }
    if (typeof value !== 'string') throw new ValidationError(`${field} must be a string`);
    const trimmed = value.trim();
    if (required && trimmed === '') throw new ValidationError(`${field} must not be empty`);
    if (trimmed.length > max) throw new ValidationError(`${field} is longer than ${max} characters`);
    return trimmed;
}

// ISO timestamp, or `fallback` when the value is missing
function isoTimestamp(value, field, fallback) {
    if (value === undefined || value === null || value === '') return fallback;
    const date = new Date(value);
    if (typeof value !== 'string' || Number.isNaN(date.getTime())) {
        throw new ValidationError(`${field} must be an ISO date string`);
    }
    return date.toISOString();
}

export function deckId(value, field = 'deckId') {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) {
        throw new ValidationError(`${field} must be 1 to 64 letters, digits, - or _`);
    }
    return value;
}

function deckSide(side, field) {
    if (!side || typeof side !== 'object' || Array.isArray(side)) throw new ValidationError(`${field} must be an object`);
    return {
        name: textField(side.name, `${field}.name`, { max: MAX_NAME_LENGTH }),
        code: textField(side.code, `${field}.code`, { required: false, max: 35 })
    };
}

export function validateDeck(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ValidationError('deck must be an object');
    if (!DECK_TYPES.includes(body.type)) throw new ValidationError(`type must be one of ${DECK_TYPES.join(', ')}`);
    return {
        id: deckId(body.id, 'id'),
        name: textField(body.name, 'name', { max: MAX_NAME_LENGTH }),
        type: body.type,
        front: deckSide(body.front, 'front'),
        back: deckSide(body.back, 'back'),
        createdAt: isoTimestamp(body.createdAt, 'createdAt', new Date().toISOString())
    };
}

// Best effort, for /migrate: bad decks and repeated ids are skipped
export function validateDecks(list) {
    if (!Array.isArray(list)) throw new ValidationError('decks must be an array');
    const decks = new Map();
    for (const raw of list) {
        try {
            const deck = validateDeck(raw);
            if (!decks.has(deck.id) && decks.size < MAX_DECKS) decks.set(deck.id, deck);
        } catch (error) {
            if (!(error instanceof ValidationError)) throw error;
        }
    }
    return Array.from(decks.values());
}

// The browser app uses a millisecond timestamp as the card id; URL params arrive as strings
export function cardClientId(value) {
    const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    if (!Number.isSafeInteger(number) || number <= 0) {
        throw new ValidationError('clientId must be a positive integer');
    }
    return number;
}

export function validateCard(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new ValidationError('card must be an object');
    }
    return {
        clientId: cardClientId(body.clientId ?? body.id),
        // Older copies of the site call the two sides bulgarian and english
        front: textField(body.front ?? body.bulgarian, 'front'),
        back: textField(body.back ?? body.english, 'back'),
        deckId: body.deckId === undefined || body.deckId === null ? DEFAULT_DECK_ID : deckId(body.deckId),
        category: textField(body.category, 'category', { required: false, max: MAX_CATEGORY_LENGTH }),
        createdAt: isoTimestamp(body.createdAt, 'createdAt', new Date().toISOString()),
        buried: body.buried === true
    };
}

export function validateCardPatch(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new ValidationError('patch must be an object');
    }
    const fields = {};
    if ('front' in body || 'bulgarian' in body) fields.front = textField(body.front ?? body.bulgarian, 'front');
    if ('back' in body || 'english' in body) fields.back = textField(body.back ?? body.english, 'back');
    if ('deckId' in body) fields.deckId = deckId(body.deckId);
    if ('category' in body) {
        fields.category = textField(body.category, 'category', { required: false, max: MAX_CATEGORY_LENGTH });
    }
    if ('buried' in body) {
        if (typeof body.buried !== 'boolean') throw new ValidationError('buried must be a boolean');
        fields.buried = body.buried;
    }
    if (Object.keys(fields).length === 0) {
        throw new ValidationError('patch must include at least one of front, back, category, buried, deckId');
    }
    return fields;
}

// Validates a list of cards. In strict mode any bad card fails the whole list; otherwise bad
// cards are skipped and counted, which is what a best-effort migration wants.
export function validateCards(list, { strict = true, max = MAX_BULK_CARDS } = {}) {
    if (!Array.isArray(list)) throw new ValidationError('cards must be an array');
    if (list.length > max) throw new ValidationError(`cards must have at most ${max} entries`);
    const seen = new Set();
    const cards = [];
    let skipped = 0;
    for (const raw of list) {
        let card;
        try {
            card = validateCard(raw);
        } catch (error) {
            if (strict || !(error instanceof ValidationError)) throw error;
            skipped++;
            continue;
        }
        if (seen.has(card.clientId)) {
            skipped++;
            continue;
        }
        seen.add(card.clientId);
        cards.push(card);
    }
    return { cards, skipped };
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

export function validateSession(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new ValidationError('session must be an object');
    }
    const clientId = body.clientId ?? body.id;
    if (typeof clientId !== 'string' || clientId.trim() === '' || clientId.length > 100) {
        throw new ValidationError('clientId must be a non-empty string');
    }
    if (typeof body.date !== 'string' || !DATE_KEY.test(body.date)) {
        throw new ValidationError('date must be a YYYY-MM-DD string');
    }
    const seconds = Number(body.seconds);
    if (!Number.isFinite(seconds) || seconds <= 0) {
        throw new ValidationError('seconds must be a positive number');
    }
    const cards = body.cards === undefined || body.cards === null ? 0 : Number(body.cards);
    if (!Number.isFinite(cards) || cards < 0) {
        throw new ValidationError('cards must be a non-negative number');
    }
    return {
        clientId: clientId.trim(),
        user: textField(body.user, 'user', { required: false, max: MAX_NAME_LENGTH }) || DEFAULT_USER,
        date: body.date,
        startedAt: isoTimestamp(body.startedAt, 'startedAt', null),
        seconds: Math.round(seconds),
        cards: Math.round(cards)
    };
}

export function validateSessions(list, { strict = true, max = MAX_BULK_CARDS } = {}) {
    if (!Array.isArray(list)) throw new ValidationError('studySessions must be an array');
    if (list.length > max) throw new ValidationError(`studySessions must have at most ${max} entries`);
    const seen = new Set();
    const sessions = [];
    let skipped = 0;
    for (const raw of list) {
        let session;
        try {
            session = validateSession(raw);
        } catch (error) {
            if (strict || !(error instanceof ValidationError)) throw error;
            skipped++;
            continue;
        }
        if (seen.has(session.clientId)) {
            skipped++;
            continue;
        }
        seen.add(session.clientId);
        sessions.push(session);
    }
    return { sessions, skipped };
}

export function isGuestName(name) {
    return name.toLowerCase() === DEFAULT_USER.toLowerCase();
}

// A person's name, checked the way the browser's addUser() does: trimmed and not empty.
// Guest is built in, so it is never a name in the list.
export function personName(value, field = 'name') {
    const name = textField(value, field, { max: MAX_NAME_LENGTH });
    if (isGuestName(name)) throw new ValidationError(`${field} must not be "${DEFAULT_USER}", which is built in`);
    return name;
}

// The account's people list: unique ignoring case. In strict mode any bad name fails the whole
// list; otherwise bad names and repeats are skipped, which is what a best-effort migration wants.
export function validatePeople(list, { strict = true } = {}) {
    if (!Array.isArray(list)) throw new ValidationError('people must be an array');
    if (strict && list.length > MAX_PEOPLE) throw new ValidationError(`people must have at most ${MAX_PEOPLE} entries`);
    const seen = new Set();
    const people = [];
    for (let index = 0; index < list.length; index++) {
        let name;
        try {
            name = personName(list[index], `people[${index}]`);
        } catch (error) {
            if (strict || !(error instanceof ValidationError)) throw error;
            continue;
        }
        const key = name.toLowerCase();
        if (seen.has(key)) {
            if (strict) throw new ValidationError(`people has "${name}" more than once`);
            continue;
        }
        seen.add(key);
        people.push(name);
        if (!strict && people.length >= MAX_PEOPLE) break;
    }
    return people;
}

export function validateRename(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ValidationError('body must be an object');
    return { from: personName(body.from, 'from'), to: personName(body.to, 'to') };
}

export function defaultPreferences() {
    return {
        studyDirection: 'front-back',
        deck: null, // the open deck
        activeCategories: null,
        shuffleEnabled: false,
        cardLimit: null,
        statsRangeDays: 7
    };
}

// Missing fields fall back to the defaults, so a PUT always stores a complete document
export function validatePreferences(body) {
    if (body === undefined || body === null) return defaultPreferences();
    if (typeof body !== 'object' || Array.isArray(body)) {
        throw new ValidationError('preferences must be an object');
    }
    const prefs = defaultPreferences();

    if (body.studyDirection !== undefined && body.studyDirection !== null) {
        const direction = OLD_DIRECTIONS[body.studyDirection] ?? body.studyDirection;
        if (!STUDY_DIRECTIONS.includes(direction)) {
            throw new ValidationError(`studyDirection must be one of ${STUDY_DIRECTIONS.join(', ')}`);
        }
        prefs.studyDirection = direction;
    }

    if (body.deck !== undefined && body.deck !== null) prefs.deck = deckId(body.deck, 'deck');

    if (body.activeCategories !== undefined && body.activeCategories !== null) {
        if (!Array.isArray(body.activeCategories) || body.activeCategories.length > 500) {
            throw new ValidationError('activeCategories must be an array of at most 500 strings or null');
        }
        prefs.activeCategories = body.activeCategories.map((category, index) =>
            textField(category, `activeCategories[${index}]`, { required: false, max: MAX_CATEGORY_LENGTH }));
    }

    if (body.shuffleEnabled !== undefined && body.shuffleEnabled !== null) {
        if (typeof body.shuffleEnabled !== 'boolean') throw new ValidationError('shuffleEnabled must be a boolean');
        prefs.shuffleEnabled = body.shuffleEnabled;
    }

    if (body.cardLimit !== undefined && body.cardLimit !== null) {
        const limit = Number(body.cardLimit);
        if (!Number.isInteger(limit) || limit < 1 || limit > MAX_CARD_LIMIT) {
            throw new ValidationError(`cardLimit must be an integer between 1 and ${MAX_CARD_LIMIT} or null`);
        }
        prefs.cardLimit = limit;
    }

    if (body.statsRangeDays !== undefined && body.statsRangeDays !== null) {
        const days = Number(body.statsRangeDays);
        if (!STATS_RANGES.includes(days)) {
            throw new ValidationError(`statsRangeDays must be one of ${STATS_RANGES.join(', ')}`);
        }
        prefs.statsRangeDays = days;
    }

    return prefs;
}

// YYYY-MM-DD in UTC, matching the string-comparable keys the app uses for session dates
export function dateKey(date) {
    return date.toISOString().slice(0, 10);
}

export function shiftDateKey(date, dayOffset) {
    const shifted = new Date(date.getTime() + dayOffset * 86400000);
    return dateKey(shifted);
}
