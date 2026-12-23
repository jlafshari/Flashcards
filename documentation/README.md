# Flashcards

A simple, user-friendly flashcard web application for learning English from Bulgarian.

## Features

- 🎴 **My cards** - Add, edit, delete and search flashcards with Bulgarian and English text
- 🏷️ **Topics** - Group cards by topic (e.g., Greetings, Food, Verbs) and choose which topics to study
- 🔄 **Both directions** - Study Bulgarian → English or English → Bulgarian
- 🎯 **Study sessions** - Pick 5, 10, 20 or all cards, shuffle them, and see a summary at the end
- 🔊 **Read aloud** - Hear the side of the card that is showing (in browsers with speech support)
- ⏭️ **Skip for now** - Leave a card out of sessions until you bring it back
- 📊 **Progress** - Minutes per day, streak and who practiced, over 7 or 30 days
- 👨‍👩‍👧 **Family members** - Keep each person's study time under their own name
- 📥📤 **Backup & import** - Save and load your cards as CSV files
- 💾 **Automatic saving** - In this browser, or in your account when signed in
- 🚫 **No daily limits** - Review as many cards as you want, whenever you want

## Getting Started

### Option 1: Open Locally
1. Download the repository
2. Open `index.html` in any modern web browser
3. Start studying the 10 sample cards, or add your own

### Option 2: Use a Web Server
```bash
python3 -m http.server 8080
```

Then navigate to `http://localhost:8080` in your browser. Signing in needs a web server on this
port, because Auth0 only accepts the addresses set up in [api/README.md](../api/README.md). On
localhost the app also expects the API to be running locally (`npm run dev` in `api/`).

## How to Use

### Adding Cards
1. Click the **"My cards"** tab. On a phone or tablet, then tap **"Add a card"**
2. Enter the Bulgarian and the English
3. Choose a topic, or **"+ New topic"** to name a new one. Every card you add needs a topic
4. Click **"Save card"** or press Enter. **"Save and add another"** keeps the form open

### Studying Cards
1. On the **"Study"** tab, choose who's studying, the topics, the direction, how many cards, and
   whether to shuffle. All topics are included by default
2. Click **"Start"**
3. Click the card, click **"Show answer"** or press Space/Enter to flip it
4. After flipping, choose:
   - **Got it** (press **1**) - You knew it
   - **Again** (press **2**) - The card comes back at the end of the session
   - **Skip for now** (press **3**) - Leaves the card out of this and future sessions until you
     bring it back from My cards
5. Use **Previous/Next** or the arrow keys (← →) to move between cards without answering
6. When the session ends you see how many you got, how many to practice, and the time. You can go
   straight into a session of just the cards you missed

Every card you move past counts towards "Reviewed Today", whichever answer you choose. You can open
another tab during a session: it is kept, and its clock stops until you come back. The app remembers
your topics, direction, number of cards and shuffle setting.

### Managing Cards
- Search in Bulgarian or English, or show one topic, on the **"My cards"** tab
- Each card can be edited, skipped or deleted. On a phone, tap **⋯** on the card first
- **Skip for now** leaves a card out of sessions; **Bring back** returns it. Bring a skipped card
  back before editing it on a wide screen
- After deleting a card you can click **"Undo"** for a few seconds

### Backup & Import
In the **Backup & import** section of My cards:
- **Download a backup (CSV)** saves all your cards. Columns: English, Bulgarian, Category (the topic)
- **Add cards from a file** adds the cards in a CSV file, leaving out ones you already have
- **Replace all my cards…** deletes your cards and uses the ones in the file instead
- Files can have 2 columns (English, Bulgarian) or 3 (with Category). Cards without a category
  appear as "Uncategorized"
- See [test_import_categories.csv](../test/test_import_categories.csv) for an example

### Family Members and Progress
- Add a person with **"+ Add"** on the Study tab. Rename or remove people under **"Family members"**.
  Guest is built in
- Removing someone keeps their past study time in the Everyone totals
- The **"Progress"** tab shows everyone or one person, for the last 7 or 30 days

## Key Differences from Anki

This app was designed to be simpler and more flexible than Anki:

1. **No Daily Limits** - Review as many cards as you want, anytime
2. **Bidirectional Testing** - Easily switch between Bulgarian→English and English→Bulgarian
3. **Simpler UI** - Clear tabs and straightforward controls
4. **Instant Start** - No complex setup or deck configuration
5. **Browser-Based** - Works in any modern web browser
6. **Lightweight** - Plain HTML, CSS and JavaScript

## Technical Details

- **Pure JavaScript** - No frameworks or build tools. The page loads its fonts from Google Fonts and
  the sign-in library from Auth0
- **Files** - `index.html`, `styles.css`, `app.js`, `config.js` (account settings) and `favicon.svg`
- **Storage** - Browser local storage, plus the optional account API in `api/`
- **Responsive Design** - Works on desktop and mobile devices
- **Keyboard shortcuts** (during a session):
  - ← → to move between cards
  - Space/Enter to flip
  - **1** Got it, **2** Again, **3** Skip for now (after flipping)

## Testing

```bash
node test/run_all.js          # frontend
cd api && npm install && npm test   # API
```

See [TESTING.md](TESTING.md) for writing tests and a manual checklist.

## Deploying

Deploys are automated with GitHub Actions: merging to `main` is the deploy. First-time setup
(Atlas, Auth0, Cloudflare, repository secrets) is in [api/README.md](../api/README.md).

### Shipping a new feature

1. **Branch and test locally.**
   ```bash
   git switch -c my-feature
   node test/run_all.js          # frontend tests
   cd api && npm test            # only if you touched api/
   ```
2. **Open a pull request.** Both workflows run their tests on the PR but do not deploy. Wait
   for green.
3. **Merge to `main`.**
   - Frontend ([deploy.yml](../.github/workflows/deploy.yml)): tests run again, then the site is
     published to GitHub Pages (usually a minute or two).
   - API ([api-deploy.yml](../.github/workflows/api-deploy.yml)): runs only if the merge touched
     `api/**`; tests, a dry-run bundle, then `wrangler deploy` to Cloudflare Workers.
4. **Verify.** Watch the run in the Actions tab (or `gh run watch`), hard-refresh the live site,
   and for API changes check `curl https://flashcards-api.<your-subdomain>.workers.dev/health`.

### Gotchas

- **New frontend files do not ship by default.** The deploy copies only `index.html app.js
  styles.css config.js favicon.svg` into `_site/`. If the page needs another file (image, script), add it to
  the "Stage site files" `cp` line in `deploy.yml`. Keeping new code inside `app.js` avoids this.
- **Frontend and API deploy in parallel.** For a feature that changes both, make the API change
  backward-compatible, or merge the API part first as its own PR.
- **Secrets and config are not deployed.** Worker secrets such as `MONGODB_URI` are set once with
  `npx wrangler secret put <NAME>`; a new Worker secret must be set the same way. Public values
  go in `config.js`.
- **Redeploy without a code change:** "Run workflow" on either workflow in the Actions tab. For an
  emergency API deploy, run `cd api && npx wrangler deploy`.
- **Roll back:** revert the merge commit on `main` and push; that triggers a fresh deploy of the
  previous code.

## Browser Compatibility

Works in all modern browsers:
- Chrome/Edge 90+
- Firefox 88+
- Safari 14+

## Data Storage

Until you sign in, all flashcards are stored in your browser's local storage. This means:
- ✅ Your data stays private on your device
- ✅ No account needed
- ⚠️ Clearing browser data will delete your cards
- ⚠️ Cards are not synced across devices

### Optional: accounts and sync

The app can also sign users in and keep each person's cards, study history and
preferences in a database, so they follow you between devices. This uses three free
services: Auth0 for sign-in, a Cloudflare Worker (`api/`) for the API, and a MongoDB Atlas
free cluster for storage. The one-time setup, and how to fill in the root `config.js`, is
in [api/README.md](../api/README.md). With `config.js` left empty there is
no sign-in, and cards stay in the browser.

When signed in:
- One account is shared by the family: you still choose who's studying, and the list of people is
  saved in the account. The first sign-in uploads whatever this browser already had.
- Changes are saved to the account as you make them. If the server cannot be reached they
  wait in this browser and are sent when the connection returns.
- Signing out keeps the account data on the server and leaves the browser-only (Guest) deck as it was.

## Future Enhancements

Potential features for future versions:
- Multiple decks for different topics
- Dark mode
- Spaced repetition algorithm

## License

This is a personal learning project. Feel free to use and modify as needed.
