// No 'use client' here: the cards of the first screen, of «Возможности» and of the examples draw a
// result the same way, on the server and in the client islands alike.

import type { ReactNode } from 'react'

import { nbsp } from '@/lib/nbsp'

import type { ResultRow } from './landing-story'
import styles from './studio.module.css'

// An address of the pages: its dots are places where a browser would break the line.
const ADDRESS = /((?:[a-z0-9-]+\.)?pages\.raditi\.ru)/

/** Readable text with non-breaking spaces and an address of the pages kept in one piece. */
export function readable(text: string): ReactNode {
  return nbsp(text)
    .split(ADDRESS)
    .map((part, index) =>
      // The split puts the addresses at the odd places.
      index % 2 === 1 ? (
        <span key={index} className={styles.nowrap}>
          {part}
        </span>
      ) : (
        part
      ),
    )
}

/** Rows of «what — how much»: the row that answers the request is marked. */
export function ResultRows({ rows }: { rows: readonly ResultRow[] }) {
  return (
    <ul className={styles.rows} role="list">
      {rows.map(({ label, value, marked }) => (
        <li key={label} className={styles.row} data-marked={marked ? '' : undefined}>
          <span>{nbsp(label)}</span>
          <strong>{nbsp(value)}</strong>
        </li>
      ))}
    </ul>
  )
}

/** A finished result: the address of a page, its rows or a ready text. */
export function ResultBody({
  link,
  rows,
  letter,
}: {
  link?: string
  rows?: readonly ResultRow[]
  letter?: string
}) {
  return (
    <>
      {link && <p className={styles.link}>{readable(link)}</p>}
      {rows && <ResultRows rows={rows} />}
      {letter && <p className={styles.letter}>{nbsp(letter)}</p>}
    </>
  )
}
