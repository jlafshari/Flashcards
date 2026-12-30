# Flashcards API

A Cloudflare Worker that stores each signed-in user's decks, cards, study sessions and preferences
in MongoDB Atlas. Identity comes from Auth0; the Worker only verifies Auth0's access tokens.
Everything runs on free tiers: Atlas M0 (512 MB), Workers Free (100k requests/day), Auth0 Free
(25k monthly active users). The frontend stays on GitHub Pages.

```
Browser (GitHub Pages)  --Auth0 login-->  Auth0 tenant
        |                                   | RS256 access token (aud = this API)
        v                                   v
  fetch(API_BASE/..., Authorization: Bearer <token>)  -->  Worker (Hono)  -->  Atlas
```

## Layout

| Path | Purpose |
|---|---|
| `src/index.js` | Worker entry: builds the app from env vars once per isolate |
| `src/app.js` | Hono router, CORS, body limit, error mapping, all routes |
| `src/auth.js` | Bearer-token middleware (jose + Auth0 JWKS), userinfo lookup |
| `src/db.js` | `MongoRepo`: all MongoDB queries, one connection per request |
| `src/validate.js` | Request validation; mirrors the browser app's rules |
| `test/` | Plain Node tests run by `npm test`; `helpers.js` has an in-memory repo |
| `test/smoke/` | Local-only Worker that exercises `MongoRepo` inside workerd |
| `wrangler.toml` | Worker name, `nodejs_compat`, public vars |

## Endpoints

All routes except `/health` require `Authorization: Bearer <Auth0 access token>` and return
JSON. The caller is identified by the token's `sub`; every query is scoped to it.

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/health` | | `{ok: true}` (no auth) |
| GET | `/me` | | `{sub, email, name, createdAt, migratedFromLocalAt}`; creates the user on first call and records the visit in `lastSeenAt` |
| DELETE | `/me` | | `{deleted: true, loginDeleted}`; deletes everything the account holds, then its Auth0 login |
| GET | `/bootstrap` | | `{cards, decks, studySessions, preferences, people}` for app start-up |
| POST | `/cards` | `{clientId, front, back, deckId?, category?, createdAt?, buried?}` | 201 card; 409 if `clientId` exists |
| PATCH | `/cards/:clientId` | any of `front, back, category, buried, deckId` | card; 404 if not the caller's |
| DELETE | `/cards/:clientId` | | 204; 404 if not the caller's |
| POST | `/cards/bulk` | `{cards: [...], replace?: boolean, deckId?, allDecks?}` | `{added, cards}`; merge skips existing ids; replace swaps one deck's cards (`bulgarian` if not named), or every deck's with `allDecks` |
| PUT | `/decks/:id` | `{name, type: "language"\|"math", front: {name, code?}, back: {name, code?}, createdAt?}` | the deck; creates or renames it |
| DELETE | `/decks/:id` | | 204; deletes the deck and its cards; 404 if there is nothing to delete |
| POST | `/sessions` | `{clientId, user?, date: "YYYY-MM-DD", startedAt?, seconds, cards?}` | 201 session; same `clientId` is stored once; no `user` means Guest |
| PUT | `/people` | `{people: ["Maria", ...]}` | `{people}`; replaces the account's list (Guest is built in, so it is never listed) |
| POST | `/people/rename` | `{from, to}` | `{people}`; renames in the list and on that person's sessions in one step; 404 unknown person, 409 name taken, 400 for Guest |
| PUT | `/preferences` | `{studyDirection?, deck?, activeCategories?, shuffleEnabled?, cardLimit?, statsRangeDays?}` | the stored preferences, defaults filled in |
| POST | `/migrate` | `{cards?, decks?, studySessions?, people?, preferences?}` from localStorage | `{cards, decks, studySessions, preferences, people, imported}`; idempotent |

Shapes match the browser app: a card's `clientId` is the app's numeric `id`, a session's
`clientId` is its string `id`. `id` is accepted as an alias on input. Bodies over 1 MB are
refused (413); bulk lists are capped at 10,000 entries; card
text at 500 characters, categories and names at 100.
Validation failures are `400 {error}`.

People: one account holds several family members. Each session records who studied in `user`
(sessions saved without one, or before this existed, read back as `Guest`). Names are trimmed,
non-empty, at most 100 characters and unique ignoring case; the list holds at most 50. Removing
someone is a `PUT /people` without them: their sessions keep their name and still count towards
Everyone. The list lives in the `people` collection, one document per account; `/people/rename`
updates it and the sessions in a single transaction.

Decks: every card belongs to one. Cards saved before decks existed belong to the deck with the id
`bulgarian`, which `/bootstrap` lists for as long as it has cards. `/bootstrap` and `/migrate`
also rename those cards' old `bulgarian`/`english` fields to `front`/`back` in the database.
So that an older copy of the site keeps working, requests may still use `bulgarian`/`english`
(and `bg-en`/`en-bg` as the study direction), and cards are returned with both sets of names.
Once the old fields are renamed, rolling the API back would show those cards blank.

Deleting an account: the data goes in one transaction, then the login is deleted through the Auth0
Management API. `loginDeleted` is false when that is not set up (see "Before going public") or fails;
the app then tells the person. The account's id is kept in `deletedAccounts` for 30 days so that a
device still holding an older token cannot bring the account back; signing up again works at once.

Active accounts: `lastSeenAt` on `users` is the last time the app was opened while signed in.

Sessions older than 365 days are pruned on `/bootstrap`, matching the app's retention.

## One-time setup

### 1. MongoDB Atlas (free M0)

1. Create an account at mongodb.com/atlas and a project.
2. Create a cluster: **M0 Free**, a US region near you (Workers run everywhere, so pick the
   region close to where you study).
3. Database Access: add a database user with a long random password (Read and write to any database).
4. Network Access: add `0.0.0.0/0`. Workers have no fixed egress IP, so Atlas cannot allow-list
   them; the strong password and TLS are the protection.
5. Connect → Drivers → copy the `mongodb+srv://...` URI and put the password in it.

   The Workers runtime has no `dns.resolveSrv`, which the driver needs for `mongodb+srv://`
   strings, so `src/db.js` expands the SRV and TXT records itself over DNS-over-HTTPS
   (`cloudflare-dns.com`) and caches the result for the record's TTL. If that ever fails,
   the plain seed-list form works without any DNS lookups: in the Connect dialog pick the
   Node.js driver version "2.2.12 or later" to get a `mongodb://host1,host2,host3/...` string.

The database is named by `DB_NAME` (default `flashcards`). Collections and indexes are created
on first use.

### 2. Auth0 (free)

1. Create a tenant at auth0.com.
2. **Applications → Create Application → Single Page Web Applications**. In its settings:
   - If the quickstart asks for an "Application Origin", enter only `https://jlafshari.github.io`
     (one origin: scheme, host and port, no path), then set these in the application's Settings:
     - Allowed Callback URLs: `https://jlafshari.github.io/Flashcards/, http://localhost:8080/`
     - Allowed Logout URLs: `https://jlafshari.github.io/Flashcards/, http://localhost:8080/`
     - Allowed Web Origins: `https://jlafshari.github.io, http://localhost:8080`
     The app redirects to its own origin plus path with a trailing slash, and Auth0 matches
     callback URLs exactly, so the slashes matter.
   - Refresh Token Rotation: on (the default). The browser app uses refresh tokens because
     silent iframe renewal is blocked by third-party-cookie rules on github.io.
3. **Applications → APIs → Create API**: name `Flashcards API`, identifier `https://flashcards-api`
   (any URI; it does not have to resolve), signing algorithm RS256. Under its settings enable
   **Allow Offline Access** so refresh tokens are issued for it.
4. **Authentication → Database**: keep the default Username-Password-Authentication connection.
   **Authentication → Social**: enable Google. Auth0's shared developer keys are only for testing;
   see "Before going public" below.
5. Note the tenant **Domain** (like `dev-abc123.us.auth0.com`), the SPA **Client ID**, and the
   API **Identifier** (the audience).

#### Before going public

- **Deleting logins**: so that Delete account also removes the person's login, go to Applications →
  Create Application → **Machine to Machine**, authorize it for the **Auth0 Management API** with only
  the `delete:users` permission, and give its credentials to the Worker:

  ```bash
  npx wrangler secret put AUTH0_MGMT_CLIENT_ID
  npx wrangler secret put AUTH0_MGMT_CLIENT_SECRET
  ```
- **Name and logo**: Settings → General: Friendly Name `Flashcards`, Logo URL
  `https://jlafshari.github.io/Flashcards/favicon.svg`, a Support Email, and Environment Tag Production.
- **Google keys**: in Google Cloud → Google Auth Platform, make an External app with only the basic
  `openid`, `email` and `profile` scopes. Google requires homepage and privacy policy links for a public
  app. Create a Web application client with:
  - Authorized JavaScript origin: `https://<tenant domain>`
  - Authorized redirect URI: `https://<tenant domain>/login/callback`

  Put its Client ID and Secret in Auth0 under Authentication → Social → Google, then publish the
  Google app. The secret lives only in Auth0; never commit it.
- **Email**: Branding → Email Provider. The built-in provider is for testing: 10 emails a minute, from
  `no-reply@auth0user.net`. Without a domain of your own, SMTP through a dedicated Gmail account works:
  `smtp.gmail.com`, port 587, and an app password. Send a test email after saving.

### 3. Cloudflare Workers (free)

```bash
cd api
npm install
npx wrangler login
```

Edit `wrangler.toml` `[vars]`: `AUTH0_DOMAIN`, `AUTH0_AUDIENCE`, `ALLOWED_ORIGINS` (comma-separated
browser origins, no paths). Then:

```bash
npx wrangler secret put MONGODB_URI     # paste the Atlas URI
npx wrangler deploy
```

The Worker URL is printed, like `https://flashcards-api.<your-subdomain>.workers.dev`. Check it:

```bash
curl https://flashcards-api.<your-subdomain>.workers.dev/health
```

### 4. GitHub Actions deploys

`.github/workflows/api-deploy.yml` runs the tests on every pull request touching `api/` and
deploys from `main` with `npx wrangler deploy` after `npm ci`, so production is built with the
same locked wrangler and mongodb as the tests. It needs two repository secrets:

- `CLOUDFLARE_API_TOKEN`: Cloudflare dashboard → My Profile → API Tokens → Create Token →
  "Edit Cloudflare Workers" template.
- `CLOUDFLARE_ACCOUNT_ID`: shown on the Workers & Pages overview page.

### 5. Frontend

Fill in the root `config.js` with `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`, `AUTH0_AUDIENCE` and
`API_BASE` (replace the deployed Worker URL; the localhost one is for local development). These are public values and are committed.

## Local development

```bash
npm run dev            # wrangler dev on http://localhost:8787
```

`wrangler dev` reads `api/.dev.vars` (gitignored; copy `.dev.vars.example` to start). Values
there override the same-named `[vars]` in `wrangler.toml`, so local development uses its own
database: set `DB_NAME=flashcards_dev` and point `MONGODB_URI` at either the Docker MongoDB
from `npm run mongo:start` or a separate Atlas cluster/user. Production keeps `DB_NAME`
from `wrangler.toml` and the `MONGODB_URI` secret set with `wrangler secret put`; nothing in
`.dev.vars` is ever deployed.

Serve the frontend with `python3 -m http.server 8080` from the repository root. On localhost
`config.js` already points it at `http://localhost:8787`. Calls need a real Auth0 token; the
Auth0 dashboard's API "Test" tab issues one for curl:

```bash
curl -H "Authorization: Bearer $TOKEN" http://localhost:8787/bootstrap
```

## Tests

```bash
npm test               # in-memory repository, no services needed
```

To run the same suite against a real MongoDB (Docker, single-node replica set so the
transactional deck replace is exercised):

```bash
npm run mongo:start
npm run test:mongo
npm run smoke          # then: curl http://localhost:8788/smoke  (driver inside workerd)
npm run mongo:stop
```

## Notes and limits

- Each request opens a new TLS connection to Atlas (about 100–300 ms). Workers cannot share
  a socket across requests, so a module-level client would fail. If latency matters later,
  move the `MongoClient` into a Durable Object.
- Atlas M0: 512 MB, about 100 operations/second, no backups. Export cards from the app's
  My cards tab if you want a copy.
- Workers Free: 100,000 requests/day, 10 ms CPU per request (waiting on the database does not count).
- CORS allows only the origins in `ALLOWED_ORIGINS`.
