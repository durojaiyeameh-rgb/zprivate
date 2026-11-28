import type { ReactNode } from 'react';

/** Minimal, safe renderer for our own legal texts (headings, paragraphs, lists, tables, **bold**). Never uses innerHTML. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith('**') && p.endsWith('**') ? <strong key={i} className="text-ivory-50">{p.slice(2, -2)}</strong> : p));
}

export function Markdown({ source }: { source: string }) {
  const lines = source.split('\n');
  const out: ReactNode[] = [];
  let i = 0, k = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    if (l.startsWith('# ')) { i++; continue; } // the page supplies the h1
    if (l.startsWith('## ')) { out.push(<h2 key={k++} className="mt-8 text-xl text-ivory-50">{l.slice(3)}</h2>); i++; continue; }
    if (l.startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith('|')) { if (!/^\|[\s|-]+\|$/.test(lines[i])) rows.push(lines[i].split('|').slice(1, -1).map((c) => c.trim())); i++; }
      out.push(
        <div key={k++} className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm">
          <thead><tr>{rows[0].map((c, j) => <th key={j} className="border-b border-ivory-50/10 py-2 pr-4 font-medium text-ivory-100">{c}</th>)}</tr></thead>
          <tbody>{rows.slice(1).map((r, a) => <tr key={a}>{r.map((c, j) => <td key={j} className="border-b border-ivory-50/5 py-2 pr-4 align-top text-ivory-300">{inline(c)}</td>)}</tr>)}</tbody>
        </table></div>,
      );
      continue;
    }
    if (/^(- |\d+\. )/.test(l)) {
      const ordered = /^\d+\. /.test(l); const items: string[] = [];
      while (i < lines.length && /^(- |\d+\. )/.test(lines[i])) { items.push(lines[i].replace(/^(- |\d+\. )/, '')); i++; }
      const li = items.map((t, j) => <li key={j} className="pl-1">{inline(t)}</li>);
      out.push(ordered ? <ol key={k++} className="mt-3 list-decimal space-y-2 pl-6 text-ivory-300">{li}</ol> : <ul key={k++} className="mt-3 list-disc space-y-2 pl-6 text-ivory-300">{li}</ul>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#|\||- |\d+\. )/.test(lines[i])) { para.push(lines[i]); i++; }
    out.push(<p key={k++} className="mt-3 leading-relaxed text-ivory-300">{inline(para.join(' '))}</p>);
  }
  return <>{out}</>;
}
