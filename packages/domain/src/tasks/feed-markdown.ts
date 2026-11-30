import { runMomentText, scheduleText } from '../schedule/text.ts'
import { feedFailureTextOf } from './client-feed-failures.ts'
import {
  feedApprovalSiteText,
  feedBrowserQuestionTextOf,
  feedBrowserQuestionTitle,
  feedCancelledSentence,
  feedCandidateText,
  feedCandidateVersionText,
  feedCardTitle,
  feedCeilingText,
  feedCommandText,
  feedEditText,
  feedRedoText,
  feedRewindText,
  feedCreditsSentence,
  feedDecisionText,
  feedDoneSiteText,
  feedEndedSiteText,
  feedFailureKeptText,
  feedFailureOpenTextOf,
  feedFileLeftText,
  feedArtifactLeftText,
  feedFactsText,
  feedDocLeftText,
  feedDocText,
  feedPageChangeText,
  feedMemoryChangeText,
  feedAppearanceChangeText,
  feedMemoryLeftText,
  feedRepoChangesText,
  feedRepoLeftText,
  feedRepoActionText,
  feedRepoProposalText,
  feedVkActionText,
  feedMailLeftText,
  feedMailSentText,
  feedVkProposalText,
  feedPageLeftText,
  feedPageText,
  feedFilesChangedText,
  feedMediaAddedText,
  feedObjectKindLabel,
  feedObjectStatusLabel,
  feedObjectText,
  FEED_QUEUE_TIMEOUT_CLOSING,
  feedRecordsChangedText,
  feedReleaseKeptText,
  feedReleaseReasonText,
  feedReleaseText,
  feedReleaseTitle,
  feedRowText,
  feedScheduleChangeTitle,
  feedScheduleLeftText,
  feedUndoConfirmedText,
  feedUndoKeptText,
  feedUndoReasonText,
  feedUndoText,
  feedUndoTitle,
  feedUpdateText,
  feedUpdateTitle,
  feedVersionBumpLabel,
  taskStatusLabel,
} from './client-feed-labels.ts'
import type { FeedItem } from './client-feed.ts'

// `/export` (docs/plan/61-chats-first.md, §5.14): the rows of a chat as a Markdown file, in the
// words the screen shows them. Only what `task.feed` gives goes in, nothing of the agent's work
// behind it. The agent's messages are Markdown already, the client's words stand as written.

export const feedExportText = Object.freeze({
  /** A chat that has no name yet. */
  untitled: 'Чат',
  you: 'Вы',
  agent: 'Агент',
  files: (count: number) => `Прикреплено файлов: ${count}`,
  screenshot: (number: number) => `Снимок экрана № ${number}`,
  file: (name: string) => `Файл «${name}»`,
  nextRun: (when: string) => `Следующий запуск: ${when}.`,
  instructions: 'Инструкция:',
})

const moment = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

/** Whose row it is and when, in the same place in every block; null — no such line. */
type Heading = (who: string, at: string) => string | null

const heading: Heading = (who, at) => `**${who}** · ${moment.format(new Date(at))}`

const sentences = (parts: readonly (string | null | undefined)[]): string =>
  parts.filter((part) => part !== null && part !== undefined && part !== '').join(' ')

const block = (lines: readonly (string | null)[]): string =>
  lines.filter((line) => line !== null && line !== '').join('\n\n')

/** A press of the client: one line, like its row on the screen. */
const press = (row: FeedItem, text: string, h: Heading = heading) =>
  block([h(feedExportText.you, row.at), `_${text}_`])

type Objects = Extract<FeedItem, { type: 'feed.result' }>['objects']

function objectList(objects: Objects, title: string): string | null {
  if (objects === undefined || objects.length === 0) return null
  const lines = objects.map((object) => {
    const kind = object.kind === null ? feedObjectText.otherKind : feedObjectKindLabel[object.kind]
    const status =
      object.status === null
        ? ''
        : ` — ${feedObjectStatusLabel[object.status].toLocaleLowerCase('ru')}`
    const address = object.url === undefined ? '' : `: ${object.url}`
    return `- ${kind} «${object.title ?? feedObjectText.untitled}»${status}${address}`
  })
  return `${title}\n\n${lines.join('\n')}`
}

/** A request of the client. The switch has no way out: a new kind does not compile without words. */
function requestBlock(row: Extract<FeedItem, { type: 'feed.request' }>, h: Heading): string {
  const pressH = (item: FeedItem, text: string) => press(item, text, h)
  switch (row.kind) {
    case 'first':
    case 'answer':
    case 'revision':
    case 'queued':
      return block([
        h(feedExportText.you, row.at),
        row.text,
        (row.attachments?.length ?? 0) > 0
          ? feedExportText.files(row.attachments?.length ?? 0)
          : null,
      ])
    case 'retry':
      return pressH(row, feedRowText.retry)
    case 'continue':
      return pressH(row, feedRowText.continue)
    case 'resume':
      return pressH(row, feedRowText.resume)
    case 'interrupt':
      return pressH(row, feedRowText.interrupt)
    case 'command':
    case 'agent_command':
      return pressH(
        row,
        row.command === null ? feedRowText.otherRequest : feedCommandText[row.command],
      )
    case 'other':
      return row.text
        ? block([h(feedExportText.you, row.at), row.text])
        : pressH(row, feedRowText.otherRequest)
  }
}

/** One row as a block of the file; null — the screen shows nothing of it either. */
function rowBlock(row: FeedItem, withSite: boolean, h: Heading = heading): string | null {
  const agent = (title: string) => {
    const head = h(feedExportText.agent, row.at)
    return head === null ? `**${title}**` : `${head} · ${title}`
  }
  const pressH = (item: FeedItem, text: string) => press(item, text, h)
  switch (row.type) {
    case 'feed.request':
      return requestBlock(row, h)
    case 'feed.question':
      if (row.kind === 'ceiling')
        return block([agent(taskStatusLabel.awaiting_user), feedCeilingText(row)])
      if (row.kind === 'browser')
        return block([
          agent(feedBrowserQuestionTitle[row.reason]),
          feedBrowserQuestionTextOf(row.reason, withSite),
          row.message ?? null,
        ])
      return block([
        agent(feedCardTitle.question),
        row.intro,
        row.questions.length === 1
          ? row.questions[0]!.text
          : row.questions.map((question, index) => `${index + 1}. ${question.text}`).join('\n'),
      ])
    case 'feed.result': {
      const approval = row.next === 'awaiting_approval'
      const open = row.next === 'awaiting_user'
      return block([
        agent(
          approval ? feedCardTitle.approval : open ? feedCardTitle.answer : feedCardTitle.result,
        ),
        row.message,
        sentences([
          approval ? feedApprovalSiteText[row.site] : feedDoneSiteText[row.site],
          open || !row.filesChanged ? null : feedFilesChangedText(row.filesChanged),
        ]),
        objectList(row.objects, feedObjectText.result),
      ])
    }
    case 'feed.failure':
      return block([
        agent(feedCardTitle.failure),
        sentences([
          feedFailureTextOf(row.code, withSite),
          feedEndedSiteText[row.site],
          feedCreditsSentence(row.credits),
          row.next === 'awaiting_approval' ? feedFailureKeptText : null,
          row.next === 'awaiting_user' ? feedFailureOpenTextOf(row.code) : null,
        ]),
        objectList(row.objects, feedObjectText.ended),
      ])
    case 'feed.cancelled':
      return block([
        agent(feedCardTitle.cancelled),
        sentences([
          feedCancelledSentence(row.by),
          feedEndedSiteText[row.site],
          feedCreditsSentence(row.credits),
          row.by === 'queue_timeout' ? FEED_QUEUE_TIMEOUT_CLOSING : null,
        ]),
        objectList(row.objects, feedObjectText.ended),
      ])
    case 'feed.candidate': {
      const changed = row.files.added + row.files.modified + row.files.deleted
      const bump = row.bump ? ` (${feedVersionBumpLabel[row.bump].toLocaleLowerCase('ru')})` : ''
      const counts = [
        changed > 0 ? feedFilesChangedText(changed) : null,
        row.media > 0 ? feedMediaAddedText(row.media) : null,
        row.records > 0 ? feedRecordsChangedText(row.records) : null,
      ].filter((line) => line !== null)
      return block([
        agent(feedCandidateText.title),
        `${feedCandidateVersionText(row.version)}${bump}.`,
        counts.map((line) => `- ${line}`).join('\n'),
      ])
    }
    case 'feed.decision':
      return pressH(row, feedDecisionText(row.version))
    case 'feed.release':
      return block([
        agent(feedReleaseTitle[row.outcome]),
        sentences([
          feedReleaseText(row.outcome, row.version),
          row.reason === null ? null : feedReleaseReasonText[row.reason],
          ...feedReleaseKeptText(row.kept),
          feedCreditsSentence(row.credits),
        ]),
      ])
    case 'feed.undo':
      if (row.stage === 'confirmed') return pressH(row, feedUndoConfirmedText(row.undoneVersion))
      return block([
        agent(feedUndoTitle[row.stage]),
        sentences([
          feedUndoText(row.stage, {
            undone: row.undoneVersion,
            version: row.version,
            returnsTo: row.returnsTo,
          }),
          row.reason === null ? null : feedUndoReasonText(row.reason),
          row.stage === 'installed' ? feedUndoKeptText(row.records.kept) : null,
        ]),
      ])
    case 'feed.update':
      return block([
        agent(feedUpdateTitle[row.outcome]),
        feedUpdateText(row.outcome, row.conflicts),
      ])
    case 'feed.screenshot':
      return block([agent(feedExportText.screenshot(row.number))])
    case 'feed.file':
      return block([agent(feedExportText.file(row.name))])
    case 'feed.file_left':
      return block([h(feedExportText.agent, row.at), feedFileLeftText(row)])
    case 'feed.page':
      return block([agent(feedPageText(row))])
    case 'feed.doc':
      return block([agent(feedDocText())])
    // A signal for the card: the export says nothing of it.
    case 'feed.doc_touch':
      return null
    case 'feed.doc_left':
      return block([h(feedExportText.agent, row.at), feedDocLeftText(row)])
    // An artifact is read by its own tab, not by the export of the chat (Ар46).
    case 'feed.artifact':
      return null
    case 'feed.artifact_left':
      return block([h(feedExportText.agent, row.at), feedArtifactLeftText(row)])
    // What the platform found unchecked in the turn (plan 101, С2): its line as the screen shows it.
    case 'feed.facts': {
      const text = feedFactsText(row)
      return text === '' ? null : block([h(feedExportText.agent, row.at), text])
    }
    case 'feed.page_left':
      return block([h(feedExportText.agent, row.at), feedPageLeftText(row)])
    case 'feed.page_change':
      return block([h(feedExportText.agent, row.at), feedPageChangeText(row)])
    case 'feed.memory_change':
      return block([h(feedExportText.agent, row.at), feedMemoryChangeText(row)])
    case 'feed.memory_left':
      return block([h(feedExportText.agent, row.at), feedMemoryLeftText(row)])
    case 'feed.repo_changes':
      return block([h(feedExportText.agent, row.at), feedRepoChangesText(row)])
    case 'feed.repo_left':
      return block([h(feedExportText.agent, row.at), feedRepoLeftText(row)])
    case 'feed.repo_proposal':
      return block([h(feedExportText.agent, row.at), feedRepoProposalText(row)])
    case 'feed.repo_action':
      return block([h(feedExportText.agent, row.at), feedRepoActionText(row)])
    // A scheduled task the agent changed (docs/plan/82-scheduled-tasks.md, Зп35): its schedule
    // and next run as they were then, and its words as written.
    case 'feed.schedule_change': {
      const gone = row.action === 'deleted'
      return block([
        agent(feedScheduleChangeTitle[row.action]),
        `«${row.name}»`,
        gone
          ? null
          : sentences([
              row.triggers === null ? null : `${scheduleText(row.triggers, row.timezone)}.`,
              row.nextRunAt === null
                ? null
                : feedExportText.nextRun(
                    runMomentText(new Date(row.nextRunAt), row.timezone, new Date(row.at)),
                  ),
            ]),
        gone ? null : `${feedExportText.instructions}\n\n${row.instructions}`,
      ])
    }
    case 'feed.schedule_left':
      return block([h(feedExportText.agent, row.at), feedScheduleLeftText(row)])
    // A post or a reply the agent proposed for VK, and what the button did (plan 99, §3.3).
    case 'feed.vk_proposal':
      return block([h(feedExportText.agent, row.at), feedVkProposalText(row), row.text])
    case 'feed.vk_action':
      return block([h(feedExportText.agent, row.at), feedVkActionText(row), row.url ?? null])
    // An email the agent sent to the chat author, or why it was not sent (plan 107, Пч5): never
    // the address, and never the words of a letter that was not sent.
    case 'feed.mail_sent':
      return block([h(feedExportText.agent, row.at), `✉️ ${feedMailSentText(row)}`])
    case 'feed.mail_left':
      return block([h(feedExportText.agent, row.at), feedMailLeftText(row)])
    // A change of the cabinet's look (plan 109, §C.4): words of the platform only.
    case 'feed.appearance_change':
      return block([h(feedExportText.agent, row.at), feedAppearanceChangeText(row)])
    case 'feed.rewind':
      return feedRewindText(row)
    case 'feed.redo':
      return feedRedoText(row)
    case 'feed.edit':
      return block([h(feedExportText.you, row.at), feedEditText(row)])
    case 'newer':
      return feedRowText.newer
    case 'unreadable':
      return feedRowText.unreadable
    case 'feed.step':
    case 'skipped':
      return null
  }
}

/** The chat as a Markdown file: its name, then its rows in their order. */
export function feedMarkdown(chat: {
  title: string | null
  rows: readonly FeedItem[]
  /** The chat has a project: a chat without one speaks of no site. */
  withSite: boolean
}): string {
  const name = (chat.title ?? '').replace(/\s+/g, ' ').trim()
  const blocks = chat.rows.flatMap((row) => rowBlock(row, chat.withSite) ?? [])
  return `${[`# ${name === '' ? feedExportText.untitled : name}`, ...blocks].join('\n\n---\n\n')}\n`
}

/**
 * One row as Markdown for a channel of the chat (docs/plan/80-telegram.md): the words of the
 * export without the line of who and when, the title of a card in bold. null — nothing to show.
 */
export function feedRowMarkdown(row: FeedItem, withSite: boolean): string | null {
  return rowBlock(row, withSite, () => null)
}

const FILE_NAME_LENGTH = 80

/** The name of the file: the name of the chat, without what file systems refuse. */
export function feedFileName(title: string | null): string {
  const clean = (title ?? '')
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '')
    .trim()
  const name = Array.from(clean).slice(0, FILE_NAME_LENGTH).join('').trim()
  return `${name === '' ? feedExportText.untitled : name}.md`
}
