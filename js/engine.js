(function (root) {
  'use strict';

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  /**
   * Independent proportional integer apportionment with optional per-item maximum caps
   * and gentle fractional debt carry so smaller stores receive fair rounding across colors
   * while every item stays strictly within [floor(ideal), ceil(ideal)].
   *
   * @param {number} total
   * @param {Array<{id: string, weight: number, max?: number}>} items
   * @param {Object<string, number>} [fracDebt]
   * @returns {Object<string, number>}
   */
  function apportionWithCarry(total, items, fracDebt) {
    const result = {};
    if (!Array.isArray(items) || items.length === 0) return result;

    items.forEach((item) => {
      result[item.id] = 0;
    });

    let remaining = Math.max(0, Math.floor(Number(total) || 0));
    if (remaining === 0) return result;

    const debt = fracDebt || {};
    let active = items
      .map((item, idx) => ({
        id: item.id,
        weight: Math.max(0, Number(item.weight) || 0),
        max: item.max == null || item.max === Infinity ? Infinity : Math.max(0, Math.floor(Number(item.max) || 0)),
        order: idx,
      }))
      .filter((item) => item.weight > 0 && item.max > 0);

    while (remaining > 0 && active.length > 0) {
      const sumWeight = active.reduce((acc, item) => acc + item.weight, 0);
      if (sumWeight <= 0) break;

      const exactMap = active.map((item) => {
        const capLeft = item.max === Infinity ? Infinity : Math.max(0, item.max - result[item.id]);
        const exact = (item.weight / sumWeight) * remaining;
        return { item, capLeft, exact };
      });

      const capped = exactMap.filter((entry) => entry.capLeft !== Infinity && entry.exact >= entry.capLeft);
      if (capped.length > 0) {
        capped.forEach((entry) => {
          result[entry.item.id] += entry.capLeft;
          remaining -= entry.capLeft;
        });
        const cappedIds = new Set(capped.map((entry) => entry.item.id));
        active = active.filter((item) => !cappedIds.has(item.id));
        continue;
      }

      let allocatedThisPass = 0;
      const entries = exactMap.map((entry) => {
        const floorVal = Math.floor(entry.exact);
        result[entry.item.id] += floorVal;
        allocatedThisPass += floorVal;
        const rawRem = entry.exact - floorVal;
        return {
          item: entry.item,
          exact: entry.exact,
          floorVal,
          rawRem,
          score: rawRem + (debt[entry.item.id] || 0),
          capLeft: entry.capLeft === Infinity ? Infinity : entry.capLeft - floorVal,
          gotExtra: false,
        };
      });

      let leftover = remaining - allocatedThisPass;
      if (leftover > 0) {
        // Only items with strictly positive remainder and room under cap can receive +1,
        // guaranteeing every cell stays strictly within [floor(exact), ceil(exact)].
        const candidates = entries
          .filter((e) => e.rawRem > 1e-9 && e.capLeft > 0)
          .sort((a, b) => {
            if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
            if (Math.abs(b.rawRem - a.rawRem) > 1e-9) return b.rawRem - a.rawRem;
            if (b.item.weight !== a.item.weight) return b.item.weight - a.item.weight;
            return a.item.order - b.item.order;
          });

        for (let i = 0; i < candidates.length && leftover > 0; i++) {
          result[candidates[i].item.id] += 1;
          candidates[i].gotExtra = true;
          leftover -= 1;
        }
      }

      entries.forEach((e) => {
        const given = e.floorVal + (e.gotExtra ? 1 : 0);
        const delta = e.exact - given;
        debt[e.item.id] = clamp((debt[e.item.id] || 0) + delta, -0.95, 0.95);
      });

      remaining = leftover;
      break;
    }

    return result;
  }

  function normalizeStorePref(rawPref) {
    const p = rawPref || {};
    return {
      enabled: p.enabled !== false,
      blockedSizes: Array.isArray(p.blockedSizes) ? p.blockedSizes : [],
      blockedColors: Array.isArray(p.blockedColors) ? p.blockedColors : [],
      blockedCells: p.blockedCells && typeof p.blockedCells === 'object' ? p.blockedCells : {},
      maxPerColorSize:
        p.maxPerColorSize !== null && p.maxPerColorSize !== undefined && p.maxPerColorSize !== ''
          ? Math.max(0, Math.floor(Number(p.maxPerColorSize)))
          : null,
      maxTotalPerSize:
        p.maxTotalPerSize !== null && p.maxTotalPerSize !== undefined && p.maxTotalPerSize !== ''
          ? Math.max(0, Math.floor(Number(p.maxTotalPerSize)))
          : null,
      colorMax: p.colorMax && typeof p.colorMax === 'object' ? p.colorMax : {},
    };
  }

  function getCellMaxCap(pref, colorId) {
    let cap = Infinity;
    if (pref.maxPerColorSize !== null) {
      cap = Math.min(cap, pref.maxPerColorSize);
    }
    if (
      pref.colorMax &&
      pref.colorMax[colorId] !== null &&
      pref.colorMax[colorId] !== undefined &&
      pref.colorMax[colorId] !== ''
    ) {
      cap = Math.min(cap, Math.max(0, Math.floor(Number(pref.colorMax[colorId]))));
    }
    if (pref.maxTotalPerSize !== null) {
      cap = Math.min(cap, pref.maxTotalPerSize);
    }
    return cap;
  }

  function isStoreEligibleForColorSize(store, color, size, pref) {
    if (!store.active || store.baseQty <= 0) return false;
    if (!pref.enabled) return false;
    if (Array.isArray(color.allowedStores) && !color.allowedStores.includes(store.name)) {
      return false;
    }
    if (size && pref.blockedSizes.includes(size)) return false;
    if (pref.blockedColors.includes(color.id)) return false;
    if (size && pref.blockedCells[`${color.id}::${size}`]) return false;
    if (getCellMaxCap(pref, color.id) <= 0) return false;
    return true;
  }

  /**
   * Calculates integer distribution for one size across stores and colors.
   * Each color is apportioned independently across its eligible stores so restricting
   * or adding one color never distorts or crushes unrelated colors.
   */
  function calculateSizeDistribution({
    stores,
    colors,
    storePrefs = {},
    locks = {},
    size = '',
  }) {
    const orderedStores = [...(stores || [])]
      .map((s, idx) => ({
        name: s.name,
        baseQty: Math.max(0, Number(s.baseQty) || 0),
        active: s.active !== false,
        order: idx,
      }))
      .sort((a, b) => {
        const aActive = a.active && a.baseQty > 0 ? 1 : 0;
        const bActive = b.active && b.baseQty > 0 ? 1 : 0;
        if (bActive !== aActive) return bActive - aActive;
        if (b.baseQty !== a.baseQty) return b.baseQty - a.baseQty;
        return a.order - b.order;
      });

    const cleanColors = (colors || []).map((c, idx) => ({
      id: c.id,
      name: c.name,
      hex: c.hex || '#64748b',
      qty: Math.max(0, Math.floor(Number(c.qty) || 0)),
      allowedStores: Array.isArray(c.allowedStores) ? c.allowedStores : null,
      order: idx,
    }));

    const prefByStore = {};
    orderedStores.forEach((s) => {
      prefByStore[s.name] = normalizeStorePref(storePrefs[s.name]);
    });

    const baseTotal = orderedStores.reduce(
      (acc, s) => acc + (s.active && s.baseQty > 0 ? s.baseQty : 0),
      0
    );
    const totalProduced = cleanColors.reduce((acc, c) => acc + c.qty, 0);

    const alloc = {};
    const lockedCells = {};
    orderedStores.forEach((s) => {
      alloc[s.name] = {};
      cleanColors.forEach((c) => {
        alloc[s.name][c.id] = 0;
      });
    });

    const remainingColor = {};
    cleanColors.forEach((c) => {
      remainingColor[c.id] = c.qty;
    });

    // Step 1: Apply manual inline locks (clamped to available color stock)
    orderedStores.forEach((s) => {
      cleanColors.forEach((c) => {
        const key = `${s.name}::${c.id}`;
        if (Object.prototype.hasOwnProperty.call(locks, key)) {
          const req = Math.max(0, Math.floor(Number(locks[key]) || 0));
          const granted = Math.min(req, remainingColor[c.id]);
          alloc[s.name][c.id] = granted;
          remainingColor[c.id] -= granted;
          lockedCells[key] = true;
        }
      });
    });

    // Step 2: Independent color-by-color proportional allocation
    const colorsSorted = [...cleanColors].sort((a, b) => {
      if (remainingColor[b.id] !== remainingColor[a.id]) {
        return remainingColor[b.id] - remainingColor[a.id];
      }
      return a.order - b.order;
    });

    const fracDebt = {};
    orderedStores.forEach((s) => {
      fracDebt[s.name] = 0;
    });

    colorsSorted.forEach((c) => {
      if (remainingColor[c.id] <= 0) return;

      const eligible = orderedStores
        .filter((s) => {
          const key = `${s.name}::${c.id}`;
          if (lockedCells[key]) return false;
          return isStoreEligibleForColorSize(s, c, size, prefByStore[s.name]);
        })
        .map((s) => ({
          id: s.name,
          weight: s.baseQty,
          max: getCellMaxCap(prefByStore[s.name], c.id),
        }));

      if (eligible.length === 0) return;

      const proposed = apportionWithCarry(remainingColor[c.id], eligible, fracDebt);
      eligible.forEach((item) => {
        const val = proposed[item.id] || 0;
        if (val > 0) {
          alloc[item.id][c.id] += val;
          remainingColor[c.id] -= val;
        }
      });
    });

    // Step 3: Enforce maxTotalPerSize per store and redistribute trimmed units cleanly
    const colorsOrderByQtyDesc = [...cleanColors].sort((a, b) => {
      if (b.qty !== a.qty) return b.qty - a.qty;
      return a.order - b.order;
    });

    let anyTrimmed = false;
    orderedStores.forEach((s) => {
      const pref = prefByStore[s.name];
      if (pref.maxTotalPerSize === null) return;

      let storeSum = cleanColors.reduce((acc, c) => acc + alloc[s.name][c.id], 0);
      while (storeSum > pref.maxTotalPerSize) {
        let bestColor = null;
        let bestVal = 0;
        colorsOrderByQtyDesc.forEach((c) => {
          const key = `${s.name}::${c.id}`;
          if (lockedCells[key]) return;
          const v = alloc[s.name][c.id];
          if (v > bestVal) {
            bestVal = v;
            bestColor = c;
          }
        });
        if (!bestColor) break;
        alloc[s.name][bestColor.id] -= 1;
        remainingColor[bestColor.id] += 1;
        storeSum -= 1;
        anyTrimmed = true;
      }
    });

    if (anyTrimmed) {
      const storeTotals = {};
      orderedStores.forEach((s) => {
        storeTotals[s.name] = cleanColors.reduce((acc, c) => acc + alloc[s.name][c.id], 0);
      });

      colorsSorted.forEach((c) => {
        if (remainingColor[c.id] <= 0) return;

        const eligible = orderedStores
          .map((s) => {
            const key = `${s.name}::${c.id}`;
            if (lockedCells[key]) return null;
            const pref = prefByStore[s.name];
            if (!isStoreEligibleForColorSize(s, c, size, pref)) return null;

            const cellCap = getCellMaxCap(pref, c.id);
            const cellCapLeft = cellCap === Infinity ? Infinity : Math.max(0, cellCap - alloc[s.name][c.id]);
            const storeCapLeft =
              pref.maxTotalPerSize === null
                ? Infinity
                : Math.max(0, pref.maxTotalPerSize - storeTotals[s.name]);
            const maxLeft = Math.min(cellCapLeft, storeCapLeft);
            if (maxLeft <= 0) return null;

            return {
              id: s.name,
              weight: s.baseQty,
              max: maxLeft,
            };
          })
          .filter(Boolean);

        if (eligible.length === 0) return;

        const extra = apportionWithCarry(remainingColor[c.id], eligible, {});
        eligible.forEach((item) => {
          const val = extra[item.id] || 0;
          if (val > 0) {
            alloc[item.id][c.id] += val;
            remainingColor[c.id] -= val;
            storeTotals[item.id] += val;
          }
        });
      });
    }

    const activePositiveStores = orderedStores.filter((s) => s.active && s.baseQty > 0);
    const storesOut = orderedStores.map((s) => {
      const byColor = {};
      let total = 0;
      cleanColors.forEach((c) => {
        const qty = alloc[s.name][c.id] || 0;
        byColor[c.id] = qty;
        total += qty;
      });
      const pct = s.active && baseTotal > 0 ? (s.baseQty / baseTotal) * 100 : 0;
      return {
        name: s.name,
        active: s.active,
        enabled: prefByStore[s.name].enabled,
        baseQty: s.baseQty,
        pct,
        total,
        byColor,
      };
    });

    const colorsOut = cleanColors.map((c) => {
      const distributed = c.qty - remainingColor[c.id];
      const surplus = remainingColor[c.id];
      const storesServed = storesOut.filter((s) => (s.byColor[c.id] || 0) > 0).length;
      const allowedCount = Array.isArray(c.allowedStores)
        ? activePositiveStores.filter((s) => c.allowedStores.includes(s.name)).length
        : activePositiveStores.length;
      return {
        id: c.id,
        name: c.name,
        hex: c.hex,
        produced: c.qty,
        distributed,
        surplus,
        storesServed,
        allowedCount,
        isRestricted: Array.isArray(c.allowedStores),
      };
    });

    const totalDistributed = storesOut.reduce((acc, s) => acc + s.total, 0);
    const totalSurplus = colorsOut.reduce((acc, c) => acc + c.surplus, 0);
    const surplusByColor = {};
    colorsOut.forEach((c) => {
      surplusByColor[c.id] = c.surplus;
    });

    return {
      size,
      baseTotal,
      totalProduced,
      totalDistributed,
      totalSurplus,
      stores: storesOut,
      colors: colorsOut,
      surplusByColor,
    };
  }

  /**
   * Computes distribution across all sizes in batchState and aggregates totals.
   */
  function calculateFullBatchDistribution(batchState) {
    const sizes = batchState.sizes || [];
    const stores = batchState.stores || [];
    const colors = batchState.colors || [];
    const storePrefs = batchState.storePrefs || {};
    const locks = batchState.locks || {};

    const bySize = {};
    sizes.forEach((size) => {
      const sizeColors = colors.map((c) => ({
        id: c.id,
        name: c.name,
        hex: c.hex,
        qty: Math.max(0, Math.floor(Number((c.qtys && c.qtys[size]) || 0))),
        allowedStores: Array.isArray(c.allowedStores) ? c.allowedStores : null,
      }));
      const sizeLocks = {};
      Object.keys(locks).forEach((k) => {
        const parts = k.split('::');
        if (parts.length === 3 && parts[0] === size) {
          sizeLocks[`${parts[1]}::${parts[2]}`] = locks[k];
        }
      });

      bySize[size] = calculateSizeDistribution({
        stores,
        colors: sizeColors,
        storePrefs,
        locks: sizeLocks,
        size,
      });
    });

    const baseTotal = stores.reduce(
      (acc, s) => acc + (s.active !== false && s.baseQty > 0 ? Number(s.baseQty) : 0),
      0
    );

    const storeMap = {};
    const colorMap = {};

    colors.forEach((c) => {
      colorMap[c.id] = {
        id: c.id,
        name: c.name,
        hex: c.hex,
        produced: 0,
        distributed: 0,
        surplus: 0,
        allowedStores: Array.isArray(c.allowedStores) ? c.allowedStores : null,
        bySize: {},
      };
    });

    const firstSizeRes = sizes.length > 0 ? bySize[sizes[0]] : null;
    const storeOrder = firstSizeRes ? firstSizeRes.stores : [];

    storeOrder.forEach((s) => {
      storeMap[s.name] = {
        name: s.name,
        active: s.active,
        enabled: s.enabled,
        baseQty: s.baseQty,
        pct: s.pct,
        total: 0,
        byColor: {},
        bySize: {},
      };
      colors.forEach((c) => {
        storeMap[s.name].byColor[c.id] = 0;
      });
    });

    sizes.forEach((size) => {
      const res = bySize[size];
      res.stores.forEach((s) => {
        const agg = storeMap[s.name];
        agg.total += s.total;
        agg.bySize[size] = { total: s.total, byColor: { ...s.byColor } };
        colors.forEach((c) => {
          agg.byColor[c.id] += s.byColor[c.id] || 0;
        });
      });

      res.colors.forEach((c) => {
        const aggC = colorMap[c.id];
        aggC.produced += c.produced;
        aggC.distributed += c.distributed;
        aggC.surplus += c.surplus;
        aggC.bySize[size] = c;
      });
    });

    const aggStores = storeOrder.map((s) => storeMap[s.name]);
    const aggColors = colors.map((c) => colorMap[c.id]);
    const totalProduced = aggColors.reduce((acc, c) => acc + c.produced, 0);
    const totalDistributed = aggStores.reduce((acc, s) => acc + s.total, 0);
    const totalSurplus = aggColors.reduce((acc, c) => acc + c.surplus, 0);

    return {
      baseTotal,
      totalProduced,
      totalDistributed,
      totalSurplus,
      storesServedCount: aggStores.filter((s) => s.total > 0).length,
      bySize,
      aggregate: {
        size: 'ALL',
        baseTotal,
        totalProduced,
        totalDistributed,
        totalSurplus,
        stores: aggStores,
        colors: aggColors,
      },
    };
  }

  const exported = {
    apportionWithCarry,
    calculateSizeDistribution,
    calculateFullBatchDistribution,
  };

  if (typeof window !== 'undefined') {
    window.JOELIK_ENGINE = exported;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
