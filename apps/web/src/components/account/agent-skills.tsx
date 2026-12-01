'use client'

import {
  agentSkillNameSchema,
  isGitMcpServerUrl,
  parseAgentSkillUrl,
} from '@repo/domain/agent/skills'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import FormControlLabel from '@mui/material/FormControlLabel'
import Radio from '@mui/material/Radio'
import RadioGroup from '@mui/material/RadioGroup'
import Switch from '@mui/material/Switch'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { fontFamilies } from '@repo/ui/theme/tokens'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'next/navigation'
import { useId, useState, type FormEvent, type ReactNode } from 'react'

import { callErrorText } from '@/components/chat/call-error'
import Skeleton from '@mui/material/Skeleton'
import { nbsp } from '@/lib/nbsp'
import { useTRPC } from '@/trpc/client'
import { headingType, radius } from '@/lib/look'

// «Подключения», formerly «Навыки агента» (docs/plan/97-skills.md, Нв21; owner's request of
// 26.10.2026: «установи для агента по умолчанию следующие скилы и сделай возможность добавлять —
// context7, playwright»): the MCP servers the site's agent
// connects to besides Радити's own tools. The platform's two are on until an owner or an admin
// turns one off; they add a remote server by its full https address. A server may want a key in
// a header (docs/plan/81-mcp-server-credentials.md): the key is checked against the server, kept in
// Vault and never shown again; the agent never sees it — Радити adds it to the server's requests.
// The server checks every change again (`agentSkills`).

export const skillsText = Object.freeze({
  title: 'Подключения',
  note: 'Подключения — внешние серверы MCP, которыми агент пользуется вместе с инструментами Радити: документация библиотек, браузер для страниц в интернете. Ими пользуется агент в каждом чате этого пространства. Агент обращается к ним через интернет, поэтому ничего секретного им не передаётся.',
  readOnly: 'Включать, выключать и добавлять подключения могут владелец и администраторы.',
  platform: 'подключение Радити',
  switchLabel: (title: string) => `Подключение «${title}»`,
  remove: 'Удалить',
  addTitle: 'Добавить подключение',
  name: 'Имя',
  nameHelp: 'Латинские буквы, цифры и дефис, например docs',
  url: 'Адрес сервера MCP',
  urlHelp: 'Полный адрес с путём, например https://mcp.example.com/v1/mcp. Ключ в адрес не пишите',
  /** At the address of a GitLab or GitHub server (docs/plan/84-projects.md, ПР27). */
  gitServer:
    'Для кода проекта лучше подключить репозиторий в проекте: там агент не примет изменения без вас. Слияние, сборки, настройки, участников и удаление через это подключение Радити не выполняет.',
  add: 'Добавить',
  auth: 'Авторизация',
  authNone: 'Нет',
  authHeader: 'Ключ в заголовке',
  authSignIn: 'Вход через страницу сервера',
  signInHelp:
    'Откроется страница сервера: войдите там и разрешите доступ. Вход хранится в защищённом хранилище, агент его не видит',
  signIn: 'Войти',
  signedIn: 'Вход выполнен',
  needsLogin: 'Нужно войти заново',
  signInAgain: 'Войти заново',
  outcome: {
    'signed-in': (name: string) => `Сервер ${name} подключён.`,
    refused: () => 'Вход не завершён: страница сервера не разрешила доступ. Попробуйте ещё раз.',
    expired: () => 'Вход занял больше 10 минут. Начните заново.',
    failed: () => 'Не получилось подключить сервер после входа. Попробуйте ещё раз.',
    unavailable: () => 'Сейчас нельзя подключить сервер со входом. Попробуйте немного позже.',
  } as Record<string, (name: string) => string>,
  signInReason: {
    no_sign_in: 'Сервер не называет страницу входа. Выберите «Нет» или «Ключ в заголовке».',
    unsupported: 'Сервер входа не поддерживает способ входа, которым пользуется Радити.',
    unreachable: 'Сервер не отвечает по этому адресу. Проверьте адрес и попробуйте снова.',
    address_refused: 'Адрес ведёт во внутреннюю сеть. Укажите адрес сервера в интернете.',
  } as Record<string, string>,
  signInFailed: 'Не получилось начать вход. Попробуйте ещё раз.',
  headerName: 'Заголовок',
  headerNameHelp: 'Например Authorization или X-Api-Key',
  headerValue: 'Ключ',
  headerValueHelp:
    'Уходит в защищённое хранилище и больше не показывается. Агент его не видит: заголовок к запросу добавляет Радити',
  keyed: (header: string) => `Ключ в заголовке ${header}`,
  keyRefused: 'Сервер не принял ключ — замените его',
  keyMissing: 'Ключа нет — задайте его заново',
  replaceKey: 'Заменить ключ',
  saveKey: 'Сохранить ключ',
  cancel: 'Отмена',
  keyInvalid: 'Укажите заголовок и ключ от 8 знаков одной строкой.',
  nameInvalid: 'Имя — латинские буквы, цифры и дефис, до 32 знаков, начинается с буквы.',
  urlInvalid:
    'Укажите адрес, который начинается с https://, без логина, ключа и параметров после «?».',
  loadFailed: 'Не удалось загрузить подключения. Обновите страницу.',
  loading: 'Загружаем подключения',
  full: 'Добавлено столько подключений, сколько можно. Чтобы добавить новое, удалите ненужное.',
})

export interface SkillView {
  name: string
  title: string
  description: string | null
  builtin: boolean
  url: string | null
  enabled: boolean
  auth: {
    kind: 'none' | 'header' | 'oauth'
    headerName: string | null
    state: 'ok' | 'needs_login' | 'failed'
    error: string | null
  }
}

export interface SkillsView {
  /** null — the user has no workspace yet: the first change makes it. */
  workspaceId: string | null
  skills: SkillView[]
  canManage: boolean
  addable: number
}

/** A card of the page: its title, a note under it and what it holds. */
function SkillsCard({
  title,
  note,
  children,
}: {
  title: string
  note: ReactNode
  children: ReactNode
}) {
  return (
    <Box component="section" sx={{ border: 1, borderColor: 'divider', borderRadius: radius(14) }}>
      <Box sx={{ px: { xs: 2, sm: 2.75 }, py: 2, borderBottom: 1, borderColor: 'divider' }}>
        <Typography component="h1" sx={{ fontSize: '1.0625rem', ...headingType }}>
          {title}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, maxWidth: 720 }}>
          {note}
        </Typography>
      </Box>
      {children}
    </Box>
  )
}

/** «Настройки → Подключения»: the MCP servers of the user's personal workspace. */
export function WorkspaceAgentSkills() {
  const trpc = useTRPC()
  const list = useQuery(trpc.agentSkills.list.queryOptions({}))
  if (list.data) return <AgentSkills initial={list.data} />
  return (
    <SkillsCard title={skillsText.title} note={nbsp(skillsText.note)}>
      {list.isError ? (
        <Alert severity="error" sx={{ m: 2 }}>
          {skillsText.loadFailed}
        </Alert>
      ) : (
        <Box sx={{ p: 2 }} aria-label={skillsText.loading} role="status">
          <Skeleton height={48} />
          <Skeleton height={48} />
        </Box>
      )}
    </SkillsCard>
  )
}

export function AgentSkills({ initial }: { initial: SkillsView }) {
  const trpc = useTRPC()
  const switchSkill = useMutation(trpc.agentSkills.switch.mutationOptions())
  const addSkill = useMutation(trpc.agentSkills.add.mutationOptions())
  const removeSkill = useMutation(trpc.agentSkills.remove.mutationOptions())
  const replaceKey = useMutation(trpc.agentSkills.key.mutationOptions())
  const [view, setView] = useState(initial)
  const workspaceId = view.workspaceId ?? undefined
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [auth, setAuth] = useState<'none' | 'header' | 'oauth'>('none')
  const keyed = auth === 'header'
  const [signingIn, setSigningIn] = useState(false)
  // What the return from a server's sign-in said, from the address of the page.
  const params = useSearchParams()
  const said = params.get('mcp')
  const outcomeText = said === null ? undefined : skillsText.outcome[said]
  const outcome = outcomeText
    ? { ok: said === 'signed-in', text: outcomeText(params.get('skill') ?? '') }
    : null
  const [headerName, setHeaderName] = useState('Authorization')
  const [headerValue, setHeaderValue] = useState('')
  // The server whose key is being replaced, and the new one; nothing of the old key is known here.
  const [replacing, setReplacing] = useState<{
    name: string
    headerName: string
    value: string
  } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const formId = useId()
  const busy =
    signingIn ||
    switchSkill.isPending ||
    addSkill.isPending ||
    removeSkill.isPending ||
    replaceKey.isPending

  /** Starts a sign-in: web finds the server's page of sign-in, and the browser goes there. */
  const startSignIn = async (skill: string, address: string) => {
    setProblem(null)
    setSigningIn(true)
    try {
      const response = await fetch('/api/mcp-oauth/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...(workspaceId ? { workspaceId } : {}),
          name: skill,
          url: address,
        }),
      })
      const body = (await response.json().catch(() => ({}))) as {
        authorizationUrl?: string
        message?: string
        reason?: string
      }
      if (response.ok && body.authorizationUrl) {
        window.location.assign(body.authorizationUrl)
        return
      }
      setProblem(
        body.message ??
          (body.reason ? skillsText.signInReason[body.reason] : undefined) ??
          skillsText.signInFailed,
      )
    } catch {
      setProblem(skillsText.signInFailed)
    }
    setSigningIn(false)
  }

  const run = async (call: () => Promise<SkillsView>) => {
    setProblem(null)
    try {
      setView(await call())
      return true
    } catch (failure) {
      setProblem(callErrorText(failure))
      return false
    }
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const cleanName = name.trim().toLowerCase()
    if (!agentSkillNameSchema.safeParse(cleanName).success) {
      setProblem(skillsText.nameInvalid)
      return
    }
    if (parseAgentSkillUrl(url.trim()) === null) {
      setProblem(skillsText.urlInvalid)
      return
    }
    if (auth === 'oauth') {
      await startSignIn(cleanName, url.trim())
      return
    }
    if (keyed && (headerName.trim() === '' || headerValue.length < 8)) {
      setProblem(skillsText.keyInvalid)
      return
    }
    const header = keyed ? { headerName: headerName.trim(), value: headerValue } : undefined
    if (
      await run(() =>
        addSkill.mutateAsync({
          workspaceId,
          name: cleanName,
          url: url.trim(),
          ...(header ? { header } : {}),
        }),
      )
    ) {
      setName('')
      setUrl('')
      setHeaderValue('')
      setAuth('none')
    }
  }
  const saveKey = async (event: FormEvent) => {
    event.preventDefault()
    if (replacing === null) return
    if (replacing.headerName.trim() === '' || replacing.value.length < 8) {
      setProblem(skillsText.keyInvalid)
      return
    }
    if (
      await run(() =>
        replaceKey.mutateAsync({
          workspaceId,
          name: replacing.name,
          header: { headerName: replacing.headerName.trim(), value: replacing.value },
        }),
      )
    )
      setReplacing(null)
  }

  return (
    <SkillsCard title={skillsText.title} note={nbsp(skillsText.note)}>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {view.skills.map((skill) => (
          <Box
            component="li"
            key={skill.name}
            sx={{
              px: { xs: 2, sm: 2.75 },
              py: 1.75,
              display: 'flex',
              alignItems: 'center',
              gap: 2,
              borderBottom: 1,
              borderColor: 'divider',
            }}
          >
            <Box sx={{ minWidth: 0, flex: '1 1 auto' }}>
              <Typography sx={{ fontWeight: 600 }} translate="no">
                {skill.title}
                {skill.builtin ? (
                  <Typography
                    component="span"
                    variant="body2"
                    color="text.secondary"
                    sx={{ fontWeight: 400 }}
                  >
                    {' · '}
                    {skillsText.platform}
                  </Typography>
                ) : null}
              </Typography>
              {skill.description ? (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
                  {nbsp(skill.description)}
                </Typography>
              ) : null}
              {skill.url ? (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  translate="no"
                  sx={{ mt: 0.25, fontFamily: fontFamilies.mono, overflowWrap: 'anywhere' }}
                >
                  {skill.url}
                </Typography>
              ) : null}
              {skill.auth.kind === 'header' && skill.auth.headerName ? (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
                  {skillsText.keyed(skill.auth.headerName)}
                </Typography>
              ) : null}
              {skill.auth.kind === 'oauth' && skill.auth.state === 'ok' ? (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
                  {skillsText.signedIn}
                </Typography>
              ) : null}
              {skill.auth.kind !== 'none' && skill.auth.state !== 'ok' ? (
                <Typography variant="body2" color="error" sx={{ mt: 0.25 }}>
                  {skill.auth.kind === 'oauth'
                    ? skillsText.needsLogin
                    : skill.auth.error === 'secret_missing'
                      ? skillsText.keyMissing
                      : skillsText.keyRefused}
                </Typography>
              ) : null}
              {replacing?.name === skill.name ? (
                <Box
                  component="form"
                  noValidate
                  aria-label={skillsText.replaceKey}
                  onSubmit={(event) => void saveKey(event)}
                  sx={{
                    mt: 1.25,
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'flex-start',
                    gap: 1.25,
                  }}
                >
                  <TextField
                    size="small"
                    label={skillsText.headerName}
                    value={replacing.headerName}
                    onChange={(event) =>
                      setReplacing({ ...replacing, headerName: event.target.value })
                    }
                    slotProps={{ htmlInput: { spellCheck: false, autoCapitalize: 'off' } }}
                    sx={{ flex: '1 1 160px' }}
                  />
                  <TextField
                    size="small"
                    type="password"
                    label={skillsText.headerValue}
                    value={replacing.value}
                    autoComplete="off"
                    onChange={(event) => setReplacing({ ...replacing, value: event.target.value })}
                    sx={{ flex: '2 1 220px' }}
                  />
                  <Button type="submit" variant="contained" disabled={busy} sx={{ minHeight: 40 }}>
                    {skillsText.saveKey}
                  </Button>
                  <Button disabled={busy} onClick={() => setReplacing(null)} sx={{ minHeight: 40 }}>
                    {skillsText.cancel}
                  </Button>
                </Box>
              ) : null}
            </Box>
            {skill.auth.kind === 'header' && view.canManage && replacing?.name !== skill.name ? (
              <Button
                size="small"
                disabled={busy}
                sx={{ minHeight: 44, flexShrink: 0 }}
                onClick={() =>
                  setReplacing({
                    name: skill.name,
                    headerName: skill.auth.headerName ?? '',
                    value: '',
                  })
                }
              >
                {skillsText.replaceKey}
              </Button>
            ) : null}
            {skill.auth.kind === 'oauth' && skill.url && view.canManage ? (
              <Button
                size="small"
                disabled={busy}
                sx={{ minHeight: 44, flexShrink: 0 }}
                onClick={() => void startSignIn(skill.name, skill.url ?? '')}
              >
                {skillsText.signInAgain}
              </Button>
            ) : null}
            {!skill.builtin && view.canManage ? (
              <Button
                size="small"
                color="error"
                disabled={busy}
                sx={{ minHeight: 44, flexShrink: 0 }}
                onClick={() =>
                  void run(() => removeSkill.mutateAsync({ workspaceId, name: skill.name }))
                }
              >
                {skillsText.remove}
              </Button>
            ) : null}
            <Switch
              checked={skill.enabled}
              disabled={!view.canManage || busy}
              onChange={(event) =>
                void run(() =>
                  switchSkill.mutateAsync({
                    workspaceId,
                    name: skill.name,
                    enabled: event.target.checked,
                  }),
                )
              }
              slotProps={{ input: { 'aria-label': skillsText.switchLabel(skill.title) } }}
              sx={{ flexShrink: 0 }}
            />
          </Box>
        ))}
      </Box>
      <Box
        sx={{ px: { xs: 2, sm: 2.75 }, py: 2, display: 'flex', flexDirection: 'column', gap: 1.5 }}
      >
        {!view.canManage ? (
          <Typography variant="body2" color="text.secondary">
            {skillsText.readOnly}
          </Typography>
        ) : view.addable === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {skillsText.full}
          </Typography>
        ) : (
          <Box
            component="form"
            noValidate
            aria-labelledby={`${formId}-title`}
            onSubmit={(event) => void submit(event)}
            sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}
          >
            <Typography id={`${formId}-title`} component="h3" sx={{ ...headingType }}>
              {skillsText.addTitle}
            </Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 1.5 }}>
              <TextField
                label={skillsText.name}
                helperText={skillsText.nameHelp}
                value={name}
                onChange={(event) => setName(event.target.value)}
                slotProps={{
                  htmlInput: { spellCheck: false, autoCapitalize: 'off', autoCorrect: 'off' },
                }}
                sx={{ flex: '1 1 180px', minWidth: 0 }}
              />
              <TextField
                label={skillsText.url}
                helperText={skillsText.urlHelp}
                value={url}
                type="url"
                onChange={(event) => setUrl(event.target.value)}
                slotProps={{
                  htmlInput: { spellCheck: false, autoCapitalize: 'off', autoCorrect: 'off' },
                }}
                sx={{ flex: '3 1 320px', minWidth: 0 }}
              />
            </Box>
            {(() => {
              const kept = parseAgentSkillUrl(url.trim())
              return kept !== null && isGitMcpServerUrl(kept) ? (
                <Alert severity="info" role="note">
                  {skillsText.gitServer}
                </Alert>
              ) : null
            })()}
            <RadioGroup
              row
              aria-label={skillsText.auth}
              value={auth}
              onChange={(event) => setAuth(event.target.value as 'none' | 'header' | 'oauth')}
            >
              <FormControlLabel value="none" control={<Radio />} label={skillsText.authNone} />
              <FormControlLabel value="header" control={<Radio />} label={skillsText.authHeader} />
              <FormControlLabel value="oauth" control={<Radio />} label={skillsText.authSignIn} />
            </RadioGroup>
            {auth === 'oauth' ? (
              <Typography variant="body2" color="text.secondary">
                {skillsText.signInHelp}
              </Typography>
            ) : null}
            {keyed ? (
              <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 1.5 }}>
                <TextField
                  label={skillsText.headerName}
                  helperText={skillsText.headerNameHelp}
                  value={headerName}
                  onChange={(event) => setHeaderName(event.target.value)}
                  slotProps={{
                    htmlInput: { spellCheck: false, autoCapitalize: 'off', autoCorrect: 'off' },
                  }}
                  sx={{ flex: '1 1 180px', minWidth: 0 }}
                />
                <TextField
                  label={skillsText.headerValue}
                  helperText={skillsText.headerValueHelp}
                  value={headerValue}
                  type="password"
                  autoComplete="off"
                  onChange={(event) => setHeaderValue(event.target.value)}
                  sx={{ flex: '3 1 320px', minWidth: 0 }}
                />
              </Box>
            ) : null}
            <Box>
              <Button type="submit" variant="contained" disabled={busy} sx={{ minHeight: 44 }}>
                {auth === 'oauth' ? skillsText.signIn : skillsText.add}
              </Button>
            </Box>
          </Box>
        )}
        {outcome ? (
          <Alert severity={outcome.ok ? 'success' : 'error'} role="status">
            {outcome.text}
          </Alert>
        ) : null}
        {problem ? (
          <Alert severity="error" role="alert">
            {problem}
          </Alert>
        ) : null}
      </Box>
    </SkillsCard>
  )
}
