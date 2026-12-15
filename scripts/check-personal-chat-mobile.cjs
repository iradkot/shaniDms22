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
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: new URL(url).origin,
  });
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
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
  const firstQuestion = await find('ai-chat-text-0').innerText();
  for (const index of [0, 1]) {
    const direct = find('ai-chat-text-' + index);
    assert.equal(
      await direct.evaluate(el => getComputedStyle(el).userSelect),
      'text',
    );
    await find('ai-chat-select-' + index).tap();
    const field = find('ai-chat-selection-text');
    assert.equal(await field.inputValue(), await direct.innerText());
    await field.evaluate(el => {
      el.focus();
      el.setSelectionRange(2, 9);
    });
    await field.press('Shift');
    await find('ai-chat-selection-copy').tap();
    assert.equal(await clipboard(), (await field.inputValue()).slice(2, 9));
    await find('ai-chat-selection-close').tap();
    await field.waitFor({state: 'hidden'});
  }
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
  await find('ai-copy-conversation').waitFor();
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map(animation => animation.finished)),
  );
  await page.screenshot({
    path: output + '/' + locale + '-' + width + '-copy.png',
  });
  await find('ai-copy-conversation').tap();
  const transcript = await clipboard();
  assert.ok(transcript.includes(firstQuestion));
  assert.match(
    transcript,
    /32\.4[^]*Nightscout[^]*Search web\nCGM[^]*glucose monitoring terminology[^]*https:\/\/example\.org/,
  );
  assert.ok(transcript.includes(locale === 'he' ? 'תשובה 2' : 'Answer 2'));
  assert.doesNotMatch(transcript, /Synthetic source/);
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
  const routine =
    locale === 'he'
      ? 'אני עושה פילאטיס בימי שלישי בערב'
      : 'I do Pilates on Tuesday evenings';
  const recall =
    locale === 'he' ? 'מה זכור לך עליי?' : 'What do you remember about me?';
  const ask = async message => {
    await find('ai-new-chat').tap();
    await find('ai-chat-starter-0').waitFor();
    await input.fill(message);
    await find('ai-send').tap();
    await find('ai-chat-copy-1').waitFor();
  };
  await ask(routine);
  await find('ai-memory-dismiss').tap();
  await ask(recall);
  assert.doesNotMatch(
    await find('ai-chat-text-1').innerText(),
    /פילאטיס|Pilates/,
  );
  await ask(routine);
  await find('ai-memory-remember').waitFor();
  await shot('remember');
  await find('ai-memory-remember').tap();
  await find('ai-memory-remember').waitFor({state: 'hidden'});
  await ask(recall);
  assert.equal(await find('ai-chat-text-1').innerText(), routine);
  await find('ai-chat-more').tap();
  await find('ai-memory-toggle').tap();
  await find('ai-memory-note-delete-0').tap();
  await find('ai-memory-note-confirm-0').tap();
  await find('ai-memory-note-delete-0').waitFor({state: 'hidden'});
  await find('ai-chat-close').tap();
  await ask(recall);
  assert.doesNotMatch(
    await find('ai-chat-text-1').innerText(),
    /פילאטיס|Pilates/,
  );
  await find('ai-history-open').tap();
  await find('ai-history').waitFor();
  const view = locale === 'he' ? 'צפייה בשיחה' : 'View conversation';
  await page.getByText(view, {exact: true}).last().tap();
  await find('ai-history-detail').waitFor();
  await find('ai-copy-conversation').tap();
  assert.equal(await clipboard(), transcript);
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
