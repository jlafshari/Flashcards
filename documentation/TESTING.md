# Testing Guide

## Automated tests

```bash
node test/run_all.js            # frontend; Node only, nothing to install
cd api && npm install && npm test   # API; see api/README.md for running it against MongoDB
```

`test/run_all.js` runs every `test/test_*.js` script in its own process, prints PASS or FAIL for
each, and exits non-zero if any fail. GitHub Actions runs it on every pull request and before each
deploy.

To run one script, start it from the `test` folder, because some use relative paths:

```bash
cd test && node test_my_cards.js
```

`node validate_html.js`, also from `test`, checks that the page has its required elements. It is
not part of `run_all.js`.

### Writing a test

Add a `test/test_<name>.js` file; `run_all.js` picks it up. It should exit non-zero on failure.
Use the helpers in [test/real-app.js](../test/real-app.js), which load the real `app.js` with the
shared DOM mock from [test/dom-mock.js](../test/dom-mock.js). `createApp(cards)` starts an app with
the given cards. [test_my_cards.js](../test/test_my_cards.js) and
[test_study_screen.js](../test/test_study_screen.js) are good examples.

The mock has no layout or styling, so check visual changes in a browser.

### Browser test pages

The `test/*.html` pages were written for earlier versions of the screens and are not run
automatically. Don't rely on them: `test_app.html` no longer runs its tests, and `test_e2e.html`
looks for elements that have been removed.

## Manual checklist

Serve the app with `python3 -m http.server 8080` from the repository root and open
`http://localhost:8080`. To start fresh, run `localStorage.clear(); location.reload();` in the
browser console. This deletes the cards saved in that browser.

### First visit
- [ ] A new browser shows the welcome; Bulgarian or Spanish adds 10 starter cards in 3 topics
- [ ] Math adds 100 facts per operation; a math deck has no direction toggle or speaker button
- [ ] Switching, renaming and deleting decks works, and the ? reopens the welcome
- [ ] No errors in the console
- [ ] After deleting every card and reloading, no cards come back and the welcome stays closed

### Study setup
- [ ] Topics, direction, number of cards and shuffle are remembered after a reload
- [ ] The Start button shows the number of cards the session will have

### Study session
- [ ] Clicking the card, "Show answer", Space and Enter all flip it
- [ ] "Got it", "Again" and "Skip for now" appear after flipping; keys 1, 2 and 3 do the same
- [ ] A card marked "Again" comes back at the end, including when it was the last card
- [ ] A skipped card leaves the session and is marked "Skipped" in My cards
- [ ] Opening another tab and coming back keeps the session
- [ ] ✕ ends the session and its time is added to "Reviewed Today"
- [ ] The summary shows Got it, To practice and Time; "Practice the … I missed" starts those cards

### My cards
- [ ] Saving without one side of the card or a topic shows an error on the form
- [ ] Adding and editing a card works, and changes survive a reload
- [ ] Text such as `<b>"Hi" & bye</b>` shows as typed
- [ ] Search and topic chips filter the list
- [ ] Undo restores a deleted card
- [ ] "Bring back" returns a skipped card to study

### Backup & import
- [ ] A downloaded backup starts with `Front,Back,Topic,Deck` and covers every deck
- [ ] Adding `test/test_import_categories.csv` twice adds nothing the second time
- [ ] "Replace all my cards…" asks before replacing

### Family members and Progress
- [ ] Adding, renaming and removing a person works; Guest cannot be renamed or removed
- [ ] A finished session shows in Progress under the right person
- [ ] The 7 and 30 day ranges and the person filter change what is shown

### Account (needs the API running; see [api/README.md](../api/README.md))
- [ ] First sign-in uploads this browser's cards
- [ ] Changes show "All changes saved"
- [ ] With the API stopped, changes are kept and sent after "Retry" once it is back
- [ ] Signing out returns to this browser's own cards

### Layout
- [ ] Phone width: tabs, add-card panel and card actions are usable
- [ ] Current Chrome or Edge, Firefox and Safari
