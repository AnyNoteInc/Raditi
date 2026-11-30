import { nbsp } from '@/lib/nbsp'

import { ResultBody } from './landing-result'
import { stories } from './landing-story'
import styles from './studio.module.css'

/**
 * «Один пример — одно понятное действие»: four cards of a request and its finished result. The
 * numbers are for the eye: the cards are a list, and a screen reader counts them.
 */
export function LandingExamples() {
  return (
    <>
      <ol className={styles.stories} role="list">
        {stories.map((story, index) => (
          <li key={story.title} className={styles.story}>
            <div className={styles.storyMeta}>
              <span className={styles.storyNumber} aria-hidden="true">
                {String(index + 1).padStart(2, '0')}
              </span>
              <h3>{nbsp(story.title)}</h3>
            </div>
            <p className={styles.storyRequest}>
              <span data-sr-only="">Просьба: </span>«{nbsp(story.request)}»
            </p>
            <div className={styles.storyOut}>
              <ResultBody {...story} />
            </div>
          </li>
        ))}
      </ol>
      <p className={styles.storyNote}>
        {nbsp(
          'Примеры — на вымышленной кофейне «Крошка». Ещё Радити собирает таблицы расходов из счетов и пишет посты для соцсетей.',
        )}
      </p>
    </>
  )
}
