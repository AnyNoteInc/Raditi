import { createElement, useMemo, type MouseEvent, type ReactElement } from 'react'
import { diagramEngineOf, type DiagramEngine } from '@repo/domain/artifacts'
import type { ElementContent, Root, RootContent } from 'hast'
import Markdown, { type Components, type Options } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { rehypeDocumentRules, textOf, type DocumentRules } from './rules.ts'

// A text document (docs/plan/67-agent-documents.md, Д6; docs/plan/69-pages.md, Ст11): the Markdown
// of the agent as React elements, bound by `rehypeDocumentRules`. The cabinet's tab dresses it
// (`documentSx`), the page for reading wraps it in the style of `readingPage`; the very elements
// are what the tests read. Raw HTML is skipped, never parsed. Plain `createElement`, no JSX: core
// runs this package from its TypeScript sources by type stripping.

export interface DocumentMarkdownProps extends Omit<DocumentRules, 'documentLinks'> {
  text: string
  /**
   * Whether a link to another document of the chat stays one (the tab; the default) or becomes its
   * words (a document shown alone, apart from its chat).
   */
  documentLinks?: boolean
  /** Links from the root of a site of pages stay links (Дер20); off in the cabinet's tab. */
  treeLinks?: boolean
  /** A link to another document of the chat was followed: opened in the tab. */
  onDocument?: (name: string, anchor: string | null) => void
  /** A link to a heading of this document: scrolled to it in the tab, not by the page's address. */
  onAnchor?: (id: string) => void
  /**
   * The picture of a block of a diagram (docs/plan/113-document-diagrams.md, СД1, СД7), by its
   * engine and its text as the tree holds it — the last newline included; null — the block stays
   * code. None — every block of a diagram is code, as before.
   */
  diagram?: DiagramRender
}

/** What stands in place of a block of a diagram; null — the block stays code. */
export type DiagramRender = (diagram: {
  engine: DiagramEngine
  source: string
}) => ReactElement | null

/** A node of the Markdown tree, as far as the break below reads it. */
interface MarkdownNode {
  type: string
  value?: string
  children?: MarkdownNode[]
}

/** The nodes whose children are words: a `<br>` among them is a break of the line. */
const PHRASING_PARENTS = new Set([
  'paragraph',
  'heading',
  'tableCell',
  'emphasis',
  'strong',
  'delete',
  'link',
  'linkReference',
  'footnoteDefinition',
])

/**
 * `<br>` in the text — agents write it in paragraphs and cells of tables though the instructions
 * ask for no HTML — is a break of the line. Raw HTML is skipped, and with it the `<br>` would glue
 * the words on both sides («окно.Вторая»).
 */
function remarkHtmlBreaks() {
  const walk = (node: MarkdownNode) => {
    if (!node.children) return
    if (PHRASING_PARENTS.has(node.type))
      node.children = node.children.map((child) =>
        child.type === 'html' && /^<br\s*\/?>$/i.test(child.value?.trim() ?? '')
          ? { type: 'break' }
          : child,
      )
    node.children.forEach(walk)
  }
  return walk
}

/**
 * The heading of the footnotes. remark-rehype names it «Footnotes» and hides it by a class, which
 * the rules drop: it is shown, and in Russian (rule 10). The link back is a «↩» without words.
 */
const REMARK_REHYPE = Object.freeze({
  footnoteLabel: 'Примечания',
  footnoteBackLabel: 'Назад к тексту',
})

const plain = (event: MouseEvent) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey

function markdownOptions(text: string, rules: DocumentRules): Options {
  return {
    remarkPlugins: [remarkGfm, remarkHtmlBreaks],
    remarkRehypeOptions: REMARK_REHYPE,
    rehypePlugins: [[rehypeDocumentRules, rules]],
    // The rules read every address themselves: nothing is rewritten before them.
    urlTransform: (url) => url,
    skipHtml: true,
    children: text,
  }
}

const sectionRules = {
  documents: new Set<string>(),
  imageSrc: () => null,
  documentLinks: false,
} satisfies DocumentRules

/**
 * Text in a standalone artifact section is the same for its reader and its quote anchors; its
 * diagrams are pictures by their place in the section (docs/plan/113-document-diagrams.md, СД1).
 */
export function ArtifactSectionMarkdown({
  text,
  diagram,
}: {
  text: string
  diagram?: DiagramRender
}): ReactElement {
  return createElement(DocumentMarkdown, { text, ...sectionRules, diagram })
}

/** The callbacks the renderers of a document's elements read. */
export type DocumentComponentsInput = Pick<
  DocumentMarkdownProps,
  'diagram' | 'onDocument' | 'onAnchor'
>

/**
 * The renderers of a document's `pre` and `a`. A plain function without a hook, and so is all the
 * page for reading draws on the server: in Next's route layer `react` is the react-server copy while
 * `react-dom/server` renders with its own, and a hook there finds no dispatcher and throws
 * (docs/plan/113-document-diagrams.md, СД7). Only the component of the cabinet keeps it in a hook.
 */
export function documentComponents({
  diagram,
  onDocument,
  onAnchor,
}: DocumentComponentsInput): Components {
  return {
    // A block the rules marked as a diagram: its picture, when the reader has one; otherwise the
    // code, without the mark — the very HTML of a document without pictures.
    pre: ({ node, children, ...rest }) => {
      const mark = node?.properties.dataDiagram
      const engine = typeof mark === 'string' ? diagramEngineOf(mark) : null
      const picture = engine && node && diagram ? diagram({ engine, source: textOf(node) }) : null
      if (picture) return picture
      const { 'data-diagram': _mark, ...props } = rest as typeof rest & {
        'data-diagram'?: unknown
      }
      return createElement('pre', props, children)
    },
    a: ({ node, href, children, ...rest }) => {
      const name = node?.properties.dataDocument
      const anchor = node?.properties.dataAnchor
      if (typeof name === 'string')
        return createElement(
          'a',
          {
            ...rest,
            href: '#',
            'data-document': name,
            onClick: (event: MouseEvent) => {
              event.preventDefault()
              onDocument?.(name, typeof anchor === 'string' ? anchor : null)
            },
          },
          children,
        )
      if (href?.startsWith('#') && onAnchor)
        return createElement(
          'a',
          {
            href,
            ...rest,
            onClick: (event: MouseEvent) => {
              if (!plain(event)) return
              event.preventDefault()
              onAnchor(href.slice(1))
            },
          },
          children,
        )
      return createElement('a', { href, ...rest }, children)
    },
  }
}

function markdownElement(
  {
    text,
    documents,
    imageSrc,
    documentLinks = true,
    treeLinks = false,
    anchorBase,
  }: DocumentMarkdownProps,
  components: Components,
): ReactElement {
  return createElement(Markdown, {
    ...markdownOptions(text, { documents, imageSrc, documentLinks, treeLinks, anchorBase }),
    components,
  })
}

/**
 * The tree of a document as one element, without a hook: what the page for reading renders on the
 * server (docs/plan/113-document-diagrams.md, СД7). The very HTML of `DocumentMarkdown`.
 */
export function documentMarkdownElement(props: DocumentMarkdownProps): ReactElement {
  return markdownElement(props, documentComponents(props))
}

/** The tree of a document in the cabinet: a client component, the one place with a hook. */
export function DocumentMarkdown(props: DocumentMarkdownProps): ReactElement {
  const { diagram, onDocument, onAnchor } = props
  // Kept between renders while the callbacks stay: a new `pre` each render would be a new component
  // type to React, and every picture of a diagram would mount anew — «Показать текст» closing, the
  // picture encoded again (docs/plan/113-document-diagrams.md, СД1).
  const components = useMemo(
    () => documentComponents({ diagram, onDocument, onAnchor }),
    [diagram, onDocument, onAnchor],
  )
  return markdownElement(props, components)
}

const textSeparators = new Set([
  'p',
  'br',
  'hr',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'table',
  'tr',
  'th',
  'td',
  'section',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
])

/** Used by both the checked Markdown tree and the selection from its rendered DOM. */
export const separatesSectionText = (tag: string): boolean => textSeparators.has(tag)

export function artifactSectionText(markdown: string): string {
  const options = markdownOptions(markdown, sectionRules)
  const pieces: string[] = []
  // Use react-markdown's synchronous pipeline without mounting elements. The last plugin sees
  // the sanitized tree, including visible link hosts and image labels.
  Markdown({
    ...options,
    rehypePlugins: [
      ...(options.rehypePlugins ?? []),
      () => (tree: Root) => {
        const collect = (node: RootContent | ElementContent) => {
          if (node.type === 'text') pieces.push(node.value)
          if (node.type !== 'element') return
          const separates = separatesSectionText(node.tagName)
          if (separates) pieces.push(' ')
          node.children.forEach(collect)
          if (separates) pieces.push(' ')
        }
        tree.children.forEach(collect)
      },
    ],
  })
  return pieces.join('')
}
