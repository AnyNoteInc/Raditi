// The words of «Настройки → Оформление» and of `/themes` (docs/plan/109-appearance.md, §E.7):
// Russian, «вы», no jargon. The names of the values come from the domain's catalog.

export const appearanceText = Object.freeze({
  title: 'Оформление',
  lead: 'Цвета, шрифты и вид вашего кабинета. Опубликованные страницы и документы остаются как есть.',
  loading: 'Загружаем оформление…',
  loadFailed: 'Не удалось загрузить оформление.',
  retry: 'Повторить',

  scheme: 'Схема',
  schemeHint: 'Светлая, тёмная или как в системе устройства.',
  schemeSystem: 'Как в системе',
  schemeLight: 'Светлая',
  schemeDark: 'Тёмная',
  schemeEverywhere: 'Одинаково на всех устройствах',
  schemeEverywhereHint: 'Иначе схема выбирается на каждом устройстве отдельно.',

  presets: 'Готовые оформления',
  presetsHint: 'Выберите основу, а потом поменяйте, что захотите.',
  presetDark: 'тёмное',

  colours: 'Цвета',
  coloursHint: 'Главные цвета, из которых строится всё оформление.',
  adjustments: 'Что мы поправили',
  fineTuning: 'Тонкая настройка',
  fineTuningHint: 'Отдельные цвета для светлой и тёмной схемы.',
  fineTuningShow: 'Показать тонкую настройку',
  fineTuningHide: 'Скрыть тонкую настройку',
  lightScheme: 'Светлая схема',
  darkScheme: 'Тёмная схема',
  followsSeeds: 'Подбирается сам',
  resetValue: 'Как было',
  resetRole: (name: string) => `Вернуть цвет «${name}»`,
  reads: 'Читается',
  visible: 'Заметно',

  colourPick: (name: string) => `${name}: выбрать цвет`,
  colourHex: (name: string) => `${name}: код цвета`,
  colourInvalid: 'Введите цвет как #RRGGBB, например #FF6B24',

  text: 'Текст',
  textHint: 'Шрифты и размер текста.',
  headingHint:
    'Заголовки страниц, разделов и чата. Unbounded остаётся только у крупных заголовков, а заголовки разделов с ним набраны шрифтом текста.',
  headingWeightHint: 'Заголовки страниц и разделов.',
  textSample: 'Съешь же ещё этих мягких французских булок, да выпей чаю',
  headingSample: 'Заголовок раздела',

  shape: 'Форма',
  shapeHint: 'Скругления, кнопки, границы и тени.',
  focus: 'Рамка фокуса',
  focusHint: 'Её видно, когда вы переходите по кабинету клавишей Tab.',
  motion: 'Движение',
  motionHint: 'Анимации интерфейса.',
  deviceMotion: 'Анимировать фон на этом устройстве',
  deviceMotionHint:
    'Живой фон двигается только на большом экране. На планшете с сенсорным экраном он стоит, пока вы не включите движение здесь. На телефоне фон всегда неподвижен.',
  deviceEconomy: 'Движение фона остановлено на этом устройстве: ему было тяжело.',
  deviceEconomyOn: 'Включить снова',
  chat: 'Чат',
  chatHint: 'Как выглядят сообщения в ленте.',
  frame: 'Поля',
  frameHint: 'Расстояние между карточками кабинета на большом экране.',

  library: 'Мои оформления',
  libraryHint: 'Сохраните оформление, чтобы вернуться к нему позже.',
  libraryEmpty: 'Пока ничего не сохранено.',
  saveAs: 'Сохранить как…',
  saveAsTitle: 'Сохранить оформление',
  name: 'Название',
  apply: 'Применить',
  applied: 'Сейчас',
  rename: 'Переименовать',
  renameTitle: 'Новое название',
  remove: 'Удалить',
  removeTitle: (name: string) => `Удалить «${name}»?`,
  removeBody: 'Сейчас действующее оформление не изменится.',
  more: (name: string) => `Ещё для «${name}»`,
  save: 'Сохранить',
  cancel: 'Отмена',
  nameRequired: 'Введите название',
  nameTooLong: (max: number) => `Не длиннее ${max} символов`,
  themesLimit: (max: number) => `Можно сохранить до ${max} оформлений.`,

  agent: 'Агент может менять оформление',
  agentHint: 'Агент поменяет оформление, только когда вы попросите об этом в чате.',

  reset: 'Сбросить оформление',
  resetHint: 'Вернуть оформление Радити. «Мои оформления» останутся.',
  resetTitle: 'Вернуть оформление Радити?',
  resetBody: 'Ваши цвета, шрифты и фон сбросятся. «Мои оформления» останутся.',
  resetConfirm: 'Сбросить',

  draft: 'Изменения не сохранены',
  draftRegion: 'Черновик оформления',
  draftSave: 'Сохранить',
  draftDiscard: 'Отменить изменения',
  conflict: 'Оформление изменилось в другом окне или его поменял агент. Загрузить новое?',
  conflictLoad: 'Загрузить новое',
  saveFailed: 'Не удалось сохранить оформление. Попробуйте ещё раз.',

  saved: 'Оформление сохранено',
  appliedLook: (name: string) => `Оформление «${name}» применено`,
  resetDone: 'Вернули оформление Радити',
  safeHint:
    'Если оформление мешает работать, откройте безопасный режим: в этом окне браузера вернётся оформление Радити, а ваше не удалится. Ссылку можно сохранить в закладки.',
  safeLink: 'Открыть безопасный режим',
  undo: 'Вернуть как было',
  undone: 'Вернули как было',
  undoFailed: 'Не удалось вернуть как было',

  safeTitle: 'Оформление временно выключено',
  safeBody: 'Кабинет показан в оформлении Радити только в этом браузере.',
  safeOn: 'Включить',
  safeEdit: 'Настроить',

  generalRow: 'Оформление',
  generalEdit: 'Настроить',
  generalCustom: 'со своими настройками',

  // `/themes`
  menu: 'Оформление',
  motionStop: 'Остановить движение фона',
  motionStart: 'Запустить движение фона',
  backToRaditi: 'Вернуть оформление Радити',
  configure: 'Настроить оформление…',
})

/** A ratio of contrast as the client reads it: one decimal, never rounded up. «7,2 : 1». */
export function contrastText(ratio: number): string {
  const floored = Math.floor(ratio * 10) / 10
  return `${floored.toFixed(1).replace('.', ',')} : 1`
}
