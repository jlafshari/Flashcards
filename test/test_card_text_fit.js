// Long card text shrinks until it fits the card
const { createApp, test, assert, assertEquals, finish } = require('./real-app.js');

const BASE_SIZE = 40;
global.getComputedStyle = (element) => element.computed();

// A 400x300 card side with 40px padding, so 320x220 of room, and a 40px label above the text.
// The text is `lines(size)` lines tall and `width(size)` wide at a given font size.
function cardText({ lines = () => 1, width = () => 100, visible = true }) {
    const side = {
        clientHeight: visible ? 300 : 0,
        clientWidth: visible ? 400 : 0,
        firstElementChild: { offsetTop: 0 },
        computed: () => ({ paddingTop: '40px', paddingBottom: '40px', paddingLeft: '40px', paddingRight: '40px' })
    };
    const element = {
        style: { fontSize: '' },
        parentElement: side,
        offsetTop: 40,
        size: () => parseFloat(element.style.fontSize) || BASE_SIZE,
        get offsetHeight() { return lines(element.size()) * element.size(); },
        get offsetWidth() { return width(element.size()); },
        computed: () => ({ fontSize: `${element.size()}px` })
    };
    return element;
}

const app = createApp();

test('text that fits keeps the stylesheet size', () => {
    const text = cardText({});
    app.fitText(text);
    assertEquals(text.style.fontSize, '');
});

test('text that is too tall shrinks only as far as needed', () => {
    const text = cardText({ lines: () => 6 }); // 180px of room for 6 lines
    app.fitText(text);
    assertEquals(text.style.fontSize, '30px');
});

test('a word wider than the card shrinks', () => {
    const text = cardText({ width: size => size * 16 }); // 320px of room
    app.fitText(text);
    assertEquals(text.style.fontSize, '20px');
});

test('text never gets smaller than 14px', () => {
    const text = cardText({ lines: () => 100 });
    app.fitText(text);
    assertEquals(text.style.fontSize, '14px');
});

test('a short card after a long one goes back to full size', () => {
    const text = cardText({});
    text.style.fontSize = '14px';
    app.fitText(text);
    assertEquals(text.style.fontSize, '');
});

test('a card that is not on screen is left alone', () => {
    const text = cardText({ lines: () => 100, visible: false });
    app.fitText(text);
    assertEquals(text.style.fontSize, '');
});

test('showing a card fits both sides', () => {
    const fitted = [];
    app.fitText = element => fitted.push(element.id);
    app.addCard('здравей', 'hello');
    app.startSession();
    assert(fitted.includes('card-front-text') && fitted.includes('card-back-text'), 'both sides are fitted');
});

finish();
