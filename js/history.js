/**
 * JOELIK · Gestão de Fábrica
 * Histórico de Separações Salvas (retenção automática de 15 dias)
 */
(function (root) {
  'use strict';

  const HISTORY_STORAGE_KEY = 'joelik_separacoes_salvas_v1';
  const RETENTION_DAYS = 15;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const RETENTION_MS = RETENTION_DAYS * DAY_MS;

  function getDefaultStorage() {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function resolveTimestampMs(record) {
    if (!record || typeof record !== 'object') return NaN;
    if (typeof record.savedAtMs === 'number' && Number.isFinite(record.savedAtMs)) {
      return record.savedAtMs;
    }
    if (typeof record.savedAt === 'string') {
      const parsed = Date.parse(record.savedAt);
      if (Number.isFinite(parsed)) return parsed;
    }
    return NaN;
  }

  /**
   * Filters out records 15 days old or older and returns a newest-first copy.
   * @param {Array<object>} records
   * @param {number} [nowMs]
   * @returns {Array<object>}
   */
  function pruneExpiredSeparations(records, nowMs) {
    if (!Array.isArray(records)) return [];
    const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
    const active = [];

    records.forEach((r) => {
      const ts = resolveTimestampMs(r);
      if (!Number.isFinite(ts)) return;
      if (now - ts >= RETENTION_MS) return;
      active.push(Object.assign({}, r, { savedAtMs: ts }));
    });

    active.sort((a, b) => b.savedAtMs - a.savedAtMs);
    return active;
  }

  /**
   * Returns remaining retention days (1..15, or 0 if expired).
   * @param {object} record
   * @param {number} [nowMs]
   * @returns {number}
   */
  function getRemainingDays(record, nowMs) {
    const ts = resolveTimestampMs(record);
    if (!Number.isFinite(ts)) return 0;
    const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
    const remainingMs = RETENTION_MS - (now - ts);
    if (remainingMs <= 0) return 0;
    return Math.min(RETENTION_DAYS, Math.max(1, Math.ceil(remainingMs / DAY_MS)));
  }

  /**
   * Builds a frozen snapshot record for a completed distribution batch.
   * @param {object} params
   * @returns {object}
   */
  function buildSeparationRecord(params) {
    const p = params || {};
    const cleanModelName = String(p.modelName == null ? '' : p.modelName).replace(/\s+/g, ' ').trim();
    if (!cleanModelName) {
      throw new Error('Nome do modelo é obrigatório para salvar a separação.');
    }

    const now = typeof p.nowMs === 'number' && Number.isFinite(p.nowMs) ? p.nowMs : Date.now();
    const batchState = p.batchState || {};
    const fullResult = p.fullResult || {};
    const agg = fullResult.aggregate || {};

    const rawColors = Array.isArray(agg.colors) ? agg.colors : [];
    const rawStores = Array.isArray(agg.stores) ? agg.stores : [];

    const colorTotals = rawColors.map((c) => ({
      id: c.id,
      name: c.name,
      produced: Number(c.produced) || 0,
      distributed: Number(c.distributed) || 0,
      surplus: Number(c.surplus) || 0,
    }));

    const storeDistribution = rawStores
      .filter((s) => (Number(s.total) || 0) > 0)
      .map((s) => ({
        name: s.name,
        pct: Number(s.pct) || 0,
        total: Number(s.total) || 0,
        byColor: clone(s.byColor || {}),
        bySize: clone(s.bySize || {}),
      }));

    const draftSnapshot = clone({
      modelName: cleanModelName,
      categoryId: p.categoryId || batchState.categoryId || 'blusas-viscose',
      sizes: Array.isArray(batchState.sizes) ? batchState.sizes : [],
      stores: Array.isArray(batchState.stores) ? batchState.stores : [],
      colors: Array.isArray(batchState.colors) ? batchState.colors : [],
      storePrefs: batchState.storePrefs || {},
      locks: batchState.locks || {},
    });

    return {
      id: `sep_${now}_${Math.random().toString(36).slice(2, 7)}`,
      modelName: cleanModelName,
      categoryId: draftSnapshot.categoryId,
      categoryName: p.categoryName || '',
      savedAt: new Date(now).toISOString(),
      savedAtMs: now,
      totalProduced: Number(fullResult.totalProduced) || 0,
      totalDistributed: Number(fullResult.totalDistributed) || 0,
      totalSurplus: Number(fullResult.totalSurplus) || 0,
      storesServedCount: Number(fullResult.storesServedCount) || storeDistribution.length,
      sizes: [...draftSnapshot.sizes],
      colorTotals,
      storeDistribution,
      draftSnapshot,
    };
  }

  /**
   * Filters a saved separation record by optional storeName and/or colorId.
   * @param {object} record
   * @param {{ storeName?: string, colorId?: string }} [filters]
   * @returns {{ stores: Array<object>, colors: Array<object>, sizes: Array<string>, matchedTotal: number }}
   */
  function querySavedSeparation(record, filters) {
    if (!record || typeof record !== 'object') {
      return { stores: [], colors: [], sizes: [], matchedTotal: 0 };
    }
    const opts = filters || {};
    const storeName = opts.storeName ? String(opts.storeName) : '';
    const colorId = opts.colorId ? String(opts.colorId) : '';

    const allColors = Array.isArray(record.colorTotals) ? record.colorTotals : [];
    const allStores = Array.isArray(record.storeDistribution) ? record.storeDistribution : [];

    const selectedColors = colorId ? allColors.filter((c) => c.id === colorId) : allColors;
    const candidateStores = storeName ? allStores.filter((s) => s.name === storeName) : allStores;

    let matchedTotal = 0;
    const matchedStores = [];

    candidateStores.forEach((s) => {
      const storeColorSum = selectedColors.reduce((acc, c) => {
        return acc + (Number(s.byColor && s.byColor[c.id]) || 0);
      }, 0);
      if (storeColorSum <= 0) return;

      matchedTotal += storeColorSum;
      matchedStores.push(Object.assign({}, s, { filteredTotal: storeColorSum }));
    });

    return {
      stores: matchedStores,
      colors: selectedColors,
      sizes: Array.isArray(record.sizes) ? record.sizes : [],
      matchedTotal,
    };
  }

  /**
   * Loads active saved separations from storage, pruning any records >= 15 days old.
   * @param {Storage|null} [storage]
   * @param {number} [nowMs]
   * @returns {Array<object>}
   */
  function loadSavedSeparations(storage, nowMs) {
    const store = storage === undefined ? getDefaultStorage() : storage;
    if (!store) return [];

    try {
      const raw = store.getItem(HISTORY_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      const pruned = pruneExpiredSeparations(parsed, nowMs);
      if (!Array.isArray(parsed) || pruned.length !== parsed.length) {
        try {
          store.setItem(HISTORY_STORAGE_KEY, JSON.stringify(pruned));
        } catch (_) {
          // ignore storage write failures
        }
      }
      return pruned;
    } catch (_) {
      return [];
    }
  }

  /**
   * Prunes and persists the full separations array.
   * @param {Array<object>} records
   * @param {Storage|null} [storage]
   * @param {number} [nowMs]
   * @returns {Array<object>}
   */
  function saveSeparationsList(records, storage, nowMs) {
    const store = storage === undefined ? getDefaultStorage() : storage;
    const pruned = pruneExpiredSeparations(records, nowMs);
    if (store) {
      try {
        store.setItem(HISTORY_STORAGE_KEY, JSON.stringify(pruned));
      } catch (_) {
        // ignore storage write failures
      }
    }
    return pruned;
  }

  /**
   * Prepends a new separation record, auto-prunes expired entries, and saves.
   * @param {object} record
   * @param {Storage|null} [storage]
   * @param {number} [nowMs]
   * @returns {Array<object>}
   */
  function addSeparationRecord(record, storage, nowMs) {
    const existing = loadSavedSeparations(storage, nowMs);
    return saveSeparationsList([record, ...existing], storage, nowMs);
  }

  /**
   * Removes a separation record by id, persists, and returns updated list.
   * @param {string} id
   * @param {Storage|null} [storage]
   * @param {number} [nowMs]
   * @returns {Array<object>}
   */
  function deleteSeparationRecord(id, storage, nowMs) {
    const existing = loadSavedSeparations(storage, nowMs);
    const filtered = existing.filter((r) => r.id !== id);
    return saveSeparationsList(filtered, storage, nowMs);
  }

  const exported = {
    HISTORY_STORAGE_KEY,
    RETENTION_DAYS,
    RETENTION_MS,
    pruneExpiredSeparations,
    getRemainingDays,
    buildSeparationRecord,
    querySavedSeparation,
    loadSavedSeparations,
    saveSeparationsList,
    addSeparationRecord,
    deleteSeparationRecord,
  };

  root.JOELIK_HISTORY = exported;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
