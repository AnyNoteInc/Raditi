'use client'

import {
  chatModelNames,
  chatModels,
  defaultChatModel,
  freeChatModel,
  isFreeChatModel,
  type ChatModel,
} from '@repo/domain/llm/chat-model'
import { reasoningEfforts, type ReasoningEffort } from '@repo/domain/llm/model-class'
import Box from '@mui/material/Box'
import ButtonBase from '@mui/material/ButtonBase'
import Divider from '@mui/material/Divider'
import ListItemText from '@mui/material/ListItemText'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import Switch from '@mui/material/Switch'
import Typography from '@mui/material/Typography'
import { useQuery } from '@tanstack/react-query'
import { useId, useImperativeHandle, useRef, useState, type Ref } from 'react'

import { AppIcon } from '@/components/application/app-icon'
import { radius } from '@/lib/look'
import { useTRPC } from '@/trpc/client'

import { useChatThinking } from './chat-details'
import { effortText, modelText } from './chat-texts'
import { fieldControl } from './composer'
import type { EffortMenuHandle } from './effort-menu'

const itemText = {
  primary: { sx: { fontSize: '0.9375rem', fontWeight: 500 } },
  secondary: { sx: { fontSize: '0.8125rem' } },
} as const

function Check({ shown }: { shown: boolean }) {
  return (
    <Box component="span" aria-hidden="true" sx={{ visibility: shown ? 'visible' : 'hidden' }}>
      <AppIcon name="check" size={18} />
    </Box>
  )
}

/**
 * What the server says may run now: a model, the levels it runs at, whether it is the free one and
 * whether a new chat on it waits for credits (`task.models`; docs/plan/111-free-model.md).
 */
export type ChatModelChoices = readonly {
  model: ChatModel
  efforts: readonly ReasoningEffort[]
  free?: boolean
  needsCredits?: boolean
}[]

/**
 * Which models a menu offers (docs/plan/111-free-model.md, БМ4): `new` — a new chat, any model the
 * client has credits for; `free` and `paid` — a chat that goes on keeps to the free model or to
 * the paid ones.
 */
export type ModelScope = 'new' | 'free' | 'paid'

/** The scope of a chat that goes on, by its model. */
export const scopeOfChat = (model: ChatModel): ModelScope =>
  isFreeChatModel(model) ? 'free' : 'paid'

/** Whether a new chat on the model waits for credits; false while the choices are unknown. */
export const needsCredits = (choices: ChatModelChoices | null, model: ChatModel): boolean =>
  choices?.find((choice) => choice.model === model)?.needsCredits === true

/** Why the menu does not offer the model in this scope; null — it does. */
function closedText(
  choices: ChatModelChoices | null,
  scope: ModelScope,
  model: ChatModel,
): string | null {
  if (scope === 'new') return needsCredits(choices, model) ? modelText.needsCredits : null
  if (scope === 'free') return isFreeChatModel(model) ? null : modelText.paidInNewChat
  return isFreeChatModel(model) ? modelText.freeInNewChat : null
}

/**
 * The models that could run now (docs/plan/108-chat-models.md); null while unknown — then the
 * menu offers all, and the server still refuses a pair it cannot run.
 */
export function useChatModelChoices(): ChatModelChoices | null {
  const trpc = useTRPC()
  const read = useQuery({ ...trpc.task.models.queryOptions(), staleTime: 60_000 })
  return read.data ?? null
}

/** Whether the model runs at the level now; anything while the choices are unknown. */
export const runsAt = (
  choices: ChatModelChoices | null,
  model: ChatModel,
  effort: ReasoningEffort,
): boolean =>
  choices === null ||
  (choices.find((choice) => choice.model === model)?.efforts.includes(effort) ?? false)

/**
 * The model a new chat starts with: the one this browser remembers, unless it cannot run at the
 * level now and the default model can — a model the operator switched off never refuses chat
 * after chat. Without credits a paid model gives way to the free one (docs/plan/111, БМ2).
 */
export const usableModel = (
  choices: ChatModelChoices | null,
  model: ChatModel,
  effort: ReasoningEffort,
): ChatModel => {
  if (needsCredits(choices, model)) return freeChatModel
  return runsAt(choices, model, effort) || !runsAt(choices, defaultChatModel, effort)
    ? model
    : defaultChatModel
}

/**
 * The model and «Размышление» of a chat (docs/plan/108-chat-models.md, the owner's design of
 * 30.11.2026): a quiet button «GLM-5.3 Высокое» in the row under the field, a menu of the models —
 * each with what it is for — and under them the row «Размышление» that opens the levels beside it.
 * The same on a new chat and in one that goes on, where both hold from the agent's next turn;
 * `/models` opens it (`handle`), also while nothing can be changed — then it says when it can.
 * Ends with the switch of `/thinking`, this viewer's choice, open whatever the chat's state.
 */
export function ModelMenu({
  model,
  effort,
  onModelChange,
  onEffortChange,
  disabled = false,
  lockedText = modelText.locked,
  scope = 'new',
  handle,
}: {
  model: ChatModel
  effort: ReasoningEffort
  onModelChange: (model: ChatModel) => void
  onEffortChange: (effort: ReasoningEffort) => void
  disabled?: boolean
  /** What the menu says when nothing can be changed. */
  lockedText?: string
  /** Which models it offers: a new chat, or one that goes on (docs/plan/111, БМ4). */
  scope?: ModelScope
  handle?: Ref<EffortMenuHandle>
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [effortAnchor, setEffortAnchor] = useState<HTMLElement | null>(null)
  const menuId = useId()
  const effortMenuId = useId()
  const open = anchor !== null
  const button = useRef<HTMLButtonElement>(null)
  const { shown: thinking, toggle: toggleThinking } = useChatThinking()
  const choices = useChatModelChoices()
  useImperativeHandle(handle, () => ({ open: () => setAnchor(button.current) }), [])
  const close = () => {
    setEffortAnchor(null)
    setAnchor(null)
  }
  return (
    <>
      <ButtonBase
        ref={button}
        aria-label={`${modelText.label}: ${chatModelNames[model]}, ${effortText.label.toLowerCase()}: ${effortText[effort].toLowerCase()}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={(event) => setAnchor(event.currentTarget)}
        sx={{
          ...fieldControl(),
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.75,
          px: 1.25,
          borderRadius: '999px',
          fontSize: '0.875rem',
          color: 'text.primary',
          whiteSpace: 'nowrap',
          '&:hover::before': { bgcolor: 'action.hover' },
        }}
      >
        {chatModelNames[model]}
        <Box component="span" sx={{ color: 'text.secondary' }}>
          {effortText[effort]}
        </Box>
        <Box component="span" aria-hidden="true" sx={{ color: 'text.secondary', display: 'flex' }}>
          <AppIcon name="down" size={14} />
        </Box>
      </ButtonBase>
      <Menu
        id={menuId}
        anchorEl={anchor}
        open={open}
        onClose={close}
        anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        slotProps={{
          paper: {
            sx: { borderRadius: radius(16), width: 360, maxWidth: 'calc(100vw - 32px)', mt: -1 },
          },
          list: { 'aria-label': modelText.label },
        }}
      >
        {disabled ? (
          <Typography
            component="li"
            role="presentation"
            sx={{ px: 2, py: 0.75, fontSize: '0.8125rem', color: 'text.secondary' }}
          >
            {lockedText}
          </Typography>
        ) : null}
        {chatModels.map((each) => {
          const closed = closedText(choices, scope, each)
          const runs = runsAt(choices, each, effort)
          return (
            <MenuItem
              key={each}
              role="menuitemradio"
              aria-checked={each === model}
              // Only a pair that could run, and a model this chat may take: the server refuses
              // any other.
              disabled={disabled || !runs || (closed !== null && each !== model)}
              onClick={() => {
                close()
                if (each !== model) onModelChange(each)
              }}
              sx={{ gap: 1.5, py: 1, px: 2 }}
            >
              <ListItemText
                primary={
                  isFreeChatModel(each) ? (
                    <>
                      {chatModelNames[each]}
                      <Box
                        component="span"
                        sx={{
                          ml: 1,
                          px: 0.75,
                          py: 0.125,
                          borderRadius: '999px',
                          fontSize: '0.75rem',
                          fontWeight: 500,
                          color: 'success.main',
                          border: 1,
                          borderColor: 'currentColor',
                          verticalAlign: 'middle',
                        }}
                      >
                        {modelText.free}
                      </Box>
                    </>
                  ) : (
                    chatModelNames[each]
                  )
                }
                secondary={
                  each !== model && closed !== null
                    ? closed
                    : runs
                      ? modelText.notes[each]
                      : modelText.unavailable
                }
                slotProps={itemText}
              />
              <Check shown={each === model} />
            </MenuItem>
          )
        })}
        <Divider component="li" role="presentation" sx={{ my: 0.5, mx: 2 }} />
        <MenuItem
          aria-haspopup="menu"
          aria-expanded={effortAnchor !== null}
          aria-controls={effortAnchor === null ? undefined : effortMenuId}
          disabled={disabled}
          selected={effortAnchor !== null}
          onClick={(event) => setEffortAnchor(event.currentTarget)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowRight') setEffortAnchor(event.currentTarget)
          }}
          sx={{ gap: 1.5, py: 1.25, px: 2 }}
        >
          <ListItemText primary={effortText.label} slotProps={itemText} />
          <Box
            component="span"
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1,
              color: 'text.secondary',
              fontSize: '0.875rem',
            }}
          >
            {effortText[effort]}
            <AppIcon name="chevron" size={16} />
          </Box>
        </MenuItem>
        <Divider component="li" role="presentation" sx={{ my: 0.5, mx: 2 }} />
        <MenuItem
          role="menuitemcheckbox"
          aria-checked={thinking}
          onClick={() => toggleThinking()}
          sx={{ gap: 1.5, py: 0.5, px: 2 }}
        >
          <ListItemText
            primary={effortText.showThinking}
            secondary={effortText.showThinkingHint}
            slotProps={itemText}
          />
          <Switch
            size="small"
            checked={thinking}
            tabIndex={-1}
            slotProps={{ input: { 'aria-hidden': true } }}
            sx={{ pointerEvents: 'none' }}
          />
        </MenuItem>
      </Menu>
      <Menu
        id={effortMenuId}
        anchorEl={effortAnchor}
        open={effortAnchor !== null}
        onClose={() => setEffortAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        slotProps={{
          paper: {
            sx: { borderRadius: radius(16), width: 380, maxWidth: 'calc(100vw - 32px)', ml: 1 },
          },
          list: { 'aria-label': effortText.label },
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft') setEffortAnchor(null)
        }}
      >
        <Typography
          component="li"
          role="presentation"
          sx={{
            px: 2,
            pt: 0.5,
            pb: 1,
            fontSize: '0.8125rem',
            lineHeight: 1.45,
            color: 'text.secondary',
          }}
        >
          {modelText.effortIntro}
        </Typography>
        {reasoningEfforts.map((level) => (
          <MenuItem
            key={level}
            role="menuitemradio"
            aria-checked={level === effort}
            disabled={!runsAt(choices, model, level)}
            onClick={() => {
              close()
              if (level !== effort) onEffortChange(level)
            }}
            sx={{ gap: 1.5, py: 1, px: 2 }}
          >
            <Box sx={{ flex: 1, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <Box component="span" sx={{ fontSize: '0.9375rem', fontWeight: 500 }}>
                {effortText[level]}
              </Box>
              {level === 'high' ? (
                <Box
                  component="span"
                  sx={{
                    fontSize: '0.75rem',
                    px: 0.875,
                    py: 0.25,
                    borderRadius: radius(8),
                    bgcolor: 'action.selected',
                    color: 'text.secondary',
                  }}
                >
                  {modelText.recommended}
                </Box>
              ) : null}
              {level === 'max' ? (
                <Box
                  component="span"
                  sx={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 0.5,
                    fontSize: '0.75rem',
                    px: 0.875,
                    py: 0.25,
                    borderRadius: radius(8),
                    bgcolor: 'var(--mui-palette-brand-markerSoft)',
                    color: 'warning.main',
                  }}
                >
                  <AppIcon name="warning" size={13} />
                  {modelText.maxWarning}
                </Box>
              ) : null}
            </Box>
            <Check shown={level === effort} />
          </MenuItem>
        ))}
      </Menu>
    </>
  )
}
