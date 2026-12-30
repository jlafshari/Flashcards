// The HTTP API. createApp() takes its collaborators as arguments so tests can run the whole
// router in-process with a fake repository and a fake token verifier.
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { bearerAuth } from './auth.js';
import { DuplicateError } from './db.js';
import {
    ValidationError, MAX_BODY_BYTES, cardClientId, validateCard, validateCardPatch, validateCards,
    validateSession, validateSessions, validatePreferences,
    deckId, validateDeck, validateDecks, DEFAULT_DECK_ID, MAX_DECKS, validatePeople, validateRename, MAX_PEOPLE, defaultPreferences, shiftDateKey
} from './validate.js';

export const STUDY_HISTORY_DAYS = 365;

async function readJson(c) {
    try {
        return await c.req.json();
    } catch (error) {
        throw new ValidationError('Body must be valid JSON');
    }
}

function executionContext(c) {
    try {
        return c.executionCtx;
    } catch (error) {
        return null; // not running inside a Worker (tests)
    }
}

// The deck that cards saved before decks existed belong to
function defaultDeck() {
    return {
        id: DEFAULT_DECK_ID, name: 'Bulgarian', type: 'language',
        front: { name: 'Bulgarian', code: 'bg-BG' }, back: { name: 'English', code: 'en-US' },
        createdAt: '2026-01-01T00:00:00.000Z'
    };
}

// Cards go out under both the new and the old side names, so older copies of the site keep working
function toWire(card) {
    return { ...card, bulgarian: card.front, english: card.back };
}

// The account's decks, with the default one for as long as it has cards but was never saved
async function listDecks(repo, userId, cards) {
    const decks = await repo.listDecks(userId);
    if (!decks.some(deck => deck.id === DEFAULT_DECK_ID) && cards.some(card => card.deckId === DEFAULT_DECK_ID)) {
        decks.unshift(defaultDeck());
    }
    return decks;
}

async function loadState(repo, userId, now) {
    await repo.migrateCards(userId);
    const [cards, studySessions, preferences, people] = await Promise.all([
        repo.listCards(userId),
        repo.listSessions(userId, shiftDateKey(now, -STUDY_HISTORY_DAYS)),
        repo.getPreferences(userId),
        repo.getPeople(userId)
    ]);
    const decks = await listDecks(repo, userId, cards);
    return { cards: cards.map(toWire), decks, studySessions, preferences: preferences ?? defaultPreferences(), people: people ?? [] };
}

/**
 * @param {object} deps
 * @param {(token: string) => Promise<object>} deps.verifyToken  returns the JWT claims or throws
 * @param {() => Promise<object>} deps.openRepo  returns a repository with the MongoRepo interface
 * @param {string[]} deps.allowedOrigins  browser origins allowed by CORS
 * @param {(token: string) => Promise<{email?, name?}>} [deps.fetchUserInfo]
 * @param {(userId: string) => Promise<boolean>} [deps.deleteLogin]  removes the login from Auth0
 * @param {() => Date} [deps.now]
 */
export function createApp({ verifyToken, openRepo, allowedOrigins = [], fetchUserInfo = null, deleteLogin = null, now = () => new Date() }) {
    const app = new Hono();

    app.onError((error, c) => {
        if (error instanceof ValidationError) return c.json({ error: error.message }, 400);
        if (error instanceof DuplicateError) return c.json({ error: error.message }, 409);
        if (typeof error.name === 'string' && error.name.startsWith('Mongo')) {
            console.error('database unavailable', error);
            return c.json({ error: `Database unavailable: ${error.message}` }, 503);
        }
        console.error('unhandled error', error);
        return c.json({ error: 'Internal error' }, 500);
    });

    app.use('*', cors({
        origin: origin => (allowedOrigins.includes(origin) ? origin : null),
        allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowHeaders: ['Authorization', 'Content-Type'],
        maxAge: 86400
    }));

    app.get('/health', c => c.json({ ok: true }));

    app.use('*', bodyLimit({
        maxSize: MAX_BODY_BYTES,
        onError: c => c.json({ error: `Body larger than ${MAX_BODY_BYTES} bytes` }, 413)
    }));

    app.use('*', bearerAuth(verifyToken));

    // One repository per request, closed after the response is sent
    app.use('*', async (c, next) => {
        const repo = await openRepo();
        c.set('repo', repo);
        try {
            // Another device's sign-in from before the account was deleted must not bring it back
            if (await repo.wasDeletedSince(c.get('userId'), c.get('claims').iat)) {
                return c.json({ error: 'This account was deleted' }, 401);
            }
            await next();
        } finally {
            const closing = Promise.resolve(repo.close()).catch(error => console.error('repo.close failed', error));
            const ctx = executionContext(c);
            if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(closing);
            else await closing;
        }
    });

    // The app asks for this each time it opens, so it is also what keeps lastSeenAt current
    app.get('/me', async c => {
        const repo = c.get('repo');
        const userId = c.get('userId');
        let user = await repo.upsertUser(userId, {}, now());
        if (!user.email && fetchUserInfo) {
            const profile = await fetchUserInfo(c.get('token'));
            if (profile.email || profile.name) user = await repo.upsertUser(userId, profile, now());
        }
        return c.json(user);
    });

    // Deletes everything the account holds, then its Auth0 login. `loginDeleted: false` means the
    // data is gone but the login is still there.
    app.delete('/me', async c => {
        const userId = c.get('userId');
        await c.get('repo').deleteAccount(userId, now());
        return c.json({ deleted: true, loginDeleted: deleteLogin ? await deleteLogin(userId) : false });
    });

    app.get('/bootstrap', async c => {
        const repo = c.get('repo');
        const userId = c.get('userId');
        await repo.pruneSessions(userId, shiftDateKey(now(), -STUDY_HISTORY_DAYS));
        return c.json(await loadState(repo, userId, now()));
    });

    app.post('/cards', async c => {
        const card = validateCard(await readJson(c));
        const stored = await c.get('repo').createCard(c.get('userId'), card);
        return c.json(toWire(stored), 201);
    });

    app.post('/cards/bulk', async c => {
        const body = await readJson(c);
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ValidationError('Body must be an object');
        const { cards } = validateCards(body.cards);
        const repo = c.get('repo');
        const userId = c.get('userId');
        let added;
        if (body.replace === true) {
            // One deck, or every deck with allDecks. A request naming neither comes from an older
            // copy of the site, which only knows the default deck.
            const only = body.allDecks === true ? null : deckId(body.deckId ?? DEFAULT_DECK_ID);
            added = await repo.replaceCards(userId, cards, only);
        } else {
            added = await repo.addCards(userId, cards);
        }
        return c.json({ added, cards: (await repo.listCards(userId)).map(toWire) });
    });

    app.patch('/cards/:clientId', async c => {
        const clientId = cardClientId(c.req.param('clientId'));
        const fields = validateCardPatch(await readJson(c));
        const card = await c.get('repo').updateCard(c.get('userId'), clientId, fields);
        if (!card) return c.json({ error: 'Card not found' }, 404);
        return c.json(toWire(card));
    });

    app.delete('/cards/:clientId', async c => {
        const clientId = cardClientId(c.req.param('clientId'));
        const deleted = await c.get('repo').deleteCard(c.get('userId'), clientId);
        if (!deleted) return c.json({ error: 'Card not found' }, 404);
        return c.body(null, 204);
    });

    // Creates or renames one deck
    app.put('/decks/:id', async c => {
        const body = await readJson(c);
        const deck = validateDeck({ ...body, id: c.req.param('id') });
        const repo = c.get('repo');
        const userId = c.get('userId');
        const decks = await repo.listDecks(userId);
        if (decks.length >= MAX_DECKS && !decks.some(existing => existing.id === deck.id)) {
            throw new ValidationError(`An account can have at most ${MAX_DECKS} decks`);
        }
        await repo.saveDeck(userId, deck);
        return c.json(deck);
    });

    // Deletes a deck and every card in it
    app.delete('/decks/:id', async c => {
        const id = deckId(c.req.param('id'), 'id');
        const deleted = await c.get('repo').deleteDeck(c.get('userId'), id);
        if (!deleted) return c.json({ error: 'Deck not found' }, 404);
        return c.body(null, 204);
    });

    app.post('/sessions', async c => {
        const session = validateSession(await readJson(c));
        await c.get('repo').appendSession(c.get('userId'), session);
        return c.json(session, 201);
    });

    // The people who study in this account, besides Guest (who is built in). Replaces the list;
    // anyone left out keeps their past sessions, which still count towards Everyone.
    app.put('/people', async c => {
        const body = await readJson(c);
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ValidationError('Body must be an object');
        const people = validatePeople(body.people);
        await c.get('repo').setPeople(c.get('userId'), people);
        return c.json({ people });
    });

    // Renames one person and the `user` on all their sessions together
    app.post('/people/rename', async c => {
        const { from, to } = validateRename(await readJson(c));
        const repo = c.get('repo');
        const userId = c.get('userId');
        const people = (await repo.getPeople(userId)) ?? [];
        const index = people.findIndex(name => name === from);
        if (index === -1) return c.json({ error: `${from} is not in the people list` }, 404);
        if (people.some((name, i) => i !== index && name.toLowerCase() === to.toLowerCase())) {
            throw new DuplicateError(`${to} is already in the people list`);
        }
        const renamed = people.map((name, i) => (i === index ? to : name));
        await repo.renamePerson(userId, from, to, renamed);
        return c.json({ people: renamed });
    });

    app.put('/preferences', async c => {
        const prefs = validatePreferences(await readJson(c));
        await c.get('repo').setPreferences(c.get('userId'), prefs);
        return c.json(prefs);
    });

    // One-time upload of the browser's localStorage. Safe to repeat: cards and sessions merge
    // by clientId and preferences are only taken when the account has none yet.
    app.post('/migrate', async c => {
        const body = await readJson(c);
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ValidationError('Body must be an object');
        const repo = c.get('repo');
        const userId = c.get('userId');

        const { cards, skipped: skippedCards } = validateCards(body.cards ?? [], { strict: false });
        const { sessions, skipped: skippedSessions } = validateSessions(body.studySessions ?? [], { strict: false });

        await repo.migrateCards(userId);
        const existingDecks = new Set((await repo.listDecks(userId)).map(deck => deck.id));
        const newDecks = validateDecks(body.decks ?? [])
            .filter(deck => !existingDecks.has(deck.id))
            .slice(0, Math.max(0, MAX_DECKS - existingDecks.size));
        for (const deck of newDecks) await repo.saveDeck(userId, deck);

        const addedCards = await repo.addCards(userId, cards);
        const addedSessions = await repo.addSessions(userId, sessions);

        // Merge the browser's people into the account's list (case-insensitive, capped)
        const existingPeople = (await repo.getPeople(userId)) ?? [];
        const known = new Set(existingPeople.map(name => name.toLowerCase()));
        const mergedPeople = [...existingPeople];
        for (const name of validatePeople(body.people ?? [], { strict: false })) {
            if (mergedPeople.length >= MAX_PEOPLE) break;
            if (known.has(name.toLowerCase())) continue;
            known.add(name.toLowerCase());
            mergedPeople.push(name);
        }
        const addedPeople = mergedPeople.length - existingPeople.length;
        if (addedPeople > 0) await repo.setPeople(userId, mergedPeople);

        let preferencesApplied = false;
        if (body.preferences && typeof body.preferences === 'object' && !(await repo.getPreferences(userId))) {
            try {
                await repo.setPreferences(userId, validatePreferences(body.preferences));
                preferencesApplied = true;
            } catch (error) {
                if (!(error instanceof ValidationError)) throw error;
            }
        }

        await repo.upsertUser(userId, {}, now());
        await repo.markMigrated(userId, now());

        const state = await loadState(repo, userId, now());
        return c.json({
            ...state,
            imported: {
                cards: addedCards,
                decks: newDecks.length,
                studySessions: addedSessions,
                people: addedPeople,
                preferencesApplied,
                skipped: { cards: skippedCards, studySessions: skippedSessions }
            }
        });
    });

    app.notFound(c => c.json({ error: 'Not found' }, 404));

    return app;
}
