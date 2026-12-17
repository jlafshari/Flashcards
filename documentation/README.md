# Flashcards

A simple, user-friendly flashcard web application for learning English from Bulgarian.

## Features

- ✨ **Simple Interface** - Clean, intuitive design that's easy to understand and use
- 🎴 **Card Management** - Add, view, and delete flashcards with Bulgarian and English text
- 🏷️ **Categories** - Organize cards by category (e.g., Greetings, Food, Verbs) and filter by category when studying
- 🔄 **Bidirectional Testing** - Study from Bulgarian to English OR English to Bulgarian
- 🔄 **Flip Animation** - Click or press Space/Enter to flip cards and reveal translations
- ⌨️ **Keyboard Navigation** - Use arrow keys to navigate between cards
- 💾 **Automatic Saving** - All cards are saved to browser local storage
- 📊 **Study Tracking** - See how many cards you've reviewed today
- 📥📤 **Import/Export** - Backup and share your cards with CSV files
- 🚫 **No Limits** - Review as many cards as you want, whenever you want

## Getting Started

### Option 1: Open Locally
1. Download the repository
2. Open `index.html` in any modern web browser
3. Start adding flashcards!

### Option 2: Use a Web Server
```bash
# Using Python
python3 -m http.server 8000

# Using Node.js
npx http-server
```

Then navigate to `http://localhost:8000` in your browser.

## How to Use

### Adding Cards
1. Click the **"Manage Cards"** tab
2. Enter a Bulgarian word or phrase in the first field
3. Enter the English translation in the second field
4. (Optional) Enter a category like "Greetings", "Food", or "Verbs"
5. Click **"Add Card"** or press Enter

### Studying Cards
1. Click the **"Study"** tab to review your flashcards
2. **Filter by category** (if you have categorized cards):
   - Check/uncheck categories to study specific topics
   - All categories are shown by default
   - Your selection is remembered for next time
3. **Choose your study direction:**
   - **Bulgarian → English**: See Bulgarian word, guess the English translation
   - **English → Bulgarian**: See English word, guess the Bulgarian translation
4. Click on a card or press Space/Enter to flip and see the translation
5. After flipping, indicate if the card was:
   - **Easy ✓** (press **1**) - You knew it well, counts toward daily review
   - **Review Again ↻** (press **2**) - Needs more practice, moves to next without counting
   - When you use a keyboard shortcut, the button will **pulse and glow** to show which option was selected
6. Use the **Previous/Next** buttons or arrow keys (← →) to navigate
7. Review as many cards as you like - there are no daily limits!

The app remembers your preferred study direction and category filter, so you can focus on what you want to practice!

### Import/Export Cards
- **Export**: Click "Export Cards" to save all your cards to a CSV file
  - Format: English, Bulgarian, Category (3 columns)
  - Use this to backup your cards or share with others
- **Import (Merge)**: Add cards from a CSV file without deleting existing cards
- **Import (Replace)**: Replace all cards with cards from a CSV file
- CSV files can have 2 columns (English, Bulgarian) or 3 columns (English, Bulgarian, Category)
- See `test_import_categories.csv` for an example format

### Managing Cards
- View all your cards in the **"Manage Cards"** tab
- Each card shows Bulgarian, English, and Category (if set)
- Click **"Delete"** to remove cards you no longer need

## Key Differences from Anki

This app was designed to be simpler and more flexible than Anki:

1. **No Daily Limits** - Review as many cards as you want, anytime
2. **Bidirectional Testing** - Easily switch between Bulgarian→English and English→Bulgarian
3. **Simpler UI** - Clear tabs and straightforward controls
4. **Instant Start** - No complex setup or deck configuration
5. **Browser-Based** - Works in any modern web browser
6. **Lightweight** - Just three files (HTML, CSS, JavaScript)

## Technical Details

- **Pure JavaScript** - No frameworks or build tools required
- **Local Storage** - All data stored in browser (no server needed)
- **Responsive Design** - Works on desktop and mobile devices
- **Keyboard Shortcuts**:
  - Arrow keys (← →) for navigation
  - Space/Enter to flip cards
  - **1** for Easy (after flipping)
  - **2** for Review Again (after flipping)

## Testing

This project includes comprehensive testing tools to ensure quality:

- **Unit Tests**: Open `test_app.html` for automated unit tests
- **End-to-End Tests**: Open `test_e2e.html` for user workflow testing  
- **File Validation**: Run `node validate_html.js` to verify structure
- **Manual Testing**: See `TESTING.md` for detailed testing guide

For complete testing instructions, see [TESTING.md](TESTING.md).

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
  styles.css config.js` into `_site/`. If the page needs another file (image, script), add it to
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

Out of the box, all flashcards are stored in your browser's local storage. This means:
- ✅ Your data stays private on your device
- ✅ No account or internet connection needed
- ⚠️ Clearing browser data will delete your cards
- ⚠️ Cards are not synced across devices

### Optional: accounts and sync

The app can also sign users in and keep each person's cards, study history and
preferences in a database, so they follow you between devices. This uses three free
services: Auth0 for sign-in, a Cloudflare Worker (`api/`) for the API, and a MongoDB Atlas
free cluster for storage. The one-time setup, and how to fill in the root `config.js`, is
in [api/README.md](../api/README.md). With `config.js` left empty the app behaves exactly
as described above.

When signed in:
- The "Studying as" picker is replaced by your account; the first sign-in uploads whatever
  this browser already had.
- Changes are saved to the account as you make them. If the server cannot be reached they
  wait in this browser and are sent when the connection returns.
- Signing out keeps the account data on the server and leaves the browser-only (Guest) deck as it was.

## Future Enhancements

Potential features for future versions:
- Multiple decks for different topics
- Shuffle/randomize card order
- Search cards by text
- Dark mode
- Progress statistics and graphs
- Spaced repetition algorithm

## License

This is a personal learning project. Feel free to use and modify as needed.
