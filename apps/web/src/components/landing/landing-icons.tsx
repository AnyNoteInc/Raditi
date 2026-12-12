/** Line icons for the landing and public pages, drawn on a 24px grid. */
const outlines = {
  'arrow-right': ['M4 12h15m-6-6 6 6-6 6'],
  /** The shaft is one unit shorter, as the pricing drew it. */
  'arrow-right-pricing': ['M5 12h14m-6-6 6 6-6 6'],
  'arrow-up-right': ['M6 18 18 6M6 6h12v12'],
  'arrow-up': ['M12 20V4m-6 6 6-6 6 6'],
  check: ['m5 12 4 4L19 6'],
  undo: ['m8 3-5 5 5 5M3 8h10a6 6 0 0 1 0 12h-3'],
  scale: ['M12 2v19M7 21h10M3 7l9-3 9 3M5 7l-3 8a4 4 0 0 0 6 0L5 7m14 0-3 8a4 4 0 0 0 6 0l-3-8'],
  coffee: ['M4 8h13v8a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM17 9h2a3 3 0 0 1 0 6h-2M6 2v2m5-2v2m5-2v2'],
  document: [
    'M5 10V4a2 2 0 0 1 2-2h7l5 5v13a2 2 0 0 1-2 2h-4M14 2v6h5M11 15a4 4 0 1 1-8 0 4 4 0 1 1 8 0m-1 3 3 3',
  ],
  post: ['M5 3h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H7l-4 3V5a2 2 0 0 1 2-2M8 8h8m-8 5h6'],
  monitor: [
    'M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2M12 17v4m-4 0h8',
  ],
  close: ['M6 6l12 12M6 18 18 6'],
  messages: [
    'M4 3h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6l-4 3V5a2 2 0 0 1 2-2M9 17a2 2 0 0 0 2 2h7l4 3V10a2 2 0 0 0-2-2',
  ],
  globe: ['M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2q-8 10 0 20 8-10 0-20'],
  send: ['M22 2 2 10l8 4 4 8zM10 14 22 2'],
  info: ['M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5m0-9v.2'],
  'circle-check': ['M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M8 12l3 3 5-6'],
  /** The envelope and the handset of the contacts in the footer. */
  mail: ['M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2', 'm3 7 9 6 9-6'],
  phone: [
    'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2',
  ],
} as const

export type LandingIconName = keyof typeof outlines

type LandingIconProps = {
  name: LandingIconName
  /** Width and height in px; a CSS rule of the place may still resize the icon. */
  size: number
  /** In units of the 24px grid; without it the stroke is the one the place inherits. */
  strokeWidth?: number
  linecap?: 'round'
  linejoin?: 'round'
}

/** Decorative: the text next to the icon names the action. */
export function LandingIcon({ name, size, strokeWidth, linecap, linejoin }: LandingIconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      {outlines[name].map((d) => (
        <path
          key={d}
          d={d}
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap={linecap}
          strokeLinejoin={linejoin}
        />
      ))}
    </svg>
  )
}
