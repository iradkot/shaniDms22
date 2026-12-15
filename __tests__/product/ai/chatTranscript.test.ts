import {formatChatTranscript} from 'app/product/ai/chatTranscript';

describe('chat transcript', () => {
  it('keeps numbered questions, replies, their checks and the original citation numbers in order', () => {
    const source = {
      visibleContext: 'private',
      draft: 'unsent',
      messages: [
        {role: 'user', content: 'שורה ראשונה\nשורה שנייה'},
        {
          role: 'assistant',
          content: '**תשובה** [2]',
          answeredAt: 1797253200000,
          checks: [
            'Nightscout · 2026-12-12',
            'token=secret',
            'https://private.net',
            'אישור לא ניתן',
          ],
          sources: [
            {title: 'Internal', url: 'https://localhost/secret'},
            {title: 'Public', url: 'https://example.org/guide?page=2'},
            {title: 'Signed', url: 'https://example.org/?%74oken=secret'},
          ],
        },
        {role: 'user', content: 'והיום?'},
        {role: 'assistant', content: 'אין נתונים.'},
      ],
    } as const;
    const result = formatChatTranscript(source, 'he');
    expect(result).toContain('שאלה 1\nשורה ראשונה\nשורה שנייה\n\nתשובה 1 · ');
    expect(result).toContain(
      '**תשובה** [2]\n\nמה נבדק\n• Nightscout · 2026-12-12\n• אישור לא ניתן',
    );
    expect(result).toContain(
      'מקורות\n[2] Public\nhttps://example.org/guide?page=2\n\nשאלה 2\nוהיום?\n\nתשובה 2\nאין נתונים.',
    );
    expect(result).toContain('פירוט הבדיקות לא נשמר');
    expect(result).not.toMatch(/private|unsent|secret|Internal|Signed/);
  });

  it('identifies partial history and missing details without inventing an earlier question', () => {
    const result = formatChatTranscript(
      {
        truncated: true,
        messages: [
          {role: 'assistant', content: 'First retained message.'},
          {role: 'user', content: 'More?'},
          {
            role: 'assistant',
            content: 'Second.',
            checks: ['Web search unavailable'],
          },
        ],
      },
      'en',
    );
    expect(result).toContain('no longer available in history.');
    expect(result).not.toContain('Question 1');
    expect(result).toContain(
      'Answer 1\nFirst retained message.\n\nCheck details were not saved',
    );
    expect(result).toContain(
      'Question 2\nMore?\n\nAnswer 2\nSecond.\n\nWhat was checked\n• Web search unavailable',
    );
    expect(formatChatTranscript({messages: []}, 'en')).toBe('');
  });

  const span = '2026-01-08 – 2026-01-14';
  const prior = '2026-01-01 – 2026-01-07';
  const summary = 'Nightscout · Matched hours · ' + span;
  const periods = [
    summary,
    'Target 70–160 mg/dL',
    'CGM coverage 89%',
    'Below 70 6%',
    'Below 54 2%',
    'In range 65%',
    'vs ' + prior,
    'CGM coverage 93%',
    'Below 70 5%',
    'Below 54 1%',
    'In range 74%',
  ].join(' · ');

  it('groups measurements under each source without losing dates, limits or values', () => {
    const follow =
      'Follow-up · Nightscout · Hourly glucose, carbs and boluses · 2026-01-11';
    const checks = [
      periods,
      follow +
        ' · Estimated insulin 25.49 U · Recorded boluses 10 U · Partial records · Basal coverage 15%',
      'Answer model · fixture',
    ];
    const content = formatChatTranscript(
      {messages: [{role: 'assistant', content: 'Example.', checks}]},
      'en',
    );
    expect(content).toContain(
      '• ' + summary + '\n  Target 70–160 mg/dL · CGM coverage 89%',
    );
    expect(content).toContain('\n  vs ' + prior + '\n  CGM coverage 93%');
    expect(content).toContain('• ' + follow + '\n  Estimated insulin 25.49 U');
    expect(content.replace(/\n {2}/g, ' · ')).toContain(
      '• ' + checks.join('\n• '),
    );
    expect(content).not.toContain('Time below 70 mg/dL from');
  });

  it('exports the matching time band independently of full-day values and assistant prose', () => {
    const comparison = {
      targetMin: 70,
      targetMax: 160,
      current: {
        startDate: '2026-01-08',
        endDate: '2026-01-14',
        below70: 6,
        below54: 2,
        inTarget: 65,
      },
      previous: {
        startDate: '2026-01-01',
        endDate: '2026-01-07',
        below70: 5,
        below54: 1,
        inTarget: 74,
      },
      window: {hours: '12:00–16:00', current: 4.75, previous: 0},
    };
    const message = {
      role: 'assistant',
      content: 'Example 12:00–16:00',
      checks: [periods],
      comparison,
    } as const;
    const en = formatChatTranscript({messages: [message]}, 'en');
    expect(en).toContain(
      'Time below 70 mg/dL from 12:00 to 16:00\n  ' +
        span +
        ' · 4.75%\n  ' +
        prior +
        ' · 0%',
    );
    const he = formatChatTranscript({messages: [message]}, 'he');
    expect(he).toContain(
      'בין 12:00 ל־16:00\n  מ־2026-01-08 עד 2026-01-14 · 4.75%\n  מ־2026-01-01 עד 2026-01-07 · 0%',
    );
    const corrupt = {
      ...comparison,
      window: {...comparison.window, previous: Infinity},
    };
    const invalid = formatChatTranscript(
      {messages: [{...message, comparison: corrupt}]},
      'en',
    );
    expect(invalid).not.toMatch(/Time below 70 mg\/dL from|Infinity|4.75%/);
  });
});
