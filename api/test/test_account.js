// Deleting an account, and recording when an account was last used
import { test, assert, assertEquals, finish, makeApp, sampleCard, sampleSession } from './helpers.js';
import { createLoginDeleter } from '../src/auth.js';

let clock = new Date('2026-11-03T12:00:00Z');
let loginResult = true;
const loginsDeleted = [];
const { request, raw } = await makeApp({
    now: () => clock,
    deleteLogin: async userId => { loginsDeleted.push(userId); return loginResult; }
});

async function fill(token) {
    await request('GET', '/me', { token });
    await request('POST', '/cards', { token, body: sampleCard() });
    await request('PUT', '/decks/bulgarian', { token, body: { name: 'B', type: 'language', front: { name: 'Bulgarian' }, back: { name: 'English' } } });
    await request('POST', '/sessions', { token, body: sampleSession() });
    await request('PUT', '/people', { token, body: { people: ['Maria'] } });
    await request('PUT', '/preferences', { token, body: {} });
}

await test('GET /me records every visit and keeps createdAt', async () => {
    const first = await request('GET', '/me', { token: 'bob' });
    assertEquals(await raw.lastSeenAt('google-oauth2|bob'), '2026-11-03T12:00:00.000Z');
    clock = new Date('2026-11-09T08:00:00Z');
    const later = await request('GET', '/me', { token: 'bob' });
    assertEquals(await raw.lastSeenAt('google-oauth2|bob'), '2026-11-09T08:00:00.000Z');
    assertEquals(later.json.createdAt, first.json.createdAt);
    clock = new Date('2026-11-03T12:00:00Z');
});

await test('DELETE /me needs a token', async () => {
    assertEquals((await request('DELETE', '/me')).status, 401);
});

await test('DELETE /me removes everything the account holds and its login, and nobody else\'s', async () => {
    await fill('carol');
    await fill('bob');
    assertEquals(await raw.countFor('auth0|carol'), 6);
    const res = await request('DELETE', '/me', { token: 'carol' });
    assertEquals(res.status, 200);
    assertEquals(res.json, { deleted: true, loginDeleted: true });
    assertEquals(loginsDeleted, ['auth0|carol']);
    assertEquals(await raw.countFor('auth0|carol'), 0);
    assertEquals(await raw.countFor('google-oauth2|bob'), 6);
});

await test('a sign-in from before the deletion cannot bring the account back', async () => {
    assertEquals((await request('GET', '/me', { token: 'carol' })).status, 401);
    assertEquals((await request('POST', '/cards', { token: 'carol', body: sampleCard() })).status, 401);
    assertEquals(await raw.countFor('auth0|carol'), 0);
});

await test('signing in again afterwards starts an empty account', async () => {
    assertEquals((await request('GET', '/me', { token: 'carolAgain' })).json.migratedFromLocalAt, null);
    assertEquals((await request('GET', '/bootstrap', { token: 'carolAgain' })).json.cards, []);
});

await test('a login Auth0 would not delete is reported, and the data is still gone', async () => {
    loginResult = false;
    clock = new Date('2026-11-03T14:00:00Z');
    const res = await request('DELETE', '/me', { token: 'carolAgain' });
    assertEquals(res.json, { deleted: true, loginDeleted: false });
    assertEquals(await raw.countFor('auth0|carol'), 0);
});

await test('the login deleter asks the Management API, and never throws', async () => {
    assertEquals(createLoginDeleter({ domain: 't.test' }), null, 'off until configured');
    const calls = [];
    let deleteStatus = 204;
    const deleter = createLoginDeleter({ domain: 't.test', clientId: 'id', clientSecret: 'secret' }, async (url, init) => {
        calls.push(`${init.method} ${url}`);
        return url.endsWith('/oauth/token') ? Response.json({ access_token: 'm2m' }) : new Response(null, { status: deleteStatus });
    });
    assertEquals(await deleter('auth0|a/b'), true);
    assertEquals(calls, ['POST https://t.test/oauth/token', 'DELETE https://t.test/api/v2/users/auth0%7Ca%2Fb']);
    deleteStatus = 404;
    assertEquals(await deleter('auth0|a'), true, 'already gone');
    const originalError = console.error;
    console.error = () => {};
    deleteStatus = 403;
    assertEquals(await deleter('auth0|a'), false);
    const offline = createLoginDeleter({ domain: 't.test', clientId: 'id', clientSecret: 's' }, async () => { throw new TypeError('offline'); });
    assertEquals(await offline('auth0|a'), false);
    console.error = originalError;
});

await finish();
