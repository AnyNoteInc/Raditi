// @vitest-environment node
import { useTheme } from '@mui/material/styles'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { blueTokens } from '../theme/__fixtures__/tokens.ts'
import { UiProvider, useAppearance } from './ui-provider.tsx'

function Probe() {
  const { version, isDefault } = useAppearance()
  const theme = useTheme()
  return <p>{`${version}/${isDefault ? 'default' : 'own'}/${theme.palette.brand.accent}`}</p>
}

// Next renders client components on the server first: the appearance reaches the first paint
// without a browser API.
describe('UiProvider on the server', () => {
  it.each(['light', 'dark', 'system'] as const)('paints the appearance for %s', (preference) => {
    const html = renderToString(
      <UiProvider themePreference={preference} appearance={{ version: 7, tokens: blueTokens() }}>
        <Probe />
      </UiProvider>,
    )

    expect(html).toContain('7/own/#2f6feb')
  })

  it('paints the platform without an appearance', () => {
    const html = renderToString(
      <UiProvider themePreference="light" appearance={null}>
        <Probe />
      </UiProvider>,
    )

    expect(html).toContain('0/default/#ff6b24')
  })
})
