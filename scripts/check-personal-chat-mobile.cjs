/* eslint-env node, browser, es2022 */
// Start the Vite development server first. All records and replies are fixtures.
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const {mkdirSync} = require('node:fs');
const output = 'artifacts/personal-chat';
const url =
  process.env.AI_PREVIEW_URL ||
  'http://127.0.0.1:5176/ai-recommendations-preview.html';

async function exercise(browser, locale, width) {
  const page = await browser.newPage({
    viewport: {width, height: width === 320 ? 568 : 760},
    hasTouch: true,
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  const find = id => page.getByTestId(id);
  const shot = async name => {
    await page.evaluate(() => document.fonts.ready);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    const composer = await find('ai-composer-input').boundingBox();
    assert.ok(
      composer && composer.y + composer.height <= page.viewportSize().height,
    );
    await page.screenshot({
      path: output + '/' + locale + '-' + width + '-' + name + '.png',
    });
  };
  page.setDefaultTimeout(12000);
  await page.goto(url + '?chat=1&locale=' + locale);
  await find('ai-personal-chat').waitFor();
  await shot('welcome');
  await find('ai-chat-starter-0').tap();
  await find('ai-chat-copy-1').waitFor();
  assert.match(await find('ai-chat-thread').innerText(), /32\.4/);
  await shot('reply');
  const input = find('ai-composer-input');
  await input.fill('Search web');
  await input.press('Shift+Enter');
  await page.keyboard.insertText('CGM');
  assert.equal(await input.inputValue(), 'Search web\nCGM');
  await input.press('Enter');
  await find('ai-search-query').waitFor();
  await shot('approval');
  await find('ai-search-approve').tap();
  await find('ai-source-0').waitFor();
  await shot('sources');
  await find('ai-chat-more').tap();
  await find('ai-chat-sources').tap();
  await find('chat-source-add').tap();
  await find('chat-source-name-0').fill('Weather');
  await find('chat-source-url-0').fill('https://example.org/weather');
  await find('chat-sources-save').tap();
  await find('ai-chat-more').tap();
  await find('ai-chat-reports').tap();
  await find('ai-back-to-chat').tap();
  await find('ai-source-0').waitFor();
  await find('ai-new-chat').tap();
  await find('ai-chat-starter-1').waitFor();
  await input.fill('profile');
  await find('ai-send').tap();
  await find('ai-profile-skip').tap();
  await find('ai-chat-copy-1').waitFor();
  assert.match(await find('ai-chat-thread').innerText(), /בלבד|only/);
  await input.fill('profile');
  await find('ai-send').tap();
  await find('ai-profile-approve').tap();
  await find('ai-chat-copy-3').waitFor();
  assert.match(
    await find('ai-chat-thread').innerText(),
    /הדוגמה|sample profile/,
  );
  await find('ai-new-chat').tap();
  await input.fill('error');
  await find('ai-send').tap();
  await find('ai-retry').waitFor();
  assert.equal(await input.inputValue(), 'error');
  await input.fill('test');
  await find('ai-retry').tap();
  await find('ai-chat-copy-1').waitFor();
  await find('ai-history-open').tap();
  await find('ai-history').waitFor();
  assert.deepEqual(errors, []);
  await page.close();
  console.log(locale, width, 'passed');
}

(async () => {
  mkdirSync(output, {recursive: true});
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.BROWSER_EXECUTABLE
      ? {executablePath: process.env.BROWSER_EXECUTABLE}
      : {channel: 'chrome'}),
  });
  try {
    for (const locale of ['he', 'en']) {
      for (const width of [320, 390, 768]) {
        await exercise(browser, locale, width);
      }
    }
  } finally {
    await browser.close();
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
