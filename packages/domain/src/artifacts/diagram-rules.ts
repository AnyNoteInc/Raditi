// The rules of the text of a diagram the platform draws (docs/plan/113-document-diagrams.md, СД12;
// docs/plan/91-chat-diagrams.md, Д2): one text for the agent wherever a diagram goes — the answer to
// the client, a section of a document, a `.md` file. English, for the model, and one line, so that
// it stands inside a list item or a sentence alike. Tokens of every turn: the instructions give it
// once, in «Answering the client», and the other places point to it.

/**
 * What a diagram is and what its text may hold: the kinds each engine draws, the block at the top
 * level (a fence in a list or a quote stays code, `messageDiagrams`), what the renderer refuses or
 * cannot load. Starts in lower case: it follows «a diagram …:» in the instructions.
 */
export const diagramRulesForAgent =
  'a fenced block ```mermaid (flowchart, sequenceDiagram, classDiagram, stateDiagram-v2, erDiagram, gantt, journey, timeline, mindmap, pie) or ```plantuml (sequence, class, activity, component, use case, state, mindmap, gantt), never inside a list or a quote. The platform draws it as a picture. Mermaid: no %%{init}%%, no `click`, labels with brackets, quotes or commas inside "…", never `end` as an id, no HTML but <br>. PlantUML: no `!include`, `!theme` or links — they do not load. Labels in Russian. One idea a diagram, at most about 30 nodes'
