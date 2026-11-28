/**
 * 3 Simple Everyday-User Homepage Variants Controller (A / B / C)
 * Strict rule: 1 example = 1 strictly clear action, gentle 220ms transition, zero clutter.
 */

const VARIANT_META = {
  a: 'Вариант A «Белый лист»: максимум воздуха, одно понятное поле чата по центру — 1 клик = 1 результат.',
  b: 'Вариант B «Как в Telegram»: знакомый формат переписки — нулевой порог входа для обычного человека.',
  c: 'Вариант C «Было / Стало»: швейцарская ясность — наглядное сравнение «2 часа сами ↔ 1 минута с Радити».',
};

const EXAMPLES = {
  compare: {
    prompt: 'Найди трёх поставщиков кофейного зерна и сравни цены за килограмм',
    title: 'Готова таблица по 3 поставщикам:',
    beforeSteps: [
      'Открыть 12 вкладок с оптовыми сайтами',
      'Скачать три разных прайс-листа в Excel и PDF',
      'Вручную пересчитать цену с доставкой',
    ],
    html: `
      <div class="out-row is-hl"><span>RoastLab · доставка завтра</span><strong>1 390 ₽ / кг</strong></div>
      <div class="out-row"><span>CoffeeCraft · от 10 кг</span><strong>1 540 ₽ / кг</strong></div>
      <div class="out-row"><span>ЗерноПро · самовывоз</span><strong>1 620 ₽ / кг</strong></div>`,
  },
  letter: {
    prompt: 'Напиши поставщику вежливо: переносим поставку на пятницу',
    title: 'Готовое письмо — можно сразу отправить:',
    beforeSteps: [
      'Думать 20 минут, как сформулировать вежливо',
      'Искать прошлую переписку и объём заказа',
      'Переписывать текст три раза на телефоне',
    ],
    html: `<p class="out-letter">«Иван, добрый день! Подскажите, удобно ли перенести нашу поставку зерна (12 кг) на пятницу до 11:00? Заранее большое спасибо!»</p>`,
  },
  page: {
    prompt: 'Сделай страницу с нашим меню и дай ссылку для клиентов',
    title: 'Страница опубликована по ссылке:',
    beforeSteps: [
      'Искать фрилансера или разбираться в конструкторе',
      'Верстать блок за блоком и проверять на телефоне',
      'Ждать 3 дня, чтобы просто показать прайс клиентам',
    ],
    html: `
      <div class="out-link-pill">kroshka.pages.raditi.ru</div>
      <div class="out-row"><span>Капучино · 300 мл</span><strong>240 ₽</strong></div>
      <div class="out-row"><span>Лавандовый раф</span><strong>290 ₽</strong></div>`,
  },
  contract: {
    prompt: 'Прочитай договор аренды и выпиши главные сроки и штрафы',
    title: 'Три главных пункта договора:',
    beforeSteps: [
      'Читать 14 страниц мелкого юридического текста',
      'Пропустить скрытую пеню в пункте 4.2',
      'Платить за срочную консультацию по одному вопросу',
    ],
    html: `
      <div class="out-row is-hl"><span>Пеня за просрочку (п. 4.2)</span><strong>0,5% / день</strong></div>
      <div class="out-row"><span>Уведомление о выезде</span><strong>за 60 дней</strong></div>
      <div class="out-row"><span>Индексация ставки</span><strong>до 7% в год</strong></div>`,
  },
};

const state = {
  variant: 'a',
  example: 'compare',
  baMode: 'after', // 'before' | 'after'
};

/* Variant Switcher (A / B / C) */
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
    renderExamples(false);
  }

  tabs.forEach((t) => t.addEventListener('click', () => setVariant(t.getAttribute('data-set-variant'))));
  setVariant('a');
}

/* Synchronized 1-Action Example Renderer across all 3 Variants */
function renderExamples(animate = true) {
  const ex = EXAMPLES[state.example];
  const aPrompt = document.getElementById('aPromptText');
  const aRes = document.getElementById('aResult');
  const bBody = document.getElementById('bChatBody');
  const cBox = document.getElementById('cCardContent');

  // Sync active chip across all 3 heroes
  document.querySelectorAll('[data-ex]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.getAttribute('data-ex') === state.example);
  });

  const paint = () => {
    if (aPrompt) aPrompt.textContent = ex.prompt;
    if (aRes) {
      aRes.innerHTML = `<div class="res-title">${ex.title}</div>${ex.html}`;
      aRes.classList.remove('is-fade');
    }
    if (bBody) {
      bBody.innerHTML = `
        <div class="tg-msg-user">${ex.prompt}</div>
        <div class="tg-msg-bot"><div class="res-title">${ex.title}</div>${ex.html}</div>`;
      bBody.classList.remove('is-fade');
    }
    if (cBox) {
      if (state.baMode === 'before') {
        cBox.innerHTML = `
          <div class="res-title">Как это происходит без Радити:</div>
          <ul class="ba-before-list">${ex.beforeSteps.map((s) => `<li>${s}</li>`).join('')}</ul>`;
      } else {
        cBox.innerHTML = `<div class="res-title">Одна фраза в Радити → ${ex.title.toLowerCase()}</div>${ex.html}`;
      }
      cBox.classList.remove('is-fade');
    }
  };

  if (animate) {
    if (aRes) aRes.classList.add('is-fade');
    if (bBody) bBody.classList.add('is-fade');
    if (cBox) cBox.classList.add('is-fade');
    setTimeout(paint, 170);
  } else {
    paint();
  }
}

function initExampleControls() {
  document.querySelectorAll('[data-ex]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.example = btn.getAttribute('data-ex');
      state.baMode = 'after';
      syncBaButtons();
      renderExamples(true);
    });
  });

  const beforeBtn = document.getElementById('baBeforeBtn');
  const afterBtn = document.getElementById('baAfterBtn');

  function syncBaButtons() {
    if (beforeBtn) beforeBtn.classList.toggle('is-active', state.baMode === 'before');
    if (afterBtn) afterBtn.classList.toggle('is-active', state.baMode === 'after');
  }

  if (beforeBtn) beforeBtn.addEventListener('click', () => { state.baMode = 'before'; syncBaButtons(); renderExamples(true); });
  if (afterBtn) afterBtn.addEventListener('click', () => { state.baMode = 'after'; syncBaButtons(); renderExamples(true); });
}

/* Simple 2-field Lead Form */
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

  if (reset) {
    reset.addEventListener('click', () => {
      form.reset();
      done.hidden = true;
      form.hidden = false;
    });
  }
}

initExampleControls();
initVariantSwitcher();
initSimpleForm();
