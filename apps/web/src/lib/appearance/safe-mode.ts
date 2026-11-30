// The safe mode of the look (docs/plan/109-appearance.md, §E.5, Оф25): a session cookie that can
// only switch the account's look off in this browser — never switch one on or carry a value.

export const APPEARANCE_SAFE_COOKIE = 'raditi-appearance-safe'
export const APPEARANCE_SAFE_PATH = '/appearance-safe'
/** Where the safe mode leads: the section where the look can be fixed. */
export const APPEARANCE_SETTINGS_PATH = '/settings/appearance'
