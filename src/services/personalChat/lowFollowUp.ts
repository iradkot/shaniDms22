// Replies are editable drafts. A statement about a past event is not a
// standing preference, permission to save it, or a request for more reads.
export const lowFollowUp = {
  he: {
    question: 'הרגשת את הירידות האלה בזמן שהן קרו?',
    replies: ['כן, הרגשתי', 'לא הרגשתי אותן', 'רק חלק מהן'],
  },
  en: {
    question: 'Did you feel these lows as they happened?',
    replies: ['Yes, I felt them', 'I did not feel them', 'Only some'],
  },
};

export function isLowQuestion(question: string, he: boolean) {
  return he
    ? /^(?:האם )?הרגשת את הירידות האלה(?: בזמן שהן קרו)?\?$/.test(question)
    : /^Did you feel these lows(?: as they happened)?\?$/i.test(question);
}

export function isLowReply(
  previous: string | undefined,
  text: string,
  he: boolean,
) {
  const last = previous
    ?.replace(/\*\*/g, '')
    .trim()
    .split(/[!.\n]/)
    .pop()
    ?.trim();
  if (!last || !isLowQuestion(last, he)) {
    return false;
  }
  const reply = text.replace(/[.!]+$/, '').toLowerCase();
  return lowFollowUp[he ? 'he' : 'en'].replies.some(
    label => label.toLowerCase() === reply,
  );
}
