'use client'

import { attachmentAcceptAttribute } from '@repo/domain/attachments/rules'
import { attachmentHintText } from '@repo/domain/attachments/labels'
import { parseChatCommand, type ChatCommandId } from '@repo/domain/chat/chat-commands'
import { feedInputText, feedTooLongText } from '@repo/domain/tasks/client-feed-labels'
import { FEED_REQUEST_TEXT_LIMIT, hasVisibleText } from '@repo/domain/tasks/client-feed-text'
import Box from '@mui/material/Box'
import IconButton from '@mui/material/IconButton'
import ListItemText from '@mui/material/ListItemText'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import Typography from '@mui/material/Typography'
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from 'react'

import { AppIcon } from '@/components/application/app-icon'
import { plural } from '@/lib/plural'
import { focusRing, motionMs, radius } from '@/lib/look'

import { AttachmentChips } from './attachment-chips'
import { dictationText, useDictation } from './dictation'
import { withDictatedWords } from './dictation-button'
import {
  MentionList,
  mentionAt,
  mentionKey,
  mentionMatches,
  artifactMatches,
  mentionOptionId,
  withMention,
  type MentionOption,
} from './file-mentions'
import { attachmentText, composerText, mentionText, paletteText } from './chat-texts'
import type { CommandVerdict } from './chat-types'
import {
  CommandList,
  optionId,
  PALETTE_ROOM,
  paletteKey,
  paletteOptions,
  skillOptions,
  skillSlash,
  type PaletteOption,
  type SlashSkill,
} from './command-palette'
import type { AttachmentsControl } from './use-attachments'

/** The gap the list of commands keeps from the top of the window, and the least it shows. */
const PALETTE_EDGE = 12
const PALETTE_LEAST = 120

/** How long the answer of a command of the page stands under the field. */
const SAID_MS = 4000

/** A native control that stays in the accessibility tree and off the screen. */
export const offScreen = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  m: '-1px',
  p: 0,
  border: 0,
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
} as const

/** How far the drawn control stands in from its pressing area: 36px drawn by a finger, 32px. */
const ROUND = { touch: '4px', fine: '6px' } as const
const PILL = { touch: '4px 0', fine: '6px 0' } as const

/**
 * A control of the field's row, smaller to the eye than the cabinet's own (owner's request of
 * 29.10.2026): what is pressed stays 44px tall (DESIGN.md, «область нажатия — не меньше 44px»),
 * what is drawn — its fill, the hover, the ripple, the ring of the focus — is 32px where a
 * pointer aims and 36px where a finger presses, inside it. `drawn` is the fill at rest.
 */
export function fieldControl(drawn = 'transparent', inset: { touch: string; fine: string } = PILL) {
  const shape = { inset: inset.touch, '@media (pointer: fine)': { inset: inset.fine } }
  return {
    position: 'relative',
    isolation: 'isolate',
    height: 44,
    flex: 'none',
    bgcolor: 'transparent',
    '&::before': {
      content: '""',
      position: 'absolute',
      zIndex: -1,
      ...shape,
      borderRadius: '999px',
      bgcolor: drawn,
      transition: `background-color ${motionMs(160)} var(--raditi-ease-out)`,
    },
    '&:hover': { bgcolor: 'transparent' },
    '& .MuiTouchRipple-root': { ...shape, borderRadius: '999px' },
    // The ring stands around what is drawn, not around the pressing area.
    '&&:focus-visible': { outline: 'none' },
    '&.Mui-focusVisible::before': {
      ...focusRing,
      outlineOffset: '2px',
    },
  } as const
}

/** A quiet round button of the field's own row: no fill until the pointer is on it. */
const toolButton = {
  ...fieldControl('transparent', ROUND),
  width: 44,
  p: 0,
  color: 'text.secondary',
  '&:hover': { bgcolor: 'transparent', color: 'text.primary' },
  '&:hover::before': { bgcolor: 'action.hover' },
} as const

/**
 * The files a paste carries when the client meant files: a screenshot, a picture copied from a
 * page, files copied in the file manager (owner's request of 29.10.2026: a pasted file goes as if
 * it were chosen). A copy from a document — its text together with its rich copy, as office
 * programs give, often with a picture of the cells — stays text.
 */
export function pastedFiles(data: Pick<DataTransfer, 'files' | 'types'> | null): File[] {
  if (data === null || data.files.length === 0) return []
  const types = Array.from(data.types)
  if (types.includes('text/plain') && types.includes('text/html')) return []
  return Array.from(data.files)
}

/** The files a drag brings, when it brings files at all (docs/plan/75-chat-input-output.md, ВВ22). */
export function draggedFiles(data: Pick<DataTransfer, 'types'> | null): boolean {
  return data !== null && Array.from(data.types).includes('Files')
}

/**
 * Where the arrows take the field among the client's earlier requests (ВВ23): `index` −1 is the
 * client's own words, 0 the newest request. Up goes back while the field is empty or still shows
 * the request the arrows put there, and only from the first line; down goes forward from the last
 * line, and past the newest request the field is empty again. null — the arrow is the field's own.
 */
export function historyStep(
  key: 'ArrowUp' | 'ArrowDown',
  state: { text: string; index: number; caret: number },
  history: readonly string[],
): number | null {
  const shown = state.index >= 0 ? history[state.index] : undefined
  const untouched = state.text === '' || (shown !== undefined && state.text === shown)
  if (!untouched) return null
  if (key === 'ArrowUp') {
    if (state.text.slice(0, state.caret).includes('\n')) return null
    return state.index + 1 < history.length ? state.index + 1 : null
  }
  if (state.index < 0 || state.text.slice(state.caret).includes('\n')) return null
  return state.index - 1
}

/** The keys that paste, as this computer names them. */
function pasteKeys(): string {
  const agent = typeof navigator === 'undefined' ? '' : navigator.userAgent
  return /Mac|iPhone|iPad/.test(agent) ? '⌘V' : 'Ctrl+V'
}

/** The files `@` names in the field (docs/plan/78-file-mentions.md). */
export interface ComposerMentions {
  /** The paths of the files of the working copy; null — not read yet. */
  paths: readonly string[] | null
  state: 'ready' | 'preparing' | 'none'
  /** `@` was typed: the files are read now, not before. */
  onOpen: () => void
  /**
   * Where the paths lie for the agent: the choice puts `@<root><path>` into the words — the files
   * of the context of a project are `/workspace/project/<path>` (docs/plan/84-projects.md, ПР24).
   */
  root?: string
  /** The name of the list and its words when there is nothing in it, if not the working copy's. */
  texts?: { label: string; none: string }
  /**
   * The artifacts `@` names too (docs/plan/88-artifacts.md, Ар47): shown by title, put in as
   * `@artifact:<id>`; null — not read yet; absent — `@` names files alone.
   */
  artifacts?: readonly { id: string; title: string }[] | null
}

export interface ComposerCommands {
  verdicts: readonly CommandVerdict[]
  /**
   * A command was chosen: the server has said it can be run, or it is the page's own. What it
   * returns is said to a screen reader.
   */
  onRun: (id: ChatCommandId) => string | void
  /** The list was opened: the verdicts are read again. */
  onOpen?: () => void
  /** Why a command the server gave no verdict on cannot be run here: on «Новый чат». */
  closedReason?: string
  /** A chat without the repository, or the start of one: the list goes by what it will have. */
  plain?: boolean
  /**
   * The enabled skills of the account (docs/plan/97-skills.md, Нв18): listed under «Навыки» below
   * the commands; choosing one puts `/<name> ` into the field, nothing is run.
   */
  skills?: readonly SlashSkill[]
}

/**
 * The field a client writes in, the same on «Новый чат» and in a dialog that goes on (owner's
 * request of 29.10.2026). Its row holds, in this order, «+» «Прикрепить файлы» with «Загрузить
 * файл» (owner's request of 19.11.2026: a plus in place of the paperclip, first in the row), the
 * window of commands — `/` at the start of the empty field or its button opens it —,
 * «Размышление», and the send button. A file pasted into the field is attached as if it were
 * chosen. Enter in the field sends; Shift+Enter is a new line. A text that is a command
 * alone runs the command and is never sent. The text stays in the field until the server has
 * taken it.
 */
export function Composer({
  label = composerText.label,
  placeholder,
  sendLabel = composerText.send,
  disabledReason = null,
  error = null,
  busy = false,
  onSend,
  commands,
  project,
  footnote,
  effort,
  attachments,
  noSecrets = feedInputText.noSecrets,
  fieldRef,
  stop,
  restored = null,
  restoredTaken = 0,
  onTextChange,
  history = [],
  speech = false,
  mentions,
}: {
  label?: string
  placeholder: string
  sendLabel?: string
  /**
   * Set while nothing can be written: the field and the button say why — read aloud with them,
   * not shown (owner's request of 26.10.2026: no standing words under the field).
   */
  disabledReason?: string | null
  /** Why the server refused the last try, as a sentence. */
  error?: string | null
  busy?: boolean
  /**
   * Sends the text and the ids of the attached files that are ready; resolves true when the
   * server took them, and the field and the files are cleared.
   */
  onSend: (text: string, attachmentIds: readonly string[]) => Promise<boolean>
  commands?: ComposerCommands
  /**
   * The pill of the project a new chat starts in, between the commands and «Размышление»
   * (docs/plan/84-projects.md, ПР30); absent — the field has none.
   */
  project?: ReactNode
  /** The model and «Размышление» (`ModelMenu`): under the field on the right. */
  effort?: ReactNode
  /** A quiet line under the field between the two («Радити — ИИ и может ошибаться.»). */
  footnote?: ReactNode
  /** The files of the message (docs/plan/57-browser-tasks.md, Б26); absent — no files here. */
  attachments?: AttachmentsControl
  /** The reminder about passwords: read aloud with the field, not shown under it. */
  noSecrets?: string
  fieldRef?: RefObject<HTMLTextAreaElement | null>
  /**
   * While the agent works: «Остановить» stands in place of «Отправить», as `/cancel` does it.
   * `available` false — the dialog cannot be stopped now (a release, a stop on its way).
   */
  stop?: { onStop: () => void; available: boolean }
  /** Words kept for this field elsewhere: put into it as they arrive. */
  restored?: string | null
  /** Grows when the page takes `restored` back: they leave the field while nobody touched them. */
  restoredTaken?: number
  /** Every change of the words in the field. */
  onTextChange?: (text: string) => void
  /** The client's earlier requests, the newest first: the arrows bring them back (ВВ23). */
  history?: readonly string[]
  /** Dictation is set up here (SpeechKit, docs/plan/75, ВВ16): the microphone in the row. */
  speech?: boolean
  /** A chat with the files of a project: `@` names one of them (docs/plan/78). */
  mentions?: ComposerMentions
}) {
  const fieldId = useId()
  const reasonId = useId()
  const errorId = useId()
  const limitId = useId()
  const listId = useId()
  const filesWaitId = useId()
  const filesHintId = useId()
  const noFilesId = useId()
  const secretsId = useId()
  const [text, setText] = useState('')
  // Where the caret stands: a `@` before it opens the list of files.
  const [caret, setCaret] = useState(0)
  const [mentionActive, setMentionActive] = useState(0)
  // The list closed by Escape stays closed for this `@`.
  const [mentionClosedAt, setMentionClosedAt] = useState<number | null>(null)
  const mentionListId = useId()
  // Which earlier request the arrows put in the field: −1 — none, the words are the client's.
  const [historyIndex, setHistoryIndex] = useState(-1)
  // A file is dragged over the field: the field says it will take it.
  const [dragging, setDragging] = useState(false)
  // The list closed by Escape stays closed until the field starts anew.
  const [dismissed, setDismissed] = useState(false)
  // Opened by its button: every command, the focus on the list.
  const [forced, setForced] = useState(false)
  const [active, setActive] = useState(0)
  const [announcement, setAnnouncement] = useState('')
  // What the field itself says of the last try: a command where commands do not work, or one
  // the server does not allow now. Gone with the next change of the text.
  const [notice, setNotice] = useState<string | null>(null)
  const shownError = notice ?? error
  // What a command of the page answered — «Размышления агента скрыты» — is shown under the field
  // for a moment as well as read aloud: the change may be nowhere on the screen (owner's request
  // of 19.11.2026). The live region itself stands visible then. `said` counts the answers, so the
  // next one is shown its own while, not the rest of the last one's; 0 — none is shown.
  const [said, setSaid] = useState(0)
  useEffect(() => {
    if (said === 0) return
    const gone = window.setTimeout(() => {
      setSaid(0)
      setAnnouncement('')
    }, SAID_MS)
    return () => window.clearTimeout(gone)
  }, [said])
  const listRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  // «Прикрепить файлы»: the menu of the files of the message — for now a file from the computer.
  const addMenuId = useId()
  const [addAnchor, setAddAnchor] = useState<HTMLElement | null>(null)
  const ownField = useRef<HTMLTextAreaElement>(null)
  const field = fieldRef ?? ownField
  // The words of a dictation go after what is written, a space between (ВВ16).
  const dictation = useDictation()
  const recording = dictation.state === 'recording'
  const withWords = withDictatedWords
  /** «Стоп»: the words go into the field, for the client to read and send (docs/plan/77, Р4). */
  async function stopDictation() {
    const words = await dictation.finish()
    if (words === null) return
    setText((written) => withWords(written, words))
    setHistoryIndex(-1)
    field.current?.focus()
  }

  // The field grows with its text, up to its own limit (`maxHeight`), then scrolls.
  useLayoutEffect(() => {
    const area = field.current
    if (!area) return
    area.style.height = 'auto'
    if (area.scrollHeight > 0) area.style.height = `${area.scrollHeight}px`
  }, [text, field])

  const [lastRestored, setLastRestored] = useState(restored)
  const [lastTaken, setLastTaken] = useState(restoredTaken)
  if (restoredTaken !== lastTaken) {
    setLastTaken(restoredTaken)
    // Words the client changed are the client's own by now, and they stay.
    if (text === lastRestored) setText('')
  }
  if (restored !== lastRestored) {
    setLastRestored(restored)
    if (restored) setText(restored)
  }
  useEffect(() => onTextChange?.(text), [text, onTextChange])

  const disabled = disabledReason !== null
  const tooLong = text.trim().length > FEED_REQUEST_TEXT_LIMIT
  // The message waits for its files: one on its way, or one that failed and is not dealt with.
  const filesWait = attachments?.uploading
    ? attachmentText.wait
    : attachments?.failed
      ? attachmentText.fix
      : null
  const typed = commands !== undefined && !dismissed && !forced && text.startsWith('/')
  const optionsFor = (words: string | null): PaletteOption[] =>
    commands === undefined
      ? []
      : [
          ...paletteOptions(words, commands.verdicts, commands.closedReason, commands.plain),
          ...skillOptions(words, commands.skills ?? []),
        ]
  const options = forced ? optionsFor(null) : typed && !disabled ? optionsFor(text) : []
  const open = options.length > 0
  const activeIndex = Math.min(active, Math.max(0, options.length - 1))
  const mention = mentions !== undefined && !open && !disabled ? mentionAt(text, caret) : null
  const mentionOpen = mention !== null && mention.start !== mentionClosedAt
  const mentionRoot = mentions?.root ?? ''
  // A folder chosen under the root goes on narrowing: its letters are read without the root.
  const mentionQuery =
    mention !== null && mentionRoot !== '' && mention.query.startsWith(mentionRoot)
      ? mention.query.slice(mentionRoot.length)
      : (mention?.query ?? '')
  const mentionOptions = mentionOpen
    ? [
        ...(mentions?.artifacts ? artifactMatches(mentions.artifacts, mention.query) : []),
        ...(mentions?.paths ? mentionMatches(mentions.paths, mentionQuery) : []),
      ]
    : []
  const mentionIndex = Math.min(mentionActive, Math.max(0, mentionOptions.length - 1))
  const mentionStarted = mentionOpen ? mention.start : null
  const askFiles = mentions?.onOpen
  useEffect(() => {
    if (mentionStarted !== null) askFiles?.()
  }, [mentionStarted, askFiles])

  // The list opens upwards from the field: its height is what stands above the field, measured
  // once the field has taken its height for this text.
  useLayoutEffect(() => {
    if (!open && !mentionOpen) return
    function fit() {
      const holder = listRef.current
      if (!holder) return
      const room = holder.getBoundingClientRect().bottom - PALETTE_EDGE
      holder.style.setProperty(PALETTE_ROOM, `${Math.max(PALETTE_LEAST, room)}px`)
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [open, mentionOpen, text])

  function chooseMention(option: MentionOption) {
    if (mention === null) return
    const next = withMention(
      text,
      mention,
      option.artifact ? option.path : `${mentionRoot}${option.path}`,
    )
    setText(next.text)
    setCaret(next.caret)
    setMentionActive(0)
    setHistoryIndex(-1)
    window.setTimeout(() => field.current?.setSelectionRange(next.caret, next.caret), 0)
  }

  function announceOpened(count: number) {
    setAnnouncement(paletteText.opened(count, plural(count, 'команда', 'команды', 'команд')))
    commands?.onOpen?.()
  }

  /** The whole list, the focus on it: its button, and «Справка» (`/help`) from wherever it is. */
  function showAll() {
    if (!commands) return
    setForced(true)
    setActive(0)
    announceOpened(optionsFor(null).length)
    // The list is in the document after this render: then it takes the focus.
    window.setTimeout(
      () => listRef.current?.querySelector<HTMLElement>('[role="listbox"]')?.focus(),
      0,
    )
  }

  function close(returnFocus: boolean) {
    const wasForced = forced
    setForced(false)
    // Closed over an empty field, the list opened by its button leaves `/` to open it again.
    setDismissed(!wasForced || text.startsWith('/'))
    setActive(0)
    if (returnFocus) (wasForced ? buttonRef.current : field.current)?.focus()
  }

  /** A skill: its command goes into the field, before what the client has written there. */
  function chooseSkill(skill: SlashSkill) {
    const words = !forced || text.startsWith('/') ? '' : text
    const next = `${skillSlash(skill)}${words}`
    setText(next)
    setCaret(next.length)
    setNotice(null)
    setForced(false)
    setDismissed(false)
    setActive(0)
    setHistoryIndex(-1)
    field.current?.focus()
    window.setTimeout(() => field.current?.setSelectionRange(next.length, next.length), 0)
  }

  function choose(option: PaletteOption) {
    if (option.skill) {
      chooseSkill(option.skill)
      return
    }
    if (!option.available) {
      setAnnouncement(option.reason ?? paletteText.unavailable)
      return
    }
    // «Справка» is the list itself: it opens whole, and from there it has nothing more to do.
    if (option.id === 'help') {
      if (text.startsWith('/')) setText('')
      setNotice(null)
      setDismissed(false)
      if (!forced) showAll()
      return
    }
    // Opened by its button, the list hands the focus back before it goes — to the field, or to
    // the button while nothing can be written — so a window the command opens returns it there.
    if (forced) (disabled ? buttonRef.current : field.current)?.focus()
    // The words of a command go; a draft the button opened the list over stays.
    if (!forced || text.startsWith('/')) setText('')
    setNotice(null)
    setDismissed(false)
    setForced(false)
    setActive(0)
    const answer = commands?.onRun(option.id)
    if (answer) {
      setAnnouncement(answer)
      setSaid((count) => count + 1)
    }
  }

  function changeText(next: string, at: number = next.length) {
    setCaret(at)
    setMentionActive(0)
    if (mentionClosedAt !== null && mentionAt(next, at)?.start !== mentionClosedAt)
      setMentionClosedAt(null)
    const wasClosed = !open
    setNotice(null)
    setSaid(0)
    setText(next)
    setHistoryIndex(-1)
    if (!next.startsWith('/')) setDismissed(false)
    setActive(0)
    if (commands && wasClosed && !disabled && next.startsWith('/') && !dismissed) {
      const count = optionsFor(next).length
      if (count > 0) announceOpened(count)
    }
  }

  async function send() {
    // «Отправить» during a recording: its words are recognised, shown in the field, then sent (Р4).
    if (recording) {
      const words = await dictation.finish()
      if (words === null) return
      const whole = withWords(text, words)
      setText(whole)
      if (busy || disabled || filesWait !== null || whole.trim().length > FEED_REQUEST_TEXT_LIMIT)
        return
      if (await onSend(whole, attachments?.readyIds ?? [])) {
        setText('')
        setHistoryIndex(-1)
        attachments?.clear()
      }
      return
    }
    if (busy || disabled || tooLong || filesWait !== null || !hasVisibleText(text)) return
    // The words of a command are never sent: not to the agent, not as a message.
    const command = parseChatCommand(text)
    if (command !== null) {
      if (commands === undefined) {
        setNotice(composerText.commandsInDialog)
        return
      }
      const option = optionsFor(null).find((item) => item.id === command)
      if (option !== undefined && option.available) choose(option)
      else setNotice(option?.reason ?? composerText.commandUnavailable)
      return
    }
    if (await onSend(text, attachments?.readyIds ?? [])) {
      setText('')
      setHistoryIndex(-1)
      attachments?.clear()
    }
  }

  function keyDown(event: KeyboardEvent<HTMLElement>) {
    if (
      mentionOpen &&
      mentionKey(event, mentionOptions.length, {
        move: (step) =>
          setMentionActive(
            (mentionIndex + step + mentionOptions.length) % Math.max(1, mentionOptions.length),
          ),
        choose: () => {
          const option = mentionOptions[mentionIndex]
          if (option) chooseMention(option)
        },
        close: () => setMentionClosedAt(mention.start),
      })
    )
      return
    if (
      open &&
      paletteKey(
        event,
        { options, active: activeIndex },
        {
          move: setActive,
          choose,
          close: () => close(true),
        },
      )
    )
      return
    if (
      (event.key === 'ArrowUp' || event.key === 'ArrowDown') &&
      !event.shiftKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      history.length > 0
    ) {
      const area = field.current
      const caret = area?.selectionStart ?? 0
      const step = historyStep(event.key, { text, index: historyIndex, caret }, history)
      if (step !== null) {
        event.preventDefault()
        const next = step < 0 ? '' : (history[step] ?? '')
        setText(next)
        setHistoryIndex(step)
        setNotice(null)
        // Up leaves the caret at the start, so the next press goes further back; down at the end.
        window.setTimeout(() => {
          const place = event.key === 'ArrowUp' ? 0 : next.length
          field.current?.setSelectionRange(place, place)
        }, 0)
        return
      }
    }
    // Enter sends, Shift+Enter is a new line (owner's request of 07.11.2026); an Enter that ends a
    // word of an input method (229 — Safari's) is the method's, not a send.
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing &&
      event.keyCode !== 229
    ) {
      event.preventDefault()
      void send()
    }
  }

  function openByButton() {
    if (!commands) return
    if (forced) {
      close(true)
      return
    }
    showAll()
  }

  const describedBy = [
    disabled ? reasonId : null,
    shownError ? errorId : null,
    tooLong ? limitId : null,
  ]
    .filter((id) => id !== null)
    .join(' ')
  // The field carries the reminder about passwords too; the button does not repeat it.
  const fieldDescribedBy = [describedBy, secretsId].filter((id) => id !== '').join(' ')
  const sendDescribedBy = [describedBy, filesWait !== null ? filesWaitId : null]
    .filter((id) => id !== null && id !== '')
    .join(' ')
  const canSend =
    !busy && !disabled && filesWait === null && (recording || (!tooLong && hasVisibleText(text)))
  // «Остановить» stands in place of «Отправить» while the field is empty; written words are sent
  // (to the queue of the chat while the agent works, docs/plan/75, ВВ1).
  const stopping =
    stop !== undefined && !recording && (disabled || !hasVisibleText(text)) ? stop : null
  const current = options[activeIndex]

  return (
    <Box sx={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: 0.75 }}>
      {mentionOpen ? (
        <Box
          ref={listRef}
          sx={{ position: 'absolute', left: 0, right: 0, bottom: 'calc(100% + 8px)', zIndex: 3 }}
        >
          <MentionList
            listId={mentionListId}
            options={mentionOptions}
            active={mentionIndex}
            state={
              mentionOptions.length > 0 || mentions?.paths || mentions?.artifacts
                ? 'ready'
                : (mentions?.state ?? 'preparing')
            }
            {...(mentions?.texts ? { texts: mentions.texts } : {})}
            onChoose={chooseMention}
            onHover={setMentionActive}
          />
        </Box>
      ) : null}
      {open ? (
        <Box
          ref={listRef}
          sx={{ position: 'absolute', left: 0, right: 0, bottom: 'calc(100% + 8px)', zIndex: 3 }}
          onBlur={(event) => {
            // Opened by its button, the list closes when the focus leaves it.
            if (forced && !event.currentTarget.contains(event.relatedTarget as Node | null))
              close(false)
          }}
        >
          <CommandList
            listId={listId}
            options={options}
            active={activeIndex}
            focusable={forced}
            plain={commands?.plain}
            onChoose={choose}
            onHover={setActive}
            onKeyDown={forced ? keyDown : undefined}
          />
        </Box>
      ) : null}

      <Box
        data-testid="composer-field"
        data-dragging={dragging ? 'true' : undefined}
        onDragEnter={(event: DragEvent<HTMLElement>) => {
          if (!attachments || disabled || !draggedFiles(event.dataTransfer)) return
          event.preventDefault()
          setDragging(true)
        }}
        onDragOver={(event: DragEvent<HTMLElement>) => {
          if (!attachments || disabled || !draggedFiles(event.dataTransfer)) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
          if (!dragging) setDragging(true)
        }}
        onDragLeave={(event: DragEvent<HTMLElement>) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
        }}
        onDrop={(event: DragEvent<HTMLElement>) => {
          setDragging(false)
          if (!attachments || disabled) return
          const files = Array.from(event.dataTransfer.files)
          if (files.length === 0) return
          event.preventDefault()
          attachments.add(files)
        }}
        sx={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          gap: 0.5,
          p: 1.25,
          // A soft fill and no frame (owner's brief of 26.10.2026), over the page's own colour: the
          // field stays opaque over «Фон в чате», where nothing backs it and the feed scrolls under.
          borderRadius: radius(28),
          bgcolor: 'var(--mui-palette-background-paper)',
          backgroundImage:
            'linear-gradient(var(--mui-palette-action-hover), var(--mui-palette-action-hover))',
          transition: `box-shadow ${motionMs(160)} var(--raditi-ease-out)`,
          '&[data-dragging="true"]': {
            boxShadow: 'inset 0 0 0 2px var(--mui-palette-brand-accent)',
          },
          // One calm ring for the whole field while it is written in, none around the text.
          '&:has(textarea:focus-visible)': {
            boxShadow: 'inset 0 0 0 1px rgba(var(--mui-palette-text-primaryChannel) / 0.24)',
          },
        }}
      >
        {speech ? (
          <Box
            sx={{
              position: 'absolute',
              top: 6,
              right: 6,
              zIndex: 1,
              display: 'flex',
              alignItems: 'center',
              gap: 1,
            }}
          >
            {dictation.state === 'recording' ? (
              <Box
                aria-hidden
                data-testid="dictation-wave"
                sx={{ display: 'flex', alignItems: 'center', gap: '2px', height: 28 }}
              >
                {dictation.levels.map((level, index) => (
                  <Box
                    key={index}
                    sx={{
                      width: 3,
                      borderRadius: radius(2),
                      bgcolor: 'error.main',
                      height: `${Math.max(3, Math.round(level * 26))}px`,
                      transition: `height ${motionMs(80)} linear`,
                    }}
                  />
                ))}
              </Box>
            ) : null}
            <IconButton
              aria-label={
                dictation.state === 'recording' ? dictationText.stop : dictationText.start
              }
              aria-pressed={dictation.state === 'recording'}
              disabled={disabled || dictation.state === 'recognizing'}
              onClick={() => (recording ? void stopDictation() : void dictation.start())}
              sx={{
                ...toolButton,
                ...(dictation.state === 'recording' && {
                  color: 'error.main',
                  '&:hover': { color: 'error.main' },
                }),
              }}
            >
              {/* While it records the microphone is «Стоп» (Р4). */}
              <AppIcon name={recording ? 'square' : 'microphone'} size={18} />
            </IconButton>
          </Box>
        ) : null}
        {dragging ? (
          <Box
            aria-hidden
            sx={{
              position: 'absolute',
              inset: 0,
              zIndex: 2,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 'inherit',
              bgcolor: 'rgba(var(--mui-palette-background-paperChannel) / 0.86)',
              color: 'text.primary',
              fontSize: '0.9375rem',
              fontWeight: 500,
              pointerEvents: 'none',
            }}
          >
            {attachmentText.drop}
          </Box>
        ) : null}
        {attachments ? (
          <AttachmentChips
            items={attachments.items}
            onRetry={attachments.retry}
            onRemove={attachments.remove}
          />
        ) : null}
        <Box component="label" htmlFor={fieldId} sx={offScreen}>
          {label}
        </Box>
        <Box
          component="textarea"
          ref={field}
          id={fieldId}
          rows={1}
          value={text}
          placeholder={placeholder}
          disabled={disabled}
          aria-describedby={fieldDescribedBy}
          aria-invalid={tooLong || shownError !== null ? true : undefined}
          aria-autocomplete={commands || mentions ? 'list' : undefined}
          aria-controls={mentionOpen ? mentionListId : open && !forced ? listId : undefined}
          aria-activedescendant={
            mentionOpen && mentionOptions.length > 0
              ? mentionOptionId(mentionListId, mentionIndex)
              : open && !forced && current !== undefined
                ? optionId(listId, current.id)
                : undefined
          }
          onChange={(event) =>
            changeText(event.target.value, event.target.selectionStart ?? event.target.value.length)
          }
          onSelect={(event: SyntheticEvent<HTMLTextAreaElement>) =>
            setCaret(event.currentTarget.selectionStart ?? 0)
          }
          onKeyDown={keyDown}
          onPaste={(event: ClipboardEvent<HTMLTextAreaElement>) => {
            if (!attachments) return
            const files = pastedFiles(event.clipboardData)
            if (files.length === 0) return
            event.preventDefault()
            attachments.add(files)
          }}
          sx={{
            display: 'block',
            width: '100%',
            minHeight: 44,
            maxHeight: { xs: '30dvh', md: '40dvh' },
            overflowY: 'auto',
            px: 1.25,
            // The microphone stands in the top right corner of the field (owner's request).
            pr: speech ? (dictation.state === 'recording' ? 22 : 7) : 1.25,
            py: 1,
            border: 0,
            borderRadius: 0,
            resize: 'none',
            bgcolor: 'transparent',
            color: 'text.primary',
            font: 'inherit',
            fontSize: '1rem',
            lineHeight: 1.65,
            outline: 'none',
            // Stronger than the ring of the page: the field above draws the only one.
            '&&:focus-visible': { outline: 'none' },
            '&::placeholder': { color: 'text.secondary', opacity: 1 },
            '&:disabled': { cursor: 'not-allowed' },
          }}
        />
        <Box
          sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}
        >
          <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', minWidth: 0 }}>
            <IconButton
              aria-label={composerText.attach}
              aria-haspopup="menu"
              aria-expanded={addAnchor !== null}
              aria-controls={addAnchor !== null ? addMenuId : undefined}
              aria-describedby={attachments ? filesHintId : noFilesId}
              disabled={disabled || !attachments}
              onClick={(event) => setAddAnchor(event.currentTarget)}
              sx={toolButton}
            >
              <AppIcon name="plus" size={18} />
            </IconButton>
            {attachments ? (
              <>
                <Menu
                  id={addMenuId}
                  anchorEl={addAnchor}
                  open={addAnchor !== null}
                  onClose={() => setAddAnchor(null)}
                  anchorOrigin={{ vertical: 'top', horizontal: 'left' }}
                  transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}
                  slotProps={{
                    paper: { sx: { borderRadius: radius(14), minWidth: 240, mt: -1 } },
                    list: { 'aria-label': composerText.attach },
                  }}
                >
                  <MenuItem
                    onClick={() => {
                      setAddAnchor(null)
                      fileInput.current?.click()
                    }}
                    sx={{ gap: 1.5, py: 1, alignItems: 'flex-start' }}
                  >
                    <Box component="span" sx={{ display: 'flex', mt: 0.25 }}>
                      <AppIcon name="attach" size={18} />
                    </Box>
                    <ListItemText
                      primary={attachmentText.upload}
                      secondary={attachmentText.pasteHint(pasteKeys())}
                      slotProps={{
                        primary: { sx: { fontSize: '0.875rem', fontWeight: 500 } },
                        secondary: { sx: { fontSize: '0.8125rem' } },
                      }}
                    />
                  </MenuItem>
                  {mentions?.artifacts !== undefined ? (
                    <MenuItem
                      onClick={() => {
                        setAddAnchor(null)
                        // `@` at the caret opens the list of `@`, artifacts among it (Ар47).
                        const at = caret
                        const before = text.slice(0, at)
                        const glue = before === '' || /\s$/u.test(before) ? '@' : ' @'
                        changeText(`${before}${glue}${text.slice(at)}`, at + glue.length)
                        window.setTimeout(() => {
                          field.current?.focus()
                          field.current?.setSelectionRange(at + glue.length, at + glue.length)
                        }, 0)
                      }}
                      sx={{ gap: 1.5, py: 1, alignItems: 'flex-start' }}
                    >
                      <Box component="span" sx={{ display: 'flex', mt: 0.25 }}>
                        <AppIcon name="artifacts" size={18} />
                      </Box>
                      <ListItemText
                        primary={mentionText.addArtifact}
                        secondary={mentionText.addArtifactHint}
                        slotProps={{
                          primary: { sx: { fontSize: '0.875rem', fontWeight: 500 } },
                          secondary: { sx: { fontSize: '0.8125rem' } },
                        }}
                      />
                    </MenuItem>
                  ) : null}
                </Menu>
                {/* The dialog of the system opens from the menu above: the input itself is hidden. */}
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  hidden
                  accept={attachmentAcceptAttribute}
                  data-testid="composer-files"
                  onChange={(event: ChangeEvent<HTMLInputElement>) => {
                    const chosen = event.target.files
                    if (chosen && chosen.length > 0) attachments.add(Array.from(chosen))
                    // The same file can be chosen again after it was taken out.
                    event.target.value = ''
                  }}
                />
              </>
            ) : null}
            {commands ? (
              <IconButton
                ref={buttonRef}
                aria-label={paletteText.open}
                aria-haspopup="listbox"
                aria-expanded={forced}
                aria-controls={forced ? listId : undefined}
                onClick={openByButton}
                sx={toolButton}
              >
                <AppIcon name="slash" size={18} />
              </IconButton>
            ) : null}
          </Box>
          {filesWait !== null ? (
            <Typography
              id={filesWaitId}
              variant="body2"
              color="text.secondary"
              sx={{ ml: 'auto', textAlign: 'right', fontSize: '0.8125rem' }}
            >
              {filesWait}
            </Typography>
          ) : null}
          <IconButton
            aria-label={stopping ? composerText.stop : sendLabel}
            aria-describedby={
              stopping
                ? stopping.available
                  ? undefined
                  : describedBy || undefined
                : sendDescribedBy || undefined
            }
            disabled={stopping ? !stopping.available : !canSend}
            onClick={() => (stopping ? stopping.onStop() : void send())}
            sx={{
              // The cabinet's main action: the accent fill, the arrow in its ink.
              ...fieldControl('var(--mui-palette-brand-accent)', ROUND),
              width: 44,
              p: 0,
              border: 0,
              color: 'var(--mui-palette-brand-onAccent)',
              transition: `opacity ${motionMs(160)} var(--raditi-ease-out), transform ${motionMs(90)} var(--raditi-ease-out)`,
              '&:hover::before': { bgcolor: 'var(--mui-palette-brand-accentHover)' },
              '&.Mui-disabled': { color: 'var(--mui-palette-action-disabled)', opacity: 0.22 },
              '&.Mui-disabled::before': {
                bgcolor: 'var(--mui-palette-action-disabledBackground)',
              },
              '&:active': { transform: 'scale(0.92)' },
              '@media (prefers-reduced-motion: reduce)': { '&:active': { transform: 'none' } },
            }}
          >
            <AppIcon name={stopping ? 'square' : 'send'} size={18} />
          </IconButton>
        </Box>
      </Box>

      {project || effort || footnote ? (
        // Under the field, as in the owner's design of 30.11.2026 (docs/plan/108-chat-models.md):
        // the project on the left, a quiet note in the middle, the model on the right.
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1,
            mt: -1,
            px: 0.5,
            minWidth: 0,
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', minWidth: 0, flex: '1 1 0' }}>
            {project}
          </Box>
          {footnote ? (
            <Typography
              variant="body2"
              color="text.secondary"
              sx={{
                fontSize: '0.75rem',
                textAlign: 'center',
                display: { xs: 'none', sm: 'block' },
              }}
            >
              {footnote}
            </Typography>
          ) : null}
          <Box sx={{ display: 'flex', justifyContent: 'flex-end', flex: '1 1 0' }}>{effort}</Box>
        </Box>
      ) : null}
      {disabled ? (
        <Box id={reasonId} sx={offScreen}>
          {disabledReason}
        </Box>
      ) : null}
      {tooLong ? (
        <Typography id={limitId} role="alert" variant="body2" color="error.main">
          {feedTooLongText(FEED_REQUEST_TEXT_LIMIT)}
        </Typography>
      ) : null}
      {shownError ? (
        <Typography id={errorId} role="alert" variant="body2" color="error.main">
          {shownError}
        </Typography>
      ) : null}
      {dictation.state !== 'idle' ? (
        <Typography role="status" variant="body2" color="text.secondary">
          {dictation.state === 'recording'
            ? dictationText.recording(dictation.seconds)
            : dictationText.recognizing}
        </Typography>
      ) : null}
      {dictation.notice ? (
        <Typography role="alert" variant="body2" color="error.main">
          {dictation.notice}
        </Typography>
      ) : null}
      {attachments?.notice ? (
        <Typography role="alert" variant="body2" color="error.main">
          {attachments.notice}
        </Typography>
      ) : null}
      {attachments ? (
        <Box id={filesHintId} sx={offScreen}>
          {attachmentHintText}
        </Box>
      ) : (
        // «+» is there and closed where the message takes no files: read aloud why.
        <Box id={noFilesId} sx={offScreen}>
          {attachmentText.none}
        </Box>
      )}
      <Box
        role="status"
        aria-live="polite"
        data-command-said={said > 0 ? '' : undefined}
        sx={
          said > 0 ? { color: 'text.secondary', fontSize: '0.875rem', lineHeight: 1.43 } : offScreen
        }
      >
        {announcement}
      </Box>
      <Box id={secretsId} sx={offScreen}>
        {noSecrets}.
      </Box>
    </Box>
  )
}
