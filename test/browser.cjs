const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const project = path.resolve(__dirname, '..') + path.sep;
const html = execFileSync(process.execPath, [project + 'cli.js', '--demo', '--html', 'jest', 'ts-jest'], {
  encoding: 'utf8'
});
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    headless: true
  });
  const errors = [],
    unexpected = [];
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1030 },
      permissions: ['clipboard-read', 'clipboard-write']
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (e) => {
      if (e.type() === 'error') errors.push(e.text());
    });
    const url = 'http://127.0.0.1:4101/';
    await page.route('**/*', (route) => {
      if (route.request().url() === url) return route.fulfill({ contentType: 'text/html', body: html });
      unexpected.push(route.request().url());
      return route.abort();
    });
    await page.goto(url);
    await page.waitForFunction(() => document.querySelector('#drop').textContent === '271');
    const txt = async (id) => page.locator('#' + id).textContent();
    const click = (sel) => page.locator(sel).first().click(),
      check = async (a, b) => assert.equal(await txt(a), b, a);
    const load = async (f) => {
      await page.setInputFiles('#open', project + f);
      await page.waitForFunction(
        (s) => document.querySelector('#description').textContent.includes(s),
        f.split('/').pop()
      );
    };
    await check('unique', '260');
    await check('joint', '260');
    await check('stayN', '72');

    await click('#copy');
    assert.equal(await page.locator('#command').inputValue(), 'aftertree --demo jest ts-jest');
    await click('#reset');
    await check('drop', '0');
    await click('input[aria-label="Remove jest"]');
    await check('drop', '0');
    assert.match(await txt('hint'), /ts-jest/);
    await click('#hint button');
    await check('drop', '271');
    await click('[data-filter=stay]');
    assert.equal(await page.locator('tbody .out').count(), 0);
    await click('#next');
    assert.match(await txt('range'), /^11/);
    await click('#prev');
    await click('[data-filter=all]');
    await page.fill('#query', 'chalk@4.1.2');
    await click('#paths tr button');
    assert.match(await txt('detailBody'), /jest-util → chalk/);
    await click('#close');
    await click('input[aria-label="Remove ts-jest"]');
    await click('#paths tr button');
    assert.match(await txt('detailBody'), /This path stays/);
    await click('#detailBody .primary');
    await check('drop', '271');
    await click('input[aria-label="Remove ts-jest"]');
    await page.selectOption('#peers', 'legacy');
    await check('drop', '235');
    await page.selectOption('#peers', 'default');
    await check('drop', '0');
    await click('.recommend');
    await check('drop', '271');
    await page.fill('#query', '');
    for (const w of [320, 390, 550, 764, 880, 1024, 1440]) {
      await page.setViewportSize({ width: w, height: 900 });
      const dims = await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth]);
      assert(dims[1] <= dims[0], JSON.stringify(dims));
    }
    await load('examples/moment.json');
    await check('allN', '601');
    await page.fill('#rootsFilter', 'karma');
    await click('input[aria-label="Remove karma"]');
    await check('drop', '0');
    assert.match(await txt('hint'), /grunt-karma, karma-qunit/);
    await click('#hint button');
    await check('drop', '86');
    await check('joint', '84');
    await load('examples/two.json');
    await check('allN', '322');
    await click('input[aria-label="Remove ts-jest"]');
    await check('drop', '13');
    await check('unique', '11');
    await page.fill('#query', 'semver');
    await click('#paths button');
    await click('#detailBody .secondary');
    assert.equal(await page.locator('#query').inputValue(), 'semver');
    await page.setInputFiles('#open', {
      name: 'broken.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{')
    });
    await page.waitForSelector('#alert:not([hidden])');
    assert.match(await txt('alert'), /previous graph/);
    await check('allN', '322');
    const odd = {
      lockfileVersion: 3,
      packages: { '': { dependencies: { a: '1' } }, 'node_modules/a': { version: '</script><img src=no>' } }
    };
    await page.setInputFiles('#open', {
      name: 'test.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(odd))
    });
    await page.waitForFunction(() => document.querySelector('#allN').textContent === '1');
    assert.equal(await page.locator('img').count(), 0);
    await page.setInputFiles('#open', {
      name: 'empty.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{"lockfileVersion":3,"packages":{"":{}}}')
    });
    await page.waitForFunction(() => document.querySelector('#allN').textContent === '0');
    assert.match(await txt('range'), /No matching/);
    await load('examples/vitest.json');
    await check('allN', '173');
    await click('input[aria-label="Remove vitest"]');
    await check('drop', '101');
    await load('examples/htmx.json');
    await check('allN', '407');
    await page.fill('#query', 'debug@4.3.5');
    await click('#paths tr button');
    for (const owner of ['eslint', 'eslint-config-standard', 'eslint-plugin-import', 'mocha-chrome']) {
      assert((await txt('detailBody')).includes(owner), owner);
    }
    await click('#detailBody .primary');
    await check('drop', '267');
    await check('stayN', '140');
    console.log(
      'PASS: 7 widths, baseline, selection, four-owner expansion, copy, tabs, search, dialogs, peer mode, pagination, file import, error recovery, empty and unusual data.'
    );
  } finally {
    await browser.close();
    console.log({ errors, unexpected });
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpected, []);
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
