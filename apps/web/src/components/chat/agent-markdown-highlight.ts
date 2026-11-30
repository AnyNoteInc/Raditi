import bash from 'highlight.js/lib/languages/bash'
import c from 'highlight.js/lib/languages/c'
import cpp from 'highlight.js/lib/languages/cpp'
import csharp from 'highlight.js/lib/languages/csharp'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import go from 'highlight.js/lib/languages/go'
import graphql from 'highlight.js/lib/languages/graphql'
import ini from 'highlight.js/lib/languages/ini'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import kotlin from 'highlight.js/lib/languages/kotlin'
import less from 'highlight.js/lib/languages/less'
import markdown from 'highlight.js/lib/languages/markdown'
import nginx from 'highlight.js/lib/languages/nginx'
import php from 'highlight.js/lib/languages/php'
import powershell from 'highlight.js/lib/languages/powershell'
import python from 'highlight.js/lib/languages/python'
import ruby from 'highlight.js/lib/languages/ruby'
import rust from 'highlight.js/lib/languages/rust'
import scss from 'highlight.js/lib/languages/scss'
import sql from 'highlight.js/lib/languages/sql'
import swift from 'highlight.js/lib/languages/swift'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'
import rehypeHighlight from 'rehype-highlight'

// The colours of the code of the agent's answers: a chunk of its own, loaded by `AgentMarkdown`
// only once an answer has a block of code (docs/plan/96-review-fixes.md, P33.6).

/**
 * The languages a block of code is coloured in (docs/plan/76-agent-instructions.md, И5; docs/plan/
 * 91-chat-diagrams.md, Д6). A block names its language (```php); a block of no name or of a name
 * not here stays plain — nothing is guessed. Their names for people are in `code-languages.ts`.
 */
const LANGUAGES = {
  bash: bash,
  sh: bash,
  shell: bash,
  zsh: bash,
  powershell: powershell,
  ps1: powershell,
  javascript: javascript,
  js: javascript,
  jsx: javascript,
  typescript: typescript,
  ts: typescript,
  tsx: typescript,
  json: json,
  html: xml,
  xml: xml,
  svg: xml,
  css: css,
  scss: scss,
  less: less,
  php: php,
  python: python,
  py: python,
  sql: sql,
  yaml: yaml,
  yml: yaml,
  ini: ini,
  toml: ini,
  go: go,
  java: java,
  kotlin: kotlin,
  kt: kotlin,
  c: c,
  cpp: cpp,
  csharp: csharp,
  cs: csharp,
  rust: rust,
  rs: rust,
  ruby: ruby,
  rb: ruby,
  swift: swift,
  diff: diff,
  patch: diff,
  dockerfile: dockerfile,
  docker: dockerfile,
  nginx: nginx,
  markdown: markdown,
  md: markdown,
  graphql: graphql,
}
export const highlight: [typeof rehypeHighlight, Parameters<typeof rehypeHighlight>[0]] = [
  rehypeHighlight,
  { languages: LANGUAGES, detect: false, plainText: ['text', 'txt', 'plain'] },
]
