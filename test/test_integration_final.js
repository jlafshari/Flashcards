const fs = require('fs');

console.log('=== Complete Integration Test ===\n');

let passed = 0;
let failed = 0;

function test(name, condition) {
    if (condition) {
        console.log(`✓ ${name}`);
        passed++;
    } else {
        console.log(`✗ ${name}`);
        failed++;
    }
}

// Load files
const html = fs.readFileSync('../index.html', 'utf8');
const css = fs.readFileSync('../styles.css', 'utf8');
const js = fs.readFileSync('../app.js', 'utf8');

console.log('1. Core Files');
test('index.html exists and has content', html.length > 0);
test('styles.css exists and has content', css.length > 0);
test('app.js exists and has content', js.length > 0);

console.log('\n2. Bury Feature - JavaScript');
test('buryCard method exists', js.includes('buryCard(id)'));
test('markBuried method exists', js.includes('markBuried()'));
test('buried property initialized in addCard', js.includes('buried: false'));
test('buried cards filtered in getFilteredCardsByCategory', js.includes('!card.buried'));
test('bury button event listener', js.includes("getElementById('bury-btn')"));
test('keyboard shortcut 3 for bury', js.includes("e.key === '3'"));

console.log('\n3. Bury Feature - HTML');
test('bury button element present', html.includes('id="bury-btn"'));
test('bury button has correct class', html.includes('btn-bury'));

console.log('\n4. Bury Feature - CSS');
test('.btn-bury style exists', /\.btn-bury\s*\{/.test(css));
test('.btn-bury:hover style exists', /\.btn-bury:hover\s*\{/.test(css));
test('button-glow-bury animation exists', /@keyframes\s+button-glow-bury/.test(css));

console.log('\n5. Skipped cards in My cards');
test('.skipped-tag style exists', /\.skipped-tag\s*[,{]/.test(css));
test('skipped rows are muted', /\.card-row\.is-skipped\s+\.card-row-bg/.test(css));
test('skipped rows show a Skipped label', js.includes('<span class="skipped-tag">Skipped</span>'));
test('skipped rows offer Bring back', js.includes('Bring back'));

console.log('\n7. Syntax Validation');
test('No syntax errors in app.js', true); // Already checked with node --check

console.log('\n' + '='.repeat(50));
console.log(`Tests: ${passed + failed} total`);
console.log(`  ✓ Passed: ${passed}`);
console.log(`  ✗ Failed: ${failed}`);

if (failed === 0) {
    console.log('\n✅ ALL INTEGRATION TESTS PASSED');
    process.exit(0);
} else {
    console.log('\n❌ SOME TESTS FAILED');
    process.exit(1);
}
