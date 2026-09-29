#!/usr/bin/env node
/**
 * `npm run docs` — the API's human docs as pages served next to Swagger
 * (`/api-docs/guide.html`, `/api-docs/mobile.html`): docs/API-GUIDE.md and
 * docs/MOBILE-INTEGRATION.md, rendered. The friend cannot read this repo,
 * and a page must work with no CDN, so: a small Markdown subset rendered here,
 * inline CSS, nothing fetched.
 *
 * Supported: #–#### headings, paragraphs, fenced code, `code`, **bold**,
 * *italic*, [links](…), tables, -/1. lists (one level of nesting), > quotes, ---.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'web/public/api-docs');

const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function inline(text) {
  const codes = [];
  let s = text.replace(/`([^`]+)`/g, (_, code) => {
    codes.push(`<code>${escape(code)}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  s = escape(s)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
      // Links between the two docs become links between the two pages.
      const target = href
        .replace(/^(\.\.\/)*docs\/MOBILE-INTEGRATION\.md/, './mobile.html')
        .replace(/^(\.\/)?MOBILE-INTEGRATION\.md/, './mobile.html')
        .replace(/^(\.\/)?API-GUIDE\.md/, './guide.html');
      return `<a href="${target}">${label}</a>`;
    });
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]);
}

const slug = (text) =>
  text
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '');

function render(markdown) {
  const lines = markdown.split('\n');
  const html = [];
  const toc = [];
  let i = 0;
  const isTableRow = (l) => /^\s*\|.*\|\s*$/.test(l);
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      const lang = line.slice(3).trim();
      const body = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++]);
      i += 1;
      html.push(`<pre${lang ? ` data-lang="${escape(lang)}"` : ''}><code>${escape(body.join('\n'))}</code></pre>`);
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const text = inline(heading[2]);
      const id = slug(heading[2]);
      if (level === 2 || level === 3) toc.push({ level, text, id });
      html.push(`<h${level} id="${id}">${text}</h${level}>`);
      i += 1;
      continue;
    }
    if (/^---+\s*$/.test(line)) {
      html.push('<hr />');
      i += 1;
      continue;
    }
    if (isTableRow(line) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      const cells = (l) => l.trim().slice(1, -1).split('|').map((c) => inline(c.trim()));
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && isTableRow(lines[i])) rows.push(cells(lines[i++]));
      html.push(
        `<div class="table"><table><thead><tr>${head.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows
          .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`)
          .join('')}</tbody></table></div>`,
      );
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items = [];
      while (i < lines.length && (/^\s*([-*]|\d+\.)\s+/.test(lines[i]) || /^\s{2,}\S/.test(lines[i]))) {
        const item = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(lines[i]);
        if (item && item[1].length < 2) items.push({ text: item[3], sub: [] });
        else if (item) items[items.length - 1]?.sub.push(item[3]);
        else if (items.length) items[items.length - 1].text += ` ${lines[i].trim()}`;
        i += 1;
      }
      const tag = ordered ? 'ol' : 'ul';
      html.push(
        `<${tag}>${items
          .map((it) => `<li>${inline(it.text)}${it.sub.length ? `<ul>${it.sub.map((s) => `<li>${inline(s)}</li>`).join('')}</ul>` : ''}</li>`)
          .join('')}</${tag}>`,
      );
      continue;
    }
    if (/^>\s?/.test(line)) {
      const body = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) body.push(lines[i++].replace(/^>\s?/, ''));
      html.push(`<blockquote>${inline(body.join(' '))}</blockquote>`);
      continue;
    }
    if (line.trim() === '') {
      i += 1;
      continue;
    }
    const paragraph = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(```|#{1,4}\s|---+\s*$|>\s?)/.test(lines[i]) &&
      !/^\s*([-*]|\d+\.)\s+/.test(lines[i]) &&
      !isTableRow(lines[i])
    ) {
      paragraph.push(lines[i++]);
    }
    html.push(`<p>${inline(paragraph.join(' '))}</p>`);
  }
  return { body: html.join('\n'), toc };
}

const STYLE = `
:root { --bg:#ffffff; --fg:#1d2330; --muted:#5d6678; --line:#e3e7ee; --code:#f4f6fa; --accent:#2f6fe4; }
@media (prefers-color-scheme: dark) { :root { --bg:#14161a; --fg:#e6e9ef; --muted:#98a1b0; --line:#2c323c; --code:#1c2027; --accent:#5b9dff; } }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--fg); font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
header { position:sticky; top:0; z-index:2; display:flex; gap:18px; align-items:center; padding:12px 24px; background:var(--bg); border-bottom:1px solid var(--line); }
header strong { margin-right:auto; }
header a { color:var(--muted); text-decoration:none; font-size:0.95em; }
header a.on, header a:hover { color:var(--accent); }
.wrap { display:grid; grid-template-columns:260px minmax(0,1fr); gap:32px; max-width:1180px; margin:0 auto; padding:24px; }
nav.toc { position:sticky; top:70px; align-self:start; max-height:calc(100vh - 90px); overflow:auto; font-size:0.88em; }
nav.toc a { display:block; padding:3px 0; color:var(--muted); text-decoration:none; }
nav.toc a.h3 { padding-left:14px; font-size:0.95em; }
nav.toc a:hover { color:var(--accent); }
main { min-width:0; }
h1 { font-size:1.9em; margin:0 0 12px; } h2 { margin-top:2.2em; padding-top:0.4em; border-top:1px solid var(--line); } h3 { margin-top:1.6em; }
a { color:var(--accent); }
code { font:0.88em ui-monospace,SFMono-Regular,Menlo,monospace; background:var(--code); padding:1px 5px; border-radius:4px; }
pre { background:var(--code); border:1px solid var(--line); border-radius:8px; padding:14px 16px; overflow:auto; line-height:1.45; }
pre code { background:none; padding:0; font-size:0.84em; }
pre[data-lang]::before { content:attr(data-lang); display:block; font:0.72em system-ui; color:var(--muted); text-transform:uppercase; letter-spacing:0.06em; margin-bottom:6px; }
.table { overflow:auto; } table { border-collapse:collapse; width:100%; font-size:0.93em; margin:12px 0; }
th, td { text-align:left; vertical-align:top; padding:7px 10px; border-bottom:1px solid var(--line); } th { color:var(--muted); font-weight:600; }
blockquote { margin:12px 0; padding:8px 14px; border-left:3px solid var(--accent); color:var(--muted); }
hr { border:0; border-top:1px solid var(--line); margin:2em 0; }
@media (max-width: 860px) { .wrap { grid-template-columns:1fr; } nav.toc { position:static; max-height:none; } header { flex-wrap:wrap; } }
`;

function page(title, source, current) {
  const { body, toc } = render(readFileSync(resolve(ROOT, source), 'utf8'));
  const link = (href, label, key) => `<a href="${href}"${current === key ? ' class="on"' : ''}>${label}</a>`;
  return `<!doctype html>
<!-- Generated by scripts/render-docs.mjs from ${source} — edit that, then npm run docs. -->
<html lang="ru"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title><style>${STYLE}</style></head>
<body>
<header><strong>holo-web API</strong>${link('./guide.html', 'Руководство', 'guide')}${link('./mobile.html', 'Эффекты и интеграция', 'mobile')}${link('./', 'Swagger', 'swagger')}${link('../api/v1/health', 'health', 'health')}</header>
<div class="wrap"><nav class="toc">${toc.map((t) => `<a class="h${t.level}" href="#${t.id}">${t.text}</a>`).join('')}</nav>
<main>${body}</main></div>
<script>
  // "BASE" in the examples is this very address.
  const walker = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeValue.includes('BASE')) node.nodeValue = node.nodeValue.replace(/BASE/g, location.origin);
  }
</script>
</body></html>
`;
}

writeFileSync(resolve(OUT, 'guide.html'), page('holo-web API — руководство', 'docs/API-GUIDE.md', 'guide'));
writeFileSync(resolve(OUT, 'mobile.html'), page('holo-web API — эффекты и интеграция', 'docs/MOBILE-INTEGRATION.md', 'mobile'));
console.log('docs: web/public/api-docs/guide.html, mobile.html');
