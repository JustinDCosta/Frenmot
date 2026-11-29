// Small, safe Markdown renderer for assistant replies. Everything is
// escaped first; only a few tags are added back afterwards.

import { escapeHtml } from './util.js';

function inline(s) {
  return s
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>')
    .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
}

export function renderMarkdown(text) {
  const code = [];
  const src = String(text ?? '').replace(/```[a-z]*\n?([\s\S]*?)```/g, (_, body) => {
    code.push(body.replace(/\n$/, ''));
    return `\u0000${code.length - 1}\u0000`;
  });
  const html = escapeHtml(src)
    .split(/\n{2,}/)
    .map((block) => {
      const lines = block.split('\n').filter((l) => l.trim());
      if (!lines.length) return '';
      const codeMatch = block.trim().match(/^\u0000(\d+)\u0000$/);
      if (codeMatch) return `<pre><code>${escapeHtml(code[Number(codeMatch[1])])}</code></pre>`;
      if (lines.every((l) => /^\s*[-*•]\s+/.test(l))) {
        return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*•]\s+/, ''))}</li>`).join('')}</ul>`;
      }
      if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) {
        return `<ol>${lines.map((l) => `<li>${inline(l.replace(/^\s*\d+[.)]\s+/, ''))}</li>`).join('')}</ol>`;
      }
      if (lines.length === 1 && /^#{1,6}\s+/.test(lines[0])) {
        return `<p><strong>${inline(lines[0].replace(/^#{1,6}\s+/, ''))}</strong></p>`;
      }
      return `<p>${lines.map((l) => inline(l.replace(/^#{1,6}\s+/, ''))).join('<br>')}</p>`;
    })
    .join('');
  return html.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${escapeHtml(code[Number(i)])}</code>`);
}
