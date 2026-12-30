// MongoDB Atlas repository. One MongoRepo is opened per request and closed when the
// response is done: Workers do not allow a socket opened during one request to be reused
// by another, so a module-level client would fail with "Cannot perform I/O on behalf of a
// different request". (A Durable Object could hold a persistent connection later.)
import { MongoClient } from 'mongodb';
import { DEFAULT_DECK_ID } from './validate.js';

export class DuplicateError extends Error {
    constructor(message) {
        super(message);
        this.name = 'DuplicateError';
    }
}

const COLLECTIONS = {
    cards: 'cards',
    decks: 'decks',
    sessions: 'studySessions',
    preferences: 'preferences',
    people: 'people',
    users: 'users',
    deletedAccounts: 'deletedAccounts'
};

// How long a deleted account's id is kept to refuse sign-ins from before the deletion. Auth0 access
// tokens cannot outlive this (30 days is its maximum for an API; the default is one day).
const DELETED_ACCOUNT_SECONDS = 30 * 86400;

// Indexes are idempotent to create; we do it at most once per isolate, off the request path
let indexesEnsured = false;

// --- mongodb+srv:// support -------------------------------------------------------------
// The driver expands an SRV connection string with dns.resolveSrv, which the Workers runtime
// does not implement. We do the same expansion here over DNS-over-HTTPS (JSON API, RFC 8484
// style): SRV records give the hosts, the TXT record gives authSource/replicaSet, and the
// result is a plain mongodb:// seed list the driver connects to without any DNS calls.
export const DOH_URL = 'https://cloudflare-dns.com/dns-query';
const DNS_TYPE = { SRV: 33, TXT: 16 };
const SRV_CACHE_MIN_MS = 60_000;
const SRV_CACHE_MAX_MS = 3_600_000;
const srvCache = new Map(); // hostname -> { hosts, txtOptions, expires }

export class SrvResolutionError extends Error {
    constructor(message) {
        super(message);
        this.name = 'MongoSrvResolutionError';
    }
}

async function dohQuery(name, type, fetchImpl) {
    const url = `${DOH_URL}?name=${encodeURIComponent(name)}&type=${type}`;
    let response;
    try {
        response = await fetchImpl(url, { headers: { accept: 'application/dns-json' } });
    } catch (error) {
        throw new SrvResolutionError(`DNS lookup for ${name} failed: ${error.message}`);
    }
    if (!response.ok) throw new SrvResolutionError(`DNS lookup for ${name} failed with HTTP ${response.status}`);
    const result = await response.json();
    // Status 0 = NOERROR, 3 = NXDOMAIN (fine for an optional TXT record)
    if (result.Status !== 0 && result.Status !== 3) {
        throw new SrvResolutionError(`DNS lookup for ${name} returned status ${result.Status}`);
    }
    const answers = (result.Answer || []).filter(answer => answer.type === DNS_TYPE[type]);
    return {
        data: answers.map(answer => String(answer.data)),
        ttl: answers.reduce((min, answer) => Math.min(min, Number(answer.TTL) || SRV_CACHE_MAX_MS / 1000), SRV_CACHE_MAX_MS / 1000)
    };
}

function parseTxtOptions(records) {
    if (records.length === 0) return {};
    if (records.length > 1) throw new SrvResolutionError('More than one TXT record found for the SRV host');
    // DoH returns TXT data quoted, possibly split into several quoted strings
    const text = records[0].replace(/"\s*"/g, '').replace(/^"|"$/g, '');
    const options = {};
    for (const [key, value] of new URLSearchParams(text)) {
        // Per the connection-string spec only these two may come from DNS
        if (key === 'authSource' || key === 'replicaSet') options[key] = value;
        else throw new SrvResolutionError(`TXT record sets a disallowed option: ${key}`);
    }
    return options;
}

async function lookupSrv(hostname, fetchImpl, now) {
    const cached = srvCache.get(hostname);
    if (cached && cached.expires > now()) return cached;

    const [srv, txt] = await Promise.all([
        dohQuery(`_mongodb._tcp.${hostname}`, 'SRV', fetchImpl),
        dohQuery(hostname, 'TXT', fetchImpl)
    ]);

    const labels = hostname.split('.');
    if (labels.length < 3) throw new SrvResolutionError(`SRV host ${hostname} must have at least three labels`);
    const parentDomain = labels.slice(1).join('.');

    const hosts = srv.data.map(record => {
        // "priority weight port target."
        const parts = record.trim().split(/\s+/);
        if (parts.length !== 4) throw new SrvResolutionError(`Unexpected SRV record: ${record}`);
        const port = Number(parts[2]);
        const target = parts[3].replace(/\.$/, '');
        if (!Number.isInteger(port) || port <= 0) throw new SrvResolutionError(`Unexpected SRV port in: ${record}`);
        if (!target.endsWith(`.${parentDomain}`)) {
            throw new SrvResolutionError(`SRV target ${target} is outside ${parentDomain}`);
        }
        return `${target}:${port}`;
    });
    if (hosts.length === 0) throw new SrvResolutionError(`No SRV records found for _mongodb._tcp.${hostname}`);

    const ttlMs = Math.min(Math.max(Math.min(srv.ttl, txt.ttl) * 1000, SRV_CACHE_MIN_MS), SRV_CACHE_MAX_MS);
    const entry = { hosts, txtOptions: parseTxtOptions(txt.data), expires: now() + ttlMs };
    srvCache.set(hostname, entry);
    return entry;
}

// mongodb+srv://user:pass@cluster0.abc.mongodb.net/db?opts  ->  mongodb://user:pass@h1:p,h2:p/db?tls=true&...
export async function resolveSrvUri(uri, { fetchImpl = globalThis.fetch, now = Date.now } = {}) {
    if (!/^mongodb\+srv:\/\//i.test(uri)) return uri;
    let parsed;
    try {
        parsed = new URL(uri.replace(/^mongodb\+srv:/i, 'https:'));
    } catch (error) {
        throw new SrvResolutionError('MONGODB_URI is not a valid mongodb+srv:// connection string');
    }
    if (parsed.port) throw new SrvResolutionError('A mongodb+srv:// connection string must not include a port');

    const { hosts, txtOptions } = await lookupSrv(parsed.hostname, fetchImpl, now);

    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(txtOptions)) params.set(key, value);
    for (const [key, value] of parsed.searchParams) params.set(key, value); // the URI wins over TXT
    if (!params.has('tls') && !params.has('ssl')) params.set('tls', 'true');

    const auth = parsed.username ? `${parsed.username}${parsed.password ? `:${parsed.password}` : ''}@` : '';
    const path = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '/';
    return `mongodb://${auth}${hosts.join(',')}${path}?${params.toString()}`;
}

export function clearSrvCache() {
    srvCache.clear();
}

export async function openRepo(uri, dbName = 'flashcards', { ensureIndexes = true } = {}) {
    if (!uri) throw new Error('MONGODB_URI is not configured');
    const connectUri = await resolveSrvUri(uri);
    const client = new MongoClient(connectUri, {
        maxPoolSize: 3,
        serverSelectionTimeoutMS: 8000,
        connectTimeoutMS: 8000,
        socketTimeoutMS: 20000
    });
    await client.connect();
    const repo = new MongoRepo(client, client.db(dbName));
    if (ensureIndexes && !indexesEnsured) {
        indexesEnsured = true;
        repo.ensureIndexes().catch(error => {
            indexesEnsured = false;
            console.error('ensureIndexes failed', error);
        });
    }
    return repo;
}

function toCard(doc) {
    return {
        clientId: doc.clientId,
        front: doc.front ?? doc.bulgarian,
        back: doc.back ?? doc.english,
        deckId: doc.deckId || DEFAULT_DECK_ID,
        category: doc.category || '',
        createdAt: doc.createdAt,
        buried: doc.buried === true
    };
}

function toDeck({ id, name, type, front, back, createdAt }) {
    return { id, name, type, front, back, createdAt };
}

function toSession(doc) {
    return {
        clientId: doc.clientId,
        user: doc.user || 'Guest', // sessions saved before people existed count as Guest
        date: doc.date,
        startedAt: doc.startedAt ?? null,
        seconds: doc.seconds,
        cards: doc.cards
    };
}

function toPreferences(doc) {
    if (!doc) return null;
    const { _id, ...prefs } = doc;
    return prefs;
}

function toUser(doc) {
    if (!doc) return null;
    return {
        sub: doc._id,
        email: doc.email ?? null,
        name: doc.name ?? null,
        createdAt: doc.createdAt,
        migratedFromLocalAt: doc.migratedFromLocalAt ?? null
    };
}

function isDuplicateKey(error) {
    return error && (error.code === 11000 || (error.writeErrors || []).some(e => e.code === 11000));
}

// Cards not yet migrated have no deckId and count as the default deck's
function deckFilter(userId, deckId) {
    if (deckId === null) return { userId };
    return { userId, deckId: deckId === DEFAULT_DECK_ID ? { $in: [deckId, null] } : deckId };
}

export class MongoRepo {
    constructor(client, db) {
        this.client = client;
        this.db = db;
        this.cards = db.collection(COLLECTIONS.cards);
        this.decks = db.collection(COLLECTIONS.decks);
        this.sessions = db.collection(COLLECTIONS.sessions);
        this.preferences = db.collection(COLLECTIONS.preferences);
        this.people = db.collection(COLLECTIONS.people);
        this.users = db.collection(COLLECTIONS.users);
        this.deletedAccounts = db.collection(COLLECTIONS.deletedAccounts); // { _id: userId, deletedAt }
    }

    async close() {
        await this.client.close();
    }

    async ensureIndexes() {
        await Promise.all([
            this.cards.createIndex({ userId: 1, clientId: 1 }, { unique: true }),
            this.cards.createIndex({ userId: 1, createdAt: 1 }),
            this.decks.createIndex({ userId: 1, id: 1 }, { unique: true }),
            this.sessions.createIndex({ userId: 1, clientId: 1 }, { unique: true }),
            this.sessions.createIndex({ userId: 1, date: 1 }),
            this.deletedAccounts.createIndex({ deletedAt: 1 }, { expireAfterSeconds: DELETED_ACCOUNT_SECONDS })
        ]);
    }

    // Users
    async getUser(sub) {
        return toUser(await this.users.findOne({ _id: sub }));
    }

    async upsertUser(sub, { email = null, name = null } = {}, now = new Date()) {
        const set = { lastSeenAt: now.toISOString() };
        if (email) set.email = email;
        if (name) set.name = name;
        const doc = await this.users.findOneAndUpdate(
            { _id: sub },
            { $set: set, $setOnInsert: { createdAt: now.toISOString(), migratedFromLocalAt: null } },
            { upsert: true, returnDocument: 'after' }
        );
        return toUser(doc);
    }

    async markMigrated(sub, now = new Date()) {
        await this.users.updateOne(
            { _id: sub, migratedFromLocalAt: null },
            { $set: { migratedFromLocalAt: now.toISOString() } }
        );
    }

    // Everything stored for the account goes at once, or nothing does
    async deleteAccount(sub, now = new Date()) {
        const session = this.client.startSession();
        try {
            await session.withTransaction(async () => {
                for (const collection of [this.cards, this.decks, this.sessions]) {
                    await collection.deleteMany({ userId: sub }, { session });
                }
                for (const collection of [this.preferences, this.people, this.users]) {
                    await collection.deleteOne({ _id: sub }, { session });
                }
                await this.deletedAccounts.replaceOne({ _id: sub }, { _id: sub, deletedAt: now }, { upsert: true, session });
            });
        } finally {
            await session.endSession();
        }
    }

    // True for a token issued (`iat`, in seconds) before its account was deleted. Signing up again
    // later gives a newer token, which is fine.
    async wasDeletedSince(sub, iat = 0) {
        const doc = await this.deletedAccounts.findOne({ _id: sub });
        return Boolean(doc) && iat <= Math.floor(doc.deletedAt.getTime() / 1000);
    }

    // Cards
    async listCards(userId) {
        const docs = await this.cards.find({ userId }).sort({ createdAt: 1, clientId: 1 }).toArray();
        return docs.map(toCard);
    }

    async createCard(userId, card) {
        try {
            await this.cards.insertOne({ userId, ...card });
        } catch (error) {
            if (isDuplicateKey(error)) throw new DuplicateError(`card ${card.clientId} already exists`);
            throw error;
        }
        return card;
    }

    async updateCard(userId, clientId, fields) {
        await this.migrateCards(userId); // so an old card never ends up with both sets of names
        const doc = await this.cards.findOneAndUpdate(
            { userId, clientId },
            { $set: fields },
            { returnDocument: 'after' }
        );
        return doc ? toCard(doc) : null;
    }

    async deleteCard(userId, clientId) {
        const result = await this.cards.deleteOne({ userId, clientId });
        return result.deletedCount === 1;
    }

    // Replace the cards of one deck, or of every deck when deckId is null, atomically (Atlas M0
    // is a replica set, so transactions work)
    async replaceCards(userId, cards, deckId = null) {
        const session = this.client.startSession();
        try {
            await session.withTransaction(async () => {
                await this.cards.deleteMany(deckFilter(userId, deckId), { session });
                if (cards.length > 0) {
                    await this.cards.insertMany(cards.map(card => ({ userId, ...card })), { session, ordered: false });
                }
            });
        } finally {
            await session.endSession();
        }
        return cards.length;
    }

    // Renames bulgarian/english to front/back and puts deckless cards in the default deck
    async migrateCards(userId) {
        const result = await this.cards.updateMany(
            { userId, $or: [{ front: { $exists: false } }, { deckId: { $exists: false } }] },
            [
                { $set: {
                    front: { $ifNull: ['$front', '$bulgarian'] },
                    back: { $ifNull: ['$back', '$english'] },
                    deckId: { $ifNull: ['$deckId', DEFAULT_DECK_ID] }
                } },
                { $unset: ['bulgarian', 'english'] }
            ]
        );
        return result.modifiedCount;
    }

    // Decks
    async listDecks(userId) {
        const docs = await this.decks.find({ userId }).sort({ createdAt: 1, id: 1 }).toArray();
        return docs.map(toDeck);
    }

    async saveDeck(userId, deck) {
        await this.decks.replaceOne({ userId, id: deck.id }, { userId, ...deck }, { upsert: true });
        return deck;
    }

    // The deck and its cards go together
    async deleteDeck(userId, deckId) {
        const session = this.client.startSession();
        let deleted = 0;
        try {
            await session.withTransaction(async () => {
                const decks = await this.decks.deleteOne({ userId, id: deckId }, { session });
                const cards = await this.cards.deleteMany(deckFilter(userId, deckId), { session });
                deleted = decks.deletedCount + cards.deletedCount;
            });
        } finally {
            await session.endSession();
        }
        return deleted > 0;
    }

    // Insert cards whose clientId the user does not already have; returns how many were added
    async addCards(userId, cards) {
        if (cards.length === 0) return 0;
        const existing = new Set(
            (await this.cards.find({ userId }, { projection: { clientId: 1 } }).toArray()).map(d => d.clientId)
        );
        const fresh = cards.filter(card => !existing.has(card.clientId));
        if (fresh.length === 0) return 0;
        try {
            const result = await this.cards.insertMany(fresh.map(card => ({ userId, ...card })), { ordered: false });
            return result.insertedCount;
        } catch (error) {
            // A concurrent insert of the same clientId is fine: the other write already landed
            if (isDuplicateKey(error)) return error.result?.insertedCount ?? 0;
            throw error;
        }
    }

    // Study sessions
    async listSessions(userId, sinceDateKey) {
        const filter = { userId };
        if (sinceDateKey) filter.date = { $gte: sinceDateKey };
        const docs = await this.sessions.find(filter).sort({ date: 1, startedAt: 1 }).toArray();
        return docs.map(toSession);
    }

    // Idempotent: a session with the same clientId is stored once
    async appendSession(userId, session) {
        const result = await this.sessions.updateOne(
            { userId, clientId: session.clientId },
            { $setOnInsert: { userId, ...session } },
            { upsert: true }
        );
        return result.upsertedCount === 1;
    }

    async addSessions(userId, sessions) {
        if (sessions.length === 0) return 0;
        const result = await this.sessions.bulkWrite(
            sessions.map(session => ({
                updateOne: {
                    filter: { userId, clientId: session.clientId },
                    update: { $setOnInsert: { userId, ...session } },
                    upsert: true
                }
            })),
            { ordered: false }
        );
        return result.upsertedCount;
    }

    async pruneSessions(userId, cutoffDateKey) {
        const result = await this.sessions.deleteMany({ userId, date: { $lt: cutoffDateKey } });
        return result.deletedCount;
    }

    // Preferences: one document per user
    async getPreferences(userId) {
        return toPreferences(await this.preferences.findOne({ _id: userId }));
    }

    async setPreferences(userId, prefs) {
        await this.preferences.replaceOne({ _id: userId }, { _id: userId, ...prefs }, { upsert: true });
        return prefs;
    }

    // People: one document per account holding the names of everyone studying, besides Guest
    async getPeople(userId) {
        const doc = await this.people.findOne({ _id: userId });
        return doc ? doc.names : null;
    }

    async setPeople(userId, names) {
        await this.people.replaceOne({ _id: userId }, { _id: userId, names }, { upsert: true });
        return names;
    }

    // Changes the name in the list and on every session of that person in one transaction, so
    // their history never ends up under a name that is no longer in the list
    async renamePerson(userId, from, to, names) {
        const session = this.client.startSession();
        try {
            await session.withTransaction(async () => {
                await this.people.replaceOne({ _id: userId }, { _id: userId, names }, { upsert: true, session });
                await this.sessions.updateMany({ userId, user: from }, { $set: { user: to } }, { session });
            });
        } finally {
            await session.endSession();
        }
        return names;
    }
}
