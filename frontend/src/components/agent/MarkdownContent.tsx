/**
 * MarkdownContent — renders ChatGPT/Gemini-style structured Markdown, GFM tables,
 * syntax-labelled copyable code blocks, and KaTeX quantum mathematics.
 */

import { isValidElement, useMemo, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'

const CODE_SPLIT_RE = /(```[\s\S]*?```|`[^`\n]+`)/g
const SAFE_URI_PROTOCOL_RE = /^(?:https?|mailto):/i

/**
 * Reject javascript:, vbscript:, data:text/html, and unknown schemes inside Markdown links.
 */
export function safeMarkdownUrlTransform(url: string): string {
  const trimmed = (url ?? '').trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('#') || trimmed.startsWith('/')) return trimmed
  if (SAFE_URI_PROTOCOL_RE.test(trimmed)) return trimmed
  return ''
}

function extractNodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractNodeText).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractNodeText(node.props.children)
  }
  return ''
}

function normalizeNonCodeMarkdown(segment: string): string {
  // 1. Convert \[ ... \] display delimiters into standard $$ ... $$ display blocks.
  let out = segment.replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => {
    const trimmed = inner.trim()
    return trimmed ? `\n\n$$\n${trimmed}\n$$\n\n` : ''
  })

  // 2. Convert \( ... \) inline math delimiters into contiguous $...$.
  out = out.replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner: string) => {
    const trimmed = inner.trim()
    return trimmed ? `$${trimmed}$` : ''
  })

  // 3. Inside GFM table rows, escape bare pipes inside $...$ (e.g. $|0\rangle$ -> $\vert 0\rangle$)
  //    before remark-gfm splits columns on `|`.
  out = out
    .split('\n')
    .map((line) => {
      if (!/^\s*\|/.test(line)) return line
      return line.replace(/\$([^$\n]+)\$/g, (_m, mathInner: string) => {
        const safe = mathInner.replace(/(?<!\\)\|/g, '\\vert ')
        return `$${safe}$`
      })
    })
    .join('\n')

  return out
}

/**
 * Normalizes mixed LLM LaTeX/Markdown conventions outside code spans so
 * remark-math, remark-gfm, and rehype-katex render consistently across providers.
 */
export function normalizeMarkdownForRender(raw: string): string {
  if (!raw) return ''
  const parts = raw.split(CODE_SPLIT_RE)
  return parts
    .map((part) => {
      if (part.startsWith('```') || part.startsWith('`')) {
        return part
      }
      return normalizeNonCodeMarkdown(part)
    })
    .join('')
}

function PreBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false)
  let lang = ''
  if (isValidElement<{ className?: string }>(children)) {
    const cls = children.props.className ?? ''
    const match = /language-([A-Za-z0-9_+-]+)/.exec(cls)
    if (match) lang = match[1]
  }
  const rawCode = extractNodeText(children).replace(/\n$/, '')

  const handleCopy = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(rawCode).catch(() => {})
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="my-2.5 rounded border border-ql-border bg-ql-bg overflow-hidden">
      <div className="flex items-center justify-between px-2.5 py-1 border-b border-ql-border bg-ql-surface text-[10px] font-mono text-ql-text-muted">
        <span>{lang || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="hover:text-ql-accent transition-colors"
        >
          {copied ? 'Copied ✓' : 'Copy'}
        </button>
      </div>
      <pre className="p-2.5 overflow-x-auto font-mono text-[11px] text-ql-text leading-relaxed [&>code]:bg-transparent [&>code]:p-0 [&>code]:border-0 [&>code]:text-inherit [&>code]:font-mono">
        {children}
      </pre>
    </div>
  )
}

const MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => (
    <h1 className="text-sm font-semibold text-ql-text border-b border-ql-border/60 pb-1 mt-3 first:mt-0 mb-2">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="text-[13px] font-semibold text-ql-text border-b border-ql-border/50 pb-1 mt-3 first:mt-0 mb-1.5">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="text-xs font-semibold text-ql-text mt-2.5 first:mt-0 mb-1">{children}</h3>
  ),
  h4: ({ children }) => (
    <h4 className="text-xs font-semibold text-ql-text-muted mt-2 first:mt-0 mb-1">{children}</h4>
  ),
  p: ({ children }) => <p className="my-1.5 first:mt-0 last:mb-0 leading-relaxed">{children}</p>,
  ul: ({ children }) => <ul className="my-1.5 pl-4 list-disc space-y-1">{children}</ul>,
  ol: ({ children }) => <ol className="my-1.5 pl-4 list-decimal space-y-1">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 border-ql-accent pl-3 text-ql-text-muted italic">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-2.5 border-ql-border" />,
  a: ({ href, children }) => {
    const safeHref = safeMarkdownUrlTransform(href ?? '')
    if (!safeHref) {
      return <span className="text-ql-text-muted line-through">{children}</span>
    }
    return (
      <a
        href={safeHref}
        target="_blank"
        rel="noreferrer noopener"
        className="text-ql-accent underline hover:opacity-85"
      >
        {children}
      </a>
    )
  },
  img: ({ alt }) => (
    <span className="inline-block px-1.5 py-0.5 rounded border border-ql-border bg-ql-surface text-[10px] font-mono text-ql-text-muted">
      [External image blocked{alt ? `: ${alt}` : ''}]
    </span>
  ),
  table: ({ children }) => (
    <div className="my-2.5 w-full overflow-x-auto rounded border border-ql-border bg-ql-bg">
      <table className="w-full border-collapse text-left text-[11px]">{children}</table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="bg-ql-surface border-b border-ql-border">{children}</thead>
  ),
  tr: ({ children }) => (
    <tr className="border-t border-ql-border/60 first:border-t-0 hover:bg-ql-surface/50">
      {children}
    </tr>
  ),
  th: ({ children }) => (
    <th className="px-2.5 py-1.5 font-semibold text-ql-text whitespace-nowrap">{children}</th>
  ),
  td: ({ children }) => (
    <td className="px-2.5 py-1.5 text-ql-text/95 align-top leading-relaxed">{children}</td>
  ),
  pre: ({ children }) => <PreBlock>{children}</PreBlock>,
  code: ({ node: _node, className, children, ...props }) => {
    const isBlockLang = Boolean(className?.includes('language-'))
    return (
      <code
        className={
          isBlockLang
            ? className
            : `px-1 py-0.5 rounded bg-ql-bg border border-ql-border/70 font-mono text-[11px] text-ql-accent ${className ?? ''}`
        }
        {...props}
      >
        {children}
      </code>
    )
  },
}

export default function MarkdownContent({ content }: { content: string }) {
  const normalized = useMemo(() => normalizeMarkdownForRender(content), [content])

  return (
    <div className="ql-markdown text-xs text-ql-text break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { strict: false, throwOnError: false }]]}
        urlTransform={safeMarkdownUrlTransform}
        components={MARKDOWN_COMPONENTS}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  )
}
