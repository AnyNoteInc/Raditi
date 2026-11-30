/**
 * Радити — Redesign 2026-11 «Живая мастерская» Interactive Engine
 * - Scroll progress, active nav link highlighting, mobile drawer, kinetic reveals, subtle tilt & pointer halo
 * - Act 01 Hero Live Glass-Box Workspace (4 real Raditi scenarios + live step animation + save/undo)
 * - Act 02 4-Engine Bento (Live Cloud Browser with "Взять управление", 4 Artifacts switcher, Projects switcher)
 * - Act 04 Tangerine Live Control Simulator (Stop & Undo)
 * - Act 06 Interactive 2-field Lead Form with validation
 */

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* --------------------------------------------------------------------------
   1. HEADER SCROLL PROGRESS, ACTIVE NAV, MOBILE MENU & POINTER HALO
   -------------------------------------------------------------------------- */
function initChromeAndMotion() {
  const progress = document.getElementById('scrollProgress');
  const navLinks = Array.from(document.querySelectorAll('.desktop-nav a'));
  const sections = navLinks.map((a) => document.querySelector(a.getAttribute('href'))).filter(Boolean);
  const toggle = document.getElementById('menuToggle');
  const mobileNav = document.getElementById('mobileNav');
  const halo = document.getElementById('pointerHalo');

  if (toggle && mobileNav) {
    const closeMenu = () => {
      toggle.setAttribute('aria-expanded', 'false');
      mobileNav.hidden = true;
    };
    toggle.addEventListener('click', () => {
      const open = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', String(!open));
      mobileNav.hidden = open;
    });
    mobileNav.querySelectorAll('a').forEach((a) => a.addEventListener('click', closeMenu));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
    window.addEventListener('resize', () => { if (window.innerWidth > 860) closeMenu(); }, { passive: true });
  }

  // Reveal observer + immediate hero paint + scroll safety sweep (nothing can stay hidden!)
  const reveals = Array.from(document.querySelectorAll('.reveal'));
  const revealElement = (el) => {
    if (el.classList.contains('is-in')) return;
    const d = Number(el.getAttribute('data-delay') || 0);
    if (d && !reducedMotion) el.style.transitionDelay = `${Math.min(d, 120)}ms`;
    el.classList.add('is-in');
  };
  document.querySelectorAll('.hero .reveal').forEach(revealElement);

  const sweepReveals = () => {
    const cutoff = window.innerHeight * 1.04;
    reveals.forEach((el) => {
      if (!el.classList.contains('is-in') && el.getBoundingClientRect().top <= cutoff) {
        revealElement(el);
      }
    });
  };

  const revObs = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      revealElement(entry.target);
      revObs.unobserve(entry.target);
    });
  }, { threshold: 0.01, rootMargin: '0px 0px 90px 0px' });
  reveals.forEach((el) => { if (!el.classList.contains('is-in')) revObs.observe(el); });
  sweepReveals();

  // Scroll progress + active link + reveal sweep
  window.addEventListener('scroll', () => {
    sweepReveals();
    const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    if (progress) progress.style.width = `${Math.min(100, (window.scrollY / max) * 100)}%`;
    const probe = window.scrollY + window.innerHeight * 0.35;
    let currentId = '';
    sections.forEach((sec) => { if (sec.offsetTop <= probe) currentId = `#${sec.id}`; });
    navLinks.forEach((a) => a.classList.toggle('is-current', a.getAttribute('href') === currentId));
  }, { passive: true });

  // Pointer halo + subtle magnetic buttons + gentle 3D card tilt
  if (!reducedMotion && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    let hx = -300, hy = -300, tx = -300, ty = -300, seen = false;
    window.addEventListener('pointermove', (e) => {
      tx = e.clientX;
      ty = e.clientY;
      if (!seen && halo) { seen = true; hx = tx; hy = ty; halo.style.opacity = '1'; }
    }, { passive: true });
    function animateHalo() {
      if (seen && halo) {
        hx += (tx - hx) * 0.12;
        hy += (ty - hy) * 0.12;
        halo.style.transform = `translate3d(${hx}px, ${hy}px, 0)`;
      }
      requestAnimationFrame(animateHalo);
    }
    requestAnimationFrame(animateHalo);

    document.querySelectorAll('[data-magnetic]').forEach((el) => {
      el.addEventListener('pointermove', (e) => {
        const r = el.getBoundingClientRect();
        const dx = (e.clientX - (r.left + r.width / 2)) * 0.16;
        const dy = (e.clientY - (r.top + r.height / 2)) * 0.16;
        el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      });
      el.addEventListener('pointerleave', () => { el.style.transform = ''; });
    });

    document.querySelectorAll('[data-tilt]').forEach((card) => {
      card.addEventListener('pointermove', (e) => {
        const r = card.getBoundingClientRect();
        const px = (e.clientX - r.left) / Math.max(r.width, 1);
        const py = (e.clientY - r.top) / Math.max(r.height, 1);
        const rx = (0.5 - py) * 3.5;
        const ry = (px - 0.5) * 4;
        card.style.transform = `perspective(900px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
      });
      card.addEventListener('pointerleave', () => { card.style.transform = ''; });
    });
  }
}

/* --------------------------------------------------------------------------
   2. ACT 01 — HERO LIVE GLASS-BOX WORKSPACE (4 REAL SCENARIOS)
   -------------------------------------------------------------------------- */
function initHeroGlassbox() {
  const tabs = Array.from(document.querySelectorAll('#demoTabs .gb-tab'));
  const promptEl = document.getElementById('demoPrompt');
  const stepsEl = document.getElementById('demoSteps');
  const artifactEl = document.getElementById('demoArtifact');
  const phaseBadge = document.getElementById('demoPhaseBadge');
  const phaseText = document.getElementById('demoPhaseText');
  const applyBtn = document.getElementById('demoApplyBtn');
  const applyLabel = document.getElementById('demoApplyLabel');
  const undoBtn = document.getElementById('demoUndoBtn');
  const star = document.getElementById('demoStar');
  if (!artifactEl) return;

  const state = { key: 'compare', saved: false, emailTone: 'warm', copiedLink: false, copiedEmail: false };

  const SCENARIOS = {
    compare: {
      prompt: 'Найди трёх поставщиков кофейного зерна и сравни цены за килограмм',
      steps: ['01 Открыл свой браузер', '02 Сверил 3 прайса', '03 Таблица готова'],
      applyLabel: 'Сохранить в документы',
      savedBadge: 'СОХРАНЕНО В ДОКУМЕНТЫ',
      render() {
        return `
          <div class="art-head-row">
            <span class="art-head-title">Таблица поставщиков зерна · 1 кг</span>
            <span class="art-url-badge mono">ЭКОНОМИЯ 230 ₽ / КГ</span>
          </div>
          <div class="art-table">
            <div class="art-tr is-best">
              <div><div>RoastLab (Эфиопия Сидамо)</div><small>Доставка завтра · от 5 кг · ссылка проверена</small></div>
              <strong>1 390 ₽</strong>
            </div>
            <div class="art-tr">
              <div><div>CoffeeCraft (Бразилия Сантос)</div><small>Доставка 2 дня · от 10 кг</small></div>
              <strong>1 540 ₽</strong>
            </div>
            <div class="art-tr">
              <div><div>ЗерноПро (Смесь эспрессо)</div><small>Доставка 3 дня · самовывоз</small></div>
              <strong>1 620 ₽</strong>
            </div>
          </div>`;
      },
    },
    page: {
      prompt: 'Сделай страницу с нашим меню и дай ссылку для клиентов',
      steps: ['01 Собрал верстку', '02 Проверил на телефоне', '03 Готово к публикации'],
      applyLabel: 'Опубликовать по ссылке',
      savedBadge: 'ОПУБЛИКОВАНО · PAGES.RADITI.RU',
      render() {
        return `
          <div class="art-head-row">
            <span class="art-head-title">Предпросмотр страницы кофейни</span>
            <span class="art-url-badge mono">kroshka.pages.raditi.ru</span>
          </div>
          <div class="live-page-mock">
            <div class="lpm-top">
              <strong>КРОШКА · МЕНЮ</strong>
              <span class="mono" style="color:var(--accent-text)">08:00–21:00</span>
            </div>
            <div class="lpm-item"><span>Капучино 300 мл</span><strong>240 ₽</strong></div>
            <div class="lpm-item"><span>Лавандовый раф</span><strong>290 ₽</strong></div>
            <div class="lpm-item"><span>Круассан миндальный</span><strong>210 ₽</strong></div>
            <button type="button" class="lpm-copy-btn" data-copy-link>${state.copiedLink ? 'Ссылка скопирована ✓' : 'Скопировать kroshka.pages.raditi.ru'}</button>
          </div>`;
      },
    },
    contract: {
      prompt: 'Прочитай договор аренды и выпиши все сроки и скрытые штрафы',
      steps: ['01 Прочитал 14 страниц PDF', '02 Выделил риски', '03 Выжимка готова'],
      applyLabel: 'Сохранить выжимку',
      savedBadge: 'ВЫЖИМКА СОХРАНЕНА',
      render() {
        return `
          <div class="art-head-row">
            <span class="art-head-title">Главное из Договор_аренды.pdf</span>
            <span class="art-url-badge mono">3 ВАЖНЫХ ПУНКТА</span>
          </div>
          <div class="art-table">
            <div class="art-tr is-warn">
              <div><div>Пункт 4.2 · Пеня за просрочку</div><small>0,5% за каждый день — выше обычных 0,1%</small></div>
              <strong>РИСК</strong>
            </div>
            <div class="art-tr is-best">
              <div><div>Пункт 7.1 · Выезд без штрафа</div><small>Уведомить арендодателя письменно за 60 дней</small></div>
              <strong>60 ДНЕЙ</strong>
            </div>
            <div class="art-tr">
              <div><div>Пункт 9.4 · Индексация ставки</div><small>Не чаще 1 раза в год, максимум +7%</small></div>
              <strong>≤ 7%</strong>
            </div>
          </div>`;
      },
    },
    letter: {
      prompt: 'Напиши поставщику письмо: переносим поставку на пятницу',
      steps: ['01 Подобрал тон', '02 Проверил детали', '03 Черновик готов'],
      applyLabel: 'Сохранить письмо',
      savedBadge: 'ПИСЬМО В ДОКУМЕНТАХ',
      render() {
        const text = state.emailTone === 'warm'
          ? 'Иван, добрый день! Подскажите, пожалуйста, удобно ли перенести нашу поставку зерна на пятницу до 11:00? Объём прежний — 12 кг Эфиопии. Заранее большое спасибо!'
          : 'Здравствуйте, Иван! Просим согласовать перенос плановой поставки зерна (12 кг, Эфиопия Сидамо) на пятницу в интервале 09:00–11:00. Просим подтвердить ответным письмом.';
        return `
          <div class="art-head-row">
            <span class="art-head-title">Черновик письма поставщику</span>
            <div class="tone-pills">
              <button type="button" class="tone-pill ${state.emailTone === 'warm' ? 'is-active' : ''}" data-tone="warm">Теплее</button>
              <button type="button" class="tone-pill ${state.emailTone === 'formal' ? 'is-active' : ''}" data-tone="formal">Официальнее</button>
            </div>
          </div>
          <div class="email-mock">${text}</div>
          <button type="button" class="lpm-copy-btn" data-copy-email>${state.copiedEmail ? 'Текст скопирован ✓' : 'Скопировать текст письма'}</button>`;
      },
    },
  };

  function paintArtifact() {
    const sc = SCENARIOS[state.key];
    artifactEl.innerHTML = sc.render();
    const copyLinkBtn = artifactEl.querySelector('[data-copy-link]');
    if (copyLinkBtn) {
      copyLinkBtn.addEventListener('click', () => { state.copiedLink = true; paintArtifact(); });
    }
    const copyEmailBtn = artifactEl.querySelector('[data-copy-email]');
    if (copyEmailBtn) {
      copyEmailBtn.addEventListener('click', () => { state.copiedEmail = true; paintArtifact(); });
    }
    artifactEl.querySelectorAll('[data-tone]').forEach((b) => {
      b.addEventListener('click', () => {
        state.emailTone = b.getAttribute('data-tone');
        state.copiedEmail = false;
        paintArtifact();
      });
    });
  }

  function syncSavedUI() {
    const sc = SCENARIOS[state.key];
    if (phaseBadge) phaseBadge.classList.toggle('is-saved', state.saved);
    if (phaseText) phaseText.textContent = state.saved ? sc.savedBadge : 'ЧЕРНОВИК ГОТОВ';
    if (applyBtn) applyBtn.disabled = state.saved;
    if (applyLabel) applyLabel.textContent = state.saved ? 'Сохранено ✓' : sc.applyLabel;
    if (undoBtn) undoBtn.hidden = !state.saved;
  }

  function loadScenario(key, animate = true) {
    state.key = key;
    state.saved = false;
    state.copiedLink = false;
    state.copiedEmail = false;
    const sc = SCENARIOS[key];

    tabs.forEach((t) => {
      const active = t.getAttribute('data-demo') === key;
      t.classList.toggle('is-active', active);
      t.setAttribute('aria-selected', String(active));
    });
    if (promptEl) promptEl.textContent = sc.prompt;

    if (animate && !reducedMotion) {
      artifactEl.classList.add('is-morphing');
      if (star) star.classList.add('is-working');
      if (phaseText) phaseText.textContent = 'ИЩУ И СОБИРАЮ…';
      if (stepsEl) {
        stepsEl.innerHTML = sc.steps.map((s, i) => `<span class="gb-step-pill ${i === 0 ? 'is-working' : ''}">${s}</span>`).join('');
        const pills = stepsEl.querySelectorAll('.gb-step-pill');
        setTimeout(() => { if (pills[0]) { pills[0].className = 'gb-step-pill is-done'; } if (pills[1]) pills[1].className = 'gb-step-pill is-working'; }, 160);
        setTimeout(() => { if (pills[1]) { pills[1].className = 'gb-step-pill is-done'; } if (pills[2]) pills[2].className = 'gb-step-pill is-done'; }, 340);
      }
      setTimeout(() => {
        paintArtifact();
        artifactEl.classList.remove('is-morphing');
        if (star) star.classList.remove('is-working');
        syncSavedUI();
      }, 360);
    } else {
      if (stepsEl) stepsEl.innerHTML = sc.steps.map((s) => `<span class="gb-step-pill is-done">${s}</span>`).join('');
      paintArtifact();
      syncSavedUI();
    }
  }

  tabs.forEach((t) => t.addEventListener('click', () => loadScenario(t.getAttribute('data-demo'), true)));
  if (applyBtn) {
    applyBtn.addEventListener('click', () => {
      state.saved = true;
      syncSavedUI();
    });
  }
  if (undoBtn) {
    undoBtn.addEventListener('click', () => {
      state.saved = false;
      syncSavedUI();
      if (phaseText) phaseText.textContent = 'ОТМЕНЕНО · ВСЁ КАК БЫЛО';
    });
  }

  loadScenario('compare', false);
}

/* --------------------------------------------------------------------------
   3. ACT 02 — INTERACTIVE 4-ENGINE BENTO (CLOUD BROWSER, ARTIFACTS, PROJECTS)
   -------------------------------------------------------------------------- */
function initTechBento() {
  // Bento 01: Cloud Browser + Takeover button
  const browser = document.getElementById('miniBrowser');
  const takeoverBtn = document.getElementById('takeoverBtn');
  const takeoverLabel = document.getElementById('takeoverLabel');
  const mbState = document.getElementById('mbState');
  const mbCursor = document.getElementById('mbCursor');
  const mbLog = document.getElementById('mbLog');
  const mbCards = Array.from(document.querySelectorAll('[data-mb-card]'));

  if (browser && takeoverBtn) {
    let userControl = false;
    let scanIdx = 0;
    const coords = [
      { left: '16%', top: '34%', log: '→ Считываю Эфиопия Сидамо: 1 390 ₽/кг, доставка завтра…' },
      { left: '48%', top: '36%', log: '→ Сверяю Бразилия Сантос: 1 460 ₽/кг, от 10 кг…' },
      { left: '78%', top: '34%', log: '→ Проверяю Колумбия Супремо: 1 580 ₽/кг, в наличии…' },
    ];

    function highlightCard(i, prefix = '') {
      mbCards.forEach((c, idx) => c.classList.toggle('is-scanned', idx === i));
      if (mbCursor && !userControl) {
        mbCursor.style.left = coords[i].left;
        mbCursor.style.top = coords[i].top;
      }
      if (mbLog) mbLog.textContent = prefix || coords[i].log;
    }

    setInterval(() => {
      if (userControl || reducedMotion) return;
      scanIdx = (scanIdx + 1) % coords.length;
      highlightCard(scanIdx);
    }, 2400);

    takeoverBtn.addEventListener('click', () => {
      userControl = !userControl;
      browser.setAttribute('data-mode', userControl ? 'user' : 'agent');
      takeoverBtn.setAttribute('aria-pressed', String(userControl));
      if (takeoverLabel) takeoverLabel.textContent = userControl ? 'Вернуть помощнику' : 'Взять управление';
      if (mbState) mbState.textContent = userControl ? 'УПРАВЛЯЕТЕ ВЫ' : 'РАБОТАЕТ РАДИТИ';
      if (mbLog) mbLog.textContent = userControl ? '✓ Вы управляете браузером напрямую — нажмите на любую карточку цены.' : coords[scanIdx].log;
    });

    mbCards.forEach((c, idx) => {
      c.addEventListener('click', () => {
        highlightCard(idx, `✓ Выбрана позиция #${idx + 1} (${userControl ? 'вы управляете браузером' : 'помощник зафиксировал ваш выбор'}).`);
      });
    });
  }

  // Bento 02: 4 Living Artifacts Switcher
  const artTabs = Array.from(document.querySelectorAll('#artTabs .art-tab'));
  const artPreview = document.getElementById('artPreview');
  const artifacts = {
    doc: `<span class="mono" style="color:var(--marker)">ДОКУМЕНТ · КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ</span>
      <div style="font-size:15px;font-weight:600">Поставка кофе для офисов · 2026</div>
      <div style="font-size:12.5px;color:var(--on-ink)">Структурированный документ с таблицей тарифов, сроками и условиями — можно править в чате или скачать.</div>`,
    canvas: `<span class="mono" style="color:var(--marker)">ХОЛСТ · СХЕМА ЗАПУСКА АКЦИИ</span>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px">
        <div style="padding:8px;border-radius:8px;background:rgba(255,107,36,.18);font-size:11.5px;text-align:center">1. Пост в TG</div>
        <div style="padding:8px;border-radius:8px;background:rgba(255,197,71,.18);font-size:11.5px;text-align:center">2. Страница меню</div>
        <div style="padding:8px;border-radius:8px;background:rgba(46,159,98,.2);font-size:11.5px;text-align:center">3. Рассылка</div>
      </div>`,
    slides: `<span class="mono" style="color:var(--marker)">ПРЕЗЕНТАЦИЯ · 6 СЛАЙДОВ</span>
      <div style="padding:12px;border-radius:10px;background:linear-gradient(135deg,rgba(255,107,36,.24),rgba(255,197,71,.1));border:1px solid rgba(255,197,71,.35)">
        <div style="font-family:var(--font-display);font-size:14px">Итоги квартала · +24% к выручке</div>
        <div style="font-size:11.5px;color:var(--on-ink);margin-top:4px">Слайд 1 из 6 · готово к показу клиентам и партнёрам</div>
      </div>`,
    page: `<span class="mono" style="color:var(--marker)">СТРАНИЦА ПО ССЫЛКЕ</span>
      <div style="padding:10px 12px;border-radius:10px;background:var(--paper);color:var(--ink);display:flex;justify-content:space-between;align-items:center">
        <strong style="font-size:13px">kroshka.pages.raditi.ru</strong>
        <span class="mono" style="color:var(--accent-text)">ОНЛАЙН ✓</span>
      </div>`,
  };
  if (artPreview) {
    const showArt = (k) => {
      artTabs.forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-art') === k));
      artPreview.innerHTML = artifacts[k];
    };
    artTabs.forEach((b) => b.addEventListener('click', () => showArt(b.getAttribute('data-art'))));
    showArt('doc');
  }

  // Bento 04: Projects Context Switcher
  const projPills = Array.from(document.querySelectorAll('#projPills .proj-pill'));
  const projBox = document.getElementById('projPanelBox');
  const projData = {
    rules: `<span class="mono" style="color:var(--marker)">ИНСТРУКЦИИ ПРОЕКТА «КОФЕЙНЯ КРОШКА»</span>
      <div>«Отвечай клиентам коротко и тепло, на «вы». Все цены указывай в рублях. Не используй канцеляризмы.»</div>`,
    files: `<span class="mono" style="color:var(--marker)">ФАЙЛЫ КОНТЕКСТА (3 ФАЙЛА)</span>
      <div>📄 прайс_зерно_2026.xlsx · 📄 договор_аренды.pdf · 📄 меню_осень.docx — доступны в каждом чате проекта.</div>`,
    memory: `<span class="mono" style="color:var(--marker)">ПАМЯТЬ ПОМОЩНИКА</span>
      <div>• Поставщик Иван принимает заказы до четверга 16:00.<br>• Главный хит продаж — лавандовый раф и миндальный круассан.</div>`,
    repo: `<span class="mono" style="color:var(--marker)">РЕПОЗИТОРИЙ GITHUB / GITLAB (ПО ЖЕЛАНИЮ)</span>
      <div>Радити готовит изменения в отдельной ветке. Отправка, слияние и выкладка — только после вашей кнопки подтверждения.</div>`,
  };
  if (projBox) {
    const showProj = (k) => {
      projPills.forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-proj') === k));
      projBox.innerHTML = projData[k];
    };
    projPills.forEach((b) => b.addEventListener('click', () => showProj(b.getAttribute('data-proj'))));
    showProj('rules');
  }
}

/* --------------------------------------------------------------------------
   4. ACT 04 — TANGERINE LIVE CONTROL & UNDO SIMULATOR
   -------------------------------------------------------------------------- */
function initControlSimulator() {
  const card = document.getElementById('controlCard');
  const status = document.getElementById('ccStatus');
  const step2 = document.getElementById('ccStep2');
  const step3 = document.getElementById('ccStep3');
  const note = document.getElementById('ccNote');
  const stopBtn = document.getElementById('ccStopBtn');
  const undoBtn = document.getElementById('ccUndoBtn');
  if (!card || !stopBtn || !undoBtn) return;

  let stopped = false;

  function setRunning() {
    stopped = false;
    card.classList.remove('is-stopped');
    if (status) status.textContent = 'РАДИТИ ВЫПОЛНЯЕТ ШАГИ';
    if (step2) step2.className = 'cc-step is-active';
    if (step3) step3.className = 'cc-step';
    if (note) note.textContent = 'Попробуйте нажать кнопку ниже — ход остановится мгновенно, без лишних действий.';
    stopBtn.textContent = 'Остановить работу';
  }

  stopBtn.addEventListener('click', () => {
    if (stopped) { setRunning(); return; }
    stopped = true;
    card.classList.add('is-stopped');
    if (status) status.textContent = 'ОСТАНОВЛЕНО ВАМИ';
    if (step2) step2.className = 'cc-step';
    if (note) note.textContent = 'Работа остановлена на шаге 02. Никаких лишних отправок и изменений не сделано.';
    stopBtn.textContent = 'Запустить пример снова';
  });

  undoBtn.addEventListener('click', () => {
    stopped = true;
    card.classList.add('is-stopped');
    if (status) status.textContent = 'ПРОСЬБА ОТМЕНЕНА';
    if (step2) step2.className = 'cc-step';
    if (note) note.textContent = 'Последняя просьба отменена: разговор вернулся ровно к тому, что было до неё.';
    stopBtn.textContent = 'Запустить пример снова';
  });
}

/* --------------------------------------------------------------------------
   5. ACT 06 — INTERACTIVE 2-FIELD LEAD FORM
   -------------------------------------------------------------------------- */
function initLeadForm() {
  const form = document.getElementById('leadForm');
  const done = document.getElementById('leadDone');
  const resetBtn = document.getElementById('leadResetBtn');
  const site = document.getElementById('leadSite');
  const phone = document.getElementById('leadPhone');
  const consent = document.getElementById('leadConsent');
  const errSite = document.getElementById('errSite');
  const errPhone = document.getElementById('errPhone');
  const errConsent = document.getElementById('errConsent');
  if (!form || !done) return;

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    let ok = true;
    if (errSite) errSite.textContent = '';
    if (errPhone) errPhone.textContent = '';
    if (errConsent) errConsent.textContent = '';

    if (!site.value.trim()) { errSite.textContent = 'Укажите сайт компании или название дела.'; ok = false; }
    if (!phone.value.trim()) { errPhone.textContent = 'Укажите телефон или Telegram для связи.'; ok = false; }
    if (!consent.checked) { errConsent.textContent = 'Нужно согласие на обработку персональных данных.'; ok = false; }
    if (!ok) return;

    form.hidden = true;
    done.hidden = false;
  });

  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      form.reset();
      done.hidden = true;
      form.hidden = false;
    });
  }
}

initChromeAndMotion();
initHeroGlassbox();
initTechBento();
initControlSimulator();
initLeadForm();
