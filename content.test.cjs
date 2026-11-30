const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { JSDOM } = require('jsdom');

const script = readFileSync(`${__dirname}/content.js`, 'utf8');

async function start(t, html) {
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const storage = { keywords: ['ai', 'crypto'] };
    const listeners = [];
    const observers = [];
    const MutationObserver = dom.window.MutationObserver;

    dom.window.MutationObserver = class extends MutationObserver {
        constructor(callback) {
            super(callback);
            observers.push(this);
        }
    };

    dom.window.browser = {
        storage: {
            local: {
                get: async key => structuredClone({ [key]: storage[key] }),
                set: async values => Object.assign(storage, values)
            },
            onChanged: { addListener: listener => listeners.push(listener) }
        }
    };

    t.after(() => {
        observers.forEach(observer => observer.disconnect());
        dom.window.close();
    });
    dom.window.eval(script);
    await delay(80);

    return { document: dom.window.document, storage, listeners };
}

for (const attributes of [
    'data-id="urn:li:activity:123"',
    'data-view-name="feed-full-update"',
    'role="listitem" componentkey="update-card-focus-123"'
]) {
    test(`filters post container ${attributes}`, async t => {
        const { document, storage } = await start(t, `
            <div id="blocked" ${attributes}>
                <span data-testid="expandable-text-box">AI tools</span>
            </div>
            <div id="safe" ${attributes}>
                <span data-testid="expandable-text-box">Train to work</span>
            </div>
            <aside><span data-testid="expandable-text-box">AI sidebar</span></aside>
        `);

        assert.equal(document.getElementById('blocked').style.display, 'none');
        assert.equal(document.getElementById('safe').style.display, '');
        assert.equal(document.querySelector('aside').style.display, '');
        assert.equal(storage.stats.total, 1);
    });
}

test('starts with empty feed and filters posts added later', async t => {
    const { document, storage } = await start(t, '<main data-testid="mainFeed"></main>');
    document.querySelector('main').innerHTML = `
        <div role="listitem"><span data-testid="expandable-text-box">Crypto news</span></div>
    `;
    await delay(80);

    assert.equal(document.querySelector('[role="listitem"]').style.display, 'none');
    assert.equal(storage.stats.total, 1);
});

test('checks text updates after initially safe content without counting twice', async t => {
    const { document, storage } = await start(t, `
        <div data-id="urn:li:activity:123"><span class="update-components-text">Hello</span></div>
    `);
    const text = document.querySelector('span').firstChild;
    text.data = 'Hello AI';
    await delay(80);

    assert.equal(document.querySelector('div').style.display, 'none');
    assert.equal(storage.stats.total, 1);

    text.data = 'Hello AI again';
    await delay(80);
    assert.equal(storage.stats.total, 1);
});

test('does not wait on empty first placeholder or double-count nested containers', async t => {
    const { document, storage } = await start(t, `
        <div data-id="urn:li:activity:empty"></div>
        <div id="outer" data-view-name="feed-full-update">
            <div data-id="urn:li:activity:123"><span class="update-components-text">AI</span></div>
        </div>
    `);

    assert.equal(document.getElementById('outer').style.display, 'none');
    assert.equal(storage.stats.total, 1);
});

test('keyword changes recheck visible posts', async t => {
    const { document, listeners } = await start(t, `
        <div data-id="urn:li:activity:123"><span class="update-components-text">Gardening</span></div>
    `);
    assert.equal(document.querySelector('div').style.display, '');

    listeners[0]({ keywords: { newValue: ['gardening'] } }, 'local');
    assert.equal(document.querySelector('div').style.display, 'none');
});
