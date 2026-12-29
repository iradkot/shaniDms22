import {
  inlineRuns,
  parseAnswerBlocks,
  plainAnswer,
} from '../../src/product/ai/chatAnswerBlocks';

it('reads mixed Hebrew, numbers and English as headings, bullets and a next step', () => {
  expect(
    parseAnswerBlocks(
      '**ירידות בין 22:00 ל־24:00**\n\n- **12.5%** מהזמן מתחת ל־70 mg/dL\n* ב־3 מתוך 7 ימים\n\nהסיבה לא ברורה.\n\nצעד הבא: לפתוח את הערב של 13/12 ב־Loop.',
    ),
  ).toEqual([
    {kind: 'heading', text: 'ירידות בין 22:00 ל־24:00'},
    {kind: 'bullet', text: '**12.5%** מהזמן מתחת ל־70 mg/dL'},
    {kind: 'bullet', text: 'ב־3 מתוך 7 ימים'},
    {kind: 'paragraph', text: 'הסיבה לא ברורה.'},
    {kind: 'nextStep', text: 'לפתוח את הערב של 13/12 ב־Loop.'},
  ]);
});

it('numbers only a list that counts up from one', () => {
  expect(
    parseAnswerBlocks('1. Open Tuesday\n2) Read the log\n   near 22:00'),
  ).toEqual([
    {kind: 'step', text: 'Open Tuesday', step: 1},
    {kind: 'step', text: 'Read the log\nnear 22:00', step: 2},
  ]);
  for (const text of [
    '32.4 units were recorded',
    '14. December had no data',
    '-3 mg/dL change',
    '70 - 180 mg/dL',
  ]) {
    expect(parseAnswerBlocks(text)).toEqual([{kind: 'paragraph', text}]);
  }
});

it('accepts the ways a writer marks the next step, and nothing similar', () => {
  for (const line of [
    'Next step: open **Tuesday**',
    '**Next step:** open **Tuesday**',
    '**Next step**: open **Tuesday**',
    '- Next step: open **Tuesday**',
    'Next step:\nopen **Tuesday**',
  ]) {
    expect(parseAnswerBlocks(line)).toEqual([
      {kind: 'nextStep', text: 'open **Tuesday**'},
    ]);
  }
  expect(parseAnswerBlocks('**צעד הבא: לבדוק יומן**')).toEqual([
    {kind: 'nextStep', text: 'לבדוק יומן'},
  ]);
  expect(parseAnswerBlocks('The next step: unknown')[0]?.kind).toBe(
    'paragraph',
  );
  expect(parseAnswerBlocks('Next step:')).toEqual([
    {kind: 'paragraph', text: 'Next step:'},
  ]);
});

it('keeps unfamiliar syntax and line breaks as written', () => {
  const text = '| a | b |\n> quote **open\n`code`';
  expect(parseAnswerBlocks(text)).toEqual([{kind: 'paragraph', text}]);
  expect(inlineRuns('a **b** c **d')).toEqual([
    {text: 'a ', bold: false},
    {text: 'b', bold: true},
    {text: ' c **d', bold: false},
  ]);
  expect(parseAnswerBlocks(' \n\r\n')).toEqual([]);
});

it('offers the whole answer as plain text for selection', () => {
  expect(plainAnswer('## נתונים\n- **סיכום** 32.4 [1]\n\nצעד הבא: יומן')).toBe(
    'נתונים\n• סיכום 32.4 [1]\n\nצעד הבא: יומן',
  );
});
