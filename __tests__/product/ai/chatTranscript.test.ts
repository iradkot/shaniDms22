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
});
