/**
 * Compact Single-Page Spatial Motion Engine
 * - 5-scene 3D spatial deck controller (wheel, keyboard arrows, 1-5 keys, dock pills, Auto-Tour)
 * - Spring-sliding bottom dock indicator pill
 * - Non-obscuring magnetic cursor + 3D perspective tilt + specular sheen
 * - Scene 01 interactive 412 → 1 gravity collapse physics canvas
 * - Scene 03 interactive 4-wave kinetic timeline
 * - Scene 05 interactive 3D rollback stack + Awwwards reference switcher
 */

const REDUCED_QUERY = window.matchMedia('(prefers-reduced-motion: reduce)');
let reducedMotion = REDUCED_QUERY.matches;

/* --------------------------------------------------------------------------
   1. FAST KINETIC PRELOADER
   -------------------------------------------------------------------------- */
function initPreloader() {
  const pre = document.getElementById('preloader');
  const num = document.getElementById('preloaderCounter');
  const bar = document.getElementById('preloaderBar');
  const msg = document.getElementById('preloaderCaption');

  function finish() {
    document.body.classList.remove('is-loading');
    if (pre) pre.classList.add('is-done');
    animateHeroCounters();
  }

  if (reducedMotion || !pre) { finish(); return; }

  const dur = 680;
  const start = performance.now();
  let done = false;
  pre.addEventListener('click', () => { done = true; finish(); });

  function tick(now) {
    if (done) return;
    const p = Math.min(1, (now - start) / dur);
    const eased = 1 - Math.pow(1 - p, 3);
    const v = Math.round(eased * 100);
    if (num) num.textContent = String(v).padStart(3, '0');
    if (bar) bar.style.width = `${v}%`;
    if (msg) {
      msg.textContent = v < 40
        ? 'Подключение 412 сервисов РФ и СНГ…'
        : v < 80
        ? 'Калибровка 289 MCP-серверов и OpenBao Vault…'
        : 'Поверхность намерений готова.';
    }
    if (p < 1) requestAnimationFrame(tick);
    else setTimeout(finish, 110);
  }
  requestAnimationFrame(tick);
}

function animateHeroCounters() {
  document.querySelectorAll('[data-count]').forEach((el) => {
    const target = Number(el.getAttribute('data-count'));
    const suffix = el.getAttribute('data-suffix') || '';
    const isFloat = !Number.isInteger(target);
    if (reducedMotion) {
      el.textContent = (isFloat ? target.toFixed(1).replace('.', ',') : String(target)) + suffix;
      return;
    }
    const start = performance.now();
    const dur = 820;
    function step(now) {
      const t = Math.min(1, (now - start) / dur);
      const val = target * (1 - Math.pow(1 - t, 3));
      el.textContent = (isFloat ? val.toFixed(1).replace('.', ',') : String(Math.round(val))) + suffix;
      if (t < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  });
}

/* --------------------------------------------------------------------------
   2. SPATIAL 5-SCENE DECK CONTROLLER (WHEEL, ARROWS, DOCK, AUTO-TOUR)
   -------------------------------------------------------------------------- */
function initSpatialDeck() {
  const scenes = Array.from(document.querySelectorAll('.scene'));
  const dockTabs = Array.from(document.querySelectorAll('.dock-tab'));
  const indicator = document.getElementById('dockIndicator');
  const hudLabel = document.getElementById('hudSceneLabel');
  const prevBtn = document.getElementById('dockPrev');
  const nextBtn = document.getElementById('dockNext');
  const tourBtn = document.getElementById('tourToggleBtn');
  const tourText = document.getElementById('tourToggleText');

  let active = 0;
  let wheelLock = 0;
  let tourTimer = null;

  function positionIndicator(idx) {
    const tab = dockTabs[idx];
    if (!tab || !indicator) return;
    indicator.style.width = `${tab.offsetWidth}px`;
    indicator.style.transform = `translate3d(${tab.offsetLeft}px, 0, 0)`;
  }

  function scrambleHudLabel(finalText) {
    if (!hudLabel) return;
    if (reducedMotion) { hudLabel.textContent = finalText; return; }
    const chars = 'АБВГДЕЖЗИКЛМНОПРСТУФХЦЧШ0123456789·/';
    let frame = 0;
    const total = 12;
    const id = setInterval(() => {
      frame++;
      const reveal = Math.floor((frame / total) * finalText.length);
      let out = finalText.slice(0, reveal);
      for (let i = reveal; i < Math.min(reveal + 6, finalText.length); i++) {
        out += finalText[i] === ' ' ? ' ' : chars[Math.floor(Math.random() * chars.length)];
      }
      hudLabel.textContent = frame >= total ? finalText : out;
      if (frame >= total) clearInterval(id);
    }, 24);
  }

  function goTo(idx) {
    const next = ((idx % scenes.length) + scenes.length) % scenes.length;
    if (next === active) return;
    const dir = next > active ? 1 : -1;
    const oldScene = scenes[active];
    const newScene = scenes[next];

    oldScene.classList.remove('is-active', 'is-exit-left', 'is-exit-right');
    oldScene.classList.add(dir > 0 ? 'is-exit-left' : 'is-exit-right');

    newScene.classList.remove('is-exit-left', 'is-exit-right');
    void newScene.offsetWidth;
    newScene.classList.add('is-active');

    active = next;
    dockTabs.forEach((t, i) => t.classList.toggle('is-active', i === active));
    positionIndicator(active);
    scrambleHudLabel(newScene.getAttribute('data-title') || '');

    if (window.raditiField) window.raditiField.setScene(active);
    if (window.innerWidth <= 960) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function stopTour() {
    if (!tourTimer) return;
    clearInterval(tourTimer);
    tourTimer = null;
    if (tourBtn) tourBtn.setAttribute('aria-pressed', 'false');
    if (tourText) tourText.textContent = 'ТУР';
  }

  if (tourBtn) {
    tourBtn.addEventListener('click', () => {
      if (tourTimer) {
        stopTour();
      } else {
        tourBtn.setAttribute('aria-pressed', 'true');
        if (tourText) tourText.textContent = 'СТОП';
        goTo(active + 1);
        tourTimer = setInterval(() => goTo(active + 1), 5200);
      }
    });
  }

  document.querySelectorAll('[data-go-scene]').forEach((el) => {
    el.addEventListener('click', () => {
      stopTour();
      goTo(Number(el.getAttribute('data-go-scene')));
    });
  });

  if (prevBtn) prevBtn.addEventListener('click', () => { stopTour(); goTo(active - 1); });
  if (nextBtn) nextBtn.addEventListener('click', () => { stopTour(); goTo(active + 1); });

  // Wheel navigation on desktop (respects inner scrollable os-canvas)
  window.addEventListener('wheel', (e) => {
    if (window.innerWidth < 961) return;
    const scroller = e.target.closest('.os-canvas');
    if (scroller && scroller.scrollHeight > scroller.clientHeight + 4) {
      const atTop = scroller.scrollTop <= 0 && e.deltaY < 0;
      const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2 && e.deltaY > 0;
      if (!atTop && !atBottom) return;
    }
    const now = performance.now();
    if (now - wheelLock < 650 || Math.abs(e.deltaY) < 28) return;
    wheelLock = now;
    stopTour();
    goTo(e.deltaY > 0 ? active + 1 : active - 1);
  }, { passive: true });

  // Keyboard navigation (← / → / 1-5)
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') { stopTour(); goTo(active + 1); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { stopTour(); goTo(active - 1); }
    else if (['1', '2', '3', '4', '5'].includes(e.key)) { stopTour(); goTo(Number(e.key) - 1); }
  });

  // Keep dock pill aligned on resize & after font load
  window.addEventListener('resize', () => positionIndicator(active), { passive: true });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => positionIndicator(active));
  }
  positionIndicator(0);
  window.raditiDeck = { goTo };
}

/* --------------------------------------------------------------------------
   3. NON-OBSCURING MAGNETIC CURSOR + 3D PERSPECTIVE TILT + SHEEN
   -------------------------------------------------------------------------- */
function initKineticPointer() {
  const dot = document.getElementById('cursorDot');
  const ring = document.getElementById('cursorRing');
  const label = document.getElementById('cursorLabel');
  const canHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  if (canHover && dot && ring && label) {
    let mx = -100, my = -100, rx = -100, ry = -100;
    let active = false;

    window.addEventListener('pointermove', (e) => {
      if (reducedMotion) return;
      mx = e.clientX;
      my = e.clientY;
      if (!active) { active = true; rx = mx; ry = my; document.body.classList.add('has-custom-cursor'); }
      dot.style.transform = `translate3d(${mx}px, ${my}px, 0)`;

      const target = e.target.closest('[data-cursor]');
      if (target) {
        label.textContent = target.getAttribute('data-cursor');
        ring.classList.add('is-labeled');
      } else {
        ring.classList.remove('is-labeled');
      }
    }, { passive: true });

    document.addEventListener('pointerleave', () => {
      document.body.classList.remove('has-custom-cursor');
      active = false;
    });

    function loop() {
      if (active && !reducedMotion) {
        rx += (mx - rx) * 0.17;
        ry += (my - ry) * 0.17;
        ring.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
      }
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);

    // Magnetic buttons
    document.querySelectorAll('[data-magnetic]').forEach((el) => {
      el.addEventListener('pointermove', (e) => {
        if (reducedMotion) return;
        const r = el.getBoundingClientRect();
        const dx = (e.clientX - (r.left + r.width / 2)) * 0.2;
        const dy = (e.clientY - (r.top + r.height / 2)) * 0.2;
        el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      });
      el.addEventListener('pointerleave', () => { el.style.transform = ''; });
    });

    // Subtle 3D tilt & specular glow
    document.addEventListener('pointermove', (e) => {
      if (reducedMotion) return;
      const card = e.target.closest('[data-tilt]');
      if (!card) return;
      const r = card.getBoundingClientRect();
      const px = (e.clientX - r.left) / Math.max(r.width, 1);
      const py = (e.clientY - r.top) / Math.max(r.height, 1);
      card.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
      card.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
      const rxTilt = (0.5 - py) * 5;
      const ryTilt = (px - 0.5) * 6;
      card.style.transform = `perspective(900px) rotateX(${rxTilt.toFixed(2)}deg) rotateY(${ryTilt.toFixed(2)}deg)`;
    }, { passive: true });

    document.addEventListener('pointerout', (e) => {
      const card = e.target.closest('[data-tilt]');
      if (card && !card.contains(e.relatedTarget)) card.style.transform = '';
    });
  }
}

/* --------------------------------------------------------------------------
   4. SCENE 01 — LIVE 412 → 1 GRAVITY COLLAPSE PHYSICS CANVAS
   -------------------------------------------------------------------------- */
function initCollapsePhysics() {
  const canvas = document.getElementById('collapseCanvas');
  const slider = document.getElementById('collapseSlider');
  const sliderVal = document.getElementById('collapseSliderValue');
  const eraLabel = document.getElementById('collapseEraLabel');
  const switchesEl = document.getElementById('collapseSwitches');
  const savedEl = document.getElementById('collapseSaved');
  const coreLabel = document.getElementById('collapseCoreLabel');
  const presetBtns = Array.from(document.querySelectorAll('[data-collapse-preset]'));
  if (!canvas || !slider) return;

  const ctx = canvas.getContext('2d');
  const services = [
    { name: 'Яндекс 360', type: 'off' }, { name: 'Telegram', type: 'comm' }, { name: 'СберБанк', type: 'off' },
    { name: 'Ozon', type: 'comm' }, { name: 'Wildberries', type: 'comm' }, { name: 'ВкусВилл', type: 'off' },
    { name: '2ГИС', type: 'off' }, { name: 'Т-Инвестиции', type: 'off' }, { name: 'Госуслуги', type: 'web' },
    { name: '1С:УТ', type: 'comm' }, { name: 'WhatsApp', type: 'comm' }, { name: 'Авито', type: 'comm' },
    { name: 'Лента', type: 'off' }, { name: 'Туту.ру', type: 'off' }, { name: 'Aqara', type: 'off' },
    { name: 'МойСклад', type: 'comm' }, { name: 'ЕМИАС', type: 'web' }, { name: 'СДЭК', type: 'comm' },
    { name: 'Kaspi.kz', type: 'comm' }, { name: 'Uzum', type: 'comm' }, { name: 'Я.Go', type: 'api' },
    { name: 'Диадок', type: 'comm' }, { name: 'ЖКХ / ЕПД', type: 'web' }, { name: 'Kaspersky', type: 'off' },
  ];
  const colorMap = { off: '#2E9F62', comm: '#FF6B24', api: '#FFC547', web: '#C9B199' };

  let width = 520, height = 320;
  let compression = 0.18;
  let targetCompression = 0.18;

  const rings = [0.54, 0.76, 0.96];
  const nodes = services.map((s, i) => {
    const ringIdx = i % 3;
    const slotInRing = Math.floor(i / 3);
    const slotsPerRing = Math.ceil(services.length / 3);
    const angle = (slotInRing / slotsPerRing) * Math.PI * 2 + ringIdx * (Math.PI / slotsPerRing);
    return {
      ...s,
      angle,
      ring: rings[ringIdx],
      orbitSpeed: (0.12 + ringIdx * 0.04) * (ringIdx % 2 === 0 ? 1 : -1),
      x: 260, y: 160,
    };
  });

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth || 520;
    height = canvas.clientHeight || 320;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  window.addEventListener('resize', resize, { passive: true });

  function updateReadout(val) {
    const pct = Math.round(val);
    targetCompression = pct / 100;
    if (sliderVal) sliderVal.textContent = `СЖАТИЕ: ${pct}%`;
    const switches = Math.max(1, Math.round(48 - 47 * (pct / 100)));
    const saved = Math.round(115 * (pct / 100));
    if (switchesEl) switchesEl.textContent = String(switches);
    if (savedEl) savedEl.textContent = saved >= 60 ? `${Math.floor(saved / 60)}ч ${saved % 60}м` : `${saved} мин`;
    if (eraLabel) {
      eraLabel.textContent = pct < 35
        ? '2026 · ФРАГМЕНТАЦИЯ 412 ЭКРАНОВ'
        : pct < 78
        ? '2030 · MCP-ШЛЮЗ + КАРТОЧКИ A2UI'
        : '2035–2045 · ЕДИНАЯ ПОВЕРХНОСТЬ НАМЕРЕНИЙ';
    }
    if (coreLabel) {
      const sc = 0.78 + (pct / 100) * 0.32;
      coreLabel.style.transform = `translate(-50%, -50%) scale(${sc.toFixed(2)})`;
      coreLabel.style.boxShadow = `0 0 ${Math.round(28 + pct * 0.65)}px rgba(255, 107, 36, ${(0.25 + pct * 0.005).toFixed(2)})`;
    }
    presetBtns.forEach((b) => {
      const pv = Number(b.getAttribute('data-collapse-preset'));
      b.classList.toggle('is-active', Math.abs(pv - pct) <= 12);
    });
  }

  slider.addEventListener('input', () => updateReadout(Number(slider.value)));
  presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = Number(btn.getAttribute('data-collapse-preset'));
      slider.value = String(v);
      updateReadout(v);
      if (window.raditiField) window.raditiField.triggerPulse();
    });
  });
  updateReadout(18);

  let t = 0;
  function draw() {
    compression += (targetCompression - compression) * (reducedMotion ? 1 : 0.09);
    if (!reducedMotion) t += 0.008;
    ctx.clearRect(0, 0, width, height);

    const cx = width / 2, cy = height / 2;
    const rx = width * 0.43, ry = height * 0.42;

    ctx.strokeStyle = 'rgba(255, 241, 222, 0.06)';
    ctx.lineWidth = 1;
    [0.36, 0.66, 0.92].forEach((r) => {
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * r * (1 - compression * 0.54), ry * r * (1 - compression * 0.54), 0, 0, Math.PI * 2);
      ctx.stroke();
    });

    nodes.forEach((n, idx) => {
      const a = n.angle + t * n.orbitSpeed * (1 + compression * 1.5);
      const spread = (1 - compression * 0.85) * n.ring;
      n.x += (cx + Math.cos(a) * rx * spread - n.x) * 0.14;
      n.y += (cy + Math.sin(a) * ry * spread - n.y) * 0.14;

      // Filament + travelling energy spark toward core
      ctx.strokeStyle = `rgba(255, 197, 71, ${(0.09 + compression * 0.34).toFixed(2)})`;
      ctx.lineWidth = 0.8 + compression * 0.7;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(n.x, n.y);
      ctx.stroke();

      if (!reducedMotion && idx % 3 === 0) {
        const sp = (t * 1.6 + idx * 0.27) % 1;
        const sx = n.x + (cx - n.x) * sp;
        const sy = n.y + (cy - n.y) * sp;
        ctx.fillStyle = '#FFC547';
        ctx.beginPath();
        ctx.arc(sx, sy, 2.1, 0, Math.PI * 2);
        ctx.fill();
      }

      const alpha = Math.max(0.2, 1 - compression * 0.7);
      ctx.font = '500 10.5px "JetBrains Mono Variable", monospace';
      const tw = ctx.measureText(n.name).width;
      const bw = tw + 24, bh = 21;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = 'rgba(18, 10, 7, 0.9)';
      ctx.strokeStyle = colorMap[n.type];
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(n.x - bw / 2, n.y - bh / 2, bw, bh, 10);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = colorMap[n.type];
      ctx.beginPath();
      ctx.arc(n.x - bw / 2 + 8, n.y, 2.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#FFF3E2';
      ctx.textBaseline = 'middle';
      ctx.fillText(n.name, n.x - bw / 2 + 15, n.y + 0.5);
      ctx.restore();
    });

    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
}

/* --------------------------------------------------------------------------
   5. SCENE 03 — INTERACTIVE 4-WAVE TIMELINE
   -------------------------------------------------------------------------- */
function initTimelineWaves() {
  const pills = Array.from(document.querySelectorAll('#eraPills .era-chip'));
  const stage = document.getElementById('eraStageCard');
  if (!stage || !pills.length) return;

  const waves = [
    {
      title: 'Композируемый суперагент поверх MCP и web_*',
      desc: 'Прорыв 2025–2026 в Рунете: ВкусВилл, Лента, Туту.ру, 2ГИС, Яндекс 360, Т-Инвестиции и СберБизнес открыли официальные MCP. Рядом с чатом оживают интерактивные карточки-артефакты.',
      bullets: ['151 готовый MCP + 136 API + 125 закрытых порталов через облачный браузер web_*', '35+ из 100 ежедневных кейсов работают проактивно по raditi_schedule_* (readOnly)'],
      flow: `
        <div class="flow-box is-gold mono">ОКНО ЧАТА + ИНТЕРАКТИВНЫЕ КАРТОЧКИ</div>
        <div class="flow-row">
          <div class="flow-box is-accent">35 офиц. MCP<br><span class="mono">ВкусВилл · 2ГИС</span></div>
          <div class="flow-box">116 comm. MCP<br><span class="mono">TG · WB · 1С</span></div>
          <div class="flow-box">125 web_*<br><span class="mono">Госуслуги · ЖКХ</span></div>
        </div>`,
    },
    {
      title: 'Intent-Based UI и смерть меню (Я. Нильсен)',
      desc: 'Пользователь задаёт желаемый исход и ограничения; компилятор за 200 мс строит типизированную модель задачи и проецирует её в выверенные компоненты дизайн-системы A2UI.',
      bullets: ['Ноль баннеров, сторис банков и 4-уровневых меню — только элементы решения', 'Сквозные сцены: пробки 2ГИС, корзина ВкусВилл и платёжка ЕПД на одном полотне'],
      flow: `
        <div class="flow-box is-accent mono">ТИПИЗИРОВАННАЯ МОДЕЛЬ ЗАДАЧИ (TASK DATA MODEL)</div>
        <div class="flow-row">
          <div class="flow-box is-gold">Слайдеры КБЖУ</div>
          <div class="flow-box is-gold">Карты изохрон</div>
          <div class="flow-box is-gold">Сравнение цен</div>
        </div>`,
    },
    {
      title: 'Эфемерная ОС и пластичный софт (Ink & Switch)',
      desc: 'Одноразовые микро-приложения живут 2 минуты (поделить счёт, проверить квартиру на Циане) и растворяются, а удачные экраны закрепляются и перестраиваются голосом.',
      bullets: ['Постепенное обогащение: «добавь колонку маржи WB и шли каждый понедельник»', '4 якоря мышечной памяти решают «парадокс предсказуемости»'],
      flow: `
        <div class="flow-row">
          <div class="flow-box">Одноразовый UI<br><span class="mono">живёт 2 мин</span></div>
          <div class="flow-box is-gold">Пластичный софт<br><span class="mono">digital clay</span></div>
          <div class="flow-box is-accent">Орбита ритуалов<br><span class="mono">07:30 · 09:00</span></div>
        </div>
        <div class="flow-box mono">4 ЯКОРЯ МЫШЕЧНОЙ ПАМЯТИ ↔ 0 ОТДЕЛЬНЫХ ПРИЛОЖЕНИЙ</div>`,
    },
    {
      title: 'Симбиотическая среда и экономика агентов A2A',
      desc: 'Личный агент с зашифрованным графом памяти сам торгуется с агентами банков, страховых и магазинов — а микро-UI появляется на 5 секунд для биометрического подтверждения.',
      bullets: ['98% цифрового шума отсекается до экрана: вместо push — готовое решение', 'Selective Disclosure (152-ФЗ) + криптографические мандаты и откат 24ч'],
      flow: `
        <div class="flow-box is-gold mono">УПРЕЖДАЮЩИЙ МИКРО-UI ЗА 5 СЕК ДО ТРЕНИЯ</div>
        <div class="flow-row">
          <div class="flow-box is-accent">Ваш агент</div>
          <div class="flow-box mono">⇄ A2A торги ⇄</div>
          <div class="flow-box">Ритейл · Банки · ФНС</div>
        </div>`,
    },
  ];

  function renderWave(i) {
    const w = waves[i];
    pills.forEach((p, idx) => p.classList.toggle('is-active', idx === i));
    stage.innerHTML = `
      <div class="era-visual-flow">${w.flow}</div>
      <div class="era-narrative">
        <h3>${w.title}</h3>
        <p>${w.desc}</p>
        <ul class="era-bullets-sm">${w.bullets.map((b) => `<li>${b}</li>`).join('')}</ul>
      </div>
    `;
  }

  pills.forEach((p) => p.addEventListener('click', () => {
    renderWave(Number(p.getAttribute('data-era')));
    if (window.raditiField) window.raditiField.triggerPulse();
  }));
  renderWave(0);
}

/* --------------------------------------------------------------------------
   6. SCENE 05 — INTERACTIVE ROLLBACK, AWWWARDS REFS & MOTION TOGGLE
   -------------------------------------------------------------------------- */
function initTrustAndControls() {
  const stack = document.getElementById('rollbackStack');
  const btn = document.getElementById('stackToggleBtn');
  const label = document.getElementById('stackToggleLabel');
  const badge = document.getElementById('stackBadge');
  const heading = document.getElementById('stackHeading');
  const v1 = document.getElementById('diffVal1');
  const v2 = document.getElementById('diffVal2');
  const v3 = document.getElementById('diffVal3');

  if (stack && btn) {
    btn.addEventListener('click', () => {
      const reverted = stack.getAttribute('data-state') === 'reverted';
      if (!reverted) {
        stack.setAttribute('data-state', 'reverted');
        if (badge) badge.textContent = 'ОТКАЧЕНО К СНИМКУ 16:14';
        if (heading) heading.textContent = 'Состояние восстановлено без потерь';
        if (v1) v1.textContent = 'Как до запуска';
        if (v2) v2.textContent = 'Черновик удалён';
        if (v3) v3.textContent = '0 ₽ списано';
        if (label) label.textContent = 'Применить решение снова';
      } else {
        stack.setAttribute('data-state', 'applied');
        if (badge) badge.textContent = 'ПРИМЕНЕНО ПО HMAC';
        if (heading) heading.textContent = 'Автоакция заблокирована, поставка готова';
        if (v1) v1.textContent = 'Исключены';
        if (v2) v2.textContent = '420 шт · черновик';
        if (v3) v3.textContent = '+64 800 ₽';
        if (label) label.textContent = 'Откатить к снимку 16:14';
      }
      if (window.raditiField) window.raditiField.triggerPulse();
    });
  }

  // Interactive Awwwards reference pills
  const awPills = Array.from(document.querySelectorAll('#awRefPills .aw-pill'));
  const awDetail = document.getElementById('awRefDetail');
  const awTexts = [
    '<strong>Lusion v3 (Awwwards SOTY 2023):</strong> реалтайм-полотно WebGL2 / GLSL с доменным шумом, радиальной ударной волной переходов и физикой частиц на 60 fps.',
    '<strong>Igloo Inc · abeto (Awwwards SOTY 2024):</strong> атмосферный процедурный фон, инженерная телеметрия координат в HUD и одноэкранная кинематографическая подача.',
    '<strong>Lando Norris · OFF+BRAND (Awwwards SOTY 2025):</strong> редакционный масштаб Unbounded, смелые типографические акценты и чёткий ритм смены сцен.',
    '<strong>Obys Agency &amp; Studio Freight (Lenis):</strong> построчные mask-reveals, волосяная сетка, скрамбл-переходы заголовков и инерционная физика перелистывания.',
    '<strong>Konpo (Surge AI) &amp; Osmo (Dennis Snellenberg):</strong> «Enterprise-Grade Delight», пружинный скользящий док, магнитные кнопки, 3D-наклон карточек и не перекрывающий текст курсор.',
    '<strong>Ink &amp; Switch · Google GenUI (2025–2026):</strong> пластичный софт (Malleable UI), Intent-Based Outcome Specification (Я. Нильсен) и декларативная проекция A2UI / MCP Apps.',
  ];
  awPills.forEach((p) => {
    const activate = () => {
      const idx = Number(p.getAttribute('data-aw'));
      awPills.forEach((x) => x.classList.toggle('is-active', x === p));
      if (awDetail) awDetail.innerHTML = awTexts[idx];
    };
    p.addEventListener('mouseenter', activate);
    p.addEventListener('click', activate);
  });

  // Live Motion Toggle
  const motionBtn = document.getElementById('motionToggleBtn');
  const motionText = document.getElementById('motionToggleText');
  if (motionBtn && motionText) {
    function sync() {
      document.body.classList.toggle('reduced-motion', reducedMotion);
      motionBtn.setAttribute('aria-pressed', String(reducedMotion));
      motionText.textContent = reducedMotion ? 'REDUCED' : 'MOTION';
      if (window.raditiField) window.raditiField.setReduced(reducedMotion);
    }
    sync();
    motionBtn.addEventListener('click', () => { reducedMotion = !reducedMotion; sync(); });
  }
}

initPreloader();
initSpatialDeck();
initKineticPointer();
initCollapsePhysics();
initTimelineWaves();
initTrustAndControls();
