/* eslint-env node, browser, es2022 */
// Uses synthetic data only. Start yarn web --host 127.0.0.1 --port 5176.
const assert = require('node:assert/strict');
const {mkdirSync, writeFileSync} = require('node:fs');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const url = process.env.DAILY_OVERVIEW_PREVIEW_URL || 'http://127.0.0.1:5176/daily-overview-preview.html';
const output = 'artifacts/daily-overview';
mkdirSync(output, {recursive: true});
const defaultOrder = ['ranges', 'glucoseWithMean', 'insulin', 'coverage'];
const pageOrder = page => page.getByTestId('daily-overview-content').locator(':scope > [data-testid^="daily-overview-card-"]').evaluateAll(nodes => nodes.map(node => node.dataset.testid.replace('daily-overview-card-', '')));
async function ready(page) { await page.getByTestId('daily-overview-content').waitFor(); }
async function noClipping(page, label) {
  const clipped = await page.getByTestId('daily-overview-view').locator('div').evaluateAll(nodes => nodes.filter(node => node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 2 && getComputedStyle(node).overflowX !== 'hidden').map(node => node.textContent.slice(0, 80)));
  assert.deepEqual(clipped, [], `${label}: visible content must fit`);
}
async function checkTodayLabel(page) {
  const label = page.getByTestId('daily-overview-today-label');
  assert(await label.evaluate(node => node.scrollWidth <= node.clientWidth + 1 && node.clientHeight < 30), 'Today must fit on a single line');
}
async function checkDayNavigation(page) {
  const byId = id => page.getByTestId(`daily-overview-${id}`);
  await page.addInitScript(() => {
    window.previewLoads = {overview: [], history: [], aborted: []};
    window.addEventListener('preview-day-load', ({detail: {kind, day}}) => window.previewLoads[kind].push(day));
  });
  const loads = () => page.evaluate(() => window.previewLoads);
  const frames = () => page.getByTestId(/^daily-overview-(card|placeholder)-/).evaluateAll(cards =>
    cards.map(card => {
      const {x, y, width, height} = card.getBoundingClientRect();
      return {x, y, width, height};
    }));
  const dateOffset = () => byId('date-transition').evaluate(node => {
    const clip = node.parentElement;
    if (getComputedStyle(clip).overflowX !== 'hidden' || clip.contains(document.querySelector('[data-testid="daily-overview-today-label"]'))) {
      throw new Error('The moving date must have its own clipped viewport');
    }
    const transform = getComputedStyle(node).transform;
    return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m41;
  });
  const arcs = () => byId('range-visual-ring').locator('circle[stroke-dasharray]').evaluateAll(nodes =>
    nodes.map(node => [parseFloat(node.getAttribute('stroke-dasharray')), Number(node.getAttribute('stroke-dashoffset'))]));
  const between = (from, current, to) => {
    assert.equal(current.length, from.length);
    current.forEach((arc, i) => arc.forEach((value, j) => {
      const start = from[i][j], end = to[i][j];
      if (start === end) {
        assert.equal(value, end);
        return;
      }
      const progress = (value - start) / (end - start);
      assert(progress > 0 && progress < 1, 'Arc lengths and boundaries interpolate without snapping');
    }));
  };
  const heroMotion = () => byId('tir-hero').evaluate(node => {
    const wrapper = node.closest('[data-testid="daily-overview-tir-value-motion"]');
    const {opacity, transform} = getComputedStyle(wrapper || node);
    return [Number(opacity), transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42];
  });
  // Freeze the synthetic network timers so UI assertions never race a response.
  await page.clock.install({time: new Date('2026-09-28T10:55:00Z')});
  await page.clock.pauseAt(new Date('2026-09-28T10:56:00Z'));
  await page.emulateMedia({reducedMotion: 'no-preference'});
  for (const [locale, width] of [['he', 320], ['he', 390], ['en', 320], ['en', 390]]) {
    await page.setViewportSize({width, height: 844});
    await page.goto(`${url}?scenario=slow-days&locale=${locale}`);
    await byId('placeholders').waitFor();
    await page.clock.runFor(1700);
    assert.equal(await byId('mean').innerText(), '128');
    const today = await arcs();
    assert.equal(today.length, 3);
    const fixed = await frames();
    assert.equal(fixed.length, defaultOrder.length);
    const previousDirection = locale === 'he' ? 1 : -1;
    for (const [button, day] of [['previous', 27], ['previous', 26], ['next', 27], ['previous', 26]]) {
      await byId(button).click();
      assert.match(await byId('selected-day').innerText(), new RegExp(`\\b${day}\\b`), 'Each tap updates the date without advancing the clock');
      assert.equal(await byId('loading').count(), 0);
      assert.equal(await byId('placeholders').getByTestId(/^daily-overview-placeholder-/).count(), defaultOrder.length);
      assert.equal(await byId('mean').count(), 0, 'Do not show values from a different date');
      assert.equal(Math.sign(await dateOffset()), button === 'previous' ? previousDirection : -previousDirection);
      assert.deepEqual(await frames(), fixed, 'The placeholder cards stay in position');
      await page.clock.runFor(70);
      assert.deepEqual(await loads(), {overview: [28], history: [28], aborted: []}, 'Keep both data sources idle while tapping');
    }
    await page.clock.runFor(180);
    assert.deepEqual(await loads(), {overview: [28, 26], history: [28], aborted: []}, 'Only the final day starts loading, with history waiting for live data');
    await page.clock.runFor(1000);
    // Let React commit the low-priority summary before advancing its animation.
    await byId('mean').waitFor();
    assert.equal(await byId('mean').innerText(), '126');
    await page.clock.runFor(600);
    assert.deepEqual(await loads(), {overview: [28, 26], history: [28, 26], aborted: []}, 'Skip intermediate dates in both sources');
    const earlier = await arcs();
    assert.equal(earlier.length, today.length);
    assert.notDeepEqual(earlier, today);
    assert.equal(await dateOffset(), 0);
    assert(await byId('selected-day').evaluate(label => label.scrollWidth <= label.clientWidth + 1 &&
      label.scrollHeight <= label.clientHeight + 1), 'The settled date must fit without truncation');
    assert.deepEqual(await frames(), fixed);
    await byId('today').click();
    assert.match(await byId('selected-day').innerText(), /\b28\b/);
    assert.equal(Math.sign(await dateOffset()), -previousDirection, 'Returning to today reverses the date slide');
    assert.equal(await byId('mean').innerText(), '128', 'A warm day renders immediately without flashing placeholders');
    assert.equal(await byId('placeholders').count(), 0);
    assert.deepEqual((await loads()).overview, [28, 26], 'The cached day does not start network work on tap');
    assert.equal(await byId('tir-hero').innerText(), '83%', 'Show the real TIR immediately, never an interpolated number');
    await page.clock.runFor(64);
    const [opacity, y] = await heroMotion();
    assert(opacity > 0 && opacity < 1 && y > 0, 'Only the new value fades and lifts into place');
    await page.clock.runFor(136);
    await byId('refreshing').waitFor();
    assert.equal(await byId('placeholders').count(), 0);
    assert.equal(await byId('mean').innerText(), '128', 'Cached values are visible before revalidation');
    await page.clock.runFor(100);
    assert.deepEqual(await frames(), fixed, 'No card slides or jumps during the ring animation');
    assert.deepEqual(await heroMotion(), [1, 0]);
    between(earlier, await arcs(), today);
    await page.clock.runFor(700);
    assert.equal(await dateOffset(), 0);
    assert.deepEqual(await arcs(), today, 'Ring settles exactly on the saved percentages');
    await page.clock.runFor(300);
    await byId('refreshing').waitFor({state: 'hidden'});
    assert.equal(await byId('mean').innerText(), '128');
    assert.deepEqual(await arcs(), today, 'Identical live data does not restart the ring animation');

    // Let the slow 27th actually start, then select the faster cached 26th.
    await byId('previous').click();
    await page.clock.runFor(400);
    assert.equal((await loads()).overview.at(-1), 27);
    await byId('previous').click();
    assert.match(await byId('selected-day').innerText(), /\b26\b/);
    await page.clock.runFor(200);
    await byId('refreshing').waitFor();
    await page.clock.runFor(1200);
    await byId('refreshing').waitFor({state: 'hidden'});
    assert.equal(await byId('mean').innerText(), '126');
    await page.clock.runFor(1000);
    assert.equal(await byId('mean').innerText(), '126', 'The late response for the 27th is ignored');
    assert.deepEqual((await loads()).aborted, [27], 'A new selection cancels the pending day request');
    assert(!(await loads()).history.includes(27), 'No history for an abandoned day');
    assert.deepEqual(await arcs(), earlier);
  }

  // Warm the adjacent day, then reverse a cached transition before the next read.
  const previous = await arcs();
  await byId('next').click();
  await page.clock.runFor(220);
  assert.equal((await loads()).overview.at(-1), 27);
  await page.clock.runFor(2100);
  await byId('mean').waitFor();
  await page.clock.runFor(600);
  const start = await arcs();
  await byId('previous').click();
  assert.equal(await byId('tir-hero').innerText(), '50%');
  await page.clock.runFor(96);
  const interrupted = await arcs();
  between(start, interrupted, previous);
  await byId('next').click();
  assert.equal(await byId('tir-hero').innerText(), '67%');
  assert.deepEqual(await arcs(), interrupted, 'A reversal starts at the exact visible frame');
  await page.clock.runFor(80);
  between(interrupted, await arcs(), start);
  await page.clock.runFor(500);
  assert.deepEqual(await arcs(), start, 'Interrupted motion lands on the exact cached geometry');
  assert.deepEqual(await heroMotion(), [1, 0]);

  await page.emulateMedia({reducedMotion: 'reduce'});
  await page.goto(`${url}?scenario=slow-days&restore`);
  await byId('placeholders').waitFor();
  await page.clock.runFor(1100);
  await ready(page);
  await page.reload();
  await byId('refreshing').waitFor();
  assert.equal(await byId('mean').innerText(), '128', 'Restore the saved day before the network resolves after reload');
  await page.clock.runFor(1100);
  await byId('refreshing').waitFor({state: 'hidden'});
  const today = await arcs();
  await byId('previous').click();
  await page.clock.runFor(200);
  assert.equal((await loads()).overview.at(-1), 27);
  await page.clock.runFor(2100);
  await byId('mean').waitFor();
  assert.equal(await byId('mean').innerText(), '127');
  assert.notDeepEqual(await arcs(), today);
  await byId('today').click();
  assert.equal(await dateOffset(), 0, 'Reduced motion keeps the date still');
  assert.equal(await byId('tir-hero').innerText(), '83%');
  assert.deepEqual(await heroMotion(), [1, 0], 'Reduced motion leaves the new value fully visible');
  assert.deepEqual(await arcs(), today, 'Reduced motion skips the animation on the first frame');
  await page.clock.runFor(200);
  await byId('refreshing').waitFor();
  assert.deepEqual(await arcs(), today, 'Reduced motion applies the new arcs when the summary is shown');
}
async function touchDrag(page, cdp, id, endY, {hold = 0, cancel = false} = {}) {
  const handle = page.getByTestId(`daily-overview-drag-${id}`);
  const box = await handle.boundingBox();
  assert(box, 'Drag handle is visible');
  const point = {x: box.x + box.width / 2, y: box.y + box.height / 2};
  assert(await handle.evaluate((node, coordinate) =>
    document.elementFromPoint(coordinate.x, coordinate.y) === node, point),
    'Touch must start on the visible drag handle');
  await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [point]});
  for (let step = 1; step <= 14; step++) {
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x: point.x, y: point.y + (endY - point.y) * step / 14}]});
    await page.waitForTimeout(16);
  }
  if (hold) { await page.waitForTimeout(hold); }
  await cdp.send('Input.dispatchTouchEvent', {type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: []});
  await page.waitForTimeout(200);
}
(async () => {
  const browser = await chromium.launch({headless: true, ...(process.env.BROWSER_EXECUTABLE ? {executablePath: process.env.BROWSER_EXECUTABLE} : {channel: process.env.BROWSER_CHANNEL || 'chrome'})});
  const context = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const cdp = await context.newCDPSession(page);
  const report = [];
  try {
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({width, height: 844});
      await page.goto(url);
      await ready(page);
      await checkTodayLabel(page);
      await noClipping(page, `view ${width}`);
      assert.equal(await page.getByTestId('daily-overview-insulin-basal').innerText(), '7.35 U');
      assert.deepEqual(await pageOrder(page), defaultOrder);
      await page.screenshot({path: `${output}/view-${width}.png`});
      if (width === 320) {
        await page.getByTestId('daily-overview-previous').click();
        await ready(page);
        await checkTodayLabel(page);
        assert.equal(await page.getByTestId('daily-overview-today-label').innerText(), 'חזרה להיום');
        await noClipping(page, 'past date');
        await page.getByTestId('daily-overview-today').click();
        await ready(page);
      }
      for (const id of ['range', 'insulin', 'coverage']) {
        await page.getByTestId(`daily-overview-${id}-details`).click();
        const sheet = page.getByTestId('daily-overview-sheet');
        await sheet.waitFor();
        if (id === 'insulin') {
          await page.getByTestId('daily-overview-compare-week').click();
          await page.getByTestId('daily-overview-comparison-week').waitFor();
        }
        assert(await sheet.evaluate(node => node.scrollWidth <= node.clientWidth + 1), `${id} fits at ${width}px`);
        await page.getByTestId('daily-overview-close').click();
        await sheet.waitFor({state: 'hidden'});
      }
      await page.getByTestId('daily-overview-customize').click();
      for (const style of ['ring', 'bar', 'list']) {
        await page.getByTestId(`daily-overview-style-${style}`).click();
        assert.equal(await page.getByTestId('daily-overview-card-ranges').getByTestId(`daily-overview-range-visual-${style}`).count(), 1);
        await noClipping(page, `editor ${width} ${style}`);
      }
      await page.getByTestId('daily-overview-style-ring').click();
      await page.screenshot({path: `${output}/editor-${width}.png`});
      await page.getByTestId('daily-overview-cancel').click();
      report.push(`RTL view/editor, all three styles fit at ${width}px`);
    }
    await page.setViewportSize({width: 390, height: 844});
    await page.goto(url);
    await ready(page);
    await page.getByTestId('daily-overview-customize').click();
    await page.getByTestId('daily-overview-style-bar').click();
    const viewport = page.getByTestId('daily-overview-reorder-list');
    await viewport.scrollIntoViewIfNeeded();
    const bounds = await viewport.boundingBox();
    assert(bounds);
    const beforeScroll = await page.getByTestId('daily-overview-view').evaluate(node => node.scrollTop);
    await touchDrag(page, cdp, 'ranges', bounds.y + bounds.height - 10, {hold: 1000});
    assert.deepEqual(await pageOrder(page), ['glucoseWithMean', 'insulin', 'coverage', 'ranges']);
    assert.equal(await page.getByTestId('daily-overview-view').evaluate(node => node.scrollTop), beforeScroll, 'Dragging handle must not scroll the outer page');
    assert((await viewport.evaluate(node => node.scrollTop)) > 100, 'A held finger autoscrolls the inner list');
    await page.screenshot({path: `${output}/touch-reordered.png`});
    await page.getByTestId('daily-overview-save').click();
    await page.getByTestId('daily-overview-customize').waitFor();
    await page.reload();
    await ready(page);
    assert.deepEqual(await pageOrder(page), ['glucoseWithMean', 'insulin', 'coverage', 'ranges']);
    assert.equal(await page.getByTestId('daily-overview-range-visual-bar').count(), 1);
    report.push('Real touch drag moves first to last with edge autoscroll; saves across reload');

    await page.getByTestId('daily-overview-customize').click();
    await viewport.scrollIntoViewIfNeeded();
    const cancellationBounds = await viewport.boundingBox();
    await touchDrag(page, cdp, 'mean', cancellationBounds.y + 250, {cancel: true});
    assert.deepEqual(await pageOrder(page), ['glucoseWithMean', 'insulin', 'coverage', 'ranges']);
    await page.getByTestId('daily-overview-drag-mean').focus();
    await page.keyboard.press('ArrowDown');
    assert.deepEqual(await pageOrder(page), ['glucose', 'mean', 'insulin', 'coverage', 'ranges']);
    await page.getByTestId('daily-overview-cancel').click();
    assert.deepEqual(await pageOrder(page), ['glucoseWithMean', 'insulin', 'coverage', 'ranges']);
    report.push('Touch cancellation, keyboard reordering and Cancel preserve the saved design');

    for (const scenario of ['empty', 'partial', 'estimated-basal', 'cached']) {
      await page.goto(`${url}?scenario=${scenario}`);
      await ready(page);
      await noClipping(page, scenario);
      if (scenario === 'estimated-basal') {
        assert.equal(await page.getByTestId('daily-overview-insulin-estimated-basal').innerText(), '6.25 U');
        assert.equal(await page.getByTestId('daily-overview-insulin-basal').innerText(), '2.1 U');
        assert.equal(await page.getByTestId('daily-overview-insulin-bolus').innerText(), '—');
        assert.equal(await page.getByTestId('daily-overview-insulin-total').count(), 0);
      }
      if (scenario === 'cached') {
        assert.match(await page.getByTestId('daily-overview-glucose-freshness').innerText(), /סוכר שמור/);
      }
      if (scenario === 'empty') {
        assert.equal(await page.getByTestId('daily-overview-insulin-total').count(), 0);
        assert.equal(await page.getByTestId('daily-overview-range-visual-ring').count(), 0);
      }
      await page.screenshot({path: `${output}/${scenario}.png`});
    }
    await page.setViewportSize({width: 320, height: 844});
    await page.goto(`${url}?locale=en`);
    await checkTodayLabel(page);
    await ready(page);
    await noClipping(page, 'English');
    await page.getByTestId('daily-overview-customize').click();
    await page.getByTestId('daily-overview-reset').click();
    await page.getByTestId('daily-overview-save').click();
    await page.getByTestId('daily-overview-customize').waitFor();
    assert.deepEqual(await pageOrder(page), defaultOrder);
    await page.setViewportSize({width: 390, height: 844});
    await page.goto(`${url}?scenario=estimated-basal`);
    await ready(page);
    await page.screenshot({path: `${output}/estimated-ring.png`});
    await checkDayNavigation(page);
    report.push('Rapid date taps respond immediately and skip intermediate summary and history requests');
    report.push('RTL and LTR day navigation keeps cards fixed, slides the date and animates TIR arcs');
    report.push('Reversing a cached day retains ring geometry and immediately shows the selected TIR value');
    report.push('Reduced motion, late responses and cached days on return and reload');
    assert.deepEqual(errors, [], 'No browser runtime errors');
    report.push('Empty/partial data, English, reset and no browser runtime errors');
    writeFileSync(`${output}/verification.json`, JSON.stringify({passed: true, checks: report, physicalDeviceFrameRateMeasured: false}, null, 2));
    console.log(report.join('\n'));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
