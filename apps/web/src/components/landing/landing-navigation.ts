/**
 * The sections of the landing that the navigation names: the header of the landing marks the one
 * being read, the column «Продукт» of the footer leads to them from every public page.
 */
export const landingNavigation = [
  { href: '#reactor', label: 'Реактор' },
  { href: '#autopilot', label: 'Автопилот' },
  { href: '#stack', label: 'Арсенал' },
  { href: '#pricing', label: 'Тарифы' },
  { href: '#faq', label: 'Вопросы' },
] as const
