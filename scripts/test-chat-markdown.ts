import assert from 'assert';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatMarkdown, normalizeEscapedMarkdown } from '../src/components/ChatMarkdown.tsx';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`[PASS] ${name}`);
  } catch (err: unknown) {
    failed += 1;
    console.error(`[FAIL] ${name}`);
    console.error('  ', err instanceof Error ? err.message : err);
  }
}

console.log('=== FACTORYOPS AI COPILOT MARKDOWN & TABLE RENDERING TESTS ===');

test('Renders exact user-reported GFM incident table as real HTML table (zero raw pipes)', () => {
  const input = [
    '| Incident ID | Machine ID | Machine Name | Severity |',
    '|-------------|------------|--------------|----------|',
    '| INC-2026-8924 | M013 | M013 | Medium |',
    '| INC-0106 | M002 | Vertical Machining Center 01 | High |'
  ].join('\n');

  const html = renderToStaticMarkup(React.createElement(ChatMarkdown, { content: input }));
  assert.ok(html.includes('<table'), 'Must render <table>');
  assert.ok(html.includes('<thead'), 'Must render <thead>');
  assert.ok(html.includes('<tbody'), 'Must render <tbody>');
  assert.ok(html.includes('<th'), 'Must render <th>');
  assert.ok(html.includes('<td'), 'Must render <td>');
  assert.ok(html.includes('overflow-x-auto'), 'Table must be wrapped in overflow-x-auto');
  assert.ok(html.includes('INC-2026-8924'), 'Must preserve INC-2026-8924');
  assert.ok(html.includes('INC-0106'), 'Must preserve INC-0106');
  assert.ok(html.includes('Vertical Machining Center 01'), 'Must preserve machine name');
  assert.ok(html.includes('Medium') && html.includes('High'), 'Must preserve severities');
  assert.ok(!html.includes('|-------------|'), 'Must not render raw separator row');
  assert.ok(!html.includes('| INC-2026-8924 |'), 'Must not render raw pipe row');
});

test('Unwraps pure Markdown table accidentally wrapped inside fenced code block', () => {
  const input = [
    'Here are the open incidents:',
    '```markdown',
    '| Incident ID | Machine ID | Status |',
    '|-------------|------------|--------|',
    '| INC-0083 | M005 | Investigating |',
    '```'
  ].join('\n');

  const html = renderToStaticMarkup(React.createElement(ChatMarkdown, { content: input }));
  assert.ok(html.includes('<table'), 'Code-fenced pure table must unwrap to <table>');
  assert.ok(html.includes('INC-0083') && html.includes('M005') && html.includes('Investigating'));
  assert.ok(!html.includes('<pre'), 'Should not leave pure table inside <pre>');
});

test('Parses table immediately following/preceding sentences without blank lines', () => {
  const input = [
    'Summary of recent work orders:',
    '| WO ID | Machine | Technician | Due Date |',
    '| --- | --- | --- | --- |',
    '| WO-101 | M001 | Ramesh Varma | 2026-10-31 |',
    'Please prioritize overdue items.'
  ].join('\n');

  const html = renderToStaticMarkup(React.createElement(ChatMarkdown, { content: input }));
  assert.ok(html.includes('<table'), 'Table without blank lines must parse as <table>');
  assert.ok(html.includes('Summary of recent work orders:'));
  assert.ok(html.includes('Please prioritize overdue items.'));
  assert.ok(html.includes('Ramesh Varma') && html.includes('2026-10-31'));
});

test('Normalizes escaped pipes and escaped Markdown delimiters from LLM output', () => {
  const input = [
    '\\### Maintenance Summary',
    'Found \\*\\*28 machines\\*\\* active.',
    '\\| ID \\| Status \\| Date \\|',
    '\\| --- \\| --- \\| --- \\|',
    '\\| M013 \\| Running \\| 2026-10-30 08:41:34 \\|'
  ].join('\n');

  const html = renderToStaticMarkup(React.createElement(ChatMarkdown, { content: input }));
  assert.ok(html.includes('<h3'), 'Escaped heading must render as <h3>');
  assert.ok(html.includes('<strong') && html.includes('28 machines'), 'Escaped bold must render as <strong>');
  assert.ok(html.includes('<table'), 'Escaped pipe table must render as <table>');
  assert.ok(html.includes('2026-10-30 08:41:34'), 'Must preserve full timestamp');
});

test('Renders mixed headings, paragraphs, bold/italic, bullet list, ordered list, code block, and table', () => {
  const input = [
    '## Operational Summary',
    'Plant OEE is **87.4%** with *minimal* scrap.',
    '',
    '### Key Recommendations',
    '- Inspect **M013** spindle bearing',
    '- Review hydraulic pressure on `M005`',
    '',
    '### Triage Steps',
    '1. Isolate power supply',
    '2. Lock out and tag out',
    '',
    '```sql',
    'SELECT machine_id, status FROM machines;',
    '```',
    '',
    '| Machine ID | Description | Status |',
    '| --- | --- | --- |',
    '| M013 | Intermittent high-frequency vibration detected during roughing pass on Batch #4429 requiring bearing inspection | Investigating |'
  ].join('\n');

  const html = renderToStaticMarkup(React.createElement(ChatMarkdown, { content: input }));
  assert.ok(html.includes('<h2') && html.includes('<h3'));
  assert.ok(html.includes('<p') && html.includes('<strong') && html.includes('<em'));
  assert.ok(html.includes('<ul') && html.includes('<ol') && html.includes('<li'));
  assert.ok(html.includes('<code') && html.includes('<pre'));
  assert.ok(html.includes('<table') && html.includes('Intermittent high-frequency vibration detected'));
  assert.ok(html.includes('break-words'), 'Long descriptions must wrap safely');
});

test('Blocks raw HTML injection (XSS-safe) and keeps non-table code blocks intact', () => {
  const input = [
    '<script>alert("xss")</script>',
    '```json',
    '{ "status": "ok" }',
    '```'
  ].join('\n');

  const html = renderToStaticMarkup(React.createElement(ChatMarkdown, { content: input }));
  assert.ok(!html.includes('<script>'), 'Must never render raw <script> tag');
  assert.ok(html.includes('<pre') && html.includes('status'), 'Regular JSON code block must stay a <pre><code>');
  assert.strictEqual(normalizeEscapedMarkdown(''), '');
});

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  process.exit(1);
}
