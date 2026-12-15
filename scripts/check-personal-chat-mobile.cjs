/* eslint-env node, browser, es2022 */
// Start the Vite development server first. All records and replies are fixtures.
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const {mkdirSync} = require('node:fs');
const output = 'artifacts/personal-chat';
const url =
  process.env.AI_PREVIEW_URL ||
  'http://127.0.0.1:5176/ai-recommendations-preview.html';

async function openPreview(browser, locale, width, fixedTime) {
  const page = await browser.newPage({
    viewport: {width, height: width === 320 ? 568 : 760},
    hasTouch: true,
    timezoneId: 'Asia/Jerusalem',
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
  if (fixedTime) {
    await page.clock.setFixedTime(fixedTime);
  }
  page.setDefaultTimeout(12000);
  await page.goto(url + '?chat=1&locale=' + locale);
  await find('ai-personal-chat').waitFor();
  return {page, find, clipboard, errors, shot};
}

async function exerciseTips(browser, locale, width) {
  const he = locale === 'he';
  // Local midnight has passed, UTC midnight hasn't.
  const {page, find, clipboard, errors, shot} = await openPreview(
    browser,
    locale,
    width,
    new Date('2026-12-15T00:30:00+02:00'),
  );
  const calls = [];
  page.on('console', message => {
    if (message.type() === 'debug') {
      calls.push(message.text());
    }
  });
  const count = name => calls.filter(call => call === name).length;
  const input = find('ai-composer-input');
  const question = he
    ? 'תן לי טיפים על סמך הסוכר ואינסולין שלי מהשבוע האחרון'
    : 'Give me tips based on my glucose and insulin from last week';
  await input.fill(question);
  await find('ai-send').tap();
  const approval = find('ai-profile-approve');
  await approval.or(find('ai-chat-copy-1')).waitFor();
  assert.ok(
    await approval.isVisible(),
    'A summary-only plan skipped profile confirmation and went straight to an answer',
  );
  assert.equal(count('preview-profile-read'), 0);
  await approval.tap();
  await find('ai-chat-copy-1').waitFor();
  assert.equal(count('preview-profile-read'), 1);
  assert.equal(count('preview-draft-investigation'), 2);
  const answer = await find('ai-chat-text-1').innerText();
  assert.equal(await find('ai-chat-question-1').count(), 0);
  const form = find('ai-chat-follow-up');
  await form.waitFor();
  const card = find('ai-comparison-1');
  await card.waitFor();
  assert.ok(
    await card.evaluate(node => node.scrollWidth <= node.clientWidth + 1),
  );
  assert.match(
    await find('ai-compare-1-below70').innerText(),
    /0%[\s\S]*1\.04%/,
  );
  assert.match(
    await find('ai-compare-1-below54').innerText(),
    /0%[\s\S]*0\.15%/,
  );
  assert.match(
    await find('ai-compare-1-window').innerText(),
    /22:00[\s\S]*12\.5%/,
  );
  assert.doesNotMatch(answer, /היום|דחוף|today|urgent/i);
  assert.match(answer, /• /);
  assert.match(answer, /22:00/);
  assert.match(answer, /12\.5%/);
  assert.match(answer, he ? /מתחת ל־54/ : /below 54/i);
  assert.match(answer, he ? /תוכנית/ : /plan/i);
  assert.match(answer, he ? /בולוס/ : /bolus/i);
  assert.match(answer, /100|20:30/);
  assert.doesNotMatch(answer, /\?/);
  await find('ai-chat-text-1').evaluate(node => node.scrollIntoView());
  await shot('tips');
  await find('ai-chat-more').tap();
  await find('ai-context-toggle').tap();
  await find('ai-check-toggle-1').tap();
  assert.match(await find('ai-check-details-1').innerText(), /2026-12-01/);
  await find('ai-check-toggle-2').tap();
  assert.equal(await find('ai-check-details-1').count(), 0);
  await find('ai-check-details-2').waitFor();
  await find('ai-chat-close').tap();

  // Chips never send on tap. Change an answer, deselect another and
  // leave a question unanswered on the smallest screen.
  const chip = id => find('ai-chat-follow-up-' + id);
  const awareness = chip('awareness-1');
  const meal = chip('meal-2');
  const activity = chip('activity-1');
  await awareness.tap();
  await chip('meal-1').tap();
  await meal.tap();
  assert.equal(await chip('meal-1').getAttribute('aria-pressed'), 'false');
  assert.equal(await meal.getAttribute('aria-pressed'), 'true');
  await activity.tap();
  const extra = he ? 'הארוחה הייתה בבית' : 'I ate at home';
  const viewport = page.viewportSize();
  if (width === 320) {
    await awareness.tap();
    await activity.tap();
  } else {
    await input.fill(extra);
  }
  await form.evaluate(node => node.scrollIntoView({block: 'end'}));
  assert.ok(
    await form.evaluate(node => node.scrollWidth <= node.clientWidth + 1),
  );
  await shot('questions');
  // Model a reduced viewport with the keyboard visible and check that
  // the selected answers and composer stay available.
  await input.focus();
  await page.setViewportSize({width, height: viewport.height - 240});
  await shot('questions-keyboard');
  assert.equal(await meal.getAttribute('aria-pressed'), 'true');
  assert.ok(await input.isEditable());
  assert.equal(await input.inputValue(), width === 320 ? '' : extra);
  assert.equal(await find('ai-chat-text-2').count(), 0);
  assert.equal(count('preview-follow-up-investigation'), 0);
  if (width === 320) {
    await find('ai-send').tap();
  } else {
    await input.press('Enter');
  }
  await page.setViewportSize(viewport);
  await find('ai-chat-copy-3').waitFor();
  assert.equal(await form.count(), 0);
  assert.equal(await find('ai-chat-text-4').count(), 0);
  const sent = await find('ai-chat-text-2').innerText();
  assert.match(sent, /אכלתי מאוחר יותר|I ate later/);
  assert.doesNotMatch(sent, /אכלתי פחות|I ate less/);
  assert.equal(/לא הרגשתי אותן|I did not feel them/.test(sent), width !== 320);
  assert.equal(sent.includes(extra), width !== 320);
  assert.match(
    await find('ai-chat-text-3').innerText(),
    he ? /האכילה המאוחרת/ : /Eating later/,
  );
  assert.equal(count('preview-plan'), 1);
  assert.equal(count('preview-follow-up-investigation'), 1);
  assert.equal(count('preview-profile-read'), 1);
  await shot('follow-up');
  await find('ai-chat-more').tap();
  await find('ai-copy-conversation').tap();
  const transcript = await clipboard();
  assert.match(transcript, /22:00[^\n]*24:00\n {2}[^\n]+12\.5%/);
  const [firstTurn, secondTurn] = transcript.split(
    he ? '\nשאלה 2\n' : '\nQuestion 2\n',
  );
  const checks = firstTurn
    .replace(/\n {2}/g, ' · ')
    .split('\n')
    .filter(line => line.startsWith('•') && line.includes('Nightscout'));
  assert.equal(checks.length, 5);
  const check = label => checks.find(line => label.test(line)) || '';
  assert.match(check(/פרופיל|profile/i), /15 (ימים|days).*2026-12-05/);
  assert.match(
    check(/השוואה לפי שעות|Matched hours/),
    /2026-12-08 – 2026-12-14.*2026-12-01 – 2026-12-07/,
  );
  assert.match(
    check(/סיכום סוכר ואינסולין|Glucose and insulin summary/),
    /2026-12-08 – 2026-12-14.*99\.4 U/,
  );
  const examples = checks.filter(line => /בדיקת המשך|Follow-up/.test(line));
  assert.equal(examples.length, 2);
  for (const date of ['2026-12-11', '2026-12-13']) {
    const example = examples.find(line => line.includes(date)) || '';
    assert.match(example, /51 mg\/dL/);
    assert.match(example, /14\.2 U/);
  }
  assert.match(transcript, /נוסחה באפליקציה|composed locally/i);
  assert.match(secondTurn, /אכלתי מאוחר יותר|I ate later/);
  assert.match(secondTurn, /Nightscout.*2026-12-13/);
  assert.match(secondTurn, /gpt-5\.5/);
  assert.match(secondTurn, /(?:השרת|Server).*gpt-6\.3-astra/);
  assert.match(secondTurn, /(?:ספק|provider).*gpt-6\.2-sol/);
  assert.doesNotMatch(secondTurn, /פרופיל ברירת המחדל|default profile/i);
  if (width === 320) {
    await find('ai-chat-close').tap();
    await find('ai-new-chat').tap();
    await input.fill(question);
    await find('ai-send').tap();
    await approval.tap();
    await form.waitFor();
    await form.getByRole('button').nth(1).tap();
    await input.fill(extra);
    await find('ai-chat-follow-up-dismiss').tap();
    assert.equal(await form.count(), 0);
    assert.equal(await input.inputValue(), extra);
    assert.equal(await find('ai-chat-text-2').count(), 0);
  }
  assert.deepEqual(errors, []);
  await page.close();
  console.log(locale, width, 'weekly tips and follow-up passed');
}

async function exercise(browser, locale, width) {
  const {page, find, clipboard, errors, shot} = await openPreview(
    browser,
    locale,
    width,
  );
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
      for (const w of [390, 320]) {
        await exerciseTips(browser, locale, w);
      }
    }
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
