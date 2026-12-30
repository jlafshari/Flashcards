// Bearer-token authentication against Auth0. Access tokens are RS256 JWTs signed by the
// tenant; we verify them with the tenant's public JWKS and accept only tokens issued for
// this API's audience. The caller's identity everywhere in the API is the token's `sub`.
import { createRemoteJWKSet, errors, jwtVerify } from 'jose';

// The signing keys could not be loaded, so the token was never checked: our trouble, not the caller's
export class VerifierUnavailableError extends Error {
    constructor(cause) {
        super('Sign-in could not be checked', { cause });
        this.name = 'VerifierUnavailableError';
    }
}

// jose uses these codes when fetching the keys fails, and a plain error when the network does
const KEY_FETCH_ERRORS = ['ERR_JOSE_GENERIC', 'ERR_JWKS_TIMEOUT', 'ERR_JWKS_INVALID'];

function isKeyFetchError(error) {
    return !(error instanceof errors.JOSEError) || KEY_FETCH_ERRORS.includes(error.code);
}

// Returns verifyToken(token) -> claims. The JWKS is cached by jose between calls.
export function createTokenVerifier({ domain, audience }) {
    if (!domain || !audience) {
        throw new Error('AUTH0_DOMAIN and AUTH0_AUDIENCE must both be configured');
    }
    const issuer = `https://${domain}/`;
    const jwks = createRemoteJWKSet(new URL(`${issuer}.well-known/jwks.json`));
    return async function verifyToken(token) {
        try {
            const { payload } = await jwtVerify(token, jwks, { issuer, audience, algorithms: ['RS256'] });
            return payload;
        } catch (error) {
            throw isKeyFetchError(error) ? new VerifierUnavailableError(error) : error;
        }
    };
}

// Access tokens carry no email or name, so GET /me asks Auth0's userinfo endpoint once per
// new account. Returns {} on any failure; the profile is cosmetic and must never block login.
export function createUserInfoFetcher(domain, fetchImpl = globalThis.fetch) {
    return async function fetchUserInfo(accessToken) {
        try {
            const response = await fetchImpl(`https://${domain}/userinfo`, {
                headers: { Authorization: `Bearer ${accessToken}` }
            });
            if (!response.ok) return {};
            const info = await response.json();
            return {
                email: typeof info.email === 'string' ? info.email : null,
                name: typeof info.name === 'string' ? info.name : null
            };
        } catch (error) {
            console.error('userinfo lookup failed', error);
            return {};
        }
    };
}

// Deletes a person's login from Auth0, which needs a machine-to-machine application allowed to use
// `delete:users` on the Auth0 Management API. Returns null when that is not configured. The function
// it returns answers false, never throws, when the login could not be deleted.
export function createLoginDeleter({ domain, clientId, clientSecret }, fetchImpl = (...args) => globalThis.fetch(...args)) {
    if (!domain || !clientId || !clientSecret) return null;
    const api = `https://${domain}/api/v2/`;
    return async function deleteLogin(userId) {
        try {
            const response = await fetchImpl(`https://${domain}/oauth/token`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret, audience: api })
            });
            if (!response.ok) throw new Error(`token request answered ${response.status}`);
            const { access_token: token } = await response.json();
            const deleted = await fetchImpl(`${api}users/${encodeURIComponent(userId)}`, {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${token}` }
            });
            if (!deleted.ok && deleted.status !== 404) throw new Error(`delete answered ${deleted.status}`);
            return true;
        } catch (error) {
            console.error('Auth0 login could not be deleted', error);
            return false;
        }
    };
}

// Hono middleware: 401 unless a valid bearer token is present. Sets `userId` and `token`.
export function bearerAuth(verifyToken) {
    return async function auth(c, next) {
        const header = c.req.header('Authorization') || '';
        const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
        if (!match) {
            return c.json({ error: 'Missing bearer token' }, 401);
        }
        let claims;
        try {
            claims = await verifyToken(match[1]);
        } catch (error) {
            // 503 makes the browser keep its changes and try again; 401 asks the person to sign in
            if (error instanceof VerifierUnavailableError) {
                console.error('signing keys unavailable', error.cause);
                return c.json({ error: error.message }, 503);
            }
            return c.json({ error: 'Invalid token' }, 401);
        }
        if (!claims || typeof claims.sub !== 'string' || claims.sub === '') {
            return c.json({ error: 'Invalid token' }, 401);
        }
        c.set('userId', claims.sub);
        c.set('token', match[1]);
        c.set('claims', claims);
        await next();
    };
}
