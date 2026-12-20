import { parseWikiLink } from './note-links.js';

const openBracket = 91;
const closeBracket = 93;
const backslash = 92;

export const wikiMarkdown = {
  defineNodes: ['WikiLink', 'WikiTarget', 'WikiAlias'],
  parseInline: [{
    name: 'WikiLink',
    before: 'Link',
    parse(context, next, start) {
      if (next !== openBracket || context.char(start + 1) !== openBracket) return -1;

      for (let position = start + 2; position < context.end; position++) {
        const code = context.char(position);
        if (code === backslash) {
          const following = context.char(position + 1);
          if (following === backslash || following === openBracket || following === closeBracket || following === 124) {
            position++;
          }
          continue;
        }
        if (code === openBracket || code === 10 || code === 13) return -1;
        if (code !== closeBracket) continue;
        if (context.char(position + 1) !== closeBracket) return -1;

        const end = position + 2;
        const parsed = parseWikiLink(context.slice(start, end));
        if (!parsed) return -1;
        const separator = parsed.aliasOffset < 0 ? position : start + parsed.aliasOffset;
        const parts = [context.elt('WikiTarget', start + 2, separator)];
        if (separator + 1 < position) parts.push(context.elt('WikiAlias', separator + 1, position));
        return context.addElement(context.elt('WikiLink', start, end, parts));
      }

      return -1;
    },
  }],
};
