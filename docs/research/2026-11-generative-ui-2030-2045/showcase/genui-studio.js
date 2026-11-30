/**
 * Compact Interactive GenUI OS 2035 Studio + Multi-Surface A2UI Projection + RU/CIS MCP Atlas
 * Grounded in docs/research/2026-11-ru-cis-market-mcp (412 services, 30 verticals, 289 MCP, 100 daily cases).
 */

/* ============================================================================
   1. SCENE 02 — LIVE GEN-UI OS 2035 SIMULATOR
   ============================================================================ */
function initGenUIStudio() {
  const stage = document.getElementById('osStage');
  const pipelineEl = document.getElementById('osPipeline');
  const statusText = document.getElementById('osStatusText');
  const approvalDock = document.getElementById('osApprovalDock');
  const approvalTag = document.getElementById('approvalTag');
  const approvalHmac = document.getElementById('approvalHmac');
  const approvalSummary = document.getElementById('approvalSummary');
  const approveBtn = document.getElementById('osApproveBtn');
  const approveText = document.getElementById('osApproveText');
  const rollbackBtn = document.getElementById('osRollbackBtn');
  const pinBtn = document.getElementById('osPinBtn');
  const pinIcon = document.getElementById('osPinIcon');
  const pinText = document.getElementById('osPinText');
  const ritualsList = document.getElementById('osRitualsList');
  const intentForm = document.getElementById('intentForm');
  const intentInput = document.getElementById('intentInput');
  const scenarioTabs = Array.from(document.querySelectorAll('#scenarioTabs .sc-pill'));
  const modeBtns = Array.from(document.querySelectorAll('[data-layout-mode]'));
  const mutChips = Array.from(document.querySelectorAll('[data-mutation]'));
  if (!stage) return;

  const state = {
    activeKey: 'morning',
    layout: 'cards',
    approved: false,
    focusOnly: false,
    pinned: [
      { key: 'morning', label: '07:30 Утро' },
      { key: 'seller', label: '09:00 Селлер' },
    ],
    morning: { route: 'metro', drafts: [true, true, false] },
    grocery: { kcal: 1800, lactoseFree: true, highProtein: true, store: 'split' },
    seller: { joinPromo: false, thresholdDays: 14 },
    home: {
      rooms: {
        living: { name: 'Гостиная', on: true, temp: 22.5, co2: 520, dev: 'Свет 40%' },
        bedroom: { name: 'Спальня', on: true, temp: 21.0, co2: 480, dev: 'Увлажнитель' },
        kids: { name: 'Детская', on: false, temp: 21.8, co2: 910, dev: 'Очиститель' },
        bath: { name: 'Ванная', on: true, temp: 26.0, co2: 430, dev: 'Тёплый пол' },
      },
      disputeEpd: true,
    },
    travel: { speedSlider: 62, dayTab: 1 },
    shield: { mode: 'inn' },
    custom: null,
  };

  const SCENARIOS = {
    morning: {
      title: 'Утренняя призма · 07:30',
      subtitle: 'raditi_schedule_* сжал 6 приложений в один экран: маршрут, погода и 3 письма вместо 150.',
      hmac: 'HMAC: 4a9e…7b21',
      mood: 'morning',
      pipes: [
        { name: 'raditi_schedule_* (readOnly)', ms: '0ms', browser: false },
        { name: 'Яндекс 360 MCP', ms: '88ms', browser: false },
        { name: 'telegram-mcp', ms: '104ms', browser: false },
        { name: '2gis-mcp (офиц.)', ms: '74ms', browser: false },
      ],
      render() {
        const routes = {
          metro: { label: 'Метро', time: '36 мин', leave: '08:24', cost: '63 ₽', note: 'Без пересадок · пешком 7 мин · дождь с 11:00' },
          taxi: { label: 'Я.Go Такси', time: '54 мин', leave: '08:06', cost: '890 ₽', note: 'Пробки 7 баллов на Садовом · спрос ×1.3' },
          carshare: { label: 'Делимобиль', time: '45 мин', leave: '08:15', cost: '540 ₽', note: 'Geely в 180 м · парковка 450 ₽/ч' },
        };
        const r = routes[state.morning.route];
        const msgs = [
          { from: 'Алексей · клиент (TG)', text: 'Перенос Телемоста 11:00 → 14:30 · черновик готов' },
          { from: 'Чат класса 3Б (WA)', text: '68 сообщений сжато: сбор 1 500 ₽ до пятницы' },
          { from: 'Бухгалтер (Я.Почта)', text: 'Акт сверки №412 без расхождений → Я.Диск' },
        ];
        const cnt = state.morning.drafts.filter(Boolean).length;
        return {
          kpis: [
            { label: 'СЖАТО ЧАТОВ', val: '150 → 3' },
            { label: 'ВЫХОД', val: r.leave },
            { label: 'МОСКВА', val: '+4°C' },
          ],
          approval: `Отправить ${cnt} черновика (Telegram / Я.Календарь) и закрыть утренний брифинг`,
          html: `
            <div class="gen-widget gen-col-6">
              <div class="gw-head"><span class="gw-title">Дорога до Павелецкой к 09:00</span><span class="gw-tag mono">2GIS-MCP</span></div>
              <div class="choice-pills">
                ${Object.entries(routes).map(([k, v]) => `
                  <button type="button" class="choice-pill ${state.morning.route === k ? 'is-active' : ''}" data-act="morning-route" data-val="${k}">${v.label} · ${v.time}</button>
                `).join('')}
              </div>
              <div class="gen-row is-ok">
                <div><div class="gen-row-t">Выйти в ${r.leave} (${r.label})</div><div class="gen-row-s">${r.note}</div></div>
                <span class="gen-val">${r.cost}</span>
              </div>
            </div>
            <div class="gen-widget gen-col-6">
              <div class="gw-head"><span class="gw-title">Ждут решения (${cnt} выбрано)</span><span class="gw-tag mono">TG · WA · Я.360</span></div>
              <div class="gen-list">
                ${msgs.map((m, i) => `
                  <label class="gen-row" style="cursor:pointer">
                    <div class="gen-row-l">
                      <input type="checkbox" class="gen-check" data-act="morning-draft" data-idx="${i}" ${state.morning.drafts[i] ? 'checked' : ''}>
                      <div><div class="gen-row-t">${m.from}</div><div class="gen-row-s">${m.text}</div></div>
                    </div>
                  </label>
                `).join('')}
              </div>
            </div>`,
        };
      },
    },

    grocery: {
      title: 'Конструктор корзины по КБЖУ · 3 дня',
      subtitle: 'Официальные Streamable HTTP MCP ВкусВилла и Ленты — живой расчёт макросов и цены.',
      hmac: 'HMAC: 8c1d…3f90',
      mood: 'grocery',
      pipes: [
        { name: 'mcp.vkusvill.ru/mcp (офиц.)', ms: '112ms', browser: false },
        { name: 'mcp.lenta.com/mcp (офиц.)', ms: '146ms', browser: false },
        { name: 'OAuth PKCE · 6 скидок', ms: '42ms', browser: false },
      ],
      render() {
        const ratio = state.grocery.kcal / 1800;
        const protein = Math.round((state.grocery.highProtein ? 142 : 104) * ratio);
        const fat = Math.round(54 * ratio);
        const carb = Math.round((state.grocery.highProtein ? 168 : 210) * ratio);
        const baseVV = Math.round(3580 * ratio + (state.grocery.lactoseFree ? 180 : 0));
        const baseLenta = Math.round(baseVV * 0.91);
        const splitPrice = Math.round(baseVV * 0.84);
        const activePrice = state.grocery.store === 'vkusvill' ? baseVV : state.grocery.store === 'lenta' ? baseLenta : splitPrice;
        const saved = baseVV - activePrice;

        const items = [
          { n: 'Филе бедра индейки охлаждённое', s: 'ВкусВилл · «Любимый продукт» −20%', p: `${Math.round(740 * ratio)} ₽` },
          { n: state.grocery.lactoseFree ? 'Миндальный напиток + йогурт без лактозы' : 'Греческий йогурт 2% + молоко', s: state.grocery.store === 'split' ? 'Лента · выгоднее на 110 ₽' : 'ВкусВилл · в наличии', p: `${Math.round((state.grocery.lactoseFree ? 510 : 340) * ratio)} ₽` },
          { n: 'Киноа, брокколи, авокадо Хасс, черри', s: 'Доставка 60 мин · КБЖУ проверено', p: `${Math.round(1380 * ratio)} ₽` },
        ];
        const circ = 2 * Math.PI * 19;
        return {
          kpis: [
            { label: 'ЦЕЛЬ', val: `${state.grocery.kcal} ккал` },
            { label: 'ИТОГО 3 ДНЯ', val: `${activePrice.toLocaleString('ru-RU')} ₽` },
            { label: 'ВЫГОДА', val: saved > 0 ? `−${saved} ₽` : 'Базовая' },
          ],
          approval: `Создать ссылку корзины (${activePrice.toLocaleString('ru-RU')} ₽ · vkusvill_cart_link_create) без автосписания`,
          html: `
            <div class="gen-widget gen-col-5">
              <div class="gw-head"><span class="gw-title">Рацион на лету</span><span class="gw-tag mono">LIVE КБЖУ</span></div>
              <div>
                <div class="cp-slider-meta mono" style="margin-bottom:5px"><span>1400</span><span class="cp-pct">${state.grocery.kcal} ккал/день</span><span>2400</span></div>
                <input type="range" class="raditi-range" min="1400" max="2400" step="100" value="${state.grocery.kcal}" data-act="grocery-kcal" aria-label="Калорийность">
              </div>
              <div class="choice-pills">
                <button type="button" class="choice-pill ${state.grocery.lactoseFree ? 'is-active' : ''}" data-act="grocery-toggle" data-val="lactoseFree">Без лактозы</button>
                <button type="button" class="choice-pill ${state.grocery.highProtein ? 'is-active' : ''}" data-act="grocery-toggle" data-val="highProtein">Макс. белок</button>
              </div>
              <div class="macro-rings">
                <div class="macro-card"><svg class="macro-svg" viewBox="0 0 48 48"><circle class="macro-bg" cx="24" cy="24" r="19"/><circle class="macro-fg" cx="24" cy="24" r="19" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${(circ * (1 - Math.min(1, protein / 180))).toFixed(1)}"/></svg><span class="macro-val">${protein}г</span><span class="macro-lbl">Белки</span></div>
                <div class="macro-card"><svg class="macro-svg" viewBox="0 0 48 48"><circle class="macro-bg" cx="24" cy="24" r="19"/><circle class="macro-fg" cx="24" cy="24" r="19" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${(circ * (1 - Math.min(1, fat / 90))).toFixed(1)}"/></svg><span class="macro-val">${fat}г</span><span class="macro-lbl">Жиры</span></div>
                <div class="macro-card"><svg class="macro-svg" viewBox="0 0 48 48"><circle class="macro-bg" cx="24" cy="24" r="19"/><circle class="macro-fg" cx="24" cy="24" r="19" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${(circ * (1 - Math.min(1, carb / 260))).toFixed(1)}"/></svg><span class="macro-val">${carb}г</span><span class="macro-lbl">Углев.</span></div>
              </div>
            </div>
            <div class="gen-widget gen-col-7">
              <div class="gw-head"><span class="gw-title">Сравнение сетей</span><span class="gw-tag mono">ОФИЦ. MCP</span></div>
              <div class="choice-pills">
                <button type="button" class="choice-pill ${state.grocery.store === 'vkusvill' ? 'is-active' : ''}" data-act="grocery-store" data-val="vkusvill">ВкусВилл · ${baseVV} ₽</button>
                <button type="button" class="choice-pill ${state.grocery.store === 'lenta' ? 'is-active' : ''}" data-act="grocery-store" data-val="lenta">Лента · ${baseLenta} ₽</button>
                <button type="button" class="choice-pill ${state.grocery.store === 'split' ? 'is-active' : ''}" data-act="grocery-store" data-val="split">Сплит · ${splitPrice} ₽</button>
              </div>
              <div class="gen-list">
                ${items.map((it) => `<div class="gen-row"><div><div class="gen-row-t">${it.n}</div><div class="gen-row-s">${it.s}</div></div><span class="gen-val">${it.p}</span></div>`).join('')}
              </div>
            </div>`,
        };
      },
    },

    seller: {
      title: 'Командный мостик селлера · WB + Ozon + 1С',
      subtitle: 'Юнит-экономика и защита от убыточных автоакций (marketplaces-mcp-ru + МойСклад + СберБизнес).',
      hmac: 'HMAC: e27b…01c4',
      mood: 'seller',
      pipes: [
        { name: 'marketplaces-mcp-ru', ms: '134ms', browser: false },
        { name: 'mcp.mpstats.io (офиц.)', ms: '162ms', browser: false },
        { name: 'moysklad-mcp-ru', ms: '98ms', browser: false },
        { name: 'Sber API MCP (офиц.)', ms: '115ms', browser: false },
      ],
      render() {
        const promo = state.seller.joinPromo;
        const th = state.seller.thresholdDays;
        const skus = [
          { n: 'Термос 750 мл (Ozon)', d: 11, b: 19, p: -6.4 },
          { n: 'Набор кружек 4 шт (WB)', d: 8, b: 31, p: 16.2 },
          { n: 'Кофемолка ручная (Ozon + WB)', d: 19, b: 14, p: -3.8 },
          { n: 'Френч-пресс 1 л (WB)', d: 5, b: 28, p: 14.5 },
        ];
        const crit = skus.filter((s) => s.d <= th).length;
        return {
          kpis: [
            { label: 'ВЫРУЧКА ВЧЕРА', val: '418 200 ₽' },
            { label: `ОСТАТОК ≤ ${th}Д`, val: `${crit} SKU` },
            { label: promo ? 'РИСК АКЦИИ' : 'СПАСЕНО МАРЖИ', val: promo ? '−34 300 ₽' : '+64 800 ₽' },
          ],
          approval: promo
            ? 'СТОП: 2 SKU уходят в минус (−64 800 ₽) — исключить их перед входом в автоакцию Ozon'
            : `Исключить 2 убыточных SKU из автоакции и создать черновик поставки (${crit} SKU) в МойСклад`,
          html: `
            <div class="gen-widget gen-col-5">
              <div class="gw-head"><span class="gw-title">Симулятор автоакции Ozon (−18%)</span><span class="gw-tag mono">1С + FBO</span></div>
              <div class="gen-toggle-row">
                <div><div class="gen-row-t">Зайти всеми SKU</div><div class="gen-row-s">Пересчёт маржи в реальном времени</div></div>
                <button type="button" class="switch-btn" aria-pressed="${promo}" data-act="seller-promo" aria-label="Симулировать автоакцию"><i></i></button>
              </div>
              <div>
                <div class="cp-slider-meta mono" style="margin-bottom:5px"><span>Порог</span><span class="cp-pct">≤ ${th} дней остатка</span><span>21 дн.</span></div>
                <input type="range" class="raditi-range" min="5" max="21" value="${th}" data-act="seller-days" aria-label="Порог остатков">
              </div>
              <div class="gen-row ${promo ? 'is-alert' : 'is-ok'}">
                <div><div class="gen-row-t">${promo ? 'Убыток −64 800 ₽/нед!' : 'Кассовых разрывов нет (14 дн.)'}</div><div class="gen-row-s">${promo ? 'Термос и кофемолка уходят в отрицательную маржу.' : 'СберБизнес + план оплат в 1С сверены.'}</div></div>
                <span class="gen-val ${promo ? 'is-danger' : 'is-green'}">${promo ? 'СТОП' : 'OK'}</span>
              </div>
            </div>
            <div class="gen-widget gen-col-7">
              <div class="gw-head"><span class="gw-title">SKU и критические остатки</span><span class="gw-tag mono">WB · OZON</span></div>
              <div class="gen-list">
                ${skus.map((s) => {
                  const m = promo ? s.p : s.b;
                  return `<div class="gen-row ${m < 0 ? 'is-alert' : s.d <= th ? '' : 'is-ok'}"><div><div class="gen-row-t">${s.n}</div><div class="gen-row-s">Остаток: <strong>${s.d} дн.</strong> ${s.d <= th ? '· нужна поставка' : '· норма'}</div></div><span class="gen-val ${m < 0 ? 'is-danger' : 'is-green'}">${m > 0 ? '+' : ''}${m}%</span></div>`;
                }).join('')}
              </div>
            </div>`,
        };
      },
    },

    home: {
      title: 'Живой план квартиры и аудит ЖКХ',
      subtitle: 'Aqara MCP + Mi Home + облачный браузер web_* (Госуслуги Дом / Мосэнергосбыт).',
      hmac: 'HMAC: 71f0…9a2e',
      mood: 'home',
      pipes: [
        { name: 'agent.aqara.com/open/mcp (офиц.)', ms: '92ms', browser: false },
        { name: 'xiaomi-home-mcp', ms: '118ms', browser: false },
        { name: 'apps/browser · Госуслуги Дом', ms: '310ms', browser: true },
      ],
      render() {
        const rooms = state.home.rooms;
        const onCnt = Object.values(rooms).filter((r) => r.on).length;
        return {
          kpis: [
            { label: 'АКТИВНО ЗОН', val: `${onCnt} / 4` },
            { label: 'ДЕТСКАЯ CO₂', val: `${rooms.kids.on ? 490 : 910} ppm` },
            { label: 'ОШИБКА ЕПД', val: '+1 840 ₽' },
          ],
          approval: `Применить сценарий (${onCnt} зон) и подать показания + перерасчёт 1 840 ₽ через web_*`,
          html: `
            <div class="gen-widget gen-col-7">
              <div class="gw-head"><span class="gw-title">Нажмите на комнату для управления</span><span class="gw-tag mono">AQARA + MI HOME</span></div>
              <div class="floorplan-grid">
                ${Object.entries(rooms).map(([k, r]) => `
                  <button type="button" class="room-tile ${r.on ? 'is-on' : ''}" data-act="home-room" data-val="${k}">
                    <div class="room-top"><span>${r.name}</span><span class="room-state mono">${r.on ? 'ВКЛ' : 'ВЫКЛ'}</span></div>
                    <div style="font-size:12px">${r.dev} · ${r.temp}°C · CO₂ ${k === 'kids' && r.on ? 490 : r.co2}</div>
                  </button>
                `).join('')}
              </div>
            </div>
            <div class="gen-widget gen-col-5">
              <div class="gw-head"><span class="gw-title">Сверка платёжки ЖКХ</span><span class="gw-tag mono">WEB_* · ЕПД</span></div>
              <div class="gen-list">
                <div class="gen-row is-ok"><div><div class="gen-row-t">Счётчики ГВС / ХВС / Эл-во</div><div class="gen-row-s">День 314 · Ночь 192 кВт·ч</div></div><span class="gen-val is-green">OK</span></div>
                <div class="gen-row is-alert"><div><div class="gen-row-t">Начисление по среднему</div><div class="gen-row-s">Переплата в квитанции ноября</div></div><span class="gen-val is-danger">+1 840 ₽</span></div>
                <div class="gen-toggle-row">
                  <div><div class="gen-row-t">Запросить перерасчёт</div><div class="gen-row-s">2FA ЕСИА в окне «Взять управление»</div></div>
                  <button type="button" class="switch-btn" aria-pressed="${state.home.disputeEpd}" data-act="home-epd" aria-label="Перерасчёт ЕПД"><i></i></button>
                </div>
              </div>
            </div>`,
        };
      },
    },

    travel: {
      title: 'Сценарный маршрут · Москва → Казань (3 дня)',
      subtitle: 'Туту.ру (офиц. MCP) + Авиасейлс + 2ГИС изохроны в одном живом конфигураторе.',
      hmac: 'HMAC: b304…5d11',
      mood: 'travel',
      pipes: [
        { name: 'mcp.tutu.ru/mcp (офиц.)', ms: '138ms', browser: false },
        { name: 'aviasales-mcp', ms: '165ms', browser: false },
        { name: '2gis-mcp (офиц.)', ms: '82ms', browser: false },
      ],
      render() {
        const s = state.travel.speedSlider;
        const m = s < 35
          ? { tr: 'Двухэтажный поезд · купе', tm: '11ч 20м', tk: 6400, ht: 'Бутик у Баумана 4★ · 14 200 ₽', tot: 20600 }
          : s < 75
          ? { tr: 'Прямой рейс Аэрофлот (SVO)', tm: '1ч 35м', tk: 11800, ht: 'Отель у Кремля 4★ · 17 400 ₽', tot: 29200 }
          : { tr: 'Утренний бизнес + трансфер', tm: '1ч 25м', tk: 19400, ht: 'Kazan Palace 5★ · 28 500 ₽', tot: 47900 };
        const days = {
          1: ['11:00 · Казанский Кремль и Кул-Шариф (4.9★)', '14:00 · Обед татарской кухни · пешком 8 мин', '18:30 · Набережная Казанки на закате'],
          2: ['10:00 · Старо-Татарская слобода и Кабан', '13:30 · Свияжск / Иннополис (трансфер)', '20:00 · Гастробар · бронь 2ГИС'],
          3: ['10:30 · Чёрное озеро и кофейни', '14:00 · Центральный рынок · гостинцы', '17:40 · Выезд в аэропорт без пробок'],
        };
        return {
          kpis: [
            { label: 'В ПУТИ', val: m.tm },
            { label: 'НА ДВОИХ', val: `${m.tot.toLocaleString('ru-RU')} ₽` },
            { label: '2ГИС >4.8★', val: '9 мест' },
          ],
          approval: `Открыть диплинки Туту.ру (${m.tk.toLocaleString('ru-RU')} ₽) и опубликовать маршрут на *.pages.raditi.ru`,
          html: `
            <div class="gen-widget gen-col-5">
              <div class="gw-head"><span class="gw-title">Бюджет ↔ Скорость</span><span class="gw-tag mono">ТУТУ MCP</span></div>
              <div>
                <div class="cp-slider-meta mono" style="margin-bottom:5px"><span>Дешевле</span><span class="cp-pct">${s < 35 ? 'ЭКОНОМ' : s < 75 ? 'ОПТИМУМ' : 'КОМФОРТ'}</span><span>Быстрее</span></div>
                <input type="range" class="raditi-range" min="0" max="100" value="${s}" data-act="travel-speed" aria-label="Баланс">
              </div>
              <div class="gen-list">
                <div class="gen-row is-ok"><div><div class="gen-row-t">${m.tr}</div><div class="gen-row-s">Туда-обратно · Туту MCP</div></div><span class="gen-val">${m.tk.toLocaleString('ru-RU')} ₽</span></div>
                <div class="gen-row"><div><div class="gen-row-t">${m.ht}</div><div class="gen-row-s">12 мин пешком до Дня 1 (2ГИС)</div></div></div>
              </div>
            </div>
            <div class="gen-widget gen-col-7">
              <div class="gw-head"><span class="gw-title">Кликабельный план по дням</span><span class="gw-tag mono">2GIS-MCP</span></div>
              <div class="choice-pills">${[1, 2, 3].map((d) => `<button type="button" class="choice-pill ${state.travel.dayTab === d ? 'is-active' : ''}" data-act="travel-day" data-val="${d}">День ${d}</button>`).join('')}</div>
              <div class="gen-list">${days[state.travel.dayTab].map((l) => `<div class="gen-row"><div class="gen-row-t">${l}</div><span class="gen-val is-green">2ГИС ✓</span></div>`).join('')}</div>
            </div>`,
        };
      },
    },

    shield: {
      title: 'Щит сделок и антифишинг',
      subtitle: 'Проверка контрагентов (ст. 54.1 НК РФ) и фишинга до клика — Kaspersky OpenTIP + ЕГРЮЛ.',
      hmac: 'HMAC: 19c8…a4f2',
      mood: 'shield',
      pipes: [
        { name: 'Kaspersky OpenTIP (офиц.)', ms: '76ms', browser: false },
        { name: 'inn-check-ru / ЕГРЮЛ', ms: '108ms', browser: false },
        { name: 'kontur-focus-mcp', ms: '124ms', browser: false },
      ],
      render() {
        const isInn = state.shield.mode === 'inn';
        return {
          kpis: [
            { label: 'ИНДЕКС РИСКА', val: isInn ? '68 / 100' : '96 / 100' },
            { label: 'ВЕРДИКТ', val: isInn ? 'ОСТОРОЖНО' : 'ФИШИНГ' },
            { label: 'АУДИТ', val: '0.31с' },
          ],
          approval: isInn
            ? 'Выгрузить PDF-досье должной осмотрительности (ст. 54.1 НК РФ) и отложить предоплату'
            : 'Заблокировать фишинг-домен в AdGuard DNS и удалить APK без запуска',
          html: `
            <div class="gen-widget gen-col-12">
              <div class="gw-head"><span class="gw-title">Режим проверки</span><span class="gw-tag mono">KASPERSKY + ЕГРЮЛ</span></div>
              <div class="choice-pills">
                <button type="button" class="choice-pill ${isInn ? 'is-active' : ''}" data-act="shield-mode" data-val="inn">Контрагент по ИНН (аванс 140 000 ₽)</button>
                <button type="button" class="choice-pill ${!isInn ? 'is-active' : ''}" data-act="shield-mode" data-val="phishing">Ссылка «пошлина СДЭК» + APK из Telegram</button>
              </div>
              <div class="gen-list">
                ${isInn
                  ? `<div class="gen-row is-alert"><div><div class="gen-row-t">ООО «МебельСтрой-Про» · 4 мес. с регистрации</div><div class="gen-row-s">Массовый адрес · УК 10 000 ₽ · 2 арбитражных иска по авансам</div></div><span class="gen-val is-danger">РИСК 68</span></div>
                     <div class="gen-row is-ok"><div><div class="gen-row-t">Совет: не вносить 100% предоплаты</div><div class="gen-row-s">Подготовлен протокол безопасной сделки и PDF-выписка ЕГРЮЛ.</div></div><span class="gen-val is-green">ДОСЬЕ ✓</span></div>`
                  : `<div class="gen-row is-alert"><div><div class="gen-row-t">Домен cdek-customs-pay[.]ru создан 2 дня назад</div><div class="gen-row-s">Kaspersky OpenTIP: MALICIOUS · APK содержит SMS-перехватчик</div></div><span class="gen-val is-danger">ТРОЯН 96</span></div>
                     <div class="gen-row is-ok"><div><div class="gen-row-t">Реальные посылки СДЭК проверены</div><div class="gen-row-s">Через СДЭК MCP таможенных пошлин по вашему номеру нет.</div></div><span class="gen-val is-green">ЧИСТО</span></div>`}
              </div>
            </div>`,
        };
      },
    },
  };

  function synthesizeCustom(rawQuery) {
    const q = rawQuery.trim();
    const low = q.toLowerCase();
    let title = `Динамический UI: «${q.slice(0, 42)}${q.length > 42 ? '…' : ''}»`;
    let pipes = [
      { name: 'Яндекс 360 MCP', ms: '88ms', browser: false },
      { name: '2gis-mcp (офиц.)', ms: '79ms', browser: false },
      { name: 'apps/browser · web_*', ms: '210ms', browser: true },
    ];
    let rows = [
      { t: 'Намерение разложено в типизированную модель A2UI', s: 'Поверхность собрана на лету без открытия отдельных приложений', v: '0.28с', c: 'is-ok' },
      { t: 'Источники РФ/СНГ опрошены в readOnly через OpenBao Vault', s: 'Чувствительные поля замаскированы по 152-ФЗ', v: 'VAULT ✓', c: '' },
    ];
    let approval = `Выполнить сценарий «${q.slice(0, 44)}» с сохранением снимка для отката`;

    if (low.includes('штраф') || low.includes('осаго') || low.includes('гибдд')) {
      title = 'Контроль авто · Штрафы ГИБДД и ОСАГО';
      pipes = [
        { name: 'raditi_schedule_*', ms: '0ms', browser: false },
        { name: 'apps/browser · Госуслуги Авто', ms: '280ms', browser: true },
        { name: 'apps/browser · Сравни.ру', ms: '330ms', browser: true },
      ];
      rows = [
        { t: 'Штраф ГИБДД · скидка 25% действует ещё 11 дней', s: '562 ₽ вместо 750 ₽ · квитанция проверена', v: '562 ₽', c: 'is-alert' },
        { t: 'ОСАГО истекает через 16 дней · сравнение 6 страховых', s: 'Т-Страхование 6 420 ₽ (выгоднее на 1 980 ₽)', v: '−24%', c: 'is-ok' },
      ];
      approval = 'Оплатить штраф со скидкой (562 ₽) и закрепить расчёт ОСАГО';
    } else if (low.includes('инвест') || low.includes('портфел') || low.includes('цб') || low.includes('подписк')) {
      title = 'Финансовый пульс · Т-Инвестиции и ЦБ РФ';
      pipes = [
        { name: 'invest-public-api.tbank.ru/mcp', ms: '104ms', browser: false },
        { name: 'mcp-cbr-rates', ms: '68ms', browser: false },
        { name: 'mcp-fns-calc', ms: '91ms', browser: false },
      ];
      rows = [
        { t: 'Портфель Т-Инвестиции: +1,42% (+18 640 ₽ за вчера)', s: 'Дивиденды и купоны ОФЗ на этой неделе: +11 200 ₽', v: '+1.42%', c: 'is-ok' },
        { t: '2 забытые подписки найдены в банковских выписках', s: 'Отключение сэкономит 1 390 ₽/мес (16 680 ₽/год)', v: '−1 390 ₽', c: 'is-alert' },
      ];
      approval = 'Сохранить налоговый расчёт сальдирования (+9 400 ₽) и отключить 2 подписки';
    } else if (low.includes('ремонт') || low.includes('ванн') || low.includes('смет')) {
      title = 'Смета ремонта ванной 4.5 м² · ВсеИнструменты';
      pipes = [
        { name: 'mcp.vseinstrumenti.ru/mcp (офиц.)', ms: '126ms', browser: false },
        { name: 'apps/browser · Петрович', ms: '295ms', browser: true },
      ];
      rows = [
        { t: 'Керамогранит (+12% запас), клей C2TE, гидроизоляция', s: 'Расчёт под 21,4 м² стен и 4,5 м² пола', v: '46 800 ₽', c: 'is-ok' },
        { t: 'Коллектор, сантехника и крепёж во ВсеИнструменты.ру', s: 'Экономия 7 350 ₽ относительно одного гипермаркета', v: '−13%', c: 'is-ok' },
      ];
      approval = 'Собрать корзину спецификации во ВсеИнструменты.ру и выгрузить смету';
    }

    state.custom = {
      title,
      subtitle: `Синтезировано под запрос «${q}» · структура пластична и редактируется голосом.`,
      hmac: `HMAC: ${Math.random().toString(16).slice(2, 6)}…${Math.random().toString(16).slice(2, 6)}`,
      mood: 'morning',
      pipes,
      render() {
        return {
          kpis: [{ label: 'РЕЖИМ', val: 'EPHEMERAL UI' }, { label: 'УЗЛЫ', val: `${pipes.length} MCP` }, { label: '152-ФЗ', val: 'VAULT ✓' }],
          approval,
          html: `<div class="gen-widget gen-col-12"><div class="gw-head"><span class="gw-title">Сгенерированный мини-интерфейс</span><span class="gw-tag mono">ON-DEMAND A2UI</span></div><div class="gen-list">${rows.map((r) => `<div class="gen-row ${r.c}"><div><div class="gen-row-t">${r.t}</div><div class="gen-row-s">${r.s}</div></div><span class="gen-val">${r.v}</span></div>`).join('')}</div></div>`,
        };
      },
    };
  }

  function renderRituals() {
    if (!ritualsList) return;
    ritualsList.innerHTML = state.pinned.map((p) => `<button type="button" class="ritual-chip" data-rkey="${p.key}">★ ${p.label}</button>`).join('');
    ritualsList.querySelectorAll('.ritual-chip').forEach((b) => b.addEventListener('click', () => switchScenario(b.getAttribute('data-rkey'))));
    const pinned = state.pinned.some((p) => p.key === state.activeKey);
    if (pinBtn) pinBtn.classList.toggle('is-pinned', pinned);
    if (pinIcon) pinIcon.textContent = pinned ? '★' : '☆';
    if (pinText) pinText.textContent = pinned ? 'В орбите' : 'Закрепить';
  }

  function renderPipeline(pipes, anim) {
    if (!pipelineEl) return;
    pipelineEl.innerHTML = pipes.map((p) => `<span class="pipe-node ${p.browser ? 'is-browser' : ''} ${anim ? '' : 'is-live'}"><span>${p.name}</span><span class="pipe-ms">${p.ms}</span></span>`).join('');
    if (anim) {
      pipelineEl.querySelectorAll('.pipe-node').forEach((n, i) => setTimeout(() => n.classList.add('is-live'), 50 + i * 65));
    }
  }

  function syncApproval() {
    if (!approvalDock) return;
    approvalDock.classList.toggle('is-approved', state.approved);
    if (approvalTag) approvalTag.textContent = state.approved ? 'ВЫПОЛНЕНО · СНИМОК СОХРАНЁН' : 'REQUEST_APPROVAL';
    if (approveBtn) approveBtn.disabled = state.approved;
    if (approveText) approveText.textContent = state.approved ? 'Подтверждено' : 'Подтвердить';
    if (rollbackBtn) rollbackBtn.hidden = !state.approved;
  }

  function renderSurface(anim = false) {
    const sc = state.activeKey === 'custom' && state.custom ? state.custom : SCENARIOS[state.activeKey];
    if (!sc) return;
    const built = sc.render();

    const paint = () => {
      const focusNote = state.focusOnly ? `<div class="gen-row is-ok" style="margin-bottom:10px"><div class="gen-row-t">Режим «Только срочное»: второстепенные поля свёрнуты</div><span class="gen-val is-green">MALLEABLE</span></div>` : '';
      stage.setAttribute('data-layout', state.layout);
      stage.innerHTML = `
        <div class="gen-top">
          <div><h3 class="gen-title">${sc.title}</h3><div class="gen-sub">${sc.subtitle}</div></div>
          <div class="gen-kpis">${built.kpis.map((k) => `<div class="gen-kpi"><span class="mono">${k.label}</span><strong>${k.val}</strong></div>`).join('')}</div>
        </div>
        ${focusNote}
        <div class="gen-grid">${built.html}</div>`;
      if (approvalSummary) approvalSummary.textContent = built.approval;
      if (approvalHmac) approvalHmac.textContent = sc.hmac;
      syncApproval();
      bindControls();
      stage.classList.remove('is-synthesizing');
    };

    if (anim) {
      stage.classList.add('is-synthesizing');
      if (statusText) statusText.textContent = 'STREAMING MCP → A2UI…';
      renderPipeline(sc.pipes, true);
      setTimeout(() => {
        paint();
        if (statusText) statusText.textContent = `A2UI READY · ${250 + Math.floor(Math.random() * 110)}ms`;
      }, 190);
    } else {
      renderPipeline(sc.pipes, false);
      paint();
    }
    if (window.raditiField) window.raditiField.setMood(sc.mood);
    renderRituals();
  }

  function bindControls() {
    stage.querySelectorAll('[data-act="morning-route"]').forEach((b) => b.addEventListener('click', () => { state.morning.route = b.getAttribute('data-val'); state.approved = false; renderSurface(false); }));
    stage.querySelectorAll('[data-act="morning-draft"]').forEach((c) => c.addEventListener('change', () => { state.morning.drafts[Number(c.getAttribute('data-idx'))] = c.checked; state.approved = false; renderSurface(false); }));
    const kr = stage.querySelector('[data-act="grocery-kcal"]');
    if (kr) kr.addEventListener('input', () => { state.grocery.kcal = Number(kr.value); state.approved = false; renderSurface(false); });
    stage.querySelectorAll('[data-act="grocery-toggle"]').forEach((b) => b.addEventListener('click', () => { const k = b.getAttribute('data-val'); state.grocery[k] = !state.grocery[k]; state.approved = false; renderSurface(false); }));
    stage.querySelectorAll('[data-act="grocery-store"]').forEach((b) => b.addEventListener('click', () => { state.grocery.store = b.getAttribute('data-val'); state.approved = false; renderSurface(false); }));
    const sp = stage.querySelector('[data-act="seller-promo"]');
    if (sp) sp.addEventListener('click', () => { state.seller.joinPromo = !state.seller.joinPromo; state.approved = false; renderSurface(false); });
    const sd = stage.querySelector('[data-act="seller-days"]');
    if (sd) sd.addEventListener('input', () => { state.seller.thresholdDays = Number(sd.value); renderSurface(false); });
    stage.querySelectorAll('[data-act="home-room"]').forEach((b) => b.addEventListener('click', () => { const k = b.getAttribute('data-val'); state.home.rooms[k].on = !state.home.rooms[k].on; state.approved = false; renderSurface(false); }));
    const epd = stage.querySelector('[data-act="home-epd"]');
    if (epd) epd.addEventListener('click', () => { state.home.disputeEpd = !state.home.disputeEpd; state.approved = false; renderSurface(false); });
    const ts = stage.querySelector('[data-act="travel-speed"]');
    if (ts) ts.addEventListener('input', () => { state.travel.speedSlider = Number(ts.value); state.approved = false; renderSurface(false); });
    stage.querySelectorAll('[data-act="travel-day"]').forEach((b) => b.addEventListener('click', () => { state.travel.dayTab = Number(b.getAttribute('data-val')); renderSurface(false); }));
    stage.querySelectorAll('[data-act="shield-mode"]').forEach((b) => b.addEventListener('click', () => { state.shield.mode = b.getAttribute('data-val'); state.approved = false; renderSurface(false); }));
  }

  function switchScenario(key) {
    state.activeKey = key;
    state.approved = false;
    state.focusOnly = false;
    scenarioTabs.forEach((t) => {
      const on = t.getAttribute('data-scenario') === key;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-selected', String(on));
    });
    renderSurface(true);
  }

  scenarioTabs.forEach((t) => t.addEventListener('click', () => switchScenario(t.getAttribute('data-scenario'))));
  modeBtns.forEach((b) => b.addEventListener('click', () => {
    state.layout = b.getAttribute('data-layout-mode');
    modeBtns.forEach((x) => x.classList.toggle('is-active', x === b));
    stage.setAttribute('data-layout', state.layout);
  }));
  if (pinBtn) pinBtn.addEventListener('click', () => {
    const i = state.pinned.findIndex((p) => p.key === state.activeKey);
    if (i >= 0) state.pinned.splice(i, 1);
    else {
      const sc = state.activeKey === 'custom' && state.custom ? state.custom : SCENARIOS[state.activeKey];
      state.pinned.push({ key: state.activeKey, label: sc.title.slice(0, 18) });
    }
    renderRituals();
  });
  if (approveBtn) approveBtn.addEventListener('click', () => { state.approved = true; syncApproval(); if (window.raditiField) window.raditiField.triggerPulse(); });
  if (rollbackBtn) rollbackBtn.addEventListener('click', () => { state.approved = false; syncApproval(); });

  mutChips.forEach((c) => c.addEventListener('click', () => {
    const m = c.getAttribute('data-mutation');
    if (m === 'focus') { state.focusOnly = !state.focusOnly; renderSurface(false); }
    else {
      const txt = c.textContent.trim();
      if (intentInput) intentInput.value = txt;
      synthesizeCustom(txt);
      switchScenario('custom');
    }
  }));
  if (intentForm && intentInput) {
    intentForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!intentInput.value.trim()) return;
      synthesizeCustom(intentInput.value.trim());
      switchScenario('custom');
    });
  }

  renderSurface(false);
}

/* ============================================================================
   2. SCENE 03 — MULTI-SURFACE A2UI PROJECTION (4 PHYSICAL FORM FACTORS)
   ============================================================================ */
function initMultiSurface() {
  const btns = Array.from(document.querySelectorAll('#surfaceSwitcher .dev-chip'));
  const frame = document.getElementById('deviceFrame');
  const metricsEl = document.getElementById('projMetrics');
  const jsonEl = document.getElementById('projJson');
  if (!frame) return;

  const map = {
    desktop: {
      cls: 'device-desktop',
      kv: '<span>ПЛОТНОСТЬ: <strong>Высокая · 2×2</strong></span><span>ВВОД: <strong>Клавиатура + голос</strong></span><span>ПРОТОКОЛ: <strong>A2UI + Map</strong></span>',
      json: `{\n  "surface": "desktop.canvas",\n  "nodes": ["2gis", "cdek",\n    "vkusvill", "aqara"],\n  "approval": "inline.hmac"\n}`,
      html: `<div class="mono" style="color:var(--marker);margin-bottom:8px">ДЕСКТОП · 4 MCP-ПОТОКА ОДНОВРЕМЕННО</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <div class="gen-row is-ok"><div><div class="gen-row-t">2ГИС · Домой 34 мин</div><div class="gen-row-s">СДЭК по пути (+3 мин)</div></div><span class="gen-val">19:14</span></div>
          <div class="gen-row"><div><div class="gen-row-t">ВкусВилл · Ужин</div><div class="gen-row-s">Курьер к 19:20</div></div><span class="gen-val">1 640 ₽</span></div>
          <div class="gen-row"><div><div class="gen-row-t">Aqara · Тёплый пол</div><div class="gen-row-s">Прогрев за 20 мин</div></div><span class="gen-val is-green">АВТО</span></div>
          <div class="gen-row is-ok"><div><div class="gen-row-t">Подтвердить всё</div><div class="gen-row-s">HMAC · откат 1 клик</div></div><span class="gen-val">OK →</span></div>
        </div>`,
    },
    mobile: {
      cls: 'device-mobile',
      kv: '<span>ПЛОТНОСТЬ: <strong>Одной рукой</strong></span><span>ВВОД: <strong>Свайп + FaceID</strong></span><span>ПРОТОКОЛ: <strong>A2UI Stack</strong></span>',
      json: `{\n  "surface": "mobile.onehand",\n  "priority": ["cdek_qr", "dinner"],\n  "approval": "biometric.swipe"\n}`,
      html: `<div class="mono" style="color:var(--marker);text-align:center;margin-bottom:8px">18:40 · ПУТЬ ДОМОЙ</div>
        <div class="gen-list">
          <div class="gen-row is-ok"><div><div class="gen-row-t">QR СДЭК готов</div><div class="gen-row-s">Через 350 м</div></div><span class="gen-val">QR</span></div>
          <div class="gen-row"><div><div class="gen-row-t">ВкусВилл к 19:20</div><div class="gen-row-s">1 640 ₽ · без лактозы</div></div><span class="gen-val">✓</span></div>
          <div style="margin-top:4px;padding:9px;border-radius:999px;background:var(--accent);color:var(--ink);text-align:center;font-weight:700;font-size:12.5px">Свайп → Подтвердить</div>
        </div>`,
    },
    glasses: {
      cls: 'device-glasses',
      kv: '<span>ПЛОТНОСТЬ: <strong>HUD 12% FOV</strong></span><span>ВВОД: <strong>Взгляд + микрожест</strong></span><span>ПРОТОКОЛ: <strong>Spatial A2UI</strong></span>',
      json: `{\n  "surface": "ar.glasses_hud",\n  "density": "whisper",\n  "approval": "pinch_confirm"\n}`,
      html: `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <div><div class="mono" style="color:var(--marker)">AR HUD · ПЕРИФЕРИЙНЫЙ СЛОЙ</div><div style="font-size:14.5px;font-weight:600;margin-top:3px">СДЭК через 350 м → Дома +23°C к 19:15</div></div>
        <span class="mono" style="padding:7px 12px;border-radius:999px;background:var(--marker);color:var(--ink);font-weight:700">ЖЕСТ · ЗАКАЗАТЬ</span>
      </div>`,
    },
    car: {
      cls: 'device-car',
      kv: '<span>ПЛОТНОСТЬ: <strong>Zero-distraction</strong></span><span>ВВОД: <strong>Голос «Подтверждаю»</strong></span><span>ПРОТОКОЛ: <strong>Voice AG-UI</strong></span>',
      json: `{\n  "surface": "automotive.voice",\n  "density": "eyes_on_road",\n  "approval": "voice_pin"\n}`,
      html: `<div style="display:flex;align-items:center;gap:14px">
        <div style="width:42px;height:42px;border-radius:50%;background:radial-gradient(circle,var(--marker),var(--accent));box-shadow:0 0 26px rgba(255,107,36,.7);flex:none"></div>
        <div><div class="mono" style="color:var(--accent-light)">ГЛАЗА НА ДОРОГЕ · ГОЛОС</div><div style="font-size:15px;font-weight:600;margin-top:3px">«По пути СДЭК, ужин к 19:20, пол в ванной греется. Запускаю?»</div></div>
      </div>`,
    },
  };

  function setDevice(key) {
    const p = map[key];
    if (!p) return;
    btns.forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-device') === key));
    frame.className = `device-frame ${p.cls}`;
    frame.innerHTML = p.html;
    if (metricsEl) metricsEl.innerHTML = p.kv;
    if (jsonEl) jsonEl.textContent = p.json;
  }

  btns.forEach((b) => b.addEventListener('click', () => {
    setDevice(b.getAttribute('data-device'));
    if (window.raditiField) window.raditiField.triggerPulse();
  }));
  setDevice('desktop');
}

/* ============================================================================
   3. SCENE 04 — COMPACT RU/CIS MCP MESH ATLAS
   ============================================================================ */
function initMcpAtlas() {
  const grid = document.getElementById('atlasGrid');
  const btns = Array.from(document.querySelectorAll('#atlasFilters .mini-pill'));
  if (!grid) return;

  const verticals = [
    { n: 'SaaS / B2B-софт', tot: 14, off: 3, comm: 7, api: 4, web: 0, tags: ['all', 'official', 'b2b'], b: '38 MCP', t: 'official', l: 'Яндекс 360 (офиц.), 1С, Битрикс24, amoCRM, МойСклад, Контур, Saby' },
    { n: 'E-commerce', tot: 15, off: 1, comm: 10, api: 1, web: 3, tags: ['all', 'official', 'b2b', 'cis'], b: '33 MCP', t: 'official', l: 'Ozon, WB, Авито, Я.Маркет, ВсеИнструменты (офиц.), Kaspi, Uzum' },
    { n: 'FinTech и банки', tot: 15, off: 3, comm: 2, api: 9, web: 1, tags: ['all', 'official', 'cis'], b: '3 офиц.', t: 'official', l: 'СберБизнес, Т-Инвестиции, Альфа API (офиц.), Kaspi.kz, Halyk, Payme' },
    { n: 'Retail & FoodTech', tot: 29, off: 3, comm: 8, api: 8, web: 10, tags: ['all', 'official'], b: 'B2C прорыв', t: 'official', l: 'ВкусВилл (офиц.), Лента (офиц.), Самокат, Я.Лавка, Купер, Додо' },
    { n: 'AutoTech / Карты', tot: 14, off: 1, comm: 2, api: 5, web: 6, tags: ['all', 'official', 'cis'], b: '2ГИС офиц.', t: 'official', l: '2ГИС (офиц.), Я.Карты, Я.Go, Авто.ру, Дром, Делимобиль, Kolesa.kz' },
    { n: 'TravelTech', tot: 14, off: 1, comm: 3, api: 7, web: 3, tags: ['all', 'official'], b: 'Туту офиц.', t: 'official', l: 'Туту.ру (офиц.), Авиасейлс, РЖД, Я.Путешествия, Островок, Суточно' },
    { n: 'AdTech & MarTech', tot: 28, off: 5, comm: 10, api: 13, web: 0, tags: ['all', 'official', 'b2b'], b: '42 MCP', t: 'official', l: 'Я.Директ/Метрика, VK Ads, MPSTATS, Telemetr, Tilda, Senler (офиц.)' },
    { n: 'IoT / Умный дом', tot: 14, off: 2, comm: 2, api: 6, web: 4, tags: ['all', 'official'], b: 'Aqara + Tuya', t: 'official', l: 'Aqara (офиц.), Tuya (офиц.), Алиса, Home Assistant, Mi Home, StarLine' },
    { n: 'Industry 4.0 / Cloud', tot: 14, off: 3, comm: 7, api: 4, web: 0, tags: ['all', 'official', 'b2b'], b: '26 MCP', t: 'official', l: 'Yandex Cloud, Cloud.ru, Omnicomm (офиц.), 1С:ERP, Selectel, КОМПАС' },
    { n: 'GovTech и Налоги', tot: 14, off: 0, comm: 2, api: 9, web: 3, tags: ['all', 'browser', 'cis'], b: 'web_* + 2FA', t: 'browser', l: 'Госуслуги (ЕСИА), Mos.ru, Мой налог, eGov.kz, My.gov.uz, Честный ЗНАК' },
    { n: 'HealthTech / MedTech', tot: 14, off: 0, comm: 0, api: 2, web: 12, tags: ['all', 'browser'], b: '0 MCP → web_*', t: 'browser', l: 'ЕМИАС, ПроДокторов, Инвитро, Аптека.ру, МЕДСИ — закрыто 152-ФЗ' },
    { n: 'ЖКХ и Страхование', tot: 28, off: 0, comm: 0, api: 3, web: 25, tags: ['all', 'browser'], b: '0 MCP → web_*', t: 'browser', l: 'Мосэнергосбыт, Госуслуги Дом, Сравни.ру, Банки.ру — облачный браузер' },
  ];

  function render(filter) {
    const list = verticals.filter((v) => v.tags.includes(filter));
    grid.innerHTML = list.map((v, i) => `
      <article class="vert-tile" style="animation-delay:${i * 28}ms" data-tilt>
        <div class="vt-top">
          <h3 class="vt-name">${v.n}</h3>
          <span class="vt-badge mono is-${v.t}">${v.b}</span>
        </div>
        <div class="vt-bar">
          ${v.off ? `<i class="abb-off" style="width:${(v.off / v.tot) * 100}%"></i>` : ''}
          ${v.comm ? `<i class="abb-comm" style="width:${(v.comm / v.tot) * 100}%"></i>` : ''}
          ${v.api ? `<i class="abb-api" style="width:${(v.api / v.tot) * 100}%"></i>` : ''}
          ${v.web ? `<i class="abb-web" style="width:${(v.web / v.tot) * 100}%"></i>` : ''}
        </div>
        <p class="vt-leaders">${v.l}</p>
      </article>`).join('');
  }

  btns.forEach((b) => b.addEventListener('click', () => {
    btns.forEach((x) => x.classList.remove('is-active'));
    b.classList.add('is-active');
    render(b.getAttribute('data-filter'));
    if (window.raditiField) window.raditiField.triggerPulse();
  }));
  render('all');
}

initGenUIStudio();
initMultiSurface();
initMcpAtlas();
