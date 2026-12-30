// Test harness: a tiny async test runner, an in-memory repository with the MongoRepo
// interface, and makeApp() which wires both into the real router.
import { createApp } from '../src/app.js';
import { DuplicateError, openRepo } from '../src/db.js';

// Set FLASHCARDS_TEST_MONGODB_URI to run the same tests against a real MongoDB (for example
// the Docker replica set from `npm run mongo:start`). Each test process gets its own database.
const MONGODB_URI = process.env.FLASHCARDS_TEST_MONGODB_URI || null;
const TEST_DB = `flashcards_test_${process.pid}_${Date.now()}`;
let mongoRepo = null;

let passed = 0;
let failed = 0;

export async function test(name, fn) {
    try {
        await fn();
        passed++;
        console.log(`✓ ${name}`);
    } catch (error) {
        failed++;
        console.log(`✗ ${name}\n  ${error.stack || error.message}`);
    }
}

export function assert(condition, message) {
    if (!condition) throw new Error(message || 'Assertion failed');
}

export function assertEquals(actual, expected, message) {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        throw new Error(`${message || 'Values differ'}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}

export async function finish() {
    if (mongoRepo) {
        await mongoRepo.db.dropDatabase();
        await mongoRepo.realClose();
    }
    console.log(`\n${passed} passed, ${failed} failed${MONGODB_URI ? ' (MongoDB)' : ' (in-memory)'}`);
    process.exit(failed ? 1 : 0);
}

// In-memory stand-in for MongoRepo. Keeps the same per-user scoping and duplicate rules.
export class FakeRepo {
    constructor() {
        this.cards = [];       // { userId, ...card }
        this.decks = [];       // { userId, ...deck }
        this.sessions = [];    // { userId, ...session }
        this.preferences = new Map();
        this.people = new Map();
        this.users = new Map();
        this.deletedAccounts = new Map();
        this.closed = 0;
    }

    async close() { this.closed++; }

    async getUser(sub) {
        return this.users.get(sub) ?? null;
    }

    async upsertUser(sub, { email = null, name = null } = {}, now = new Date()) {
        const existing = this.users.get(sub) ?? {
            sub, email: null, name: null, createdAt: now.toISOString(), migratedFromLocalAt: null
        };
        if (email) existing.email = email;
        if (name) existing.name = name;
        existing.lastSeenAt = now.toISOString();
        this.users.set(sub, existing);
        const { lastSeenAt, ...user } = existing;
        return user;
    }

    async deleteAccount(sub, now = new Date()) {
        for (const kind of ['cards', 'decks', 'sessions']) this[kind] = this[kind].filter(doc => doc.userId !== sub);
        for (const kind of ['preferences', 'people', 'users']) this[kind].delete(sub);
        this.deletedAccounts.set(sub, now);
    }

    async wasDeletedSince(sub, iat = 0) {
        const deletedAt = this.deletedAccounts.get(sub);
        return Boolean(deletedAt) && iat <= Math.floor(deletedAt.getTime() / 1000);
    }

    async markMigrated(sub, now = new Date()) {
        const user = this.users.get(sub);
        if (user && user.migratedFromLocalAt === null) user.migratedFromLocalAt = now.toISOString();
    }

    async listCards(userId) {
        return this.cards
            .filter(c => c.userId === userId)
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.clientId - b.clientId)
            .map(({ userId: _u, bulgarian, english, ...card }) => ({
                ...card, front: card.front ?? bulgarian, back: card.back ?? english, deckId: card.deckId || 'bulgarian'
            }));
    }

    async createCard(userId, card) {
        if (this.cards.some(c => c.userId === userId && c.clientId === card.clientId)) {
            throw new DuplicateError(`card ${card.clientId} already exists`);
        }
        this.cards.push({ userId, ...card });
        return card;
    }

    async updateCard(userId, clientId, fields) {
        await this.migrateCards(userId);
        const card = this.cards.find(c => c.userId === userId && c.clientId === clientId);
        if (!card) return null;
        Object.assign(card, fields);
        const { userId: _u, ...rest } = card;
        return { ...rest };
    }

    async deleteCard(userId, clientId) {
        const before = this.cards.length;
        this.cards = this.cards.filter(c => !(c.userId === userId && c.clientId === clientId));
        return this.cards.length < before;
    }

    async migrateCards(userId) {
        let changed = 0;
        for (const card of this.cards) {
            if (card.userId !== userId || (card.front !== undefined && card.deckId !== undefined)) continue;
            card.front = card.front ?? card.bulgarian;
            card.back = card.back ?? card.english;
            card.deckId = card.deckId ?? 'bulgarian';
            delete card.bulgarian;
            delete card.english;
            changed++;
        }
        return changed;
    }

    async listDecks(userId) {
        return this.decks
            .filter(d => d.userId === userId)
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
            .map(({ userId: _u, ...deck }) => ({ ...deck }));
    }

    async saveDeck(userId, deck) {
        this.decks = this.decks.filter(d => !(d.userId === userId && d.id === deck.id));
        this.decks.push({ userId, ...deck });
        return deck;
    }

    async deleteDeck(userId, deckId) {
        const before = this.cards.length + this.decks.length;
        this.decks = this.decks.filter(d => !(d.userId === userId && d.id === deckId));
        this.cards = this.cards.filter(c => !(c.userId === userId && (c.deckId || 'bulgarian') === deckId));
        return this.cards.length + this.decks.length < before;
    }

    async replaceCards(userId, cards, deckId = null) {
        this.cards = this.cards.filter(c => c.userId !== userId || (deckId !== null && (c.deckId || 'bulgarian') !== deckId));
        this.cards.push(...cards.map(card => ({ userId, ...card })));
        return cards.length;
    }

    async addCards(userId, cards) {
        let added = 0;
        for (const card of cards) {
            if (this.cards.some(c => c.userId === userId && c.clientId === card.clientId)) continue;
            this.cards.push({ userId, ...card });
            added++;
        }
        return added;
    }

    async listSessions(userId, sinceDateKey) {
        return this.sessions
            .filter(s => s.userId === userId && (!sinceDateKey || s.date >= sinceDateKey))
            .sort((a, b) => a.date.localeCompare(b.date) || String(a.startedAt).localeCompare(String(b.startedAt)))
            .map(({ userId: _u, ...session }) => ({ ...session, user: session.user || 'Guest' }));
    }

    async appendSession(userId, session) {
        if (this.sessions.some(s => s.userId === userId && s.clientId === session.clientId)) return false;
        this.sessions.push({ userId, ...session });
        return true;
    }

    async addSessions(userId, sessions) {
        let added = 0;
        for (const session of sessions) {
            if (await this.appendSession(userId, session)) added++;
        }
        return added;
    }

    async pruneSessions(userId, cutoffDateKey) {
        const before = this.sessions.length;
        this.sessions = this.sessions.filter(s => !(s.userId === userId && s.date < cutoffDateKey));
        return before - this.sessions.length;
    }

    async getPeople(userId) {
        const names = this.people.get(userId);
        return names ? [...names] : null;
    }

    async setPeople(userId, names) {
        this.people.set(userId, [...names]);
        return names;
    }

    async renamePerson(userId, from, to, names) {
        this.people.set(userId, [...names]);
        for (const session of this.sessions) {
            if (session.userId === userId && session.user === from) session.user = to;
        }
        return names;
    }

    async getPreferences(userId) {
        const prefs = this.preferences.get(userId);
        return prefs ? { ...prefs } : null;
    }

    async setPreferences(userId, prefs) {
        this.preferences.set(userId, { ...prefs });
        return prefs;
    }
}

export const TOKENS = {
    alice: { sub: 'auth0|alice' },
    bob: { sub: 'google-oauth2|bob' },
    carol: { sub: 'auth0|carol', iat: Date.parse('2026-11-03T11:00:00Z') / 1000 },
    carolAgain: { sub: 'auth0|carol', iat: Date.parse('2026-11-03T13:00:00Z') / 1000 },
    nosub: { aud: 'x' }
};

export const ORIGIN = 'https://jlafshari.github.io';

// The app closes the repo after every request; in MongoDB mode we keep one connection per
// test process, so close() only counts and the real close happens in finish().
async function openTestRepo() {
    if (!MONGODB_URI) return new FakeRepo();
    const repo = await openRepo(MONGODB_URI, TEST_DB, { ensureIndexes: false });
    await repo.ensureIndexes();
    repo.closed = 0;
    repo.realClose = repo.close.bind(repo);
    repo.close = async () => { repo.closed++; };
    mongoRepo = repo;
    return repo;
}

// Raw documents including userId, for assertions about scoping and storage
function inspector(repo) {
    if (repo instanceof FakeRepo) {
        return {
            cards: async () => repo.cards.map(c => ({ ...c })),
            sessions: async () => repo.sessions.map(s => ({ ...s })),
            lastSeenAt: async sub => repo.users.get(sub)?.lastSeenAt,
            countFor: async sub => [repo.cards, repo.decks, repo.sessions].flat().filter(doc => doc.userId === sub).length
                + [repo.preferences, repo.people, repo.users].filter(map => map.has(sub)).length,
            closed: () => repo.closed
        };
    }
    const strip = docs => docs.map(({ _id, ...doc }) => doc);
    return {
        cards: async () => strip(await repo.cards.find({}).sort({ createdAt: 1, clientId: 1 }).toArray()),
        lastSeenAt: async sub => (await repo.users.findOne({ _id: sub }))?.lastSeenAt,
        countFor: async sub => (await Promise.all([
            ...[repo.cards, repo.decks, repo.sessions].map(kind => kind.countDocuments({ userId: sub })),
            ...[repo.preferences, repo.people, repo.users].map(kind => kind.countDocuments({ _id: sub }))
        ])).reduce((sum, n) => sum + n, 0),
        sessions: async () => strip(await repo.sessions.find({}).sort({ date: 1, startedAt: 1 }).toArray()),
        closed: () => repo.closed
    };
}

// Builds the real app around a repository and a verifier that accepts the tokens above
export async function makeApp(overrides = {}) {
    const repo = overrides.repo ?? await openTestRepo();
    const now = overrides.now ?? (() => new Date('2026-11-03T12:00:00Z'));
    const app = createApp({
        verifyToken: async token => {
            if (!(token in TOKENS)) throw new Error('bad token');
            return TOKENS[token];
        },
        openRepo: async () => repo,
        allowedOrigins: [ORIGIN],
        fetchUserInfo: overrides.fetchUserInfo ?? null,
        deleteLogin: overrides.deleteLogin ?? null,
        now
    });

    async function request(method, path, { token, body, headers = {}, rawBody } = {}) {
        const init = { method, headers: { ...headers } };
        if (token) init.headers.Authorization = `Bearer ${token}`;
        if (rawBody !== undefined) {
            init.body = rawBody;
            init.headers['Content-Type'] = init.headers['Content-Type'] || 'application/json';
        } else if (body !== undefined) {
            init.body = JSON.stringify(body);
            init.headers['Content-Type'] = 'application/json';
        }
        const response = await app.request(`http://api.test${path}`, init);
        const text = await response.text();
        let json = null;
        if (text) {
            try { json = JSON.parse(text); } catch (error) { json = text; }
        }
        return { status: response.status, json, headers: response.headers };
    }

    return { app, repo, request, raw: inspector(repo) };
}

export function sampleCard(overrides = {}) {
    return {
        clientId: 1700000000000,
        bulgarian: 'Здравей',
        english: 'Hello',
        category: 'Greetings',
        createdAt: '2026-01-01T00:00:00.000Z',
        buried: false,
        ...overrides
    };
}

export function sampleSession(overrides = {}) {
    return {
        clientId: '1762171200000-0',
        user: 'Guest',
        date: '2026-11-03',
        startedAt: '2026-11-03T11:00:00.000Z',
        seconds: 300,
        cards: 12,
        ...overrides
    };
}
