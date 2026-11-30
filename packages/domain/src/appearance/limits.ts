import { APPEARANCE_SPEC_BYTES } from './schema.ts'

/**
 * The bounds of the cabinet's look (docs/plan/109-appearance.md, §0.2, §C.3, §E.1). Constants, not
 * settings: the agent's tools, core, the database CHECKs and the cabinet read the same numbers.
 */
export const appearanceLimits = Object.freeze({
  /** `appearance_set` and `appearance_reset` the agent may reserve in one turn. */
  changesPerTurn: 5,
  /** «Мои оформления» of an account. */
  themes: 24,
  /** The name of a saved look, after trimming. */
  themeNameChars: 40,
  /** Uploaded background pictures of an account. */
  images: 12,
  /** A stored spec as UTF-8 JSON. */
  specBytes: APPEARANCE_SPEC_BYTES,
  /** The requests of one turn as UTF-8 JSON (`appearance_changes.requests`). */
  requestsBytes: 32 * 1024,
  /** A code of a look to share (`RDT1.…`). */
  codeChars: 4096,
  /** A picture as it comes in, before it is re-encoded. */
  imageBytesIn: 10 * 1024 * 1024,
  /** A picture as it is stored: WebP. */
  imageBytesStored: 1_572_864,
  /** The longest side of a stored picture. */
  imageSide: 2560,
  /** The main colours of a picture. */
  swatches: 6,
  /** Cards of changes one `appearance.changes` reads. */
  changesRead: 50,
  /** How long a reservation of a turn lives before the sweep closes it. */
  reservationHours: 2,
})
