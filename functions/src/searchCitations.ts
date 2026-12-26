import {
  isPublicCitationUrl,
  type PublicSearchResult,
} from './shared/publicSearch';

const records = (values: unknown): Record<string, unknown>[] =>
  Array.isArray(values)
    ? values.filter(
        value =>
          typeof value === 'object' && value !== null && !Array.isArray(value),
      )
    : [];

/** Only structured, attributed evidence from a completed web search.
 * An apparent Markdown citation in model-generated prose is never a source. */
export const searchCitations = (
  response: Record<string, unknown>,
): PublicSearchResult | null => {
  const output = records(response.output);
  if (
    response.status !== 'completed' ||
    !output.some(
      item => item.type === 'web_search_call' && item.status === 'completed',
    )
  ) {
    return null;
  }
  const sources: {title: string; url: string}[] = [];
  const texts: string[] = [];
  for (const message of output) {
    if (message.type !== 'message' || message.role !== 'assistant') {
      continue;
    }
    for (const part of records(message.content)) {
      if (
        part.type !== 'output_text' ||
        typeof part.text !== 'string' ||
        !part.text.trim()
      ) {
        continue;
      }
      const cited = new Set<number>();
      for (const {type, url, title} of records(part.annotations)) {
        if (type !== 'url_citation' || !isPublicCitationUrl(url)) {
          continue;
        }
        let index = sources.findIndex(source => source.url === url);
        if (index < 0) {
          if (sources.length >= 6) {
            continue;
          }
          const label =
            typeof title === 'string'
              ? title
                  .replace(
                    /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,
                    ' ',
                  )
                  .trim()
              : '';
          index =
            sources.push({
              title: label.slice(0, 200) || new URL(url).hostname,
              url,
            }) - 1;
        }
        cited.add(index + 1);
      }
      if (!cited.size) {
        continue;
      }
      // Number only URLs from annotations. Plain-text results still carry
      // the references that apply to their enclosing response part.
      const text = part.text
        .replace(
          /\[[^\]\n]{0,500}\]\((https?:\/\/[^)\s]+)\)/gi,
          (_match, url) => {
            const number = sources.findIndex(source => source.url === url) + 1;
            return cited.has(number) ? `[${number}]` : '';
          },
        )
        .replace(/https?:\/\/\S+/gi, '')
        .trim();
      const missing = [...cited]
        .map(n => `[${n}]`)
        .filter(marker => !text.includes(marker));
      if (text) {
        texts.push([text, ...missing].join(' '));
      }
    }
  }
  const text = texts.join('\n').slice(0, 8_000);
  return text && sources.length ? {text, sources} : null;
};
