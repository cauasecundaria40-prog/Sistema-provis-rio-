(function (root) {
  'use strict';

  const DATA =
    root.JOELIK_DATA ||
    (typeof require === 'function' ? require('./data.js') : null);

  const ORDERS_STORAGE_KEY = 'joelik_pedidos_whatsapp_v1';
  const SCHEDULES_STORAGE_KEY = 'joelik_delivery_schedules_v1';
  const STOCK_REMINDER_STORE = 'LEMBRETE DO ESTOQUE';

  function isStockReminder(storeOrItem) {
    const target = typeof storeOrItem === 'string'
      ? storeOrItem
      : storeOrItem && storeOrItem.store;
    return target === STOCK_REMINDER_STORE;
  }

  const DAY_NAMES_SHORT = {
    0: 'Dom',
    1: 'Seg',
    2: 'Ter',
    3: 'Qua',
    4: 'Qui',
    5: 'Sex',
    6: 'Sáb',
  };

  const DAY_NAMES_FULL = {
    0: 'Domingo',
    1: 'Segunda',
    2: 'Terça',
    3: 'Quarta',
    4: 'Quinta',
    5: 'Sexta',
    6: 'Sábado',
  };

  const TYPE_META = {
    peca: { label: 'Peça', icon: '👗' },
    sacola: { label: 'Sacola', icon: '🛍️' },
    brinde: { label: 'Brinde', icon: '🎁' },
    lembrete: { label: 'Lembrete', icon: '📌' },
    outro: { label: 'Outro', icon: '📦' },
  };

  function buildDefaultSchedules() {
    const map = {};
    const stores = DATA && Array.isArray(DATA.ACTIVE_STORES) ? DATA.ACTIVE_STORES : [];
    stores.forEach((store) => {
      if (store === 'RECIFE') {
        map[store] = { days: [3, 5], shift: 'manha' };
      } else {
        map[store] = { days: [], shift: 'manha' };
      }
    });
    return map;
  }

  const DEFAULT_SCHEDULES = buildDefaultSchedules();

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  /**
   * Computes the next scheduled delivery slot from `nowDate`, skipping today if past cutoff.
   */
  function computeNextDelivery(schedule, nowDate) {
    if (!schedule || !Array.isArray(schedule.days) || schedule.days.length === 0) {
      return null;
    }
    const now = nowDate instanceof Date ? nowDate : new Date();
    const shift = schedule.shift === 'tarde' ? 'tarde' : 'manha';
    const shiftLabel = shift === 'tarde' ? 'Tarde' : 'Manhã';
    const cutoffHour = shift === 'tarde' ? 18 : 12;

    for (let offset = 0; offset <= 7; offset++) {
      if (offset === 0 && now.getHours() >= cutoffHour) continue;

      const cand = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + offset,
        cutoffHour,
        0,
        0,
        0
      );
      const dayIdx = cand.getDay();
      if (!schedule.days.includes(dayIdx)) continue;

      const dayShort = DAY_NAMES_SHORT[dayIdx];
      const dayFull = DAY_NAMES_FULL[dayIdx];
      const dd = pad2(cand.getDate());
      const mm = pad2(cand.getMonth() + 1);

      let urgency = 'upcoming';
      let label = '';
      if (offset === 0) {
        urgency = 'today';
        label = `Entrega HOJE · ${dayFull} (${shiftLabel})`;
      } else if (offset === 1) {
        urgency = 'tomorrow';
        label = `Entrega AMANHÃ · ${dayFull} (${shiftLabel})`;
      } else {
        label = `Próxima: ${dayFull} ${dd}/${mm} (${shiftLabel})`;
      }

      return {
        date: cand,
        offsetDays: offset,
        dayIndex: dayIdx,
        dayShort,
        dayFull,
        shift,
        shiftLabel,
        urgency,
        label,
      };
    }

    return null;
  }

  function formatScheduleSummary(schedule) {
    if (!schedule || !Array.isArray(schedule.days) || schedule.days.length === 0) {
      return 'Sem dia fixo';
    }
    const sortedDays = [...schedule.days]
      .filter((d) => d >= 0 && d <= 6)
      .sort((a, b) => a - b)
      .map((d) => DAY_NAMES_SHORT[d]);

    if (sortedDays.length === 0) return 'Sem dia fixo';

    let daysText = sortedDays[0];
    if (sortedDays.length === 2) {
      daysText = `${sortedDays[0]} e ${sortedDays[1]}`;
    } else if (sortedDays.length > 2) {
      daysText = `${sortedDays.slice(0, -1).join(', ')} e ${sortedDays[sortedDays.length - 1]}`;
    }

    const shiftLabel = schedule.shift === 'tarde' ? 'Tarde' : 'Manhã';
    return `${daysText} · ${shiftLabel}`;
  }

  function parseOrderInputLines(rawText, selectedType) {
    const baseType = selectedType || 'peca';
    const lines = String(rawText || '')
      .split(/\r?\n/)
      .map((line) => line.replace(/^[\s\-•*]+/, '').trim())
      .filter(Boolean);

    return lines.map((text) => {
      let type = baseType;
      if (baseType === 'peca') {
        if (/\bsacol(a|as|inha|inhas)\b/i.test(text)) {
          type = 'sacola';
        } else if (/\bbrind(e|es)\b|\bmimo(s)?\b/i.test(text)) {
          type = 'brinde';
        }
      }
      return { text, type };
    });
  }

  function formatRequestTimestamp(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    const dayShort = DAY_NAMES_SHORT[d.getDay()];
    return `${dayShort}, ${pad2(d.getDate())}/${pad2(d.getMonth() + 1)} às ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function formatShortTime(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function sortStoreGroups(groups, schedules, nowDate) {
    const now = nowDate instanceof Date ? nowDate : new Date();
    const storeOrder = DATA && Array.isArray(DATA.ACTIVE_STORES) ? DATA.ACTIVE_STORES : [];

    const decorated = (groups || []).map((g) => {
      const pendingItems = (g.items || []).filter((i) => i.status === 'pending');
      const pendingCount = pendingItems.length;
      const isStock = isStockReminder(g.store);
      const nextDel = isStock ? null : computeNextDelivery(schedules && schedules[g.store], now);
      const offsetDays = isStock ? 1.5 : nextDel ? nextDel.offsetDays : Infinity;

      let oldestPendingMs = Infinity;
      pendingItems.forEach((i) => {
        const t = new Date(i.createdAt).getTime();
        if (!Number.isNaN(t) && t < oldestPendingMs) oldestPendingMs = t;
      });

      return {
        group: g,
        isStock,
        pendingCount,
        offsetDays,
        oldestPendingMs,
      };
    });

    decorated.sort((a, b) => {
      const aHasPending = a.pendingCount > 0 ? 0 : 1;
      const bHasPending = b.pendingCount > 0 ? 0 : 1;
      if (aHasPending !== bHasPending) return aHasPending - bHasPending;
      if (a.offsetDays !== b.offsetDays) return a.offsetDays - b.offsetDays;
      if (a.oldestPendingMs !== b.oldestPendingMs) return a.oldestPendingMs - b.oldestPendingMs;

      const idxA = storeOrder.indexOf(a.group.store);
      const idxB = storeOrder.indexOf(b.group.store);
      if (idxA !== -1 && idxB !== -1 && idxA !== idxB) return idxA - idxB;
      return a.group.store.localeCompare(b.group.store, 'pt-BR');
    });

    return decorated.map((d) => d.group);
  }

  // =========================================================================
  // Browser Interactive UI
  // =========================================================================
  if (typeof document !== 'undefined') {
    let ordersState = {
      orders: [],
      schedules: buildDefaultSchedules(),
      selectedStore: 'RECIFE',
      selectedType: 'peca',
      filterTab: 'active', // 'active' | 'urgent' | 'sent'
      viewMode: 'byStore', // 'byStore' | 'list'
      searchQuery: '',
      customDateOpen: false,
      highlightScheduleStore: null,
    };

    let toastTimer = null;

    function escapeHtml(str) {
      return String(str == null ? '' : str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function showToast(msg) {
      const el = document.getElementById('toast');
      if (!el) return;
      el.textContent = msg;
      el.classList.remove('hidden');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        el.classList.add('hidden');
      }, 2400);
    }

    function loadPersistedData() {
      try {
        const rawOrders = localStorage.getItem(ORDERS_STORAGE_KEY);
        if (rawOrders) {
          const parsed = JSON.parse(rawOrders);
          if (Array.isArray(parsed)) ordersState.orders = parsed;
        }
      } catch (_) {
        // ignore storage errors
      }

      try {
        const rawSched = localStorage.getItem(SCHEDULES_STORAGE_KEY);
        if (rawSched) {
          const parsed = JSON.parse(rawSched);
          if (parsed && typeof parsed === 'object') {
            const base = buildDefaultSchedules();
            Object.keys(base).forEach((store) => {
              if (parsed[store] && Array.isArray(parsed[store].days)) {
                base[store] = {
                  days: parsed[store].days.filter((d) => Number.isInteger(d) && d >= 1 && d <= 6),
                  shift: parsed[store].shift === 'tarde' ? 'tarde' : 'manha',
                };
              }
            });
            ordersState.schedules = base;
          }
        }
      } catch (_) {
        // ignore storage errors
      }
    }

    function saveOrders() {
      try {
        localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(ordersState.orders));
      } catch (_) {
        // ignore storage errors
      }
    }

    function saveSchedules() {
      try {
        localStorage.setItem(SCHEDULES_STORAGE_KEY, JSON.stringify(ordersState.schedules));
      } catch (_) {
        // ignore storage errors
      }
    }

    function makeOrderId() {
      return `ped_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    }

    function updateNavBadge() {
      const badge = document.getElementById('pedidosNavBadge');
      if (!badge) return;
      const now = new Date();
      const pendingOrders = ordersState.orders.filter((o) => o.status === 'pending');
      const count = pendingOrders.length;

      if (count === 0) {
        badge.classList.add('hidden');
        badge.classList.remove('is-urgent');
        badge.textContent = '0';
        return;
      }

      const hasTodayUrgent = pendingOrders.some((o) => {
        if (isStockReminder(o)) return false;
        const nextDel = computeNextDelivery(ordersState.schedules[o.store], now);
        return nextDel && nextDel.urgency === 'today';
      });

      badge.textContent = String(count);
      badge.classList.remove('hidden');
      badge.classList.toggle('is-urgent', hasTodayUrgent);
    }

    function renderStoreSelector() {
      const wrap = document.getElementById('pedidosStoreSelector');
      if (!wrap) return;
      const stores = DATA ? DATA.ACTIVE_STORES : [];

      const pendingByStore = {};
      ordersState.orders.forEach((o) => {
        if (o.status === 'pending') {
          pendingByStore[o.store] = (pendingByStore[o.store] || 0) + 1;
        }
      });

      const stockSel = isStockReminder(ordersState.selectedStore);
      const stockPending = pendingByStore[STOCK_REMINDER_STORE] || 0;
      const stockCls = [
        'ped-store-pill',
        'is-stock-reminder',
        stockSel ? 'active' : '',
        stockPending > 0 ? 'has-pending' : '',
      ]
        .filter(Boolean)
        .join(' ');

      const stockPillHtml = `
        <button type="button" class="${stockCls}" data-ped-store="${STOCK_REMINDER_STORE}">
          <span>📌 Lembrete do Estoque</span>
          ${stockPending > 0 ? `<span class="ped-pill-count">${stockPending}</span>` : ''}
        </button>`;

      const storesHtml = stores
        .map((store) => {
          const isSel = ordersState.selectedStore === store;
          const pCount = pendingByStore[store] || 0;
          const cls = ['ped-store-pill', isSel ? 'active' : '', pCount > 0 ? 'has-pending' : '']
            .filter(Boolean)
            .join(' ');
          return `
            <button type="button" class="${cls}" data-ped-store="${escapeHtml(store)}">
              <span>${escapeHtml(store)}</span>
              ${pCount > 0 ? `<span class="ped-pill-count">${pCount}</span>` : ''}
            </button>`;
        })
        .join('');

      wrap.innerHTML = stockPillHtml + storesHtml;

      renderTargetStoreInfo();
    }

    function renderTargetStoreInfo() {
      const el = document.getElementById('pedidosTargetInfo');
      if (!el) return;
      const store = ordersState.selectedStore;
      const inputEl = document.getElementById('pedidoInputText');
      const dateLabelEl = document.getElementById('pedidoDateLabel');

      if (isStockReminder(store)) {
        el.innerHTML = `
          <span class="target-store-label">Anotando: <strong>📌 Lembrete do Estoque</strong></span>
          <span class="urgency-badge urgency-stock">Interno · Sem envio para loja</span>
        `;
        if (inputEl) {
          inputEl.placeholder = 'Ex: Conferir colmeia AY-04, pedir sacolas M, separar devolução... (Enter para anotar)';
        }
        if (dateLabelEl) {
          dateLabelEl.textContent = 'Data/Hora do lembrete:';
        }
        return;
      }

      const sched = ordersState.schedules[store];
      const summary = formatScheduleSummary(sched);
      const nextDel = computeNextDelivery(sched, new Date());

      let nextHtml = '';
      if (nextDel) {
        nextHtml = `<span class="urgency-badge urgency-${nextDel.urgency}">${escapeHtml(nextDel.label)}</span>`;
      } else {
        nextHtml = `<span class="urgency-badge urgency-none">Sem dia fixo de entrega</span>`;
      }

      el.innerHTML = `
        <span class="target-store-label">Anotando para: <strong>${escapeHtml(store)}</strong></span>
        <button type="button" class="sched-inline-btn" data-open-sched-store="${escapeHtml(store)}" title="Editar dias de entrega de ${escapeHtml(store)}">
          🚚 ${escapeHtml(summary)}
        </button>
        ${nextHtml}
      `;
      if (inputEl) {
        inputEl.placeholder = 'Ex: Vestido Luciene tamanho M marrom 2 peças (Enter para anotar, Shift+Enter quebra linha)';
      }
      if (dateLabelEl) {
        dateLabelEl.textContent = 'Data/Hora em que a loja pediu:';
      }
    }

    function renderTypeBar() {
      document.querySelectorAll('[data-ped-type]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.pedType === ordersState.selectedType);
      });
    }

    function renderFilterToolbar() {
      const now = new Date();
      const activeItems = ordersState.orders.filter((o) => o.status !== 'sent');
      const pendingCount = activeItems.filter((o) => o.status === 'pending').length;
      const stockCount = activeItems.filter((o) => isStockReminder(o)).length;
      const urgentStores = new Set();
      activeItems.forEach((o) => {
        if (isStockReminder(o)) return;
        const nextDel = computeNextDelivery(ordersState.schedules[o.store], now);
        if (nextDel && (nextDel.urgency === 'today' || nextDel.urgency === 'tomorrow')) {
          urgentStores.add(o.store);
        }
      });
      const urgentCount = activeItems.filter((o) => !isStockReminder(o) && urgentStores.has(o.store)).length;
      const sentCount = ordersState.orders.filter((o) => o.status === 'sent').length;

      const tabsEl = document.getElementById('pedidosFilterTabs');
      if (tabsEl) {
        tabsEl.innerHTML = `
          <button type="button" class="size-tab ${ordersState.filterTab === 'active' ? 'active' : ''}" data-ped-filter="active">
            Na Bancada (${activeItems.length}${pendingCount > 0 ? ` · ${pendingCount} pend.` : ''})
          </button>
          <button type="button" class="size-tab ${ordersState.filterTab === 'stock' ? 'active' : ''}" data-ped-filter="stock">
            📌 Estoque (${stockCount})
          </button>
          <button type="button" class="size-tab ${ordersState.filterTab === 'urgent' ? 'active' : ''}" data-ped-filter="urgent">
            Urgentes Hoje/Amanhã (${urgentCount})
          </button>
          <button type="button" class="size-tab ${ordersState.filterTab === 'sent' ? 'active' : ''}" data-ped-filter="sent">
            Concluídos / Enviados (${sentCount})
          </button>
        `;
      }

      const isSentTab = ordersState.filterTab === 'sent';
      const viewToggle = document.getElementById('pedidosViewToggle');
      if (viewToggle) viewToggle.classList.toggle('hidden', isSentTab);

      document.querySelectorAll('[data-ped-view]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.pedView === ordersState.viewMode);
      });

      const clearSentBtn = document.getElementById('btnClearSentOrders');
      if (clearSentBtn) clearSentBtn.classList.toggle('hidden', !isSentTab || sentCount === 0);
    }

    function getFilteredOrders() {
      const now = new Date();
      const q = ordersState.searchQuery.trim().toLowerCase();

      return ordersState.orders.filter((o) => {
        if (ordersState.filterTab === 'sent') {
          if (o.status !== 'sent') return false;
        } else {
          if (o.status === 'sent') return false;
          if (ordersState.filterTab === 'stock') {
            if (!isStockReminder(o)) return false;
          } else if (ordersState.filterTab === 'urgent') {
            if (isStockReminder(o)) return false;
            const nextDel = computeNextDelivery(ordersState.schedules[o.store], now);
            if (!nextDel || (nextDel.urgency !== 'today' && nextDel.urgency !== 'tomorrow')) {
              return false;
            }
          }
        }

        if (q) {
          const hay = `${o.store} ${o.text} ${TYPE_META[o.type]?.label || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    function renderByStoreView(items) {
      const container = document.getElementById('pedidosByStoreView');
      if (!container) return;

      if (items.length === 0) {
        let emptyMsg = 'Nenhum pedido pendente na bancada! Quando chegar mensagem no WhatsApp, anote acima.';
        if (ordersState.filterTab === 'urgent') {
          emptyMsg = 'Nenhum pedido pendente com entrega para hoje ou amanhã.';
        } else if (ordersState.filterTab === 'stock') {
          emptyMsg = 'Nenhum lembrete do estoque pendente! Selecione "📌 Lembrete do Estoque" acima para anotar.';
        }
        container.innerHTML = `
          <div class="ped-empty-state">
            <span class="ped-empty-icon">✅</span>
            <p>${emptyMsg}</p>
          </div>`;
        return;
      }

      const byStore = {};
      items.forEach((item) => {
        if (!byStore[item.store]) byStore[item.store] = [];
        byStore[item.store].push(item);
      });

      const groups = Object.keys(byStore).map((store) => ({
        store,
        items: [...byStore[store]].sort((a, b) => {
          if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        }),
      }));

      const now = new Date();
      const sortedGroups = sortStoreGroups(groups, ordersState.schedules, now);

      container.innerHTML = sortedGroups
        .map((grp) => {
          const isStock = isStockReminder(grp.store);
          const sched = isStock ? null : ordersState.schedules[grp.store];
          const schedSummary = isStock ? '' : formatScheduleSummary(sched);
          const nextDel = isStock ? null : computeNextDelivery(sched, now);
          const pendingCount = grp.items.filter((i) => i.status === 'pending').length;
          const sepCount = grp.items.filter((i) => i.status === 'separated').length;

          const urgencyHtml = isStock
            ? `<span class="urgency-badge urgency-stock">📌 Uso interno do estoque</span>`
            : nextDel
              ? `<span class="urgency-badge urgency-${nextDel.urgency}">${nextDel.urgency === 'today' ? '🚨 ' : nextDel.urgency === 'tomorrow' ? '⏰ ' : '📅 '}${escapeHtml(nextDel.label)}</span>`
              : `<span class="urgency-badge urgency-none">Sem dia fixo</span>`;

          const rowsHtml = grp.items
            .map((item) => {
              const isSep = item.status === 'separated';
              const meta = TYPE_META[item.type] || TYPE_META.peca;
              const reqTime = formatRequestTimestamp(item.createdAt);
              const reqPrefix = isStock ? 'Anotado' : 'Pedido';
              const sepVerb = isStock ? 'Feito' : 'Separado';
              const sepStamp = isSep && item.separatedAt ? ` · ✓ ${sepVerb} às ${formatShortTime(item.separatedAt)}` : '';
              return `
                <div class="pedido-row ${isSep ? 'is-separated' : ''}" data-pedido-row="${escapeHtml(item.id)}">
                  <button type="button" class="pedido-check-btn ${isSep ? 'checked' : ''}" data-toggle-pedido="${escapeHtml(item.id)}" aria-label="${isSep ? 'Desmarcar' : 'Riscar como feito'}">
                    ${isSep ? '✓' : ''}
                  </button>
                  <div class="pedido-row-body">
                    <div class="pedido-row-main">
                      <span class="pedido-type-tag">${meta.icon} ${escapeHtml(meta.label)}</span>
                      <span class="pedido-text" data-pedido-text="${escapeHtml(item.id)}">${escapeHtml(item.text)}</span>
                    </div>
                    <div class="pedido-row-meta">
                      <span>${reqPrefix}: ${escapeHtml(reqTime)}${escapeHtml(sepStamp)}</span>
                    </div>
                  </div>
                  <div class="pedido-row-actions">
                    <button type="button" class="btn-icon-subtle" data-edit-pedido="${escapeHtml(item.id)}" title="Editar texto">✏️</button>
                    <button type="button" class="btn-danger-icon" data-delete-pedido="${escapeHtml(item.id)}" title="Excluir">&times;</button>
                  </div>
                </div>`;
            })
            .join('');

          const headTitleHtml = isStock
            ? `<h4>📌 Lembrete do Estoque</h4>`
            : `<h4>${escapeHtml(grp.store)}</h4>
               <button type="button" class="sched-inline-btn" data-open-sched-store="${escapeHtml(grp.store)}" title="Configurar dias de entrega">
                 🚚 ${escapeHtml(schedSummary)}
               </button>`;

          const cardClass = [
            'malote-card',
            isStock ? 'is-stock-card' : '',
            !isStock && nextDel && nextDel.urgency === 'today' && pendingCount > 0 ? 'is-urgent-today' : '',
          ]
            .filter(Boolean)
            .join(' ');

          return `
            <article class="${cardClass}">
              <div class="malote-head">
                <div class="malote-title-row">
                  ${headTitleHtml}
                </div>
                <div class="malote-urgency-row">${urgencyHtml}</div>
              </div>

              <div class="malote-list">${rowsHtml}</div>

              <div class="malote-foot">
                <span class="malote-stats">
                  <strong>${pendingCount}</strong> pendente${pendingCount === 1 ? '' : 's'} · <strong>${sepCount}</strong> ${isStock ? 'feito' : 'riscado'}${sepCount === 1 ? '' : 's'}
                </span>
                <div class="malote-actions">
                  <button type="button" class="btn btn-xs btn-ghost" data-copy-store="${escapeHtml(grp.store)}" title="Copiar resumo">📋 Copiar</button>
                  ${
                    pendingCount > 0
                      ? `<button type="button" class="btn btn-xs btn-secondary" data-mark-all-store="${escapeHtml(grp.store)}">${isStock ? '✓ Concluir todos' : '✓ Riscar todos'}</button>`
                      : ''
                  }
                  <button type="button" class="btn btn-xs btn-primary" data-dispatch-store="${escapeHtml(grp.store)}" ${sepCount === 0 ? 'disabled' : ''}>
                    ${isStock ? `✅ Arquivar (${sepCount})` : `🚚 Despachar (${sepCount})`}
                  </button>
                </div>
              </div>
            </article>`;
        })
        .join('');
    }

    function renderListView(items) {
      const container = document.getElementById('pedidosListView');
      if (!container) return;

      if (items.length === 0) {
        container.innerHTML = `<div class="ped-empty-state"><span class="ped-empty-icon">✅</span><p>Nenhum item para listar.</p></div>`;
        return;
      }

      const now = new Date();
      const sorted = [...items].sort((a, b) => {
        if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
        const aStock = isStockReminder(a);
        const bStock = isStockReminder(b);
        const delA = aStock ? null : computeNextDelivery(ordersState.schedules[a.store], now);
        const delB = bStock ? null : computeNextDelivery(ordersState.schedules[b.store], now);
        const offA = aStock ? 1.5 : delA ? delA.offsetDays : Infinity;
        const offB = bStock ? 1.5 : delB ? delB.offsetDays : Infinity;
        if (offA !== offB) return offA - offB;
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      });

      container.innerHTML = `
        <div class="table-wrap">
          <table class="matrix-table ped-list-table">
            <thead>
              <tr>
                <th style="width:46px;">Riscar</th>
                <th>Loja / Origem</th>
                <th>Próxima Entrega</th>
                <th>Pedido / Lembrete</th>
                <th>Data do Pedido</th>
                <th style="width:80px;">Ações</th>
              </tr>
            </thead>
            <tbody>
              ${sorted
                .map((item) => {
                  const isSep = item.status === 'separated';
                  const isStock = isStockReminder(item);
                  const meta = TYPE_META[item.type] || TYPE_META.peca;
                  const nextDel = isStock ? null : computeNextDelivery(ordersState.schedules[item.store], now);
                  const urgBadge = isStock
                    ? `<span class="urgency-badge urgency-stock">Interno</span>`
                    : nextDel
                      ? `<span class="urgency-badge urgency-${nextDel.urgency}">${escapeHtml(nextDel.label)}</span>`
                      : `<span class="urgency-badge urgency-none">Sem dia fixo</span>`;
                  const originCell = isStock
                    ? `<span class="stock-origin-tag">📌 Estoque</span>`
                    : `<strong>${escapeHtml(item.store)}</strong>`;
                  return `
                    <tr class="${isSep ? 'row-ped-separated' : ''}">
                      <td style="text-align:center;">
                        <button type="button" class="pedido-check-btn ${isSep ? 'checked' : ''}" data-toggle-pedido="${escapeHtml(item.id)}">
                          ${isSep ? '✓' : ''}
                        </button>
                      </td>
                      <td>${originCell}</td>
                      <td>${urgBadge}</td>
                      <td>
                        <span class="pedido-type-tag">${meta.icon} ${escapeHtml(meta.label)}</span>
                        <span class="pedido-text" data-pedido-text="${escapeHtml(item.id)}">${escapeHtml(item.text)}</span>
                      </td>
                      <td class="ped-date-cell">${escapeHtml(formatRequestTimestamp(item.createdAt))}</td>
                      <td>
                        <div class="pedido-row-actions">
                          <button type="button" class="btn-icon-subtle" data-edit-pedido="${escapeHtml(item.id)}" title="Editar">✏️</button>
                          <button type="button" class="btn-danger-icon" data-delete-pedido="${escapeHtml(item.id)}" title="Excluir">&times;</button>
                        </div>
                      </td>
                    </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>`;
    }

    function renderHistoryView(items) {
      const container = document.getElementById('pedidosHistoryView');
      if (!container) return;

      if (items.length === 0) {
        container.innerHTML = `<div class="ped-empty-state"><span class="ped-empty-icon">📦</span><p>Nenhum item concluído ou despachado ainda.</p></div>`;
        return;
      }

      const sorted = [...items].sort(
        (a, b) => new Date(b.sentAt || b.createdAt).getTime() - new Date(a.sentAt || a.createdAt).getTime()
      );

      container.innerHTML = `
        <div class="table-wrap">
          <table class="matrix-table">
            <thead>
              <tr>
                <th>Loja / Origem</th>
                <th>Pedido / Lembrete</th>
                <th>Pedido em</th>
                <th>Concluído / Enviado em</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              ${sorted
                .map((item) => {
                  const isStock = isStockReminder(item);
                  const meta = TYPE_META[item.type] || TYPE_META.peca;
                  const originCell = isStock
                    ? `<span class="stock-origin-tag">📌 Estoque</span>`
                    : `<strong>${escapeHtml(item.store)}</strong>`;
                  return `
                    <tr>
                      <td>${originCell}</td>
                      <td><span class="pedido-type-tag">${meta.icon} ${escapeHtml(meta.label)}</span> ${escapeHtml(item.text)}</td>
                      <td class="ped-date-cell">${escapeHtml(formatRequestTimestamp(item.createdAt))}</td>
                      <td class="ped-date-cell">${escapeHtml(formatRequestTimestamp(item.sentAt))}</td>
                      <td>
                        <div class="pedido-row-actions">
                          <button type="button" class="btn btn-xs btn-ghost" data-restore-pedido="${escapeHtml(item.id)}">↩ Pendente</button>
                          <button type="button" class="btn-danger-icon" data-delete-pedido="${escapeHtml(item.id)}" title="Excluir">&times;</button>
                        </div>
                      </td>
                    </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>`;
    }

    function renderPedidosBoard() {
      renderFilterToolbar();
      updateNavBadge();
      renderStoreSelector();

      const byStoreEl = document.getElementById('pedidosByStoreView');
      const listEl = document.getElementById('pedidosListView');
      const histEl = document.getElementById('pedidosHistoryView');
      if (!byStoreEl || !listEl || !histEl) return;

      const items = getFilteredOrders();
      if (ordersState.filterTab === 'sent') {
        byStoreEl.classList.add('hidden');
        listEl.classList.add('hidden');
        histEl.classList.remove('hidden');
        renderHistoryView(items);
      } else if (ordersState.viewMode === 'list') {
        byStoreEl.classList.add('hidden');
        histEl.classList.add('hidden');
        listEl.classList.remove('hidden');
        renderListView(items);
      } else {
        listEl.classList.add('hidden');
        histEl.classList.add('hidden');
        byStoreEl.classList.remove('hidden');
        renderByStoreView(items);
      }
    }

    function submitOrderFromInput() {
      const textarea = document.getElementById('pedidoInputText');
      if (!textarea) return;
      const parsed = parseOrderInputLines(textarea.value, ordersState.selectedType);
      if (parsed.length === 0) {
        showToast('Digite ou cole o pedido da loja.');
        textarea.focus();
        return;
      }

      let createdIso = new Date().toISOString();
      if (ordersState.customDateOpen) {
        const dtInput = document.getElementById('pedidoCustomDate');
        if (dtInput && dtInput.value) {
          const d = new Date(dtInput.value);
          if (!Number.isNaN(d.getTime())) createdIso = d.toISOString();
        }
      }

      parsed.forEach((p) => {
        ordersState.orders.push({
          id: makeOrderId(),
          store: ordersState.selectedStore,
          type: p.type,
          text: p.text,
          status: 'pending',
          createdAt: createdIso,
          separatedAt: null,
          sentAt: null,
        });
      });

      saveOrders();
      textarea.value = '';
      const isStock = isStockReminder(ordersState.selectedStore);
      if (
        ordersState.filterTab === 'sent' ||
        (ordersState.filterTab === 'urgent' && isStock) ||
        (ordersState.filterTab === 'stock' && !isStock)
      ) {
        ordersState.filterTab = 'active';
      }
      renderPedidosBoard();
      showToast(
        isStock
          ? `${parsed.length} lembrete(s) anotado(s) no Estoque.`
          : `${parsed.length} item(ns) anotado(s) para ${ordersState.selectedStore}.`
      );
      textarea.focus();
    }

    function openDeliveryScheduleModal(focusStore) {
      ordersState.highlightScheduleStore = focusStore || null;
      renderDeliveryScheduleModal();
      const modal = document.getElementById('deliveryScheduleModal');
      if (modal) {
        modal.classList.remove('hidden');
        if (focusStore) {
          const row = modal.querySelector(`[data-sched-row="${CSS.escape(focusStore)}"]`);
          if (row) row.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
      }
    }

    function renderDeliveryScheduleModal() {
      const tbody = document.getElementById('deliveryScheduleTbody');
      if (!tbody) return;
      const now = new Date();
      const stores = DATA ? DATA.ACTIVE_STORES : [];
      const dayDefs = [
        { idx: 1, label: 'Seg' },
        { idx: 2, label: 'Ter' },
        { idx: 3, label: 'Qua' },
        { idx: 4, label: 'Qui' },
        { idx: 5, label: 'Sex' },
        { idx: 6, label: 'Sáb' },
      ];

      tbody.innerHTML = stores
        .map((store) => {
          const sched = ordersState.schedules[store] || { days: [], shift: 'manha' };
          const nextDel = computeNextDelivery(sched, now);
          const isFocus = ordersState.highlightScheduleStore === store;

          const dayBtns = dayDefs
            .map((d) => {
              const active = sched.days.includes(d.idx);
              return `<button type="button" class="sched-day-btn ${active ? 'active' : ''}" data-sched-day="${d.idx}" data-sched-store="${escapeHtml(store)}">${d.label}</button>`;
            })
            .join('');

          const preview = nextDel
            ? `<span class="urgency-badge urgency-${nextDel.urgency}">${escapeHtml(nextDel.label)}</span>`
            : `<span class="urgency-badge urgency-none">Sem dia fixo</span>`;

          return `
            <tr data-sched-row="${escapeHtml(store)}" class="${isFocus ? 'sched-row-focus' : ''}">
              <td><strong>${escapeHtml(store)}</strong></td>
              <td><div class="sched-days-wrap">${dayBtns}</div></td>
              <td>
                <select class="select-compact" data-sched-shift="${escapeHtml(store)}">
                  <option value="manha" ${sched.shift !== 'tarde' ? 'selected' : ''}>Manhã (até 12h)</option>
                  <option value="tarde" ${sched.shift === 'tarde' ? 'selected' : ''}>Tarde (até 18h)</option>
                </select>
              </td>
              <td>${preview}</td>
            </tr>`;
        })
        .join('');
    }

    function copyStoreOrdersToWhatsapp(storeName) {
      const storeOrders = ordersState.orders.filter((o) => o.store === storeName && o.status !== 'sent');
      if (storeOrders.length === 0) return;
      const isStock = isStockReminder(storeName);
      const nextDel = isStock ? null : computeNextDelivery(ordersState.schedules[storeName], new Date());
      const lines = [];
      lines.push(isStock ? '📌 *LEMBRETES DO ESTOQUE*' : `📦 *PEDIDOS WHATSAPP — ${storeName}*`);
      if (nextDel) lines.push(`🚚 ${nextDel.label}`);
      lines.push('');

      storeOrders.forEach((o) => {
        const meta = TYPE_META[o.type] || TYPE_META.peca;
        const doneMark = isStock ? '✅ [FEITO]' : '✅ [SEPARADO]';
        const mark = o.status === 'separated' ? doneMark : '⏳ [PENDENTE]';
        lines.push(`${mark} ${meta.icon} ${o.text} (${formatRequestTimestamp(o.createdAt)})`);
      });

      const copiedMsg = isStock ? 'Lembretes do Estoque copiados!' : `Resumo de ${storeName} copiado!`;
      const text = lines.join('\n');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(
          () => showToast(copiedMsg),
          () => fallbackCopyText(text, storeName)
        );
      } else {
        fallbackCopyText(text, storeName);
      }
    }

    function fallbackCopyText(text, storeName) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        showToast(
          isStockReminder(storeName) ? 'Lembretes do Estoque copiados!' : `Resumo de ${storeName} copiado!`
        );
      } catch (_) {
        showToast('Não foi possível copiar automaticamente.');
      }
      document.body.removeChild(ta);
    }

    function startInlineEditOrder(orderId) {
      const item = ordersState.orders.find((o) => o.id === orderId);
      if (!item) return;
      const span = document.querySelector(`[data-pedido-text="${CSS.escape(orderId)}"]`);
      if (!span) return;

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'pedido-inline-edit';
      input.value = item.text;
      span.replaceWith(input);
      input.focus();
      input.select();

      let done = false;
      const finish = (cancel) => {
        if (done) return;
        done = true;
        if (!cancel) {
          const val = input.value.trim();
          if (val) {
            item.text = val;
            saveOrders();
          }
        }
        renderPedidosBoard();
      };

      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          finish(false);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finish(true);
        }
      });
      input.addEventListener('blur', () => finish(false));
    }

    function bindPedidosEvents() {
      const mod = document.getElementById('module-pedidos');
      if (!mod) return;

      // Store selector
      document.getElementById('pedidosStoreSelector')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-ped-store]');
        if (!btn) return;
        const prevIsStock = isStockReminder(ordersState.selectedStore);
        ordersState.selectedStore = btn.dataset.pedStore;
        const nextIsStock = isStockReminder(ordersState.selectedStore);
        if (nextIsStock && !prevIsStock) {
          ordersState.selectedType = 'lembrete';
          renderTypeBar();
        } else if (!nextIsStock && prevIsStock && ordersState.selectedType === 'lembrete') {
          ordersState.selectedType = 'peca';
          renderTypeBar();
        }
        renderStoreSelector();
        document.getElementById('pedidoInputText')?.focus();
      });

      // Type pills
      document.getElementById('pedidosTypeBar')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-ped-type]');
        if (!btn) return;
        ordersState.selectedType = btn.dataset.pedType;
        renderTypeBar();
        document.getElementById('pedidoInputText')?.focus();
      });

      // Date toggle
      document.getElementById('btnTogglePedidoDate')?.addEventListener('click', () => {
        ordersState.customDateOpen = !ordersState.customDateOpen;
        const wrap = document.getElementById('pedidoDateWrap');
        const dtInput = document.getElementById('pedidoCustomDate');
        if (wrap) wrap.classList.toggle('hidden', !ordersState.customDateOpen);
        if (ordersState.customDateOpen && dtInput && !dtInput.value) {
          const now = new Date();
          dtInput.value = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}T${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
        }
      });

      document.getElementById('btnResetPedidoDateNow')?.addEventListener('click', () => {
        ordersState.customDateOpen = false;
        const wrap = document.getElementById('pedidoDateWrap');
        const dtInput = document.getElementById('pedidoCustomDate');
        if (dtInput) dtInput.value = '';
        if (wrap) wrap.classList.add('hidden');
      });

      // Submit order (button or Enter without Shift)
      document.getElementById('btnAddPedido')?.addEventListener('click', submitOrderFromInput);
      document.getElementById('pedidoInputText')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          submitOrderFromInput();
        }
      });

      // Filter tabs, view toggle, search, clear sent
      document.getElementById('pedidosFilterTabs')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-ped-filter]');
        if (!btn) return;
        ordersState.filterTab = btn.dataset.pedFilter;
        renderPedidosBoard();
      });

      document.getElementById('pedidosViewToggle')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-ped-view]');
        if (!btn) return;
        ordersState.viewMode = btn.dataset.pedView;
        renderPedidosBoard();
      });

      document.getElementById('pedidosSearchInput')?.addEventListener('input', (e) => {
        ordersState.searchQuery = e.target.value;
        renderPedidosBoard();
      });

      document.getElementById('btnClearSentOrders')?.addEventListener('click', () => {
        if (!confirm('Apagar todo o histórico de pedidos já enviados?')) return;
        ordersState.orders = ordersState.orders.filter((o) => o.status !== 'sent');
        saveOrders();
        renderPedidosBoard();
        showToast('Histórico de enviados limpo.');
      });

      // Open schedule modal from button or inline store pill
      document.getElementById('btnOpenDeliverySchedule')?.addEventListener('click', () => {
        openDeliveryScheduleModal(null);
      });

      mod.addEventListener('click', (e) => {
        const schedBtn = e.target.closest('[data-open-sched-store]');
        if (schedBtn) {
          openDeliveryScheduleModal(schedBtn.dataset.openSchedStore);
          return;
        }

        const toggleBtn = e.target.closest('[data-toggle-pedido]');
        if (toggleBtn) {
          const item = ordersState.orders.find((o) => o.id === toggleBtn.dataset.togglePedido);
          if (item) {
            if (item.status === 'pending') {
              item.status = 'separated';
              item.separatedAt = new Date().toISOString();
            } else if (item.status === 'separated') {
              item.status = 'pending';
              item.separatedAt = null;
            }
            saveOrders();
            renderPedidosBoard();
          }
          return;
        }

        const editBtn = e.target.closest('[data-edit-pedido]');
        if (editBtn) {
          startInlineEditOrder(editBtn.dataset.editPedido);
          return;
        }

        const delBtn = e.target.closest('[data-delete-pedido]');
        if (delBtn) {
          const id = delBtn.dataset.deletePedido;
          ordersState.orders = ordersState.orders.filter((o) => o.id !== id);
          saveOrders();
          renderPedidosBoard();
          return;
        }

        const restoreBtn = e.target.closest('[data-restore-pedido]');
        if (restoreBtn) {
          const item = ordersState.orders.find((o) => o.id === restoreBtn.dataset.restorePedido);
          if (item) {
            item.status = 'pending';
            item.separatedAt = null;
            item.sentAt = null;
            saveOrders();
            renderPedidosBoard();
            showToast('Pedido retornado para Pendente.');
          }
          return;
        }

        const markAllBtn = e.target.closest('[data-mark-all-store]');
        if (markAllBtn) {
          const store = markAllBtn.dataset.markAllStore;
          const nowIso = new Date().toISOString();
          ordersState.orders.forEach((o) => {
            if (o.store === store && o.status === 'pending') {
              o.status = 'separated';
              o.separatedAt = nowIso;
            }
          });
          saveOrders();
          renderPedidosBoard();
          return;
        }

        const dispatchBtn = e.target.closest('[data-dispatch-store]');
        if (dispatchBtn) {
          const store = dispatchBtn.dataset.dispatchStore;
          const nowIso = new Date().toISOString();
          let moved = 0;
          ordersState.orders.forEach((o) => {
            if (o.store === store && o.status === 'separated') {
              o.status = 'sent';
              o.sentAt = nowIso;
              moved += 1;
            }
          });
          if (moved > 0) {
            saveOrders();
            renderPedidosBoard();
            showToast(
              isStockReminder(store)
                ? `${moved} lembrete(s) do estoque concluído(s) e arquivado(s)!`
                : `${moved} item(ns) despachado(s) para ${store}!`
            );
          }
          return;
        }

        const copyBtn = e.target.closest('[data-copy-store]');
        if (copyBtn) {
          copyStoreOrdersToWhatsapp(copyBtn.dataset.copyStore);
        }
      });

      // Delivery Schedule Modal events
      const schedModal = document.getElementById('deliveryScheduleModal');
      const closeSchedModal = () => {
        schedModal?.classList.add('hidden');
        ordersState.highlightScheduleStore = null;
      };
      document.getElementById('btnCloseDeliverySchedule')?.addEventListener('click', closeSchedModal);
      document.getElementById('btnDoneDeliverySchedule')?.addEventListener('click', closeSchedModal);

      document.getElementById('deliveryScheduleTbody')?.addEventListener('click', (e) => {
        const dayBtn = e.target.closest('[data-sched-day]');
        if (!dayBtn) return;
        const store = dayBtn.dataset.schedStore;
        const dayIdx = Number(dayBtn.dataset.schedDay);
        const sched = ordersState.schedules[store] || { days: [], shift: 'manha' };
        if (sched.days.includes(dayIdx)) {
          sched.days = sched.days.filter((d) => d !== dayIdx);
        } else {
          sched.days = [...sched.days, dayIdx].sort((a, b) => a - b);
        }
        ordersState.schedules[store] = sched;
        saveSchedules();
        renderDeliveryScheduleModal();
        renderPedidosBoard();
      });

      document.getElementById('deliveryScheduleTbody')?.addEventListener('change', (e) => {
        const shiftSel = e.target.closest('[data-sched-shift]');
        if (!shiftSel) return;
        const store = shiftSel.dataset.schedShift;
        const sched = ordersState.schedules[store] || { days: [], shift: 'manha' };
        sched.shift = shiftSel.value === 'tarde' ? 'tarde' : 'manha';
        ordersState.schedules[store] = sched;
        saveSchedules();
        renderDeliveryScheduleModal();
        renderPedidosBoard();
      });
    }

    document.addEventListener('DOMContentLoaded', () => {
      loadPersistedData();
      bindPedidosEvents();
      renderTypeBar();
      renderPedidosBoard();
    });
  }

  const exported = {
    STOCK_REMINDER_STORE,
    isStockReminder,
    DEFAULT_SCHEDULES,
    TYPE_META,
    computeNextDelivery,
    formatScheduleSummary,
    parseOrderInputLines,
    formatRequestTimestamp,
    sortStoreGroups,
  };

  if (typeof window !== 'undefined') {
    window.JOELIK_PEDIDOS = exported;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
