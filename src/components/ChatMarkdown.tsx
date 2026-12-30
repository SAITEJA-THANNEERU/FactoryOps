import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Components } from 'react-markdown';

interface ChatMarkdownProps {
  content: string;
}

const TABLE_SEPARATOR_RE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/;
const TABLE_ROW_RE = /^\s*\|.*\|\s*$/;
const PIPE_LINE_RE = /\|/;

function looksLikePureMarkdownTable(block: string): boolean {
  const lines = block
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.length > 0);
  if (lines.length < 3) return false;
  if (!PIPE_LINE_RE.test(lines[0])) return false;
  if (!TABLE_SEPARATOR_RE.test(lines[1])) return false;
  return lines.slice(2).every(l => PIPE_LINE_RE.test(l));
}

/**
 * Safely normalizes common escaped Markdown sequences returned by RAG/LLM pipelines
 * (e.g., `\*\*26 machines\*\*`, `1\. Item`, `\- Bullet`, `\| col \|`), unwraps pure
 * Markdown tables accidentally placed inside fenced code blocks, and ensures blank lines
 * around tables so GitHub Flavored Markdown parses them reliably.
 * Never interprets raw HTML.
 */
export function normalizeEscapedMarkdown(raw: string): string {
  if (!raw) return '';
  let text = raw.replace(/\r\n?/g, '\n');

  // 1. Unwrap pure Markdown tables mistakenly enclosed in fenced code blocks
  text = text.replace(
    /```(?:markdown|md|table|text|plain|)?[ \t]*\n([\s\S]*?)\n```/gi,
    (fullMatch, inner: string) => {
      const unescapedInner = inner.replace(/\\\|/g, '|');
      if (looksLikePureMarkdownTable(unescapedInner)) {
        return `\n\n${unescapedInner.trim()}\n\n`;
      }
      return fullMatch;
    }
  );

  // 2. Unescape Markdown formatting inside non-code regions
  const segments = text.split(/(```[\s\S]*?```)/g);
  const processedSegments = segments.map((segment, idx) => {
    // Odd indices are fenced code blocks — leave them untouched
    if (idx % 2 === 1) return segment;

    let s = segment;

    // Unescape double-asterisk and double-underscore bold delimiters
    s = s.replace(/\\\*\\\*/g, '**');
    s = s.replace(/\\_\\_/g, '__');

    // Unescape single escaped asterisk/dash bullets at line starts
    s = s.replace(/^(\s*)\\([*-])(\s+)/gm, '$1$2$3');

    // Unescape escaped ordered list dots at line starts: 1\. item
    s = s.replace(/^(\s*\d+)\\\.(\s+)/gm, '$1.$2');

    // Unescape escaped heading hashes at line starts: \### Heading
    s = s.replace(/^(\s*)\\(#{1,6})(\s+)/gm, '$1$2$3');

    // Unescape escaped pipes on lines that appear to be table rows or separators
    s = s
      .split('\n')
      .map(line => {
        if (line.includes('\\|')) {
          return line.replace(/\\\|/g, '|');
        }
        return line;
      })
      .join('\n');

    // Unescape escaped inline italic pairs: \*text\*
    s = s.replace(/\\\*([^*\n]+?)\\\*/g, '*$1*');

    // Unescape escaped inline backticks: \`code\`
    s = s.replace(/\\`([^`\n]+?)\\`/g, '`$1`');

    // Ensure blank lines exist before and after GFM tables so remark-gfm parses them
    // even when an LLM puts a sentence immediately above/below the table.
    const lines = s.split('\n');
    const out: string[] = [];
    let i = 0;

    while (i < lines.length) {
      const current = lines[i];
      const next = lines[i + 1];

      const isTableStart =
        next !== undefined &&
        PIPE_LINE_RE.test(current) &&
        TABLE_SEPARATOR_RE.test(next);

      if (isTableStart) {
        if (out.length > 0 && out[out.length - 1].trim() !== '') {
          out.push('');
        }
        out.push(current);
        out.push(next);
        i += 2;

        while (i < lines.length && lines[i].trim() !== '' && (TABLE_ROW_RE.test(lines[i]) || PIPE_LINE_RE.test(lines[i]))) {
          out.push(lines[i]);
          i++;
        }

        if (i < lines.length && lines[i].trim() !== '') {
          out.push('');
        }
        continue;
      }

      out.push(current);
      i++;
    }

    return out.join('\n');
  });

  return processedSegments.join('').replace(/\n{3,}/g, '\n\n');
}

const markdownComponents: Components = {
  p: ({ children }) => (
    <p className="leading-relaxed text-slate-800 break-words my-0">{children}</p>
  ),
  h1: ({ children }) => (
    <h1 className="text-sm font-bold text-[#191923] leading-snug pt-1.5 pb-0.5 border-b border-slate-200/80">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="text-[13px] font-bold text-[#191923] leading-snug pt-1.5 pb-0.5">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="text-[12.5px] font-bold text-slate-900 leading-snug pt-1">
      {children}
    </h3>
  ),
  h4: ({ children }) => (
    <h4 className="text-xs font-semibold text-slate-900 leading-snug pt-0.5">
      {children}
    </h4>
  ),
  h5: ({ children }) => (
    <h5 className="text-xs font-semibold text-slate-800 leading-snug">
      {children}
    </h5>
  ),
  h6: ({ children }) => (
    <h6 className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 leading-snug">
      {children}
    </h6>
  ),
  ul: ({ children }) => (
    <ul className="list-disc pl-5 space-y-1 text-slate-800 my-1">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="list-decimal pl-5 space-y-1 text-slate-800 my-1">{children}</ol>
  ),
  li: ({ children }) => (
    <li className="leading-relaxed break-words pl-0.5">{children}</li>
  ),
  strong: ({ children }) => (
    <strong className="font-semibold text-[#191923]">{children}</strong>
  ),
  em: ({ children }) => (
    <em className="italic text-slate-800">{children}</em>
  ),
  blockquote: ({ children }) => (
    <blockquote className="border-l-2 border-[#0E79B2]/60 bg-[#0E79B2]/5 pl-3 pr-2 py-1.5 rounded-r-lg text-slate-700 my-1.5">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="border-slate-200 my-2.5" />,
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-[#0E79B2] hover:text-[#0b5e8a] underline underline-offset-2 break-all"
    >
      {children}
    </a>
  ),
  table: ({ children }) => (
    <div className="my-2 w-full max-w-full overflow-x-auto rounded-xl border border-slate-200/90 bg-white shadow-2xs">
      <table className="w-full border-collapse text-left text-[12px] leading-snug">
        {children}
      </table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="bg-slate-100 border-b border-slate-200 text-slate-700">
      {children}
    </thead>
  ),
  tbody: ({ children }) => (
    <tbody className="divide-y divide-slate-100 bg-white">{children}</tbody>
  ),
  tr: ({ children }) => (
    <tr className="even:bg-slate-50/50 hover:bg-blue-50/35 transition-colors">
      {children}
    </tr>
  ),
  th: ({ children, style }) => (
    <th
      style={style}
      className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-700 whitespace-nowrap align-bottom border-r border-slate-200/70 last:border-r-0"
    >
      {children}
    </th>
  ),
  td: ({ children, style }) => (
    <td
      style={style}
      className="px-3 py-2 text-slate-800 align-top break-words min-w-[84px] max-w-[280px] border-r border-slate-100 last:border-r-0"
    >
      {children}
    </td>
  ),
  pre: ({ children }) => (
    <pre className="bg-slate-900 text-slate-100 rounded-lg p-3 overflow-x-auto text-[11px] font-mono leading-relaxed my-2 [&_code]:bg-transparent [&_code]:border-0 [&_code]:p-0 [&_code]:text-inherit [&_code]:text-[11px]">
      {children}
    </pre>
  ),
  code: ({ children }) => (
    <code className="px-1.5 py-0.5 rounded bg-slate-200/75 border border-slate-300/60 text-slate-900 font-mono text-[11px] break-words">
      {children}
    </code>
  )
};

export const ChatMarkdown: React.FC<ChatMarkdownProps> = ({ content }) => {
  const normalized = normalizeEscapedMarkdown(content);

  return (
    <div className="space-y-2 font-sans text-[13px] text-slate-800 break-words min-w-0 max-w-full overflow-hidden">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
        {normalized}
      </ReactMarkdown>
    </div>
  );
};
