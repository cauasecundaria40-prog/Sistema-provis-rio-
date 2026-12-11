(function () {
  'use strict';

  const DATA = window.JOELIK_DATA;
  const ENGINE = window.JOELIK_ENGINE;
  const HISTORY = window.JOELIK_HISTORY;
  const DRAFT_KEY = 'joelik_distribuicao_draft_v2';
  const ACTIVE_MODULE_KEY = 'joelik_active_module_v1';

  let state = {
    modelName: '',
    categoryId: 'blusas-viscose',
    sizes: ['P', 'M', 'G'],
    stores: [],
    colors: [],
    storePrefs: {},
    locks: {},
    activeView: 'romaneio',
    activeSizeTab: 'ALL',
    activeColorId: 'marrom',
  };

  let lastResult = null;
  let editingColorStoresId = null;
  let editingStoreName = null;
  let toastTimer = null;
  let savedSearchQuery = '';
  let viewingSeparationId = null;
  let savedDetailStore = '';
  let savedDetailColor = '';
  let savedDetailMode = 'romaneio';

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatPct(pct) {
    return pct.toFixed(1).replace('.', ',') + '%';
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, 2400);
  }

  function persistDraft() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(state));
    } catch (_) {
      // Ignore storage quota errors in restricted environments
    }
  }

  function loadInitialState() {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.colors) && Array.isArray(parsed.sizes) && Array.isArray(parsed.stores)) {
          state = parsed;
          if (typeof state.modelName !== 'string') state.modelName = '';
          if (!state.activeView) state.activeView = 'romaneio';
          if (!state.activeSizeTab) state.activeSizeTab = 'ALL';
          if (!state.storePrefs) state.storePrefs = {};
          if (!state.locks) state.locks = {};
          if (!state.activeColorId && state.colors.length > 0) state.activeColorId = state.colors[0].id;
          return;
        }
      }
    } catch (_) {
      // Fall back to clean initial state
    }

    const base = clone(DATA.INITIAL_BATCH);
    state.modelName = '';
    state.categoryId = base.categoryId;
    state.sizes = base.sizes;
    state.stores = DATA.buildStoresForCategory(base.categoryId);
    state.colors = base.colors;
    state.storePrefs = {};
    state.locks = {};
    state.activeView = 'romaneio';
    state.activeSizeTab = 'ALL';
    state.activeColorId = base.colors[0].id;
  }

  function getStorePref(storeName) {
    if (!state.storePrefs[storeName]) {
      state.storePrefs[storeName] = {
        enabled: true,
        blockedSizes: [],
        blockedColors: [],
        blockedCells: {},
        maxPerColorSize: null,
        maxTotalPerSize: null,
        colorMax: {},
      };
    }
    return state.storePrefs[storeName];
  }

  function isStorePrefDefault(pref) {
    if (!pref) return true;
    const hasBlockedSizes = Array.isArray(pref.blockedSizes) && pref.blockedSizes.length > 0;
    const hasBlockedColors = Array.isArray(pref.blockedColors) && pref.blockedColors.length > 0;
    const hasBlockedCells = pref.blockedCells && Object.values(pref.blockedCells).some(Boolean);
    const hasColorMax =
      pref.colorMax && Object.values(pref.colorMax).some((v) => v !== null && v !== undefined && v !== '');
    return (
      pref.enabled !== false &&
      !hasBlockedSizes &&
      !hasBlockedColors &&
      !hasBlockedCells &&
      (pref.maxPerColorSize === null || pref.maxPerColorSize === undefined || pref.maxPerColorSize === '') &&
      (pref.maxTotalPerSize === null || pref.maxTotalPerSize === undefined || pref.maxTotalPerSize === '') &&
      !hasColorMax
    );
  }

  function cleanupEmptyStorePref(storeName) {
    if (isStorePrefDefault(state.storePrefs[storeName])) {
      delete state.storePrefs[storeName];
    }
  }

  function getStoreSummaryTag(storeName) {
    const pref = state.storePrefs[storeName];
    if (!pref) return '';
    if (pref.enabled === false) return 'fora';

    const parts = [];
    if (pref.blockedSizes && pref.blockedSizes.length > 0) {
      const kept = state.sizes.filter((sz) => !pref.blockedSizes.includes(sz));
      if (kept.length === 0) parts.push('sem tam.');
      else parts.push(`só ${kept.join('/')}`);
    }
    if (pref.blockedColors && pref.blockedColors.length > 0) {
      if (pref.blockedColors.length === 1) {
        const cObj = state.colors.find((c) => c.id === pref.blockedColors[0]);
        parts.push(`s/ ${cObj ? cObj.name : pref.blockedColors[0]}`);
      } else {
        parts.push(`s/ ${pref.blockedColors.length} cores`);
      }
    }
    if (pref.blockedCells) {
      const cellKeys = Object.keys(pref.blockedCells).filter((k) => pref.blockedCells[k]);
      if (cellKeys.length > 0) {
        parts.push(`${cellKeys.length} restriç.`);
      }
    }
    if (pref.maxTotalPerSize !== null && pref.maxTotalPerSize !== undefined && pref.maxTotalPerSize !== '') {
      parts.push(`máx ${pref.maxTotalPerSize}/tam`);
    }
    if (pref.maxPerColorSize !== null && pref.maxPerColorSize !== undefined && pref.maxPerColorSize !== '') {
      parts.push(`máx ${pref.maxPerColorSize}/cor`);
    }
    if (pref.colorMax) {
      Object.keys(pref.colorMax).forEach((cid) => {
        const v = pref.colorMax[cid];
        if (v !== null && v !== undefined && v !== '') {
          const cObj = state.colors.find((c) => c.id === cid);
          parts.push(`${cObj ? cObj.name : cid}≤${v}`);
        }
      });
    }
    return parts.slice(0, 2).join(' · ');
  }

  function initCategoriesSelect() {
    const sel = document.getElementById('categorySelect');
    sel.innerHTML = DATA.CATEGORIES.map((cat) => {
      const sum = DATA.getCategoryBaseTotal(cat.id);
      return `<option value="${escapeHtml(cat.id)}">${escapeHtml(cat.name)} (Base ${sum})</option>`;
    }).join('');
  }

  function initSwatches() {
    const wrap = document.getElementById('swatchList');
    wrap.innerHTML = DATA.COLOR_SWATCHES.map(
      (sw) => `
      <button type="button" class="swatch-btn" data-name="${escapeHtml(sw.name)}">
        ${escapeHtml(sw.name)}
      </button>`
    ).join('');
  }

  function renderProductionTable() {
    const thead = document.getElementById('productionThead');
    const tbody = document.getElementById('productionTbody');

    const sizeHeaders = state.sizes
      .map(
        (sz) => `
      <th class="num">
        <span class="size-th-inner">
          ${escapeHtml(sz)}
          ${
            state.sizes.length > 1
              ? `<button type="button" class="btn-remove-size" data-remove-size="${escapeHtml(sz)}" title="Remover tamanho ${escapeHtml(sz)}">&times;</button>`
              : ''
          }
        </span>
      </th>`
      )
      .join('');

    thead.innerHTML = `
      <tr>
        <th>Cor</th>
        ${sizeHeaders}
        <th class="num">Total</th>
        <th>Lojas desta cor</th>
        <th></th>
      </tr>`;

    if (state.colors.length === 0) {
      tbody.innerHTML = `<tr><td colspan="${state.sizes.length + 4}" style="text-align:center;color:var(--text-muted);padding:1.2rem;">Nenhuma cor adicionada. Clique em "+ Adicionar Cor".</td></tr>`;
    } else {
      tbody.innerHTML = state.colors
        .map((c) => {
          const rowTotal = state.sizes.reduce((acc, sz) => acc + (Number(c.qtys[sz]) || 0), 0);
          const sizeCells = state.sizes
            .map(
              (sz) => `
            <td class="num">
              <input type="number" min="0" class="qty-input" data-color-id="${escapeHtml(c.id)}" data-size="${escapeHtml(sz)}" value="${Number(c.qtys[sz]) || 0}">
            </td>`
            )
            .join('');

          const activeStoreCount = state.stores.filter((s) => s.active && s.baseQty > 0).length;
          let btnLabel = `Todas (${activeStoreCount})`;
          let btnCls = 'color-stores-btn';
          let btnTitle = 'Todas as lojas ativas podem receber esta cor';

          if (Array.isArray(c.allowedStores)) {
            const count = c.allowedStores.length;
            if (count === 0) {
              btnLabel = 'Nenhuma (0)';
              btnCls += ' is-none';
              btnTitle = 'Nenhuma loja selecionada para esta cor';
            } else {
              btnLabel = `${count} loja${count > 1 ? 's' : ''}`;
              btnCls += ' is-restricted';
              btnTitle = c.allowedStores.join(', ');
            }
          }

          return `
            <tr data-row-color="${escapeHtml(c.id)}">
              <td>
                <div class="color-cell">
                  <input type="text" class="color-name-input" data-color-name="${escapeHtml(c.id)}" value="${escapeHtml(c.name)}">
                </div>
              </td>
              ${sizeCells}
              <td class="num" data-color-total="${escapeHtml(c.id)}"><strong>${rowTotal}</strong></td>
              <td>
                <button type="button" class="${btnCls}" data-pick-color-stores="${escapeHtml(c.id)}" title="${escapeHtml(btnTitle)}">
                  🎯 ${escapeHtml(btnLabel)}
                </button>
              </td>
              <td>
                <button type="button" class="btn-danger-icon" data-remove-color="${escapeHtml(c.id)}" title="Excluir cor">&times;</button>
              </td>
            </tr>`;
        })
        .join('');
    }

    updateProductionFooter();
  }

  function updateProductionFooter() {
    const tfoot = document.getElementById('productionTfoot');
    let grandTotal = 0;

    state.colors.forEach((c) => {
      const rowTotal = state.sizes.reduce((acc, sz) => acc + (Number(c.qtys[sz]) || 0), 0);
      const cell = document.querySelector(`[data-color-total="${CSS.escape(c.id)}"]`);
      if (cell) cell.innerHTML = `<strong>${rowTotal}</strong>`;
    });

    const sizeTotals = state.sizes.map((sz) => {
      const sum = state.colors.reduce((acc, c) => acc + (Number(c.qtys[sz]) || 0), 0);
      grandTotal += sum;
      return `<td class="num">${sum}</td>`;
    });

    tfoot.innerHTML = `
      <tr>
        <td>TOTAL PRODUZIDO</td>
        ${sizeTotals.join('')}
        <td class="num">${grandTotal}</td>
        <td colspan="2"></td>
      </tr>`;
  }

  function renderStorePills() {
    const wrap = document.getElementById('storePillsGrid');
    const clearBtn = document.getElementById('btnClearAllStorePrefs');
    const hasAnyPref = Object.keys(state.storePrefs).some((k) => !isStorePrefDefault(state.storePrefs[k]));
    clearBtn.classList.toggle('hidden', !hasAnyPref);

    wrap.innerHTML = state.stores
      .map((s) => {
        const pref = state.storePrefs[s.name];
        const isOff = (pref && pref.enabled === false) || !s.active || s.baseQty === 0;
        const tag = isOff && pref && pref.enabled === false ? 'fora' : !s.active || s.baseQty === 0 ? 'cota 0' : getStoreSummaryTag(s.name);

        let cls = 'store-pill';
        if (isOff) cls += ' is-off';
        else if (tag) cls += ' has-custom';

        return `
          <button type="button" class="${cls}" data-config-store="${escapeHtml(s.name)}">
            <span>${escapeHtml(s.name)}</span>
            ${tag ? `<span class="store-pill-tag">${escapeHtml(tag)}</span>` : ''}
          </button>`;
      })
      .join('');
  }

  function renderStripSummary(fullRes) {
    document.getElementById('categorySelect').value = state.categoryId;
    const modelEl = document.getElementById('modelNameInput');
    if (modelEl && document.activeElement !== modelEl) {
      modelEl.value = state.modelName || '';
    }
    document.getElementById('sumProduced').textContent = fullRes.totalProduced;
    document.getElementById('sumDistributed').textContent = fullRes.totalDistributed;

    const surpWrap = document.getElementById('sumSurplusWrap');
    if (fullRes.totalSurplus > 0) {
      surpWrap.classList.remove('hidden');
      document.getElementById('sumSurplus').textContent = fullRes.totalSurplus;
    } else {
      surpWrap.classList.add('hidden');
    }

    document.getElementById('sumStores').textContent = `${fullRes.storesServedCount} / ${state.stores.length}`;
  }

  function renderResultsToolbar(fullRes) {
    // View toggle active state (scoped to Distribuição)
    document.querySelectorAll('#module-distribuicao .view-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === state.activeView);
    });

    // Size tabs (only for romaneio and matrix)
    const sizeTabsEl = document.getElementById('sizeTabsContainer');
    if (state.activeView === 'byColor') {
      sizeTabsEl.classList.add('hidden');
    } else {
      sizeTabsEl.classList.remove('hidden');
      const allLabel = `Todos (${state.sizes.join('+')})`;
      sizeTabsEl.innerHTML = [
        `<button type="button" class="size-tab ${state.activeSizeTab === 'ALL' ? 'active' : ''}" data-size-tab="ALL">${escapeHtml(allLabel)}</button>`,
        ...state.sizes.map(
          (sz) =>
            `<button type="button" class="size-tab ${state.activeSizeTab === sz ? 'active' : ''}" data-size-tab="${escapeHtml(sz)}">${escapeHtml(sz)}</button>`
        ),
      ].join('');
    }

    // Locks badge
    const locksCount = Object.keys(state.locks).length;
    const locksBar = document.getElementById('locksBar');
    if (locksCount > 0) {
      locksBar.classList.remove('hidden');
      document.getElementById('locksCountBadge').textContent = `🔒 ${locksCount} trava${locksCount > 1 ? 's' : ''}`;
    } else {
      locksBar.classList.add('hidden');
    }

    // Active view containers
    document.getElementById('byColorView').classList.toggle('hidden', state.activeView !== 'byColor');
    document.getElementById('romaneioView').classList.toggle('hidden', state.activeView !== 'romaneio');
    document.getElementById('matrixView').classList.toggle('hidden', state.activeView !== 'matrix');
  }

  function renderByColorView(fullRes) {
    const colorTabsEl = document.getElementById('colorTabsContainer');
    if (state.colors.length === 0) {
      colorTabsEl.innerHTML = '';
      document.getElementById('byColorThead').innerHTML = '';
      document.getElementById('byColorTbody').innerHTML = `<tr><td style="padding:1.2rem;text-align:center;color:var(--text-muted);">Adicione uma cor acima para separar na bancada.</td></tr>`;
      document.getElementById('byColorTfoot').innerHTML = '';
      return;
    }

    if (!state.colors.some((c) => c.id === state.activeColorId)) {
      state.activeColorId = state.colors[0].id;
    }

    colorTabsEl.innerHTML = state.colors
      .map((c) => {
        const aggColor = fullRes.aggregate.colors.find((ac) => ac.id === c.id);
        const tot = aggColor ? aggColor.distributed : 0;
        const active = c.id === state.activeColorId ? 'active' : '';
        return `
          <button type="button" class="color-tab-btn ${active}" data-select-color-tab="${escapeHtml(c.id)}">
            ${escapeHtml(c.name)} (${tot})
          </button>`;
      })
      .join('');

    const activeColor = state.colors.find((c) => c.id === state.activeColorId);
    const thead = document.getElementById('byColorThead');
    const tbody = document.getElementById('byColorTbody');
    const tfoot = document.getElementById('byColorTfoot');

    thead.innerHTML = `
      <tr>
        <th>Loja</th>
        <th class="num">% Base</th>
        ${state.sizes.map((sz) => `<th class="num">${escapeHtml(sz)}</th>`).join('')}
        <th class="num">Total ${escapeHtml(activeColor.name)}</th>
      </tr>`;

    // Show stores that are allowed for this color OR have >0 / locked in this color
    const rows = fullRes.aggregate.stores.filter((s) => {
      const hasLock = state.sizes.some((sz) =>
        Object.prototype.hasOwnProperty.call(state.locks, `${sz}::${s.name}::${activeColor.id}`)
      );
      if (hasLock || (s.byColor[activeColor.id] || 0) > 0) return true;
      if (!s.active || s.baseQty <= 0 || !s.enabled) return false;
      if (Array.isArray(activeColor.allowedStores) && !activeColor.allowedStores.includes(s.name)) {
        return false;
      }
      return true;
    });

    if (rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="${state.sizes.length + 3}" style="padding:1.2rem;text-align:center;color:var(--text-muted);">Nenhuma loja habilitada para receber ${escapeHtml(activeColor.name)}.</td></tr>`;
    } else {
      tbody.innerHTML = rows
        .map((s) => {
          const sizeCells = state.sizes
            .map((sz) => {
              const val = (s.bySize[sz] && s.bySize[sz].byColor[activeColor.id]) || 0;
              const lockKey = `${sz}::${s.name}::${activeColor.id}`;
              const isLocked = Object.prototype.hasOwnProperty.call(state.locks, lockKey);
              const cls = ['cell-btn', 'editable', val === 0 ? 'is-zero' : '', isLocked ? 'is-locked' : '']
                .filter(Boolean)
                .join(' ');
              return `
                <td class="cell-alloc">
                  <button type="button" class="${cls}" data-edit-cell="${escapeHtml(lockKey)}" data-cur-val="${val}">
                    ${isLocked ? '🔒 ' : ''}${val}
                  </button>
                </td>`;
            })
            .join('');

          const rowTotal = s.byColor[activeColor.id] || 0;
          return `
            <tr>
              <td class="store-name-cell">${escapeHtml(s.name)}</td>
              <td class="num">${formatPct(s.pct)}</td>
              ${sizeCells}
              <td class="num total-cell">${rowTotal}</td>
            </tr>`;
        })
        .join('');
    }

    const aggColor = fullRes.aggregate.colors.find((c) => c.id === activeColor.id);
    const distCols = state.sizes
      .map((sz) => {
        const cRes = fullRes.bySize[sz].colors.find((c) => c.id === activeColor.id);
        return `<td class="num">${cRes ? cRes.distributed : 0}</td>`;
      })
      .join('');
    const prodCols = state.sizes
      .map((sz) => `<td class="num">${Number(activeColor.qtys[sz]) || 0}</td>`)
      .join('');
    const surpCols = state.sizes
      .map((sz) => {
        const cRes = fullRes.bySize[sz].colors.find((c) => c.id === activeColor.id);
        return `<td class="num">${cRes ? cRes.surplus : 0}</td>`;
      })
      .join('');

    tfoot.innerHTML = `
      <tr>
        <td>TOTAL DISTRIBUÍDO</td>
        <td class="num"></td>
        ${distCols}
        <td class="num total-cell">${aggColor ? aggColor.distributed : 0}</td>
      </tr>
      <tr>
        <td>PRODUZIDO (${escapeHtml(activeColor.name)})</td>
        <td></td>
        ${prodCols}
        <td class="num">${aggColor ? aggColor.produced : 0}</td>
      </tr>
      ${
        aggColor && aggColor.surplus > 0
          ? `<tr class="row-surplus">
              <td>SOBRA → REPOSIÇÃO</td>
              <td></td>
              ${surpCols}
              <td class="num">${aggColor.surplus}</td>
            </tr>`
          : ''
      }`;
  }

  function renderRomaneioView(fullRes) {
    const wrap = document.getElementById('romaneioView');
    const isAll = state.activeSizeTab === 'ALL';
    const sizesToShow = isAll ? state.sizes : [state.activeSizeTab];

    const activeCards = fullRes.aggregate.stores.filter((s) => {
      if (isAll) return s.total > 0;
      return s.bySize[state.activeSizeTab] && s.bySize[state.activeSizeTab].total > 0;
    });

    if (activeCards.length === 0) {
      wrap.innerHTML = `<div class="empty-hint" style="padding:1.5rem;text-align:center;grid-column:1/-1;">Nenhuma peça distribuída com os filtros atuais.</div>`;
      return;
    }

    wrap.innerHTML = activeCards
      .map((s) => {
        const cardTotal = isAll ? s.total : s.bySize[state.activeSizeTab].total;
        const rowsHtml = state.colors
          .map((c) => {
            const perSize = sizesToShow.map((sz) => (s.bySize[sz] && s.bySize[sz].byColor[c.id]) || 0);
            const rowSum = perSize.reduce((a, b) => a + b, 0);
            if (rowSum === 0) return '';
            return `
              <tr>
                <td><strong>${escapeHtml(c.name)}</strong></td>
                ${perSize.map((v) => `<td class="num">${v}</td>`).join('')}
                ${isAll ? `<td class="num"><strong>${rowSum}</strong></td>` : ''}
              </tr>`;
          })
          .filter(Boolean)
          .join('');

        return `
          <article class="romaneio-card">
            <div class="romaneio-card-head">
              <button type="button" class="romaneio-store-btn" data-config-store="${escapeHtml(s.name)}" title="Clique para ajustar regras de ${escapeHtml(s.name)}">
                ${escapeHtml(s.name)}
              </button>
              <div class="romaneio-meta">
                <span class="romaneio-pct">${formatPct(s.pct)}</span>
                <span class="romaneio-total">${cardTotal} pçs</span>
              </div>
            </div>
            <table class="romaneio-mini-table">
              <thead>
                <tr>
                  <th>Cor</th>
                  ${sizesToShow.map((sz) => `<th>${escapeHtml(sz)}</th>`).join('')}
                  ${isAll ? `<th>Tot</th>` : ''}
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </article>`;
      })
      .join('');
  }

  function renderMatrixView(fullRes) {
    const isAll = state.activeSizeTab === 'ALL';
    const viewRes = isAll ? fullRes.aggregate : fullRes.bySize[state.activeSizeTab] || fullRes.aggregate;

    document.getElementById('matrixTip').textContent = isAll
      ? 'Soma de todos os tamanhos. Selecione P, M ou G acima para editar e travar (🔒) células manualmente.'
      : `Tamanho ${state.activeSizeTab}: clique em qualquer célula para editar e travar (🔒). Deixe em branco para destravar.`;

    const thead = document.getElementById('matrixThead');
    const tbody = document.getElementById('matrixTbody');
    const tfoot = document.getElementById('matrixTfoot');

    const colorHeaders = viewRes.colors
      .map(
        (c) => `
      <th class="num">
        <span class="col-header-color">${escapeHtml(c.name)}</span>
      </th>`
      )
      .join('');

    thead.innerHTML = `
      <tr>
        <th>Loja</th>
        <th class="num">% Base</th>
        ${colorHeaders}
        <th class="num">Total Loja</th>
      </tr>`;

    tbody.innerHTML = viewRes.stores
      .map((s) => {
        const inactive = !s.active || s.baseQty === 0 || !s.enabled;
        const colorCells = viewRes.colors
          .map((c) => {
            const val = s.byColor[c.id] || 0;
            if (isAll) {
              return `<td class="cell-alloc"><span class="cell-btn ${val === 0 ? 'is-zero' : ''}">${val}</span></td>`;
            }
            const lockKey = `${state.activeSizeTab}::${s.name}::${c.id}`;
            const isLocked = Object.prototype.hasOwnProperty.call(state.locks, lockKey);
            const pref = state.storePrefs[s.name];
            const isBlocked =
              pref &&
              ((pref.blockedColors && pref.blockedColors.includes(c.id)) ||
                (pref.blockedSizes && pref.blockedSizes.includes(state.activeSizeTab)) ||
                (pref.blockedCells && pref.blockedCells[`${c.id}::${state.activeSizeTab}`]));

            const cls = [
              'cell-btn',
              'editable',
              val === 0 ? 'is-zero' : '',
              isLocked ? 'is-locked' : '',
              isBlocked && val === 0 ? 'is-blocked' : '',
            ]
              .filter(Boolean)
              .join(' ');

            return `
              <td class="cell-alloc">
                <button type="button" class="${cls}" data-edit-cell="${escapeHtml(lockKey)}" data-cur-val="${val}">
                  ${isLocked ? '🔒 ' : ''}${val}
                </button>
              </td>`;
          })
          .join('');

        return `
          <tr class="${inactive ? 'row-inactive' : ''}">
            <td class="store-name-cell">${escapeHtml(s.name)}</td>
            <td class="num">${formatPct(s.pct)}</td>
            ${colorCells}
            <td class="num total-cell">${s.total}</td>
          </tr>`;
      })
      .join('');

    const distCols = viewRes.colors.map((c) => `<td class="num">${c.distributed}</td>`).join('');
    const prodCols = viewRes.colors.map((c) => `<td class="num">${c.produced}</td>`).join('');
    const surpCols = viewRes.colors.map((c) => `<td class="num">${c.surplus}</td>`).join('');

    tfoot.innerHTML = `
      <tr>
        <td>TOTAL DISTRIBUÍDO</td>
        <td class="num">100,0%</td>
        ${distCols}
        <td class="num total-cell">${viewRes.totalDistributed}</td>
      </tr>
      <tr>
        <td>PRODUZIDO NO LOTE</td>
        <td></td>
        ${prodCols}
        <td class="num">${viewRes.totalProduced}</td>
      </tr>
      ${
        viewRes.totalSurplus > 0
          ? `<tr class="row-surplus">
              <td>SOBRA → REPOSIÇÃO</td>
              <td></td>
              ${surpCols}
              <td class="num">${viewRes.totalSurplus}</td>
            </tr>`
          : ''
      }`;
  }

  function renderBottomAlerts(fullRes) {
    const section = document.getElementById('bottomAlertsSection');
    const container = document.getElementById('alertsContainer');
    const alerts = [];

    state.colors.forEach((c) => {
      if (Array.isArray(c.allowedStores)) {
        if (c.allowedStores.length === 0) {
          alerts.push({
            type: 'warn',
            text: `Cor ${c.name}: nenhuma loja selecionada — todas as peças ficam em sobra/reposição.`,
          });
        } else {
          alerts.push({
            type: 'info',
            text: `Cor ${c.name}: enviada apenas para ${c.allowedStores.length} loja(s) (${c.allowedStores.join(', ')}).`,
          });
        }
      }
    });

    state.sizes.forEach((sz) => {
      fullRes.bySize[sz].colors.forEach((c) => {
        if (c.surplus > 0) {
          alerts.push({
            type: 'warn',
            text: `Sobra de ${c.surplus} pç(s) em ${c.name} (${sz}) → enviar para Reposição/Colmeias.`,
          });
        }
      });
    });

    if (alerts.length === 0) {
      section.classList.add('hidden');
      container.innerHTML = '';
      return;
    }

    section.classList.remove('hidden');
    container.innerHTML = alerts
      .map(
        (a) =>
          `<div class="alert-banner alert-${a.type}"><span>${a.type === 'warn' ? '⚠️' : '🎯'}</span><span>${escapeHtml(a.text)}</span></div>`
      )
      .join('');
  }

  function renderResults() {
    lastResult = ENGINE.calculateFullBatchDistribution(state);
    renderStripSummary(lastResult);
    renderResultsToolbar(lastResult);
    renderByColorView(lastResult);
    renderRomaneioView(lastResult);
    renderMatrixView(lastResult);
    renderBottomAlerts(lastResult);
    persistDraft();
  }

  function renderAll() {
    renderProductionTable();
    renderStorePills();
    renderResults();
  }

  // Modal 1: 17 Stores Weights
  function openStoresModal() {
    const cat = DATA.getCategoryById(state.categoryId);
    document.getElementById('modalCategoryName').textContent = cat.name;
    renderStoresModalRows();
    document.getElementById('storesModal').classList.remove('hidden');
  }

  function renderStoresModalRows() {
    const tbody = document.getElementById('storesModalTbody');
    const activeTotal = state.stores.reduce(
      (acc, s) => acc + (s.active && s.baseQty > 0 ? Number(s.baseQty) : 0),
      0
    );
    document.getElementById('modalBaseTotal').textContent = activeTotal;

    tbody.innerHTML = state.stores
      .map((s, idx) => {
        const pct = s.active && activeTotal > 0 ? (s.baseQty / activeTotal) * 100 : 0;
        return `
          <tr>
            <td><input type="checkbox" data-store-active="${idx}" ${s.active ? 'checked' : ''}></td>
            <td><strong>${escapeHtml(s.name)}</strong></td>
            <td><input type="number" min="0" class="qty-input" data-store-quota="${idx}" value="${s.baseQty}"></td>
            <td class="num" data-store-pct="${idx}">${formatPct(pct)}</td>
          </tr>`;
      })
      .join('');
  }

  function refreshStoresModalPercents() {
    const activeTotal = state.stores.reduce(
      (acc, s) => acc + (s.active && s.baseQty > 0 ? Number(s.baseQty) : 0),
      0
    );
    document.getElementById('modalBaseTotal').textContent = activeTotal;
    state.stores.forEach((s, idx) => {
      const pct = s.active && activeTotal > 0 ? (s.baseQty / activeTotal) * 100 : 0;
      const cell = document.querySelector(`[data-store-pct="${idx}"]`);
      if (cell) cell.textContent = formatPct(pct);
    });
  }

  // Modal 2: Color Allowed Stores Picker
  function openColorStoresModal(colorId) {
    const color = state.colors.find((c) => c.id === colorId);
    if (!color) return;
    editingColorStoresId = colorId;
    document.getElementById('colorStoresTitle').textContent = `Lojas que recebem ${color.name}`;
    renderColorStoresGrid();
    document.getElementById('colorStoresModal').classList.remove('hidden');
  }

  function renderColorStoresGrid() {
    const color = state.colors.find((c) => c.id === editingColorStoresId);
    if (!color) return;
    const grid = document.getElementById('colorStoresGrid');
    const activeNames = state.stores.filter((s) => s.active && s.baseQty > 0).map((s) => s.name);
    const selectedSet = new Set(Array.isArray(color.allowedStores) ? color.allowedStores : activeNames);

    document.getElementById('colorStoresCountLabel').textContent =
      color.allowedStores === null ? `Todas (${activeNames.length})` : `${selectedSet.size} selecionada(s)`;

    grid.innerHTML = state.stores
      .map((s) => {
        const isSel = selectedSet.has(s.name);
        return `
          <button type="button" class="cs-chip ${isSel ? 'selected' : ''}" data-cs-toggle="${escapeHtml(s.name)}">
            <span>${isSel ? '✓ ' : ''}${escapeHtml(s.name)}</span>
            <span class="cs-chip-quota">Cota ${s.baseQty}</span>
          </button>`;
      })
      .join('');
  }

  // Modal 3: Store Replenishment Config
  function openStoreConfigModal(storeName) {
    if (!state.stores.some((s) => s.name === storeName)) return;
    editingStoreName = storeName;
    renderStoreConfigModal();
    document.getElementById('storeConfigModal').classList.remove('hidden');
  }

  function renderStoreConfigModal() {
    const store = state.stores.find((s) => s.name === editingStoreName);
    if (!store) return;

    const pref = getStorePref(store.name);
    const activeTotal = state.stores.reduce(
      (acc, s) => acc + (s.active && s.baseQty > 0 ? Number(s.baseQty) : 0),
      0
    );
    const pct = store.active && activeTotal > 0 ? (store.baseQty / activeTotal) * 100 : 0;

    document.getElementById('storeConfigTitle').textContent = `Configurar Loja: ${store.name}`;
    document.getElementById('storeConfigSubtitle').textContent =
      `Cota base: ${store.baseQty} (${formatPct(pct)}) · Alterações recalculam na hora.`;

    const sizeToggles = state.sizes
      .map((sz) => {
        const active = !pref.blockedSizes.includes(sz);
        return `
          <button type="button" class="size-toggle-pill ${active ? 'active' : ''}" data-sc-size="${escapeHtml(sz)}">
            ${active ? '✓' : '✕'} Tamanho ${escapeHtml(sz)}
          </button>`;
      })
      .join('');

    const colorRows = state.colors
      .map((c) => {
        const wantsColor = !pref.blockedColors.includes(c.id);
        const colorMaxVal =
          pref.colorMax && pref.colorMax[c.id] !== null && pref.colorMax[c.id] !== undefined
            ? pref.colorMax[c.id]
            : '';

        const sizeCheckboxes = state.sizes
          .map((sz) => {
            const sizeAllowed = !pref.blockedSizes.includes(sz);
            const cellBlocked = !!(pref.blockedCells && pref.blockedCells[`${c.id}::${sz}`]);
            const checked = wantsColor && sizeAllowed && !cellBlocked;
            const disabled = !wantsColor || !sizeAllowed;
            return `
              <td>
                <input type="checkbox" data-sc-cell="${escapeHtml(c.id)}::${escapeHtml(sz)}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
              </td>`;
          })
          .join('');

        return `
          <tr>
            <td><strong>${escapeHtml(c.name)}</strong></td>
            <td>
              <input type="checkbox" data-sc-color="${escapeHtml(c.id)}" ${wantsColor ? 'checked' : ''}>
            </td>
            ${sizeCheckboxes}
            <td>
              <input type="number" min="0" placeholder="Livre" data-sc-cmax="${escapeHtml(c.id)}" value="${escapeHtml(colorMaxVal)}" ${!wantsColor ? 'disabled' : ''}>
            </td>
          </tr>`;
      })
      .join('');

    document.getElementById('storeConfigBody').innerHTML = `
      <label class="store-cfg-switch">
        <input type="checkbox" id="scEnabledCheck" ${pref.enabled !== false ? 'checked' : ''}>
        <span>Esta loja participa deste lote</span>
      </label>

      <div class="store-cfg-section">
        <h4>Tamanhos aceitos (todas as cores)</h4>
        <div class="size-toggle-row">${sizeToggles}</div>
      </div>

      <div class="store-cfg-section">
        <h4>Limites gerais da loja</h4>
        <div class="limits-row">
          <div class="limit-field">
            <label for="scMaxPerColorSize">Máx. por cor em cada tamanho</label>
            <input type="number" min="0" id="scMaxPerColorSize" placeholder="Sem limite" value="${pref.maxPerColorSize ?? ''}">
          </div>
          <div class="limit-field">
            <label for="scMaxTotalPerSize">Máx. total de peças por tamanho</label>
            <input type="number" min="0" id="scMaxTotalPerSize" placeholder="Sem limite (ex: 2)" value="${pref.maxTotalPerSize ?? ''}">
          </div>
        </div>
      </div>

      <div class="store-cfg-section">
        <h4>Grade Cor × Tamanho desta loja</h4>
        <div class="table-wrap">
          <table class="store-cfg-table">
            <thead>
              <tr>
                <th>Cor</th>
                <th>Quer cor?</th>
                ${state.sizes.map((sz) => `<th>${escapeHtml(sz)}</th>`).join('')}
                <th>Máx/tam</th>
              </tr>
            </thead>
            <tbody>${colorRows}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  function attachInlineCellEditor(cellBtn) {
    const lockKey = cellBtn.dataset.editCell;
    const curVal = cellBtn.dataset.curVal;
    const td = cellBtn.parentElement;

    const input = document.createElement('input');
    input.type = 'number';
    input.min = '0';
    input.className = 'cell-inline-input';
    input.value = curVal;
    input.placeholder = 'Livre';
    td.innerHTML = '';
    td.appendChild(input);
    input.focus();
    input.select();

    let committed = false;
    const commit = (cancel) => {
      if (committed) return;
      committed = true;
      if (!cancel) {
        const valStr = input.value.trim();
        if (valStr === '') {
          delete state.locks[lockKey];
        } else {
          state.locks[lockKey] = Math.max(0, Math.floor(Number(valStr) || 0));
        }
      }
      renderResults();
    };

    input.addEventListener('keydown', (ke) => {
      if (ke.key === 'Enter') {
        ke.preventDefault();
        commit(false);
      } else if (ke.key === 'Escape') {
        ke.preventDefault();
        commit(true);
      }
    });
    input.addEventListener('blur', () => commit(false));
  }

  function addColor(name) {
    const cleanName = name.trim();
    let baseId = cleanName
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    if (!baseId) baseId = 'cor';

    let uniqueId = baseId;
    let suffix = 2;
    while (state.colors.some((c) => c.id === uniqueId)) {
      uniqueId = `${baseId}-${suffix++}`;
    }

    const qtys = {};
    state.sizes.forEach((sz) => {
      qtys[sz] = 0;
    });

    state.colors.push({
      id: uniqueId,
      name: cleanName,
      qtys,
      allowedStores: null,
    });
    state.activeColorId = uniqueId;
    renderAll();
  }

  function bindEvents() {
    // Module navigation tabs
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mod = btn.dataset.module;
        activateModule(mod);
      });
    });

    // Model name input
    document.getElementById('modelNameInput').addEventListener('input', (e) => {
      e.target.classList.remove('input-attention');
      state.modelName = e.target.value;
      persistDraft();
    });

    // Category select
    document.getElementById('categorySelect').addEventListener('change', (e) => {
      state.categoryId = e.target.value;
      state.stores = DATA.buildStoresForCategory(state.categoryId);
      renderAll();
      showToast(`Categoria: ${DATA.getCategoryById(state.categoryId).name}.`);
    });

    // Control strip buttons
    document.getElementById('btnEditStores').addEventListener('click', openStoresModal);
    document.getElementById('btnClearBatch').addEventListener('click', () => {
      state.colors.forEach((c) => {
        state.sizes.forEach((sz) => {
          c.qtys[sz] = 0;
        });
      });
      state.locks = {};
      renderProductionTable();
      renderResults();
      showToast('Quantidades zeradas.');
    });

    // Quick color panel (names only, without painted swatches or color picker)
    document.getElementById('btnToggleColorPicker').addEventListener('click', () => {
      document.getElementById('quickColorPanel').classList.toggle('hidden');
    });
    document.getElementById('btnCancelAddColor').addEventListener('click', () => {
      document.getElementById('quickColorPanel').classList.add('hidden');
    });
    document.getElementById('swatchList').addEventListener('click', (e) => {
      const btn = e.target.closest('.swatch-btn');
      if (!btn) return;
      addColor(btn.dataset.name);
      document.getElementById('quickColorPanel').classList.add('hidden');
    });
    const confirmCustomColor = () => {
      const nameInput = document.getElementById('customColorName');
      const name = nameInput.value.trim();
      if (!name) {
        showToast('Digite o nome da cor.');
        nameInput.focus();
        return;
      }
      addColor(name);
      nameInput.value = '';
      document.getElementById('quickColorPanel').classList.add('hidden');
    };
    document.getElementById('btnConfirmAddColor').addEventListener('click', confirmCustomColor);
    document.getElementById('customColorName').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        confirmCustomColor();
      }
    });

    // Add / remove size
    document.getElementById('btnAddSize').addEventListener('click', () => {
      const raw = prompt('Nome do novo tamanho (ex: GG, EG, U):', 'GG');
      if (!raw) return;
      const sz = raw.trim().toUpperCase();
      if (!sz || state.sizes.includes(sz)) {
        showToast('Tamanho inválido ou já existente.');
        return;
      }
      state.sizes.push(sz);
      state.colors.forEach((c) => {
        c.qtys[sz] = 0;
      });
      renderAll();
    });

    document.getElementById('productionThead').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove-size]');
      if (!btn || state.sizes.length <= 1) return;
      const sz = btn.dataset.removeSize;
      state.sizes = state.sizes.filter((s) => s !== sz);
      if (state.activeSizeTab === sz) state.activeSizeTab = 'ALL';
      renderAll();
    });

    // Production table inputs (no full tbody re-render while typing)
    const prodTbody = document.getElementById('productionTbody');
    prodTbody.addEventListener('input', (e) => {
      const qtyInput = e.target.closest('.qty-input');
      if (qtyInput) {
        const cId = qtyInput.dataset.colorId;
        const sz = qtyInput.dataset.size;
        const color = state.colors.find((c) => c.id === cId);
        if (color) {
          color.qtys[sz] = Math.max(0, Math.floor(Number(qtyInput.value) || 0));
          updateProductionFooter();
          renderResults();
        }
        return;
      }

      const nameInput = e.target.closest('.color-name-input');
      if (nameInput) {
        const cId = nameInput.dataset.colorName;
        const color = state.colors.find((c) => c.id === cId);
        if (color) {
          color.name = nameInput.value;
          renderStorePills();
          renderResults();
        }
      }
    });

    prodTbody.addEventListener('click', (e) => {
      const pickBtn = e.target.closest('[data-pick-color-stores]');
      if (pickBtn) {
        openColorStoresModal(pickBtn.dataset.pickColorStores);
        return;
      }
      const remBtn = e.target.closest('[data-remove-color]');
      if (!remBtn) return;
      const cId = remBtn.dataset.removeColor;
      state.colors = state.colors.filter((c) => c.id !== cId);
      Object.keys(state.locks).forEach((k) => {
        if (k.endsWith(`::${cId}`)) delete state.locks[k];
      });
      Object.keys(state.storePrefs).forEach((st) => {
        const pref = state.storePrefs[st];
        if (pref.blockedColors) pref.blockedColors = pref.blockedColors.filter((id) => id !== cId);
        if (pref.colorMax) delete pref.colorMax[cId];
        if (pref.blockedCells) {
          Object.keys(pref.blockedCells).forEach((ck) => {
            if (ck.startsWith(`${cId}::`)) delete pref.blockedCells[ck];
          });
        }
        cleanupEmptyStorePref(st);
      });
      renderAll();
    });

    // Store Pills & bulk actions
    document.getElementById('storePillsGrid').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-config-store]');
      if (btn) openStoreConfigModal(btn.dataset.configStore);
    });
    document.getElementById('btnAllStoresOn').addEventListener('click', () => {
      state.stores.forEach((s) => {
        if (state.storePrefs[s.name]) {
          state.storePrefs[s.name].enabled = true;
          cleanupEmptyStorePref(s.name);
        }
      });
      renderStorePills();
      renderResults();
    });
    document.getElementById('btnAllStoresOff').addEventListener('click', () => {
      state.stores.forEach((s) => {
        getStorePref(s.name).enabled = false;
      });
      renderStorePills();
      renderResults();
    });
    document.getElementById('btnClearAllStorePrefs').addEventListener('click', () => {
      state.storePrefs = {};
      renderStorePills();
      renderResults();
      showToast('Exceções de todas as lojas limpas.');
    });

    // View toggle & size tabs & color tabs (scoped to Distribuição)
    document.querySelectorAll('#module-distribuicao .view-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeView = btn.dataset.view;
        renderResults();
      });
    });

    document.getElementById('sizeTabsContainer').addEventListener('click', (e) => {
      const tab = e.target.closest('[data-size-tab]');
      if (!tab) return;
      state.activeSizeTab = tab.dataset.sizeTab;
      renderResults();
    });

    document.getElementById('colorTabsContainer').addEventListener('click', (e) => {
      const tab = e.target.closest('[data-select-color-tab]');
      if (!tab) return;
      state.activeColorId = tab.dataset.selectColorTab;
      renderResults();
    });

    document.getElementById('btnEditActiveColorStores').addEventListener('click', () => {
      if (state.activeColorId) openColorStoresModal(state.activeColorId);
    });

    // Romaneio store click opens config modal
    document.getElementById('romaneioView').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-config-store]');
      if (btn) openStoreConfigModal(btn.dataset.configStore);
    });

    // Inline edit & lock in both Matrix and ByColor tables
    document.getElementById('matrixTbody').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-edit-cell]');
      if (btn) attachInlineCellEditor(btn);
    });
    document.getElementById('byColorTbody').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-edit-cell]');
      if (btn) attachInlineCellEditor(btn);
    });

    document.getElementById('btnClearLocks').addEventListener('click', () => {
      state.locks = {};
      renderResults();
      showToast('Todas as travas foram removidas.');
    });

    // Modal 1: 17 Store Weights
    const closeStoresModal = () => {
      document.getElementById('storesModal').classList.add('hidden');
      renderAll();
    };
    document.getElementById('btnCloseStoresModal').addEventListener('click', closeStoresModal);
    document.getElementById('btnDoneStoresModal').addEventListener('click', closeStoresModal);
    document.getElementById('btnResetStoresDefault').addEventListener('click', () => {
      state.stores = DATA.buildStoresForCategory(state.categoryId);
      renderStoresModalRows();
      renderAll();
      showToast('Pesos padrão restaurados.');
    });
    document.getElementById('storesModalTbody').addEventListener('input', (e) => {
      const qInput = e.target.closest('[data-store-quota]');
      if (qInput) {
        const idx = Number(qInput.dataset.storeQuota);
        state.stores[idx].baseQty = Math.max(0, Math.floor(Number(qInput.value) || 0));
        refreshStoresModalPercents();
        renderResults();
      }
    });
    document.getElementById('storesModalTbody').addEventListener('change', (e) => {
      const chk = e.target.closest('[data-store-active]');
      if (chk) {
        const idx = Number(chk.dataset.storeActive);
        state.stores[idx].active = chk.checked;
        refreshStoresModalPercents();
        renderStorePills();
        renderResults();
      }
    });

    // Modal 2: Color Allowed Stores
    const closeColorStoresModal = () => {
      document.getElementById('colorStoresModal').classList.add('hidden');
      editingColorStoresId = null;
    };
    document.getElementById('btnCloseColorStoresModal').addEventListener('click', closeColorStoresModal);
    document.getElementById('btnDoneColorStoresModal').addEventListener('click', closeColorStoresModal);

    document.getElementById('colorStoresModal').addEventListener('click', (e) => {
      const color = state.colors.find((c) => c.id === editingColorStoresId);
      if (!color) return;

      const presetBtn = e.target.closest('[data-cs-preset]');
      if (presetBtn) {
        const preset = presetBtn.dataset.csPreset;
        const activeNames = state.stores.filter((s) => s.active && s.baseQty > 0).map((s) => s.name);
        if (preset === 'all') color.allowedStores = null;
        else if (preset === 'top5') color.allowedStores = activeNames.slice(0, 5);
        else if (preset === 'top2') color.allowedStores = activeNames.slice(0, 2);
        else if (preset === 'none') color.allowedStores = [];
        renderColorStoresGrid();
        renderProductionTable();
        renderResults();
        return;
      }

      const chip = e.target.closest('[data-cs-toggle]');
      if (chip) {
        const sName = chip.dataset.csToggle;
        const activeNames = state.stores.filter((s) => s.active && s.baseQty > 0).map((s) => s.name);
        const current = Array.isArray(color.allowedStores) ? [...color.allowedStores] : [...activeNames];
        const idx = current.indexOf(sName);
        if (idx >= 0) current.splice(idx, 1);
        else current.push(sName);

        const allSelected = activeNames.every((n) => current.includes(n));
        color.allowedStores = allSelected ? null : current;
        renderColorStoresGrid();
        renderProductionTable();
        renderResults();
      }
    });

    // Modal 3: Store Config
    const closeStoreConfigModal = () => {
      if (editingStoreName) cleanupEmptyStorePref(editingStoreName);
      document.getElementById('storeConfigModal').classList.add('hidden');
      editingStoreName = null;
      renderStorePills();
      renderResults();
    };
    document.getElementById('btnCloseStoreConfigModal').addEventListener('click', closeStoreConfigModal);
    document.getElementById('btnDoneStoreConfigModal').addEventListener('click', closeStoreConfigModal);

    document.getElementById('btnPrevStore').addEventListener('click', () => {
      if (!editingStoreName) return;
      cleanupEmptyStorePref(editingStoreName);
      const idx = state.stores.findIndex((s) => s.name === editingStoreName);
      const prevIdx = (idx - 1 + state.stores.length) % state.stores.length;
      editingStoreName = state.stores[prevIdx].name;
      renderStoreConfigModal();
      renderStorePills();
    });

    document.getElementById('btnNextStore').addEventListener('click', () => {
      if (!editingStoreName) return;
      cleanupEmptyStorePref(editingStoreName);
      const idx = state.stores.findIndex((s) => s.name === editingStoreName);
      const nextIdx = (idx + 1) % state.stores.length;
      editingStoreName = state.stores[nextIdx].name;
      renderStoreConfigModal();
      renderStorePills();
    });

    document.getElementById('btnResetSingleStorePref').addEventListener('click', () => {
      if (!editingStoreName) return;
      delete state.storePrefs[editingStoreName];
      renderStoreConfigModal();
      renderStorePills();
      renderResults();
      showToast(`Regras de ${editingStoreName} limpas.`);
    });

    const scBody = document.getElementById('storeConfigBody');
    scBody.addEventListener('click', (e) => {
      if (!editingStoreName) return;
      const sizeBtn = e.target.closest('[data-sc-size]');
      if (sizeBtn) {
        const sz = sizeBtn.dataset.scSize;
        const pref = getStorePref(editingStoreName);
        if (pref.blockedSizes.includes(sz)) {
          pref.blockedSizes = pref.blockedSizes.filter((s) => s !== sz);
        } else {
          pref.blockedSizes.push(sz);
        }
        renderStoreConfigModal();
        renderStorePills();
        renderResults();
      }
    });

    scBody.addEventListener('change', (e) => {
      if (!editingStoreName) return;
      const pref = getStorePref(editingStoreName);

      if (e.target.id === 'scEnabledCheck') {
        pref.enabled = e.target.checked;
        renderStorePills();
        renderResults();
        return;
      }

      const colorChk = e.target.closest('[data-sc-color]');
      if (colorChk) {
        const cid = colorChk.dataset.scColor;
        if (colorChk.checked) {
          pref.blockedColors = pref.blockedColors.filter((id) => id !== cid);
        } else if (!pref.blockedColors.includes(cid)) {
          pref.blockedColors.push(cid);
        }
        renderStoreConfigModal();
        renderStorePills();
        renderResults();
        return;
      }

      const cellChk = e.target.closest('[data-sc-cell]');
      if (cellChk) {
        const cellKey = cellChk.dataset.scCell;
        if (cellChk.checked) {
          delete pref.blockedCells[cellKey];
        } else {
          pref.blockedCells[cellKey] = true;
        }
        renderStorePills();
        renderResults();
      }
    });

    scBody.addEventListener('input', (e) => {
      if (!editingStoreName) return;
      const pref = getStorePref(editingStoreName);

      if (e.target.id === 'scMaxPerColorSize') {
        const raw = e.target.value.trim();
        pref.maxPerColorSize = raw === '' ? null : Math.max(0, Math.floor(Number(raw) || 0));
        renderStorePills();
        renderResults();
        return;
      }

      if (e.target.id === 'scMaxTotalPerSize') {
        const raw = e.target.value.trim();
        pref.maxTotalPerSize = raw === '' ? null : Math.max(0, Math.floor(Number(raw) || 0));
        renderStorePills();
        renderResults();
        return;
      }

      const cMaxInput = e.target.closest('[data-sc-cmax]');
      if (cMaxInput) {
        const cid = cMaxInput.dataset.scCmax;
        const raw = cMaxInput.value.trim();
        if (raw === '') {
          delete pref.colorMax[cid];
        } else {
          pref.colorMax[cid] = Math.max(0, Math.floor(Number(raw) || 0));
        }
        renderStorePills();
        renderResults();
      }
    });

    bindSavedModalEvents();
  }

  // ==================== Separações Salvas (15 dias) ====================
  function formatSavedTimestamp(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${dd}/${mm} às ${hh}:${mi}`;
  }

  function updateSavedCountBadge() {
    const records = HISTORY ? HISTORY.loadSavedSeparations() : [];
    const badge = document.getElementById('savedSeparationsCount');
    if (badge) {
      badge.textContent = String(records.length);
      badge.classList.toggle('hidden', records.length === 0);
    }
    return records;
  }

  function handleSaveSeparation() {
    if (!HISTORY) return;
    const modelEl = document.getElementById('modelNameInput');
    const cleanName = (state.modelName || '').replace(/\s+/g, ' ').trim();
    if (!cleanName) {
      if (modelEl) {
        modelEl.classList.add('input-attention');
        modelEl.focus();
        setTimeout(() => modelEl.classList.remove('input-attention'), 1800);
      }
      showToast('Digite o nome do modelo antes de salvar (ex: Short Francielly).');
      return;
    }

    const fullRes = lastResult || ENGINE.calculateFullBatchDistribution(state);
    if (fullRes.totalProduced <= 0 && fullRes.totalDistributed <= 0) {
      showToast('Informe as quantidades antes de salvar a separação.');
      return;
    }

    const cat = DATA.getCategoryById(state.categoryId);
    const record = HISTORY.buildSeparationRecord({
      modelName: cleanName,
      categoryId: state.categoryId,
      categoryName: cat ? cat.name : '',
      batchState: state,
      fullResult: fullRes,
    });
    HISTORY.addSeparationRecord(record);
    updateSavedCountBadge();
    showToast(`Separação "${record.modelName}" salva! (guardada por 15 dias)`);
  }

  function closeSavedSeparationsModal() {
    const modal = document.getElementById('savedSeparationsModal');
    if (modal) modal.classList.add('hidden');
    viewingSeparationId = null;
  }

  function openSavedSeparationsModal() {
    viewingSeparationId = null;
    savedDetailStore = '';
    savedDetailColor = '';
    renderSavedListView();
    document.getElementById('savedSeparationsModal').classList.remove('hidden');
  }

  function recordMatchesSearch(rec, qLower) {
    if (!qLower) return true;
    if ((rec.modelName || '').toLowerCase().includes(qLower)) return true;
    if ((rec.categoryName || '').toLowerCase().includes(qLower)) return true;
    if (Array.isArray(rec.colorTotals) && rec.colorTotals.some((c) => (c.name || '').toLowerCase().includes(qLower))) {
      return true;
    }
    if (Array.isArray(rec.storeDistribution) && rec.storeDistribution.some((s) => (s.name || '').toLowerCase().includes(qLower))) {
      return true;
    }
    return false;
  }

  function renderSavedListView() {
    const listView = document.getElementById('savedListView');
    const detailView = document.getElementById('savedDetailView');
    const container = document.getElementById('savedListContainer');
    const searchEl = document.getElementById('savedSearchInput');
    if (!listView || !detailView || !container) return;

    listView.classList.remove('hidden');
    detailView.classList.add('hidden');

    if (searchEl && document.activeElement !== searchEl) {
      searchEl.value = savedSearchQuery;
    }

    const records = updateSavedCountBadge();
    const qLower = savedSearchQuery.trim().toLowerCase();
    const filtered = records.filter((r) => recordMatchesSearch(r, qLower));

    if (filtered.length === 0) {
      container.innerHTML = `<div class="saved-empty-state">${
        records.length === 0
          ? 'Nenhuma separação salva nos últimos 15 dias. Preencha o nome do modelo acima e clique em "Salvar separação".'
          : 'Nenhuma separação encontrada para esta busca.'
      }</div>`;
      return;
    }

    container.innerHTML = filtered
      .map((rec) => {
        const remDays = HISTORY.getRemainingDays(rec);
        const colorChips = (rec.colorTotals || [])
          .map((c) => `<span class="saved-color-chip">${escapeHtml(c.name)}: ${c.distributed}</span>`)
          .join('');

        return `
          <article class="saved-item-card">
            <div class="saved-item-head">
              <div class="saved-item-title-wrap">
                <div class="saved-item-title-row">
                  <h4 class="saved-item-title">${escapeHtml(rec.modelName)}</h4>
                  ${rec.categoryName ? `<span class="saved-item-cat">${escapeHtml(rec.categoryName)}</span>` : ''}
                  <span class="saved-expire-pill">expira em ${remDays}d</span>
                </div>
                <div class="saved-item-meta">
                  Salva em ${escapeHtml(formatSavedTimestamp(rec.savedAt))} ·
                  <strong>${rec.totalDistributed}</strong> pçs distribuídas (${rec.totalProduced} prod.) ·
                  ${rec.colorTotals.length} cor(es) · ${rec.storesServedCount} loja(s)
                </div>
              </div>
              <div class="saved-item-actions">
                <button type="button" class="btn btn-xs btn-primary" data-view-saved="${escapeHtml(rec.id)}">👁️ Ver detalhes</button>
                <button type="button" class="btn btn-xs btn-secondary" data-restore-saved="${escapeHtml(rec.id)}">↩ Carregar</button>
                <button type="button" class="btn-danger-icon" data-delete-saved="${escapeHtml(rec.id)}" title="Excluir registro">&times;</button>
              </div>
            </div>
            ${colorChips ? `<div class="saved-color-chips">${colorChips}</div>` : ''}
          </article>`;
      })
      .join('');
  }

  function openSavedDetail(recordId) {
    const records = updateSavedCountBadge();
    const rec = records.find((r) => r.id === recordId);
    if (!rec) {
      renderSavedListView();
      return;
    }
    viewingSeparationId = recordId;
    savedDetailStore = '';
    savedDetailColor = '';
    renderSavedDetailView(rec);
  }

  function renderSavedDetailView(rec) {
    const listView = document.getElementById('savedListView');
    const detailView = document.getElementById('savedDetailView');
    const contentEl = document.getElementById('savedDetailContent');
    if (!listView || !detailView || !contentEl) return;

    listView.classList.add('hidden');
    detailView.classList.remove('hidden');

    document.getElementById('savedDetailTitle').textContent = rec.modelName;
    document.getElementById('savedDetailMeta').textContent =
      `${rec.categoryName ? rec.categoryName + ' · ' : ''}Salva em ${formatSavedTimestamp(rec.savedAt)} · ` +
      `${rec.totalDistributed} pçs · expira em ${HISTORY.getRemainingDays(rec)}d`;

    const storeFilterEl = document.getElementById('savedDetailStoreFilter');
    const colorFilterEl = document.getElementById('savedDetailColorFilter');

    if (savedDetailStore && !rec.storeDistribution.some((s) => s.name === savedDetailStore)) {
      savedDetailStore = '';
    }
    if (savedDetailColor && !rec.colorTotals.some((c) => c.id === savedDetailColor)) {
      savedDetailColor = '';
    }

    storeFilterEl.innerHTML = [
      `<option value="">Todas as lojas (${rec.storeDistribution.length})</option>`,
      ...rec.storeDistribution.map(
        (s) => `<option value="${escapeHtml(s.name)}">${escapeHtml(s.name)} (${s.total} pçs)</option>`
      ),
    ].join('');
    storeFilterEl.value = savedDetailStore;

    colorFilterEl.innerHTML = [
      `<option value="">Todas as cores (${rec.colorTotals.length})</option>`,
      ...rec.colorTotals.map(
        (c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)} (${c.distributed} pçs)</option>`
      ),
    ].join('');
    colorFilterEl.value = savedDetailColor;

    document.querySelectorAll('#savedDetailViewToggle .view-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.savedView === savedDetailMode);
    });

    const qRes = HISTORY.querySavedSeparation(rec, {
      storeName: savedDetailStore,
      colorId: savedDetailColor,
    });

    let highlightHtml = '';
    if (savedDetailStore && savedDetailColor) {
      const cObj = rec.colorTotals.find((c) => c.id === savedDetailColor);
      highlightHtml = `<div class="saved-highlight-banner">${escapeHtml(savedDetailStore)} · ${escapeHtml(cObj ? cObj.name : savedDetailColor)}: ${qRes.matchedTotal} peça(s)</div>`;
    }

    if (qRes.stores.length === 0) {
      contentEl.innerHTML = `${highlightHtml}<div class="saved-empty-state">Nenhuma peça encontrada para esta combinação de loja e cor.</div>`;
      return;
    }

    if (savedDetailMode === 'matrix') {
      const headers = qRes.colors.map((c) => `<th class="num">${escapeHtml(c.name)}</th>`).join('');
      const rows = qRes.stores
        .map((s) => {
          const cols = qRes.colors
            .map((c) => {
              const val = (s.byColor && s.byColor[c.id]) || 0;
              return `<td class="num">${val}</td>`;
            })
            .join('');
          return `
            <tr>
              <td class="store-name-cell">${escapeHtml(s.name)}</td>
              <td class="num">${formatPct(s.pct || 0)}</td>
              ${cols}
              <td class="num total-cell">${s.filteredTotal}</td>
            </tr>`;
        })
        .join('');

      const footCols = qRes.colors
        .map((c) => {
          const sum = qRes.stores.reduce((acc, s) => acc + ((s.byColor && s.byColor[c.id]) || 0), 0);
          return `<td class="num">${sum}</td>`;
        })
        .join('');

      contentEl.innerHTML = `
        ${highlightHtml}
        <div class="table-wrap">
          <table class="matrix-table">
            <thead>
              <tr>
                <th>Loja</th>
                <th class="num">% Base</th>
                ${headers}
                <th class="num">Total</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
            <tfoot>
              <tr>
                <td>TOTAL FILTRADO</td>
                <td></td>
                ${footCols}
                <td class="num total-cell">${qRes.matchedTotal}</td>
              </tr>
            </tfoot>
          </table>
        </div>`;
      return;
    }

    const cardsHtml = qRes.stores
      .map((s) => {
        const rowsHtml = qRes.colors
          .map((c) => {
            const perSize = qRes.sizes.map((sz) => (s.bySize && s.bySize[sz] && s.bySize[sz].byColor && s.bySize[sz].byColor[c.id]) || 0);
            const rowSum = perSize.reduce((a, b) => a + b, 0);
            if (rowSum === 0) return '';
            return `
              <tr>
                <td><strong>${escapeHtml(c.name)}</strong></td>
                ${perSize.map((v) => `<td class="num">${v}</td>`).join('')}
                <td class="num"><strong>${rowSum}</strong></td>
              </tr>`;
          })
          .filter(Boolean)
          .join('');

        return `
          <article class="romaneio-card">
            <div class="romaneio-card-head">
              <span class="romaneio-store-btn" style="cursor:default;">${escapeHtml(s.name)}</span>
              <div class="romaneio-meta">
                <span class="romaneio-pct">${formatPct(s.pct || 0)}</span>
                <span class="romaneio-total">${s.filteredTotal} pçs</span>
              </div>
            </div>
            <table class="romaneio-mini-table">
              <thead>
                <tr>
                  <th>Cor</th>
                  ${qRes.sizes.map((sz) => `<th>${escapeHtml(sz)}</th>`).join('')}
                  <th>Tot</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </article>`;
      })
      .join('');

    contentEl.innerHTML = `${highlightHtml}<div class="romaneio-grid">${cardsHtml}</div>`;
  }

  function restoreSavedSeparation(recordId) {
    if (!HISTORY) return;
    const records = updateSavedCountBadge();
    const rec = records.find((r) => r.id === recordId);
    if (!rec || !rec.draftSnapshot) {
      showToast('Separação não encontrada.');
      return;
    }

    const snap = clone(rec.draftSnapshot);
    state.modelName = snap.modelName || rec.modelName || '';
    state.categoryId = snap.categoryId || state.categoryId;
    state.sizes = Array.isArray(snap.sizes) && snap.sizes.length > 0 ? snap.sizes : ['P', 'M', 'G'];
    state.stores = Array.isArray(snap.stores) ? snap.stores : DATA.buildStoresForCategory(state.categoryId);
    state.colors = Array.isArray(snap.colors) ? snap.colors : [];
    state.storePrefs = snap.storePrefs || {};
    state.locks = snap.locks || {};
    state.activeSizeTab = 'ALL';
    state.activeColorId = state.colors.length > 0 ? state.colors[0].id : null;

    closeSavedSeparationsModal();
    renderAll();
    showToast(`Separação "${rec.modelName}" carregada na bancada.`);
  }

  function bindSavedModalEvents() {
    document.getElementById('btnSaveSeparation')?.addEventListener('click', handleSaveSeparation);
    document.getElementById('btnOpenHistory')?.addEventListener('click', openSavedSeparationsModal);
    document.getElementById('btnCloseSavedModal')?.addEventListener('click', closeSavedSeparationsModal);
    document.getElementById('btnDoneSavedModal')?.addEventListener('click', closeSavedSeparationsModal);

    const savedModal = document.getElementById('savedSeparationsModal');
    savedModal?.addEventListener('click', (e) => {
      if (e.target === savedModal) closeSavedSeparationsModal();
    });

    document.getElementById('savedSearchInput')?.addEventListener('input', (e) => {
      savedSearchQuery = e.target.value;
      renderSavedListView();
    });

    document.getElementById('savedListContainer')?.addEventListener('click', (e) => {
      const viewBtn = e.target.closest('[data-view-saved]');
      if (viewBtn) {
        openSavedDetail(viewBtn.dataset.viewSaved);
        return;
      }
      const restoreBtn = e.target.closest('[data-restore-saved]');
      if (restoreBtn) {
        restoreSavedSeparation(restoreBtn.dataset.restoreSaved);
        return;
      }
      const delBtn = e.target.closest('[data-delete-saved]');
      if (delBtn && HISTORY) {
        HISTORY.deleteSeparationRecord(delBtn.dataset.deleteSaved);
        renderSavedListView();
        showToast('Registro excluído do histórico.');
      }
    });

    document.getElementById('btnBackToSavedList')?.addEventListener('click', () => {
      viewingSeparationId = null;
      renderSavedListView();
    });

    document.getElementById('btnLoadSavedToWorkbench')?.addEventListener('click', () => {
      if (viewingSeparationId) restoreSavedSeparation(viewingSeparationId);
    });

    document.getElementById('savedDetailStoreFilter')?.addEventListener('change', (e) => {
      savedDetailStore = e.target.value;
      const rec = updateSavedCountBadge().find((r) => r.id === viewingSeparationId);
      if (rec) renderSavedDetailView(rec);
    });

    document.getElementById('savedDetailColorFilter')?.addEventListener('change', (e) => {
      savedDetailColor = e.target.value;
      const rec = updateSavedCountBadge().find((r) => r.id === viewingSeparationId);
      if (rec) renderSavedDetailView(rec);
    });

    document.getElementById('savedDetailViewToggle')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.view-btn');
      if (!btn) return;
      savedDetailMode = btn.dataset.savedView === 'matrix' ? 'matrix' : 'romaneio';
      const rec = updateSavedCountBadge().find((r) => r.id === viewingSeparationId);
      if (rec) renderSavedDetailView(rec);
    });
  }

  function activateModule(mod) {
    const targetSec = document.getElementById(`module-${mod}`);
    const targetTab = document.querySelector(`.nav-tab[data-module="${CSS.escape(mod)}"]`);
    if (!targetSec || !targetTab) return;

    document.querySelectorAll('.nav-tab').forEach((b) => b.classList.remove('active'));
    targetTab.classList.add('active');
    document.querySelectorAll('.module-section').forEach((sec) => sec.classList.remove('active'));
    targetSec.classList.add('active');

    try {
      localStorage.setItem(ACTIVE_MODULE_KEY, mod);
    } catch (_) {
      // ignore storage errors
    }

    if (mod === 'dapic' && window.JOELIK_DAPIC && typeof window.JOELIK_DAPIC.refreshFromStock === 'function') {
      window.JOELIK_DAPIC.refreshFromStock();
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    initCategoriesSelect();
    initSwatches();
    loadInitialState();
    bindEvents();
    renderAll();
    updateSavedCountBadge();

    try {
      const savedMod = localStorage.getItem(ACTIVE_MODULE_KEY);
      if (savedMod) activateModule(savedMod);
    } catch (_) {
      // ignore storage errors
    }
  });
})();
