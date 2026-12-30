// SPDX-License-Identifier: MIT
'use client';
import { useEffect, useRef, useState } from 'react';
import MarkdownIt from 'markdown-it';
import DOMPurify from 'dompurify';
import { common, createLowlight } from 'lowlight';
const lowlight = createLowlight(common);
function highlight(code: string, language: string) {
  try {
    if (language && lowlight.registered(language)) {
      const tree = lowlight.highlight(language, code);
      const serialize = (node: any): string =>
        node.type === 'text'
          ? escape(node.value)
          : `<span class="${(node.properties?.className || []).join(' ')}">${node.children?.map(serialize).join('') || ''}</span>`;
      return tree.children.map(serialize).join('');
    }
  } catch {}
  return escape(code);
}
function escape(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

// Mermaid sources are stored here keyed by a random ID so they never
// travel through DOMPurify as attribute values.
const mermaidSources = new Map<string, string>();

export const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true, highlight });
const defaultFence = markdown.renderer.rules.fence!;
markdown.renderer.rules.fence = (tokens, index, options, env, self) => {
  if (tokens[index].info.trim() === 'mermaid') {
    const id = 'md-' + crypto.randomUUID().replaceAll('-', '');
    mermaidSources.set(id, tokens[index].content);
    return `<div class="mermaid-source" data-mid="${escape(id)}"></div>`;
  }
  return defaultFence(tokens, index, options, env, self);
};

export function Markdown({ value, publicationId }: { value: string; publicationId?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [html, setHtml] = useState('');

  useEffect(() => {
    // No ADD_ATTR needed: data-mid contains only a random ID, not user content.
    const source = publicationId
      ? value.replace(
          /\]\(evidence:([A-Fa-f0-9-]{36})\)/g,
          (_m, id) => '](/api/v1/public/writeups/' + encodeURIComponent(publicationId) + '/evidences/' + id + ')',
        )
      : value;
    setHtml(DOMPurify.sanitize(markdown.render(source), { ADD_ATTR: ['data-mid'] }));
  }, [value, publicationId]);

  useEffect(() => {
    let alive = true;
    const nodes = ref.current?.querySelectorAll('.mermaid-source');
    if (!nodes?.length) return;
    import('mermaid').then(async ({ default: mermaid }) => {
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'neutral', maxTextSize: 50000 });
      for (const node of Array.from(nodes)) {
        const mid = node.getAttribute('data-mid') || '';
        const source = mermaidSources.get(mid) || '';
        mermaidSources.delete(mid);
        try {
          const result = await mermaid.render('m' + crypto.randomUUID().replaceAll('-', ''), source);
          if (alive) node.innerHTML = DOMPurify.sanitize(result.svg, { USE_PROFILES: { svg: true, svgFilters: true } });
        } catch {
          if (alive) node.textContent = 'Diagrama Mermaid inválido. Revise o código.';
        }
      }
    });
    return () => {
      alive = false;
    };
  }, [html]);

  return <div className="markdown" ref={ref} dangerouslySetInnerHTML={{ __html: html }} />;
}
