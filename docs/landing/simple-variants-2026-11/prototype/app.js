/**
 * 6 Minimalist Everyday-User Homepage Variants (F★ Aggregated + D, E, A, B, C)
 * Progressive disclosure: simple at first glance, full Raditi power revealed on click.
 */

const VARIANT_META = {
  f: 'F★ «Тихая мощь» (агрегационный): простота Claude + строка Manus + постепенное раскрытие всей мощи Радити.',
  d: 'D «Тёплая студия» (Claude + Lovable): короткий разговор слева и один живой артефакт справа.',
  e: 'E «Блокнот жизни» (Granola + Notion + Dia): 4 категории жизни и чистый результат без хрома чата.',
  a: 'A «Белый лист» (Apple / Things 3): максимум воздуха и одно понятное поле чата по центру.',
  b: 'B «Как в Telegram»: знакомое светлое окно мессенджера — нулевой порог входа.',
  c: 'C «Было / Стало»: швейцарская ясность — сравнение «2 часа сами ↔ 1 минута с Радити».',
};

const EXAMPLES = {
  compare: {
    prompt: 'Найди трёх поставщиков кофейного зерна и сравни цены за килограмм',
    title: 'Таблица по 3 поставщикам:',
    steps: ['Открыл свой браузер на 3 сайтах', 'Сверил цены и доставку', 'Собрал таблицу в документ'],
    beforeSteps: ['Открыть 12 вкладок с оптовыми сайтами', 'Скачать три разных прайс-листа', 'Вручную пересчитать цену с доставкой'],
    html: `
      <div class="out-row is-hl"><span>RoastLab · доставка завтра</span><strong>1 390 ₽ / кг</strong></div>
      <div class="out-row"><span>CoffeeCraft · от 10 кг</span><strong>1 540 ₽ / кг</strong></div>
      <div class="out-row"><span>ЗерноПро · самовывоз</span><strong>1 620 ₽ / кг</strong></div>`,
  },
  page: {
    prompt: 'Сделай страницу с нашим меню и дай ссылку для клиентов',
    title: 'Страница готова по ссылке:',
    steps: ['Собрал аккуратную страницу меню', 'Проверил, как открывается на телефоне', 'Выдал готовую ссылку для клиентов'],
    beforeSteps: ['Искать фрилансера или разбираться в конструкторе', 'Верстать блок за блоком', 'Ждать 3 дня ради простого прайса'],
    html: `
      <div class="out-link-pill">kroshka.pages.raditi.ru</div>
      <div class="out-row"><span>Капучино · 300 мл</span><strong>240 ₽</strong></div>
      <div class="out-row"><span>Лавандовый раф</span><strong>290 ₽</strong></div>`,
  },
  contract: {
    prompt: 'Прочитай договор аренды и выпиши главные сроки и штрафы',
    title: 'Три главных пункта договора:',
    steps: ['Прочитал все 14 страниц PDF', 'Выделил сроки и скрытые штрафы', 'Сложил в короткую выжимку'],
    beforeSteps: ['Читать 14 страниц юридического текста', 'Пропустить скрытую пеню в пункте 4.2', 'Платить за консультацию по одному вопросу'],
    html: `
      <div class="out-row is-hl"><span>Пеня за просрочку (п. 4.2)</span><strong>0,5% / день</strong></div>
      <div class="out-row"><span>Уведомление о выезде</span><strong>за 60 дней</strong></div>
      <div class="out-row"><span>Индексация ставки</span><strong>до 7% в год</strong></div>`,
  },
  letter: {
    prompt: 'Напиши поставщику вежливо: переносим поставку на пятницу',
    title: 'Готовое письмо — можно отправить:',
    steps: ['Подобрал вежливый спокойный тон', 'Подставил детали поставки', 'Текст готов к отправке'],
    beforeSteps: ['Думать 20 минут, как написать вежливо', 'Искать прошлую переписку', 'Переписывать текст три раза'],
    html: `<p class="out-letter">«Иван, добрый день! Подскажите, удобно ли перенести нашу поставку зерна (12 кг) на пятницу до 11:00? Заранее большое спасибо!»</p>`,
  },
  expenses: {
    prompt: 'Собери из моих 12 счетов простую таблицу расходов за октябрь',
    title: 'Сводка расходов за октябрь:',
    steps: ['Прочитал 12 прикреплённых счетов', 'Разнёс траты по 3 категориям', 'Посчитал итог в таблице'],
    beforeSteps: ['Открывать 12 PDF-счетов по очереди', 'Перебивать суммы вручную в Excel', 'Искать ошибку в итоговой сумме'],
    html: `
      <div class="out-row"><span>Зерно и молоко (6 счетов)</span><strong>94 200 ₽</strong></div>
      <div class="out-row"><span>Упаковка и стаканы (4 счёта)</span><strong>36 250 ₽</strong></div>
      <div class="out-row is-hl"><span>Итого за октябрь</span><strong>148 900 ₽</strong></div>`,
  },
};

const state = {
  variant: 'f',
  example: 'compare',
  customPrompt: null,
  baMode: 'after',
  undone: false,
  powerTab: 'browser',
  userBrowserControl: false,
  pickedSiteIdx: 0,
};

/* --------------------------------------------------------------------------
   1. 6-VARIANT SWITCHER
   -------------------------------------------------------------------------- */
function initVariantSwitcher() {
  const tabs = Array.from(document.querySelectorAll('[data-set-variant]'));
  const desc = document.getElementById('variantDesc');
  const heroes = Array.from(document.querySelectorAll('[data-for-variant]'));

  function setVariant(v) {
    state.variant = v;
    document.body.setAttribute('data-variant', v);
    tabs.forEach((t) => {
      const on = t.getAttribute('data-set-variant') === v;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-selected', String(on));
    });
    heroes.forEach((h) => { h.hidden = h.getAttribute('data-for-variant') !== v; });
    if (desc) desc.textContent = VARIANT_META[v];
    renderAllHeroExamples(false);
  }

  tabs.forEach((t) => t.addEventListener('click', () => setVariant(t.getAttribute('data-set-variant'))));
  setVariant('f');
}

/* --------------------------------------------------------------------------
   2. UNIFIED 1-ACTION EXAMPLE RENDERER (+ LIVE CUSTOM PROMPT IN F★)
   -------------------------------------------------------------------------- */
function buildActiveExample() {
  if (state.customPrompt) {
    const q = state.customPrompt;
    const low = q.toLowerCase();
    if (low.includes('письм') || low.includes('ответ')) return { ...EXAMPLES.letter, prompt: q };
    if (low.includes('страниц') || low.includes('меню') || low.includes('сайт') || low.includes('прайс')) return { ...EXAMPLES.page, prompt: q };
    if (low.includes('договор') || low.includes('штраф') || low.includes('файл')) return { ...EXAMPLES.contract, prompt: q };
    if (low.includes('расход') || low.includes('счёт') || low.includes('счет') || low.includes('таблиц')) return { ...EXAMPLES.expenses, prompt: q };
    if (low.includes('цен') || low.includes('сравн') || low.includes('зерн')) return { ...EXAMPLES.compare, prompt: q };
    return {
      prompt: q,
      title: 'Готовый результат по вашей просьбе:',
      steps: ['Понял задачу обычными словами', 'Проверил нужные данные', 'Собрал аккуратный итог'],
      beforeSteps: ['Искать информацию вручную по вкладкам', 'Собирать всё в один файл', 'Проверять детали и переписывать'],
      html: `
        <div class="out-row is-hl"><span>Задача: «${q.slice(0, 48)}${q.length > 48 ? '…' : ''}»</span><strong>Готово</strong></div>
        <div class="out-row"><span>Формат результата</span><strong>Документ / таблица</strong></div>
        <div class="out-row"><span>Контроль</span><strong>Можно поправить или отменить</strong></div>`,
    };
  }
  return EXAMPLES[state.example] || EXAMPLES.compare;
}

function renderAllHeroExamples(animate = true) {
  const ex = buildActiveExample();

  document.querySelectorAll('[data-ex]').forEach((btn) => {
    btn.classList.toggle('is-active', !state.customPrompt && btn.getAttribute('data-ex') === state.example);
  });

  const fInput = document.getElementById('fComposerInput');
  const fPanes = document.getElementById('fPanes');
  const fSteps = document.getElementById('fStepsList');
  const fArt = document.getElementById('fArtifactPane');
  const fStar = document.getElementById('fCompStar');
  const fSafe = document.getElementById('fSafeNote');
  const fUndo = document.getElementById('fUndoBtn');

  const dMsg = document.getElementById('dUserMsg');
  const dArt = document.getElementById('dArtifactBody');
  const eSheet = document.getElementById('eSheetBody');
  const aPrompt = document.getElementById('aPromptText');
  const aRes = document.getElementById('aResult');
  const bBody = document.getElementById('bChatBody');
  const cBox = document.getElementById('cCardContent');

  if (fInput && !state.customPrompt) fInput.value = ex.prompt;

  const paint = () => {
    if (fSteps) {
      fSteps.innerHTML = ex.steps.map((s) => `<li class="f-step-row is-done"><span class="f-st-ico">✓</span><span>${s}</span></li>`).join('');
    }
    if (fArt) {
      fArt.innerHTML = state.undone
        ? `<div class="res-title">Просьба отменена</div><p class="out-letter">Разговор вернулся ровно к тому, что было до этой просьбы. Ничего не сохранено и не отправлено.</p>`
        : `<div class="res-title">${ex.title}</div>${ex.html}`;
    }
    if (fSafe) fSafe.textContent = state.undone ? 'Отменил. Всё как было.' : 'Сначала покажу. Решаете вы.';
    if (fUndo) fUndo.textContent = state.undone ? 'Вернуть результат' : 'Отменить просьбу';
    if (fPanes) fPanes.classList.remove('is-fade');
    if (fStar) fStar.classList.remove('is-spin');

    if (dMsg) dMsg.textContent = ex.prompt;
    if (dArt) dArt.innerHTML = `<div class="res-title">${ex.title}</div>${ex.html}`;
    if (eSheet) eSheet.innerHTML = `<div class="e-sheet-prompt">Просьба: «${ex.prompt}»</div><div class="res-title">${ex.title}</div>${ex.html}`;
    if (aPrompt) aPrompt.textContent = ex.prompt;
    if (aRes) aRes.innerHTML = `<div class="res-title">${ex.title}</div>${ex.html}`;
    if (bBody) bBody.innerHTML = `<div class="tg-msg-user">${ex.prompt}</div><div class="tg-msg-bot"><div class="res-title">${ex.title}</div>${ex.html}</div>`;
    if (cBox) {
      cBox.innerHTML = state.baMode === 'before'
        ? `<div class="res-title">Как это происходит без Радити:</div><ul class="ba-before-list">${ex.beforeSteps.map((s) => `<li>${s}</li>`).join('')}</ul>`
        : `<div class="res-title">Одна фраза в Радити → ${ex.title.toLowerCase()}</div>${ex.html}`;
    }
  };

  if (animate) {
    if (fPanes) fPanes.classList.add('is-fade');
    if (fStar) fStar.classList.add('is-spin');
    if (fSteps) {
      fSteps.innerHTML = ex.steps.map((s, i) => `<li class="f-step-row ${i === 0 ? 'is-now' : ''}"><span class="f-st-ico">•</span><span>${s}</span></li>`).join('');
    }
    setTimeout(paint, 240);
  } else {
    paint();
  }
}

function initExampleControls() {
  document.querySelectorAll('[data-ex]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.example = btn.getAttribute('data-ex');
      state.customPrompt = null;
      state.undone = false;
      state.baMode = 'after';
      syncBa();
      renderAllHeroExamples(true);
    });
  });

  const form = document.getElementById('fComposerForm');
  const input = document.getElementById('fComposerInput');
  if (form && input) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = input.value.trim();
      if (!val) return;
      state.customPrompt = val;
      state.undone = false;
      renderAllHeroExamples(true);
    });
  }

  const fUndo = document.getElementById('fUndoBtn');
  if (fUndo) {
    fUndo.addEventListener('click', () => {
      state.undone = !state.undone;
      renderAllHeroExamples(false);
    });
  }

  const beforeBtn = document.getElementById('baBeforeBtn');
  const afterBtn = document.getElementById('baAfterBtn');
  function syncBa() {
    if (beforeBtn) beforeBtn.classList.toggle('is-active', state.baMode === 'before');
    if (afterBtn) afterBtn.classList.toggle('is-active', state.baMode === 'after');
  }
  if (beforeBtn) beforeBtn.addEventListener('click', () => { state.baMode = 'before'; syncBa(); renderAllHeroExamples(true); });
  if (afterBtn) afterBtn.addEventListener('click', () => { state.baMode = 'after'; syncBa(); renderAllHeroExamples(true); });
}

/* --------------------------------------------------------------------------
   3. LAYER 2 SINGLE-FOCUS POWER SECTION («ПРОСТО СНАРУЖИ. МОЩНО ВНУТРИ.»)
   -------------------------------------------------------------------------- */
function initPowerSection() {
  const tabs = Array.from(document.querySelectorAll('#powerTabs .p-tab'));
  const stage = document.getElementById('powerStage');
  if (!stage) return;

  const sites = [
    { name: 'RoastLab', price: '1 390 ₽ / кг', note: 'Доставка завтра' },
    { name: 'CoffeeCraft', price: '1 540 ₽ / кг', note: 'От 10 кг' },
    { name: 'ЗерноПро', price: '1 620 ₽ / кг', note: 'Самовывоз' },
  ];

  function renderPower() {
    tabs.forEach((t) => {
      const on = t.getAttribute('data-power') === state.powerTab;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-selected', String(on));
    });

    if (state.powerTab === 'browser') {
      const picked = sites[state.pickedSiteIdx];
      stage.innerHTML = `
        <div class="pw-copy">
          <h3>Свой браузер, в который можно зайти</h3>
          <p>Радити не гадает по старым данным — он сам открывает нужные сайты в своём облачном браузере и сверяет цены. В любой момент вы можете нажать «Взять управление», поправить что-то вручную и вернуть задачу помощнику.</p>
        </div>
        <div class="pw-visual">
          <div class="pw-bar">
            <span>roastlab.example/price · ${state.userBrowserControl ? 'Управляете вы' : 'Смотрит Радити'}</span>
            <button type="button" class="pw-takeover-btn" id="pwTakeoverBtn" aria-pressed="${state.userBrowserControl}">
              ${state.userBrowserControl ? 'Вернуть помощнику' : 'Взять управление'}
            </button>
          </div>
          <div class="pw-browser-grid">
            ${sites.map((s, i) => `
              <button type="button" class="pw-site-tile ${state.pickedSiteIdx === i ? 'is-picked' : ''}" data-pw-site="${i}">
                <span>${s.name}</span>
                <strong>${s.price}</strong>
                <span>${s.note}</span>
              </button>`).join('')}
          </div>
          <div class="pw-log">${state.userBrowserControl ? `✓ Вы выбрали ${picked.name} (${picked.price}) — Радити учтёт это в таблице.` : `→ Помощник сравнил ${picked.name}: ${picked.price} (${picked.note}).`}</div>
        </div>`;

      const tk = document.getElementById('pwTakeoverBtn');
      if (tk) tk.addEventListener('click', () => { state.userBrowserControl = !state.userBrowserControl; renderPower(); });
      stage.querySelectorAll('[data-pw-site]').forEach((b) => b.addEventListener('click', () => {
        state.pickedSiteIdx = Number(b.getAttribute('data-pw-site'));
        renderPower();
      }));
      return;
    }

    if (state.powerTab === 'artifacts') {
      stage.innerHTML = `
        <div class="pw-copy">
          <h3>Готовые документы и страницы по ссылке</h3>
          <p>Вместо длинных текстовых простыней Радити отдаёт сразу рабочий результат: документ, таблицу, презентацию, изображение или готовую страницу на <strong>pages.raditi.ru</strong>, которую можно отправить клиенту.</p>
        </div>
        <div class="pw-visual">
          <div class="out-link-pill">kroshka.pages.raditi.ru · открыто для клиентов</div>
          <div class="out-row is-hl"><span>Документ · Коммерческое предложение</span><strong>Готово</strong></div>
          <div class="out-row"><span>Таблица · Расходы за октябрь</span><strong>XLSX / PDF</strong></div>
          <div class="out-row"><span>Презентация · Итоги квартала</span><strong>6 слайдов</strong></div>
        </div>`;
      return;
    }

    if (state.powerTab === 'telegram') {
      stage.innerHTML = `
        <div class="pw-copy">
          <h3>Один помощник в браузере и в Telegram</h3>
          <p>Не нужно ничего устанавливать. Отправьте голосовую или текстовую просьбу в Telegram по дороге на работу — а готовая таблица, письмо или документ уже будут ждать вас и в чате, и в кабинете на ноутбуке.</p>
        </div>
        <div class="pw-visual">
          <div class="out-row"><span>09:14 · Вы в Telegram</span><strong>«Разбери эти 4 счёта»</strong></div>
          <div class="out-row is-hl"><span>09:15 · Радити в Telegram и кабинете</span><strong>Таблица готова: 82 650 ₽</strong></div>
        </div>`;
      return;
    }

    stage.innerHTML = `
      <div class="pw-copy">
        <h3>Проекты с инструкциями и памятью</h3>
        <p>Соберите чаты по одному делу в проект: задайте правила общения, прикрепите прайс или реквизиты — и Радити будет помнить особенности вашего бизнеса в каждом новом диалоге.</p>
      </div>
      <div class="pw-visual">
        <div class="out-row is-hl"><span>Правило проекта «Кофейня Крошка»</span><strong>Коротко, тепло, на «вы»</strong></div>
        <div class="out-row"><span>Файлы контекста</span><strong>прайс_2026.xlsx · договор.pdf</strong></div>
        <div class="out-row"><span>Память помощника</span><strong>Поставщик Иван · доставка вт/пт</strong></div>
      </div>`;
  }

  tabs.forEach((t) => t.addEventListener('click', () => {
    state.powerTab = t.getAttribute('data-power');
    renderPower();
  }));
  renderPower();
}

/* --------------------------------------------------------------------------
   4. SIMPLE 2-FIELD LEAD FORM
   -------------------------------------------------------------------------- */
function initSimpleForm() {
  const form = document.getElementById('simpleLeadForm');
  const done = document.getElementById('fDone');
  const reset = document.getElementById('fReset');
  const err = document.getElementById('fErr');
  const site = document.getElementById('fSite');
  const phone = document.getElementById('fPhone');
  const consent = document.getElementById('fConsent');
  if (!form || !done) return;

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (err) err.textContent = '';
    if (!site.value.trim() || !phone.value.trim()) {
      if (err) err.textContent = 'Заполните оба поля, чтобы мы могли связаться с вами.';
      return;
    }
    if (!consent.checked) {
      if (err) err.textContent = 'Отметьте согласие на обработку персональных данных.';
      return;
    }
    form.hidden = true;
    done.hidden = false;
  });

  if (reset) reset.addEventListener('click', () => { form.reset(); done.hidden = true; form.hidden = false; });
}

initExampleControls();
initVariantSwitcher();
initPowerSection();
initSimpleForm();
