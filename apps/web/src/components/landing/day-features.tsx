import { BrandSymbol } from '@repo/ui/brand-symbol'

import { nbsp } from '@/lib/nbsp'

import styles from './day-features.module.css'
import { LandingIcon } from './landing-icons'
import shared from './landing.module.css'

const features = [
  {
    title: 'Один разговор',
    text: 'Надиктуйте задачу в Telegram, продолжите в браузере. Получите сводку на почту или проверьте черновик для ВКонтакте.',
    illustration: (
      <div className={styles.connect}>
        <span>
          <LandingIcon name="send" size={31} strokeWidth={1.8} linejoin="round" />
        </span>
        <span>
          <BrandSymbol size={46} />
        </span>
        <span>
          <LandingIcon name="mail" size={31} strokeWidth={1.8} />
        </span>
      </div>
    ),
  },
  {
    title: 'Результат по ссылке',
    text: 'Покажите клиенту меню, расчёт или презентацию. Вернитесь к предыдущей версии, если передумали.',
    illustration: (
      <div className={styles.sheets}>
        <div />
        <div />
        <div>
          <b>Меню</b>
          <i />
          <i />
          <i />
          <span>
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l2-2" />
            </svg>
          </span>
        </div>
      </div>
    ),
  },
  {
    title: 'Память проекта',
    text: 'Сохраните файлы, инструкции и примеры. Для следующих задач подключите свои навыки, GitHub или GitLab.',
    illustration: (
      <div className={styles.folder}>
        <div />
        <div />
        <div />
        <div>
          <svg
            width="28"
            height="28"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
            strokeLinecap="round"
          >
            <path d="M10 3q1 9 9 9-8 1-9 10-1-9-9-10 8 0 9-9ZM19 2v6m-3-3h6M4 17v4m-2-2h4" />
          </svg>
        </div>
      </div>
    ),
  },
]

export function DayFeatures() {
  return (
    <section id="stack" className={`${shared.pad} ${styles.stack}`} aria-labelledby="stack-title">
      <div className={shared.wrap}>
        <div className={shared.intro} data-reveal>
          <div className={shared.eyebrow}>Возможности</div>
          <h2 id="stack-title">
            Что остаётся <em>после чата</em>
          </h2>
        </div>
        <div className={styles.features}>
          {features.map(({ title, text, illustration }) => (
            <article key={title} data-reveal>
              <div className={styles.vignette} aria-hidden="true">
                {illustration}
              </div>
              <div>
                <h3>{nbsp(title)}</h3>
                <p>{nbsp(text)}</p>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}
