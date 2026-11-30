// Test helpers: the stylesheet a theme puts on the server-rendered page, as plain declarations.
import CssBaseline from '@mui/material/CssBaseline'
import { ThemeProvider, type Theme } from '@mui/material/styles'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

/** One declaration: the chain of selectors and at-rules it sits in, the property and its value. */
export type Declaration = [context: string, property: string, value: string]

/** The CSS of every `<style>` that ThemeProvider and CssBaseline render on the server. */
export function serverStylesheet(theme: Theme): string {
  const html = renderToStaticMarkup(
    createElement(ThemeProvider, {
      theme,
      storageManager: null,
      children: createElement(CssBaseline),
    }),
  )
  return [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((match) => match[1]).join('')
}

/**
 * Splits minified CSS into declarations. Enough for what Emotion writes: no comments, and no
 * braces or semicolons inside values.
 */
export function declarationsOf(css: string): Declaration[] {
  const declarations: Declaration[] = []
  const stack: string[] = []
  let buffer = ''
  const flush = () => {
    const text = buffer.trim()
    buffer = ''
    if (!text) return
    const colon = text.indexOf(':')
    if (colon <= 0) return
    declarations.push([
      stack.join(' > '),
      text.slice(0, colon).trim(),
      text.slice(colon + 1).trim(),
    ])
  }
  for (const char of css) {
    if (char === '{') {
      stack.push(buffer.trim())
      buffer = ''
    } else if (char === '}') {
      flush()
      stack.pop()
    } else if (char === ';') {
      flush()
    } else {
      buffer += char
    }
  }
  return declarations
}
