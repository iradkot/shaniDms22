export type AnswerBlockKind =
  | 'heading'
  | 'bullet'
  | 'step'
  | 'paragraph'
  | 'nextStep';

export interface AnswerBlock {
  readonly kind: AnswerBlockKind;
  /** Inline text. Only **bold** and [1] citations have a meaning here. */
  readonly text: string;
  /** The number the writer gave a step. */
  readonly step?: number;
}

const HEADING = /^#{1,6} +(.+)$/;
const BULLET = /^[-*•] +(.+)$/;
const STEP = /^(\d{1,2})[.)] +(.+)$/;
const BOLD_LINE = /^\*\*[^*]+\*\*$/;

const marks = (text: string) => text.split('**').length - 1;
const nextStep = /^(?:\*\*)?(?:next step|ה?צעד הבא)(?:\*\*)?\s*:\s*(.*)$/i;

function afterNextStep(line: string) {
  const match = nextStep.exec(line);
  if (!match) {
    return;
  }
  const rest = match[1]!.trim();
  // "**Next step:** text" and "**Next step: text**" leave one stray marker.
  return marks(rest) % 2
    ? rest.startsWith('**')
      ? rest.slice(2).trim()
      : rest.replace(/\*\*(?!.*\*\*)/, '').trim()
    : rest;
}

/** Turn a reply into the few shapes the chat can draw. Anything unfamiliar
 * stays a paragraph with its original wording, so nothing is ever hidden. */
export function parseAnswerBlocks(content: string): readonly AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  let open = false; // The last block accepts a following line.
  let lastStep = 0;
  let awaiting: string | undefined; // "Next step:" alone on its line.
  const add = (block: AnswerBlock) => blocks.push(block);
  for (const raw of content.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) {
      open = false;
      continue;
    }
    if (awaiting !== undefined) {
      awaiting = undefined;
      blocks.pop();
      add({kind: 'nextStep', text: line.replace(/^[-*•] +/, '')});
      open = false;
      continue;
    }
    const heading = HEADING.exec(line);
    const bullet = heading ? null : BULLET.exec(line);
    const step = heading || bullet ? null : STEP.exec(line);
    const body = (heading ?? bullet)?.[1] ?? line;
    const next = afterNextStep(body);
    if (next !== undefined) {
      if (next) {
        add({kind: 'nextStep', text: next});
      } else {
        awaiting = line;
        add({kind: 'paragraph', text: line});
      }
      open = false;
      continue;
    }
    if (heading || (line.length <= 124 && BOLD_LINE.test(line))) {
      add({kind: 'heading', text: body.replace(/\*\*/g, '')});
      open = false;
      lastStep = 0;
      continue;
    }
    if (bullet) {
      add({kind: 'bullet', text: body});
      open = true;
      continue;
    }
    // Only a list that counts up from 1. "14. May" remains a sentence.
    const number = Number(step?.[1]);
    if (step && (number === lastStep + 1 || number === 1)) {
      add({kind: 'step', text: step[2]!, step: number});
      lastStep = number;
      open = true;
      continue;
    }
    const previous = blocks[blocks.length - 1];
    if (open && previous) {
      if (previous.kind === 'paragraph' || /^\s{2,}/.test(raw)) {
        blocks[blocks.length - 1] = {
          ...previous,
          text: previous.text + '\n' + line,
        };
        continue;
      }
    }
    add({kind: 'paragraph', text: line});
    open = true;
  }
  return blocks;
}

/** Bold runs within one block. An unmatched marker is shown as written. */
export const inlineRuns = (text: string) => {
  if (!text.includes('**')) {
    return text ? [{text, bold: false}] : [];
  }
  return text
    .split(/(\*\*[^*\n]+\*\*)/g)
    .map((part, index) => ({
      text: index % 2 ? part.slice(2, -2) : part,
      bold: index % 2 === 1,
    }))
    .filter(run => run.text);
};

/** The same words without formatting, for the selection field. Line breaks
 * and labels are kept as written. */
export const plainAnswer = (content: string) =>
  content
    .replace(/^#{1,6} +/gm, '')
    .replace(/^[*-] +/gm, '• ')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1');
