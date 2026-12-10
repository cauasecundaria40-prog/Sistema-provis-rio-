/**
 * JOELIK · Gestão de Fábrica
 * Módulo: Separação Inteligente Dapic
 * Limpa pedidos brutos do Dapic, agrupa por Modelo × Cor × Tamanho,
 * ordena a coleta pela rota física das Colmeias & Sacos e controla baixa digital.
 */
(function (root) {
  'use strict';

  var STOCK_STORAGE_KEY = 'joelik_estoque_fisico_v1';
  var DAPIC_ORDER_STORAGE_KEY = 'joelik_dapic_active_order_v1';
  var SIZE_ORDER = ['PP', 'P', 'M', 'G', 'GG', 'XG', 'XXG', 'G1', 'G2', 'G3', 'U', 'UN', 'UNICO'];

  var COLOR_HEX_FALLBACK = {
    'PRETO': '#1f2937',
    'BRANCO': '#f9fafb',
    'OFF WHITE': '#f5f2eb',
    'OFF-WHITE': '#f5f2eb',
    'MARROM': '#6b4226',
    'CARAMELO': '#b4692e',
    'CAFE': '#4b2e1e',
    'BEGE': '#d8c3a5',
    'AREIA': '#e2d4be',
    'VERMELHO': '#dc2626',
    'VINHO': '#7f1d1d',
    'BORDÔ': '#7f1d1d',
    'BORDO': '#7f1d1d',
    'TERRACOTA': '#c2593f',
    'CORAL': '#f97360',
    'ROSA': '#ec4899',
    'ROSA BEBE': '#f9a8d4',
    'ROSA ELLA': '#f472b6',
    'PINK': '#db2777',
    'FUCSIA': '#c026d3',
    'LILAS': '#c084fc',
    'ROXO': '#7e22ce',
    'AZUL': '#2563eb',
    'AZUL MARINHO': '#1e3a8a',
    'MARINHO': '#1e3a8a',
    'AZUL BEBE': '#93c5fd',
    'JEANS': '#3b5998',
    'VERDE': '#16a34a',
    'VERDE MILITAR': '#4d5d33',
    'VERDE MENTA': '#6ee7b7',
    'VERDE TURQUESA': '#14b8a6',
    'TURQUESA': '#0d9488',
    'AMARELO': '#eab308',
    'AMARELO CORDA': '#d4a72c',
    'MOSTARDA': '#ca8a04',
    'LARANJA': '#ea580c',
    'CINZA': '#6b7280',
    'CHUMBO': '#374151',
    'NUDE': '#dcb89e'
  };

  /**
   * Normalizes text by removing accents, collapsing spaces, and uppercasing.
   * @param {string} str
   * @returns {string}
   */
  function normalizeText(str) {
    if (str == null) return '';
    return String(str)
      .replace(/[\u00A0\u200B\uFEFF]/g, ' ')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();
  }

  /**
   * Escapes special HTML characters for safe template interpolation.
   * @param {string} str
   * @returns {string}
   */
  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Returns canonical sort weight for a garment size code.
   * @param {string} size
   * @returns {number}
   */
  function getSizeRank(size) {
    var norm = normalizeText(size);
    var idx = SIZE_ORDER.indexOf(norm);
    return idx >= 0 ? idx : SIZE_ORDER.length + 1;
  }

  /**
   * Detects broad garment category from model name for fallback grouping.
   * @param {string} modelName
   * @returns {string}
   */
  function detectGarmentCategory(modelName) {
    var norm = normalizeText(modelName);
    if (!norm) return 'Outros Modelos';
    if (/\bCONJUNTO\b|\bCONJ\.?\b/.test(norm)) return 'Conjuntos';
    if (/\bMACACAO\b|\bMACAQUINHO\b/.test(norm)) return 'Macacões & Macaquinhos';
    if (/\bVESTIDO\b|\bCHEMISE\b/.test(norm)) return 'Vestidos';
    if (/\bBLAZER\b|\bCASAQUETO\b|\bCASACO\b|\bJAQUETA\b|\bCOLETE\b/.test(norm)) return 'Blazers & Terceiras Peças';
    if (/\bBLUSA\b|\bREGATA\b|\bCROPPED\b|\bBODY\b|\bCAMISA\b|\bT-?SHIRT\b|\bBATA\b/.test(norm)) return 'Blusas & Regatas';
    if (/\bSAIA\b/.test(norm)) return 'Saias';
    if (/\bCALCA\b|\bSHORTS?\b|\bBERMUDA\b|\bPANTALONA\b/.test(norm)) return 'Calças & Shorts';
    return 'Outros Modelos';
  }

  /**
   * Parses a physical storage address (Colmeias Block A/B/C or Sacos) into a walk-order sort key.
   * Walk order: Bloco A -> Bloco B -> Bloco C (column ascending, then X->Y->Z), then Sacos, then unlocated.
   * @param {string} address
   * @returns {{ groupRank: number, col: number, levelRank: number, numericTuple: number[], sectionKey: string, sectionLabel: string, label: string, raw: string }}
   */
  function parseAddressSortKey(address) {
    var rawStr = address == null ? '' : String(address).trim();
    var norm = normalizeText(rawStr);
    if (!norm) {
      return {
        groupRank: 99,
        col: 999,
        levelRank: 9,
        numericTuple: [99, 999, 9],
        sectionKey: 'SEM_LOCAL',
        sectionLabel: 'Sem endereço vinculado',
        label: '',
        raw: ''
      };
    }

    var blockRanks = { A: 1, B: 2, C: 3 };
    var levelRanks = { X: 1, Y: 2, Z: 3 };

    var colmeiaMatch = norm.match(/(?:BLOCO\s+)?([ABC])[\s\-]*(?:COLMEIA\s*)?([XYZ])[\s\-]*(\d{1,2})\b/);
    if (colmeiaMatch) {
      var blk = colmeiaMatch[1];
      var lvl = colmeiaMatch[2];
      var colNum = parseInt(colmeiaMatch[3], 10);
      var colPadded = (colNum < 10 ? '0' : '') + colNum;
      return {
        groupRank: blockRanks[blk],
        col: colNum,
        levelRank: levelRanks[lvl],
        numericTuple: [blockRanks[blk], colNum, levelRanks[lvl]],
        sectionKey: 'BLOCO_' + blk,
        sectionLabel: 'Bloco ' + blk + ' (Colmeias)',
        label: blk + lvl + '-' + colPadded,
        raw: rawStr
      };
    }

    var sacoMatch = norm.match(/\bSACOS?\s*[-#:]?\s*(\d{1,3})\b/);
    if (sacoMatch) {
      var sacoNum = parseInt(sacoMatch[1], 10);
      return {
        groupRank: 4,
        col: sacoNum,
        levelRank: 0,
        numericTuple: [4, sacoNum, 0],
        sectionKey: 'SACOS',
        sectionLabel: 'Sacos (Estoque Fechado)',
        label: 'Saco ' + sacoNum,
        raw: rawStr
      };
    }

    var genericBlockMatch = norm.match(/\bBLOCO\s+([ABC])(?:\s*[-:]?\s*(\d{1,2}))?\b/);
    if (genericBlockMatch) {
      var gBlk = genericBlockMatch[1];
      var gCol = genericBlockMatch[2] ? parseInt(genericBlockMatch[2], 10) : 999;
      return {
        groupRank: blockRanks[gBlk],
        col: gCol,
        levelRank: 9,
        numericTuple: [blockRanks[gBlk], gCol, 9],
        sectionKey: 'BLOCO_' + gBlk,
        sectionLabel: 'Bloco ' + gBlk + ' (Colmeias)',
        label: rawStr,
        raw: rawStr
      };
    }

    return {
      groupRank: 50,
      col: 999,
      levelRank: 9,
      numericTuple: [50, 999, 9],
      sectionKey: 'OUTROS_LOCAIS',
      sectionLabel: 'Outros Endereços',
      label: rawStr,
      raw: rawStr
    };
  }

  /**
   * Compares two address sort keys in physical warehouse walking order.
   * @param {object} a
   * @param {object} b
   * @returns {number}
   */
  function compareSortKeys(a, b) {
    if (a.groupRank !== b.groupRank) return a.groupRank - b.groupRank;
    if (a.col !== b.col) return a.col - b.col;
    if (a.levelRank !== b.levelRank) return a.levelRank - b.levelRank;
    return String(a.raw || '').localeCompare(String(b.raw || ''), 'pt-BR');
  }

  /**
   * Checks whether a line is pure price/noise/footer/separator text from Dapic.
   * @param {string} line
   * @returns {boolean}
   */
  function isNoiseOrWrappedPriceLine(line) {
    var trimmed = line.trim();
    if (!trimmed) return true;
    if (/^[•·*\-–—]?\s*R\$?\s*\d{1,3}(?:\.\d{3})*(?:,\d{2})?\s*$/i.test(trimmed)) return true;
    if (/^[\-_=*•·]{3,}$/.test(trimmed)) return true;
    if (/^(?:Novo Pedido|Cliente:|Endere[çc]o:|Itens\b|Valor Total:|Forma de Pagamento:|Troco para:|O c[oó]digo do seu pedido|Estoque_fabrica)/i.test(trimmed)) {
      return true;
    }
    return false;
  }

  /**
   * Parses the item descriptor string after qty and ref, extracting model, color, and size.
   * @param {string} descriptorRaw
   * @returns {{ model: string, color: string, size: string }}
   */
  function splitModelColorSize(descriptorRaw) {
    var cleaned = descriptorRaw
      .replace(/(?:\s*[-–—•·]\s*|\s+)R\$?\s*\d{1,3}(?:\.\d{3})*(?:,\d{2})?\s*$/i, '')
      .replace(/(?:\s*[-–—•·]\s*|\s+)R\$?\s*\d+(?:[.,]\d{2})?\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();

    var parts = cleaned.split(/\s+[-–—]\s+/).map(function (p) { return p.trim(); }).filter(Boolean);
    var canonicalSizes = ['PP', 'P', 'M', 'G', 'GG', 'XG', 'XXG', 'G1', 'G2', 'G3', 'U', 'UN', 'UNICO', 'ÚNICO'];

    if (parts.length >= 3) {
      var size = parts[parts.length - 1].toUpperCase();
      var color = parts[parts.length - 2].toUpperCase();
      var model = parts.slice(0, parts.length - 2).join(' - ').toUpperCase();
      return { model: model, color: color, size: size };
    }

    if (parts.length === 2) {
      var maybeSize = normalizeText(parts[1]);
      if (canonicalSizes.indexOf(maybeSize) >= 0) {
        return { model: parts[0].toUpperCase(), color: 'ÚNICA', size: parts[1].toUpperCase() };
      }
      return { model: parts[0].toUpperCase(), color: parts[1].toUpperCase(), size: 'U' };
    }

    return { model: cleaned.toUpperCase(), color: 'ÚNICA', size: 'U' };
  }

  /**
   * Builds grouped model cards from deduplicated SKU items.
   * @param {Array<object>} items
   * @returns {Array<object>}
   */
  function groupItemsByModel(items) {
    var modelOrder = [];
    var modelMap = Object.create(null);

    items.forEach(function (item) {
      var modelKey = (item.ref || 'NOREF') + '::' + item.modelNorm;
      var group = modelMap[modelKey];
      if (!group) {
        group = {
          modelKey: modelKey,
          ref: item.ref,
          model: item.model,
          modelNorm: item.modelNorm,
          category: detectGarmentCategory(item.model),
          totalQty: 0,
          sizeSet: Object.create(null),
          colorOrder: [],
          colorMap: Object.create(null)
        };
        modelMap[modelKey] = group;
        modelOrder.push(group);
      }

      group.totalQty += item.qty;
      group.sizeSet[item.size] = true;

      var colorGroup = group.colorMap[item.colorNorm];
      if (!colorGroup) {
        colorGroup = {
          color: item.color,
          colorNorm: item.colorNorm,
          totalQty: 0,
          bySize: Object.create(null)
        };
        group.colorMap[item.colorNorm] = colorGroup;
        group.colorOrder.push(colorGroup);
      }

      colorGroup.totalQty += item.qty;
      colorGroup.bySize[item.size] = {
        qty: item.qty,
        skuKey: item.skuKey
      };
    });

    return modelOrder.map(function (group) {
      var sizes = Object.keys(group.sizeSet).sort(function (a, b) {
        var diff = getSizeRank(a) - getSizeRank(b);
        return diff !== 0 ? diff : a.localeCompare(b, 'pt-BR');
      });

      return {
        modelKey: group.modelKey,
        ref: group.ref,
        model: group.model,
        modelNorm: group.modelNorm,
        category: group.category,
        totalQty: group.totalQty,
        sizes: sizes,
        colors: group.colorOrder
      };
    });
  }

  /**
   * Parses raw Dapic order text into clean metadata, deduplicated SKU items, and model groups.
   * Handles NBSP spaces, `R$` or `R ` prices, wrapped price lines, leading-zero refs, and multi-word colors.
   * @param {string} rawText
   * @returns {object}
   */
  function parseDapicOrder(rawText) {
    var cleanRaw = String(rawText == null ? '' : rawText)
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/[\u00A0\u200B\uFEFF]/g, ' ');

    var orderCodeMatch = cleanRaw.match(/(?:c[oó]digo\s+do\s+(?:seu\s+)?pedido\s*(?:[eé]\s*)?:?\s*#?\s*|pedido\s*#?\s*:\s*|pedido\s*#\s*)(\d{2,10})/i);
    var orderCode = orderCodeMatch ? orderCodeMatch[1].trim() : '';

    var clientMatch = cleanRaw.match(/^Cliente:\s*(.+)$/im);
    var clientRaw = clientMatch ? clientMatch[1].replace(/\s+/g, ' ').trim() : '';
    var client = clientRaw.replace(/\s*\(\(?[\d\s()+-]*\d{4}.*$/, '').replace(/\s*\([^)]*@[^)]*\)\s*$/, '').trim() || clientRaw;

    var addressMatch = cleanRaw.match(/^Endere[çc]o:\s*(.+)$/im);
    var address = addressMatch ? addressMatch[1].replace(/\s+/g, ' ').trim() : '';
    var cityState = '';
    if (address) {
      var cityMatch = address.match(/(?:\d{5}-?\d{3}\s*[-–]\s*)?([^,\-–]+?\s*[-–]\s*[A-Z]{2})\s*$/i);
      if (cityMatch) {
        cityState = cityMatch[1].replace(/\s+/g, ' ').trim();
      }
    }

    var paymentMatch = cleanRaw.match(/^Forma\s+de\s+Pagamento:\s*(.+)$/im);
    var paymentMethod = paymentMatch ? paymentMatch[1].replace(/\s+/g, ' ').trim() : '';

    var totalValMatch = cleanRaw.match(/^Valor\s+Total:\s*(.+)$/im);
    var totalValue = totalValMatch ? totalValMatch[1].replace(/\s+/g, ' ').trim() : '';

    var lines = cleanRaw.split('\n');
    var items = [];
    var skuIndex = Object.create(null);
    var unparsedLines = [];
    var totalPieces = 0;

    var itemRegexWithParenRef = /^[•·*\-]?\s*(\d+)\s*[xX]\s*\(\s*ref\s*:\s*([^)]+?)\s*\)\s*(.+?)\s*$/i;
    var itemRegexLooseRef = /^[•·*\-]?\s*(\d+)\s*[xX]\s+ref\s*:\s*(\S+)\s+(.+?)\s*$/i;

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].replace(/\s+/g, ' ').trim();
      if (!line || isNoiseOrWrappedPriceLine(line)) continue;

      var match = line.match(itemRegexWithParenRef) || line.match(itemRegexLooseRef);
      if (!match) {
        if (/^\d+\s*[xX]\b/i.test(line)) {
          unparsedLines.push(line);
        }
        continue;
      }

      var qty = parseInt(match[1], 10);
      if (!qty || qty <= 0) continue;

      var ref = match[2].trim();
      var parts = splitModelColorSize(match[3]);
      var modelNorm = normalizeText(parts.model);
      var colorNorm = normalizeText(parts.color);
      var sizeNorm = normalizeText(parts.size);
      var skuKey = (ref || 'NOREF') + '|' + modelNorm + '|' + colorNorm + '|' + sizeNorm;

      totalPieces += qty;

      if (skuIndex[skuKey] !== undefined) {
        items[skuIndex[skuKey]].qty += qty;
      } else {
        skuIndex[skuKey] = items.length;
        items.push({
          skuKey: skuKey,
          qty: qty,
          ref: ref,
          model: parts.model,
          modelNorm: modelNorm,
          color: parts.color,
          colorNorm: colorNorm,
          size: parts.size,
          sizeNorm: sizeNorm
        });
      }
    }

    var models = groupItemsByModel(items);

    return {
      orderCode: orderCode,
      client: client,
      clientRaw: clientRaw,
      address: address,
      cityState: cityState,
      paymentMethod: paymentMethod,
      totalValue: totalValue,
      totalPieces: totalPieces,
      modelsCount: models.length,
      skuCount: items.length,
      items: items,
      models: models,
      unparsedLines: unparsedLines
    };
  }

  /**
   * Loads persisted stock records safely from localStorage or attached bridge.
   * @returns {Array<object>}
   */
  function loadStockRecords() {
    if (root.JOELIK_STOCK_BRIDGE && typeof root.JOELIK_STOCK_BRIDGE.getRecords === 'function') {
      var bridged = root.JOELIK_STOCK_BRIDGE.getRecords();
      if (Array.isArray(bridged)) return bridged;
    }

    if (typeof localStorage === 'undefined') return [];
    try {
      var raw = localStorage.getItem(STOCK_STORAGE_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
      if (parsed && Array.isArray(parsed.records)) return parsed.records;
      if (parsed && Array.isArray(parsed.items)) return parsed.items;
      if (parsed && Array.isArray(parsed.slots)) return parsed.slots;
      return [];
    } catch (_) {
      return [];
    }
  }

  /**
   * Flattens flat or container-based stock records into normalized slot-item pairs.
   * @param {Array<object>|object} stockRecords
   * @returns {Array<object>}
   */
  function flattenStockEntries(stockRecords) {
    var list = Array.isArray(stockRecords)
      ? stockRecords
      : (stockRecords && (stockRecords.records || stockRecords.items || stockRecords.slots)) || [];
    if (!Array.isArray(list)) return [];

    var entries = [];
    list.forEach(function (rec) {
      if (!rec || typeof rec !== 'object') return;
      var addr = rec.address || rec.local || rec.endereco || rec.codigo || rec.posicao || rec.colmeia || '';
      if (Array.isArray(rec.items) && rec.items.length > 0) {
        rec.items.forEach(function (sub) {
          if (!sub || typeof sub !== 'object') return;
          entries.push({
            address: sub.address || addr,
            ref: sub.ref || sub.referencia || '',
            model: sub.model || sub.modelo || sub.nome || '',
            qty: sub.qty !== undefined ? sub.qty : (sub.qtd !== undefined ? sub.qtd : sub.quantidade),
            color: sub.color || sub.cor || ''
          });
        });
      } else {
        entries.push({
          address: addr,
          ref: rec.ref || rec.referencia || '',
          model: rec.model || rec.modelo || rec.nome || '',
          qty: rec.qty !== undefined ? rec.qty : (rec.qtd !== undefined ? rec.qtd : (rec.quantidade !== undefined ? rec.quantidade : rec.total)),
          color: rec.color || rec.cor || ''
        });
      }
    });
    return entries;
  }

  /**
   * Checks whether two reference codes match (exact or equivalent numeric ref).
   * @param {string} refA
   * @param {string} refB
   * @returns {boolean}
   */
  function refsMatch(refA, refB) {
    var a = normalizeText(refA);
    var b = normalizeText(refB);
    if (!a || !b) return false;
    if (a === b) return true;
    if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
      return Number(a) === Number(b);
    }
    return false;
  }

  /**
   * Resolves all physical Colmeia/Saco locations matching a parsed model group.
   * @param {object} modelGroup
   * @param {Array<object>} [stockRecords]
   * @returns {Array<{ address: string, sortKey: object, qty: number|null, matchBy: string }>}
   */
  function resolveStockLocations(modelGroup, stockRecords) {
    if (!modelGroup) return [];

    if (!stockRecords && root.JOELIK_STOCK_BRIDGE && typeof root.JOELIK_STOCK_BRIDGE.findLocations === 'function') {
      var bridgeHits = root.JOELIK_STOCK_BRIDGE.findLocations({
        ref: modelGroup.ref,
        model: modelGroup.model
      });
      if (Array.isArray(bridgeHits) && bridgeHits.length > 0) {
        return bridgeHits.map(function (hit) {
          var addrStr = hit.address || hit.local || hit.label || '';
          var sk = parseAddressSortKey(addrStr);
          return {
            address: sk.label || addrStr,
            sortKey: sk,
            qty: typeof hit.qty === 'number' ? hit.qty : null,
            matchBy: hit.matchBy || 'bridge'
          };
        }).sort(function (a, b) {
          return compareSortKeys(a.sortKey, b.sortKey);
        });
      }
    }

    var entries = flattenStockEntries(stockRecords || []);
    if (entries.length === 0) return [];

    var targetModelNorm = modelGroup.modelNorm || normalizeText(modelGroup.model);
    var byAddress = Object.create(null);

    entries.forEach(function (entry) {
      var addrRaw = String(entry.address || '').trim();
      if (!addrRaw) return;

      var entryModelNorm = normalizeText(entry.model);
      var byRef = refsMatch(modelGroup.ref, entry.ref);
      var byModel = Boolean(entryModelNorm && targetModelNorm && entryModelNorm === targetModelNorm);

      if (!byRef && !byModel) return;

      var sk = parseAddressSortKey(addrRaw);
      var addrKey = normalizeText(sk.label || addrRaw);
      if (!byAddress[addrKey]) {
        byAddress[addrKey] = {
          address: sk.label || addrRaw,
          sortKey: sk,
          qty: null,
          matchBy: byRef ? 'ref' : 'model'
        };
      }

      if (typeof entry.qty === 'number' && !isNaN(entry.qty)) {
        byAddress[addrKey].qty = (byAddress[addrKey].qty || 0) + entry.qty;
      }
    });

    return Object.keys(byAddress).map(function (k) {
      return byAddress[k];
    }).sort(function (a, b) {
      return compareSortKeys(a.sortKey, b.sortKey);
    });
  }

  /**
   * Builds the warehouse picking route ordered by physical Bloco/Colmeia/Saco address,
   * falling back to garment category grouping for unlocated models.
   * @param {object} parsedOrder
   * @param {Array<object>} [stockRecords]
   * @returns {{ sections: Array<object>, flatModels: Array<object>, linkedModelsCount: number, totalModelsCount: number, hasStockData: boolean }}
   */
  function buildPickingRoute(parsedOrder, stockRecords) {
    if (!parsedOrder || !Array.isArray(parsedOrder.models) || parsedOrder.models.length === 0) {
      return {
        sections: [],
        flatModels: [],
        linkedModelsCount: 0,
        totalModelsCount: 0,
        hasStockData: Boolean(stockRecords && stockRecords.length > 0)
      };
    }

    var records = stockRecords !== undefined ? stockRecords : loadStockRecords();
    var hasStockData = Array.isArray(records) ? records.length > 0 : Boolean(records);
    var linkedModelsCount = 0;

    var decorated = parsedOrder.models.map(function (m) {
      var locations = resolveStockLocations(m, records);
      var primary = locations.length > 0 ? locations[0] : null;
      var category = m.category || detectGarmentCategory(m.model);
      var sortKey;
      var sectionKey;
      var sectionLabel;
      var isLocated = false;

      if (primary) {
        linkedModelsCount += 1;
        isLocated = true;
        sortKey = primary.sortKey;
        sectionKey = sortKey.sectionKey;
        sectionLabel = sortKey.sectionLabel;
      } else {
        sortKey = {
          groupRank: 100,
          col: 999,
          levelRank: 9,
          raw: m.model
        };
        sectionKey = 'CAT_' + normalizeText(category).replace(/[^A-Z0-9]+/g, '_');
        sectionLabel = hasStockData
          ? category + ' (Sem endereço no estoque)'
          : category;
      }

      return {
        modelKey: m.modelKey,
        ref: m.ref,
        model: m.model,
        modelNorm: m.modelNorm,
        category: category,
        totalQty: m.totalQty,
        sizes: m.sizes,
        colors: m.colors,
        locations: locations,
        primaryLocation: primary,
        isLocated: isLocated,
        sortKey: sortKey,
        sectionKey: sectionKey,
        sectionLabel: sectionLabel
      };
    });

    decorated.sort(function (a, b) {
      var skDiff = compareSortKeys(a.sortKey, b.sortKey);
      if (skDiff !== 0) return skDiff;
      var catDiff = a.category.localeCompare(b.category, 'pt-BR');
      if (catDiff !== 0) return catDiff;
      return a.model.localeCompare(b.model, 'pt-BR');
    });

    var sectionOrder = [];
    var sectionMap = Object.create(null);

    decorated.forEach(function (item) {
      var sec = sectionMap[item.sectionKey];
      if (!sec) {
        sec = {
          sectionKey: item.sectionKey,
          sectionLabel: item.sectionLabel,
          isLocated: item.isLocated,
          groupRank: item.sortKey.groupRank,
          totalQty: 0,
          models: []
        };
        sectionMap[item.sectionKey] = sec;
        sectionOrder.push(sec);
      }
      sec.totalQty += item.totalQty;
      sec.models.push(item);
    });

    sectionOrder.sort(function (a, b) {
      if (a.groupRank !== b.groupRank) return a.groupRank - b.groupRank;
      return a.sectionLabel.localeCompare(b.sectionLabel, 'pt-BR');
    });

    return {
      sections: sectionOrder,
      flatModels: decorated,
      linkedModelsCount: linkedModelsCount,
      totalModelsCount: decorated.length,
      hasStockData: hasStockData
    };
  }

  /**
   * Formats cleaned order lines without prices, totals, headers, or footer clutter.
   * @param {object} parsedOrder
   * @returns {string}
   */
  function formatCleanLines(parsedOrder) {
    if (!parsedOrder || !Array.isArray(parsedOrder.items) || parsedOrder.items.length === 0) {
      return '';
    }
    return parsedOrder.items.map(function (item) {
      var refPart = item.ref ? ' (ref: ' + item.ref + ') ' : ' ';
      return item.qty + 'X' + refPart + item.model + ' - ' + item.color + ' - ' + item.size;
    }).join('\n');
  }

  /**
   * Resolves a color dot hex code from JOELIK_DATA swatches or fallback map.
   * @param {string} colorName
   * @returns {string}
   */
  function getColorHex(colorName) {
    var norm = normalizeText(colorName);
    if (root.JOELIK_DATA && Array.isArray(root.JOELIK_DATA.COLOR_SWATCHES)) {
      var swatches = root.JOELIK_DATA.COLOR_SWATCHES;
      for (var i = 0; i < swatches.length; i++) {
        if (normalizeText(swatches[i].name) === norm) {
          return swatches[i].hex;
        }
      }
    }
    return COLOR_HEX_FALLBACK[norm] || '#9ca3af';
  }

  // ==================== Browser Workbench UI ====================
  var uiState = {
    rawText: '',
    parsedOrder: null,
    checkedSkus: Object.create(null),
    collapsedInput: false,
    viewMode: 'byModel',
    filterTab: 'all',
    searchQuery: '',
    route: null
  };

  function persistUiState() {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(DAPIC_ORDER_STORAGE_KEY, JSON.stringify({
        rawText: uiState.rawText,
        parsedOrder: uiState.parsedOrder,
        checkedSkus: uiState.checkedSkus,
        collapsedInput: uiState.collapsedInput,
        viewMode: uiState.viewMode,
        filterTab: uiState.filterTab,
        searchQuery: uiState.searchQuery
      }));
    } catch (_) {
      // Ignore storage quota issues
    }
  }

  function restoreUiState() {
    if (typeof localStorage === 'undefined') return;
    try {
      var raw = localStorage.getItem(DAPIC_ORDER_STORAGE_KEY);
      if (!raw) return;
      var saved = JSON.parse(raw);
      if (!saved || typeof saved !== 'object') return;
      uiState.rawText = typeof saved.rawText === 'string' ? saved.rawText : '';
      uiState.parsedOrder = saved.parsedOrder && Array.isArray(saved.parsedOrder.items) ? saved.parsedOrder : null;
      uiState.checkedSkus = saved.checkedSkus && typeof saved.checkedSkus === 'object' ? saved.checkedSkus : Object.create(null);
      uiState.collapsedInput = Boolean(saved.collapsedInput && uiState.parsedOrder);
      uiState.viewMode = saved.viewMode === 'cleanList' ? 'cleanList' : 'byModel';
      uiState.filterTab = (saved.filterTab === 'pending' || saved.filterTab === 'done') ? saved.filterTab : 'all';
      uiState.searchQuery = typeof saved.searchQuery === 'string' ? saved.searchQuery : '';
    } catch (_) {
      // Ignore corrupt storage
    }
  }

  function showDapicToast(msg) {
    if (typeof document === 'undefined') return;
    var toast = document.getElementById('toast');
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.remove('hidden');
    clearTimeout(showDapicToast._timer);
    showDapicToast._timer = setTimeout(function () {
      toast.classList.add('hidden');
    }, 2400);
  }

  function recomputeRoute() {
    var records = loadStockRecords();
    uiState.route = buildPickingRoute(uiState.parsedOrder, records);
  }

  function getProgressStats() {
    var order = uiState.parsedOrder;
    if (!order || !Array.isArray(order.items) || order.items.length === 0) {
      return { totalPieces: 0, pickedPieces: 0, remainingPieces: 0, percent: 0 };
    }
    var pickedPieces = 0;
    order.items.forEach(function (item) {
      if (uiState.checkedSkus[item.skuKey]) {
        pickedPieces += item.qty;
      }
    });
    var total = order.totalPieces || 0;
    var percent = total > 0 ? Math.round((pickedPieces / total) * 100) : 0;
    return {
      totalPieces: total,
      pickedPieces: pickedPieces,
      remainingPieces: Math.max(0, total - pickedPieces),
      percent: percent
    };
  }

  function updateNavBadge(stats) {
    var badge = document.getElementById('dapicNavBadge');
    if (!badge) return;
    if (!uiState.parsedOrder || stats.remainingPieces <= 0) {
      badge.classList.add('hidden');
      badge.textContent = '0';
      return;
    }
    badge.textContent = String(stats.remainingPieces);
    badge.classList.remove('hidden');
  }

  function setSkusChecked(skuKeys, checked) {
    skuKeys.forEach(function (key) {
      if (checked) {
        uiState.checkedSkus[key] = true;
      } else {
        delete uiState.checkedSkus[key];
      }
    });
    persistUiState();
    renderWorkbench();
  }

  function collectModelSkuKeys(model) {
    var keys = [];
    model.colors.forEach(function (c) {
      model.sizes.forEach(function (sz) {
        if (c.bySize[sz]) {
          keys.push(c.bySize[sz].skuKey);
        }
      });
    });
    return keys;
  }

  function collectColorSkuKeys(model, colorGroup) {
    var keys = [];
    model.sizes.forEach(function (sz) {
      if (colorGroup.bySize[sz]) {
        keys.push(colorGroup.bySize[sz].skuKey);
      }
    });
    return keys;
  }

  function getModelPickState(model) {
    var picked = 0;
    var keys = collectModelSkuKeys(model);
    var checkedSkusCount = 0;
    model.colors.forEach(function (c) {
      model.sizes.forEach(function (sz) {
        var cell = c.bySize[sz];
        if (cell && uiState.checkedSkus[cell.skuKey]) {
          picked += cell.qty;
          checkedSkusCount += 1;
        }
      });
    });
    return {
      pickedPieces: picked,
      totalPieces: model.totalQty,
      allChecked: keys.length > 0 && checkedSkusCount === keys.length,
      hasPending: checkedSkusCount < keys.length
    };
  }

  function matchesSearchQuery(model, queryNorm) {
    if (!queryNorm) return true;
    if (normalizeText(model.model).indexOf(queryNorm) >= 0) return true;
    if (normalizeText(model.ref).indexOf(queryNorm) >= 0) return true;
    for (var i = 0; i < model.locations.length; i++) {
      if (normalizeText(model.locations[i].address).indexOf(queryNorm) >= 0) return true;
    }
    for (var j = 0; j < model.colors.length; j++) {
      if (normalizeText(model.colors[j].color).indexOf(queryNorm) >= 0) return true;
    }
    return false;
  }

  function renderOrderStrip(stats) {
    var strip = document.getElementById('dapicOrderStrip');
    if (!strip) return;

    var order = uiState.parsedOrder;
    if (!order || order.items.length === 0) {
      strip.classList.add('hidden');
      return;
    }

    strip.classList.remove('hidden');

    var badgeEl = document.getElementById('dapicOrderBadge');
    var metaEl = document.getElementById('dapicOrderMeta');
    var totalsEl = document.getElementById('dapicOrderTotals');
    var stockEl = document.getElementById('dapicStockStatus');
    var progTextEl = document.getElementById('dapicProgressText');
    var progFillEl = document.getElementById('dapicProgressFill');

    if (badgeEl) {
      badgeEl.textContent = order.orderCode ? 'Pedido #' + order.orderCode : 'Pedido Dapic';
    }
    if (metaEl) {
      var metaParts = [];
      if (order.client) metaParts.push(order.client);
      if (order.cityState) metaParts.push(order.cityState);
      if (order.paymentMethod) metaParts.push(order.paymentMethod);
      metaEl.textContent = metaParts.join(' · ') || 'Pedido sem dados de cliente';
    }
    if (totalsEl) {
      totalsEl.textContent = order.totalPieces + ' ' + (order.totalPieces === 1 ? 'peça' : 'peças') +
        ' · ' + order.modelsCount + ' ' + (order.modelsCount === 1 ? 'modelo' : 'modelos');
    }
    if (stockEl && uiState.route) {
      stockEl.className = 'dapic-stock-pill';
      if (uiState.route.linkedModelsCount > 0) {
        stockEl.classList.add('linked');
        stockEl.textContent = '📍 Estoque vinculado: ' + uiState.route.linkedModelsCount + '/' + uiState.route.totalModelsCount + ' modelos';
      } else {
        stockEl.classList.add('fallback');
        stockEl.textContent = 'Colmeias ainda sem vínculo — ordenado por categoria';
      }
    }
    if (progTextEl) {
      progTextEl.textContent = 'Separadas: ' + stats.pickedPieces + ' / ' + stats.totalPieces + ' peças (' + stats.percent + '%)';
    }
    if (progFillEl) {
      progFillEl.style.width = stats.percent + '%';
      progFillEl.classList.toggle('complete', stats.percent === 100 && stats.totalPieces > 0);
    }
  }

  function renderGroupedView(groupedEl) {
    var order = uiState.parsedOrder;
    if (!order || order.items.length === 0) {
      groupedEl.innerHTML =
        '<div class="dapic-empty-state">' +
        '  <span class="dapic-empty-icon">📋</span>' +
        '  <strong>Nenhum pedido carregado ainda</strong>' +
        '  <p>Cole o pedido copiado do Dapic acima e clique em <strong>Organizar Separação</strong> para limpar preços, agrupar cores e ordenar a bancada.</p>' +
        '</div>';
      return;
    }

    var route = uiState.route || { sections: [] };
    var queryNorm = normalizeText(uiState.searchQuery);
    var html = [];
    var visibleModels = 0;

    route.sections.forEach(function (sec) {
      var filteredModels = sec.models.filter(function (m) {
        if (!matchesSearchQuery(m, queryNorm)) return false;
        var st = getModelPickState(m);
        if (uiState.filterTab === 'pending') return st.hasPending;
        if (uiState.filterTab === 'done') return st.allChecked;
        return true;
      });

      if (filteredModels.length === 0) return;

      var secTotalQty = filteredModels.reduce(function (acc, m) { return acc + m.totalQty; }, 0);
      html.push('<div class="dapic-route-section">');
      html.push(
        '<div class="dapic-section-header">' +
        '  <span class="dapic-section-title">' + (sec.isLocated ? '📍 ' : '🏷️ ') + escapeHtml(sec.sectionLabel) + '</span>' +
        '  <span class="dapic-section-count">' + filteredModels.length + ' ' + (filteredModels.length === 1 ? 'modelo' : 'modelos') + ' · ' + secTotalQty + ' pçs</span>' +
        '</div>'
      );

      filteredModels.forEach(function (m) {
        visibleModels += 1;
        var st = getModelPickState(m);
        var locHtml = '';
        if (m.locations.length > 0) {
          locHtml = m.locations.map(function (loc, idx) {
            var extraQty = loc.qty !== null ? ' (' + loc.qty + ' pçs est.)' : '';
            return '<span class="dapic-loc-pill ' + (idx === 0 ? 'primary' : 'secondary') + '">📍 ' + escapeHtml(loc.address) + escapeHtml(extraQty) + '</span>';
          }).join('');
        } else {
          locHtml = '<span class="dapic-loc-pill unlocated">Sem colmeia</span>';
        }

        html.push('<article class="dapic-model-card' + (st.allChecked ? ' model-done' : '') + '">');
        html.push(
          '<div class="dapic-model-head">' +
          '  <div class="dapic-model-title-wrap">' +
          '    <div class="dapic-loc-list">' + locHtml + '</div>' +
          '    <div class="dapic-model-identity">' +
          '      <h3 class="dapic-model-name">' + escapeHtml(m.model) + '</h3>' +
          (m.ref ? '      <span class="dapic-ref-badge">ref: ' + escapeHtml(m.ref) + '</span>' : '') +
          '    </div>' +
          '  </div>' +
          '  <div class="dapic-model-actions">' +
          '    <span class="dapic-model-qty-badge">' + st.pickedPieces + '/' + m.totalQty + ' pçs</span>' +
          '    <button type="button" class="btn btn-sm ' + (st.allChecked ? 'btn-ghost' : 'btn-outline') + ' dapic-toggle-model-btn" data-model-key="' + escapeHtml(m.modelKey) + '">' +
          (st.allChecked ? 'Desmarcar' : '✓ Separar modelo') +
          '    </button>' +
          '  </div>' +
          '</div>'
        );

        html.push('<div class="table-scroll"><table class="dapic-matrix-table"><thead><tr>');
        html.push('<th class="dapic-col-check"></th><th class="dapic-col-color">Cor</th>');
        m.sizes.forEach(function (sz) {
          html.push('<th class="dapic-col-size">' + escapeHtml(sz) + '</th>');
        });
        html.push('<th class="dapic-col-total">Total</th></tr></thead><tbody>');

        m.colors.forEach(function (c) {
          var colorSkus = collectColorSkuKeys(m, c);
          var colorPickedPieces = 0;
          var colorCheckedCount = 0;
          colorSkus.forEach(function (k) {
            if (uiState.checkedSkus[k]) {
              colorCheckedCount += 1;
            }
          });
          m.sizes.forEach(function (sz) {
            var cell = c.bySize[sz];
            if (cell && uiState.checkedSkus[cell.skuKey]) {
              colorPickedPieces += cell.qty;
            }
          });
          var colorDone = colorSkus.length > 0 && colorCheckedCount === colorSkus.length;
          var hex = getColorHex(c.color);

          html.push('<tr class="' + (colorDone ? 'color-done' : '') + '">');
          html.push(
            '<td class="dapic-col-check">' +
            '  <input type="checkbox" class="dapic-color-check" data-model-key="' + escapeHtml(m.modelKey) + '" data-color-norm="' + escapeHtml(c.colorNorm) + '"' + (colorDone ? ' checked' : '') + ' aria-label="Marcar cor ' + escapeHtml(c.color) + '">' +
            '</td>'
          );
          html.push(
            '<td class="dapic-col-color">' +
            '  <span class="dapic-color-dot" style="background:' + escapeHtml(hex) + '"></span>' +
            '  <span class="dapic-color-name">' + escapeHtml(c.color) + '</span>' +
            '</td>'
          );

          m.sizes.forEach(function (sz) {
            var cell = c.bySize[sz];
            if (!cell) {
              html.push('<td class="dapic-col-size"><span class="dapic-size-empty">—</span></td>');
              return;
            }
            var isDone = Boolean(uiState.checkedSkus[cell.skuKey]);
            html.push(
              '<td class="dapic-col-size">' +
              '  <button type="button" class="dapic-size-pill' + (isDone ? ' checked' : '') + '" data-sku-key="' + escapeHtml(cell.skuKey) + '" title="' + escapeHtml(c.color + ' · ' + sz) + '">' +
              cell.qty +
              '  </button>' +
              '</td>'
            );
          });

          html.push('<td class="dapic-col-total"><span class="dapic-row-total">' + colorPickedPieces + '/' + c.totalQty + '</span></td>');
          html.push('</tr>');
        });

        html.push('</tbody></table></div></article>');
      });

      html.push('</div>');
    });

    if (visibleModels === 0) {
      groupedEl.innerHTML =
        '<div class="dapic-empty-state">' +
        '  <span class="dapic-empty-icon">🔍</span>' +
        '  <strong>Nenhum modelo encontrado neste filtro</strong>' +
        '  <p>Tente limpar a busca ou trocar entre Todos / Faltam / Separados.</p>' +
        '</div>';
      return;
    }

    groupedEl.innerHTML = html.join('');
  }

  function renderCleanListView(cleanEl) {
    var order = uiState.parsedOrder;
    if (!order || order.items.length === 0) {
      cleanEl.innerHTML = '';
      return;
    }

    var route = uiState.route || { flatModels: [] };
    var modelLocMap = Object.create(null);
    route.flatModels.forEach(function (m) {
      modelLocMap[m.modelKey] = m.locations;
    });

    var queryNorm = normalizeText(uiState.searchQuery);
    var orderedItems = [];

    if (route.flatModels.length > 0) {
      route.flatModels.forEach(function (m) {
        m.colors.forEach(function (c) {
          m.sizes.forEach(function (sz) {
            var cell = c.bySize[sz];
            if (!cell) return;
            orderedItems.push({
              skuKey: cell.skuKey,
              qty: cell.qty,
              ref: m.ref,
              model: m.model,
              color: c.color,
              size: sz,
              locations: m.locations
            });
          });
        });
      });
    } else {
      order.items.forEach(function (it) {
        orderedItems.push({
          skuKey: it.skuKey,
          qty: it.qty,
          ref: it.ref,
          model: it.model,
          color: it.color,
          size: it.size,
          locations: []
        });
      });
    }

    var filtered = orderedItems.filter(function (it) {
      var isDone = Boolean(uiState.checkedSkus[it.skuKey]);
      if (uiState.filterTab === 'pending' && isDone) return false;
      if (uiState.filterTab === 'done' && !isDone) return false;
      if (queryNorm) {
        var hay = normalizeText(it.ref + ' ' + it.model + ' ' + it.color + ' ' + it.size);
        var locStr = it.locations.map(function (l) { return l.address; }).join(' ');
        if (hay.indexOf(queryNorm) < 0 && normalizeText(locStr).indexOf(queryNorm) < 0) {
          return false;
        }
      }
      return true;
    });

    if (filtered.length === 0) {
      cleanEl.innerHTML =
        '<div class="dapic-empty-state">' +
        '  <span class="dapic-empty-icon">🔍</span>' +
        '  <strong>Nenhuma linha encontrada neste filtro</strong>' +
        '</div>';
      return;
    }

    var rowsHtml = filtered.map(function (it) {
      var isDone = Boolean(uiState.checkedSkus[it.skuKey]);
      var refText = it.ref ? ' (ref: ' + escapeHtml(it.ref) + ') ' : ' ';
      var locBadge = it.locations.length > 0
        ? '<span class="dapic-loc-pill primary">📍 ' + escapeHtml(it.locations[0].address) + '</span>'
        : '';

      return (
        '<label class="dapic-clean-row' + (isDone ? ' checked' : '') + '">' +
        '  <input type="checkbox" class="dapic-clean-check" data-sku-key="' + escapeHtml(it.skuKey) + '"' + (isDone ? ' checked' : '') + '>' +
        '  <span class="dapic-clean-text"><strong>' + it.qty + 'X</strong>' + refText + escapeHtml(it.model) + ' - ' + escapeHtml(it.color) + ' - ' + escapeHtml(it.size) + '</span>' +
        locBadge +
        '</label>'
      );
    }).join('');

    cleanEl.innerHTML = '<div class="dapic-clean-list">' + rowsHtml + '</div>';
  }

  function renderWorkbench() {
    if (typeof document === 'undefined') return;
    if (!document.getElementById('module-dapic')) return;

    recomputeRoute();
    var stats = getProgressStats();
    updateNavBadge(stats);
    renderOrderStrip(stats);

    var inputBody = document.getElementById('dapicInputBody');
    var toggleBtn = document.getElementById('btnToggleDapicInput');
    if (inputBody) {
      inputBody.classList.toggle('hidden', uiState.collapsedInput && Boolean(uiState.parsedOrder));
    }
    if (toggleBtn) {
      var hasOrder = Boolean(uiState.parsedOrder && uiState.parsedOrder.items.length > 0);
      toggleBtn.classList.toggle('hidden', !hasOrder);
      toggleBtn.textContent = uiState.collapsedInput ? 'Editar texto do pedido' : 'Recolher texto';
    }

    var rawInputEl = document.getElementById('dapicRawInput');
    if (rawInputEl && rawInputEl.value !== uiState.rawText && document.activeElement !== rawInputEl) {
      rawInputEl.value = uiState.rawText;
    }

    var searchEl = document.getElementById('dapicSearchInput');
    if (searchEl && searchEl.value !== uiState.searchQuery && document.activeElement !== searchEl) {
      searchEl.value = uiState.searchQuery;
    }

    document.querySelectorAll('#dapicViewToggle .view-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-dapic-view') === uiState.viewMode);
    });

    document.querySelectorAll('#dapicFilterTabs .size-tab').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-dapic-filter') === uiState.filterTab);
    });

    var toolbarEl = document.getElementById('dapicRouteToolbar');
    if (toolbarEl) {
      toolbarEl.classList.toggle('hidden', !uiState.parsedOrder || uiState.parsedOrder.items.length === 0);
    }

    var groupedEl = document.getElementById('dapicGroupedView');
    var cleanEl = document.getElementById('dapicCleanListView');
    if (groupedEl && cleanEl) {
      var showClean = uiState.viewMode === 'cleanList' && uiState.parsedOrder && uiState.parsedOrder.items.length > 0;
      groupedEl.classList.toggle('hidden', showClean);
      cleanEl.classList.toggle('hidden', !showClean);
      if (showClean) {
        renderCleanListView(cleanEl);
      } else {
        renderGroupedView(groupedEl);
      }
    }
  }

  function handleParseAction() {
    var rawInputEl = document.getElementById('dapicRawInput');
    if (!rawInputEl) return;
    var text = rawInputEl.value || '';
    if (!text.trim()) {
      showDapicToast('Cole o texto do pedido Dapic primeiro.');
      rawInputEl.focus();
      return;
    }

    var parsed = parseDapicOrder(text);
    if (!parsed.items.length) {
      showDapicToast('Nenhum item válido reconhecido (ex: 1X (ref: 01644) MODELO - COR - TAM).');
      return;
    }

    var sameOrder = uiState.parsedOrder &&
      uiState.parsedOrder.orderCode &&
      parsed.orderCode &&
      uiState.parsedOrder.orderCode === parsed.orderCode;

    uiState.rawText = text;
    uiState.parsedOrder = parsed;
    if (!sameOrder) {
      uiState.checkedSkus = Object.create(null);
    }
    uiState.collapsedInput = true;
    uiState.filterTab = 'all';
    persistUiState();
    renderWorkbench();

    showDapicToast('Pedido organizado: ' + parsed.totalPieces + ' peças em ' + parsed.modelsCount + ' modelos.');
  }

  function handleCopyClean() {
    if (!uiState.parsedOrder || !uiState.parsedOrder.items.length) {
      showDapicToast('Organize um pedido primeiro.');
      return;
    }
    var cleanText = formatCleanLines(uiState.parsedOrder);
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(cleanText).then(function () {
        showDapicToast('Lista limpa copiada!');
      }, function () {
        fallbackCopyText(cleanText);
      });
    } else {
      fallbackCopyText(cleanText);
    }
  }

  function fallbackCopyText(text) {
    if (typeof document === 'undefined') return;
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showDapicToast('Lista limpa copiada!');
    } catch (_) {
      showDapicToast('Não foi possível copiar automaticamente.');
    }
    document.body.removeChild(ta);
  }

  function bindUiEvents() {
    var btnParse = document.getElementById('btnParseDapic');
    var btnClear = document.getElementById('btnClearDapic');
    var btnToggleInput = document.getElementById('btnToggleDapicInput');
    var btnCopyClean = document.getElementById('btnCopyCleanDapic');
    var btnUncheckAll = document.getElementById('btnUncheckAllDapic');
    var rawInput = document.getElementById('dapicRawInput');
    var searchInput = document.getElementById('dapicSearchInput');
    var viewToggle = document.getElementById('dapicViewToggle');
    var filterTabs = document.getElementById('dapicFilterTabs');
    var groupedEl = document.getElementById('dapicGroupedView');
    var cleanEl = document.getElementById('dapicCleanListView');

    if (btnParse) {
      btnParse.addEventListener('click', handleParseAction);
    }

    if (rawInput) {
      rawInput.addEventListener('keydown', function (e) {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          handleParseAction();
        }
      });
    }

    if (btnClear) {
      btnClear.addEventListener('click', function () {
        uiState.rawText = '';
        uiState.parsedOrder = null;
        uiState.checkedSkus = Object.create(null);
        uiState.collapsedInput = false;
        uiState.searchQuery = '';
        if (rawInput) rawInput.value = '';
        if (searchInput) searchInput.value = '';
        persistUiState();
        renderWorkbench();
        if (rawInput) rawInput.focus();
      });
    }

    if (btnToggleInput) {
      btnToggleInput.addEventListener('click', function () {
        uiState.collapsedInput = !uiState.collapsedInput;
        persistUiState();
        renderWorkbench();
      });
    }

    if (btnCopyClean) {
      btnCopyClean.addEventListener('click', handleCopyClean);
    }

    if (btnUncheckAll) {
      btnUncheckAll.addEventListener('click', function () {
        if (Object.keys(uiState.checkedSkus).length === 0) return;
        uiState.checkedSkus = Object.create(null);
        persistUiState();
        renderWorkbench();
        showDapicToast('Marcações limpas.');
      });
    }

    if (searchInput) {
      searchInput.addEventListener('input', function () {
        uiState.searchQuery = searchInput.value;
        persistUiState();
        renderWorkbench();
      });
    }

    if (viewToggle) {
      viewToggle.addEventListener('click', function (e) {
        var btn = e.target.closest('.view-btn');
        if (!btn) return;
        var mode = btn.getAttribute('data-dapic-view');
        if (mode && mode !== uiState.viewMode) {
          uiState.viewMode = mode;
          persistUiState();
          renderWorkbench();
        }
      });
    }

    if (filterTabs) {
      filterTabs.addEventListener('click', function (e) {
        var btn = e.target.closest('.size-tab');
        if (!btn) return;
        var filter = btn.getAttribute('data-dapic-filter');
        if (filter && filter !== uiState.filterTab) {
          uiState.filterTab = filter;
          persistUiState();
          renderWorkbench();
        }
      });
    }

    if (groupedEl) {
      groupedEl.addEventListener('click', function (e) {
        var pill = e.target.closest('.dapic-size-pill');
        if (pill) {
          var skuKey = pill.getAttribute('data-sku-key');
          if (!skuKey) return;
          setSkusChecked([skuKey], !uiState.checkedSkus[skuKey]);
          return;
        }

        var modelBtn = e.target.closest('.dapic-toggle-model-btn');
        if (modelBtn && uiState.route) {
          var mKey = modelBtn.getAttribute('data-model-key');
          var targetModel = uiState.route.flatModels.find(function (m) { return m.modelKey === mKey; });
          if (!targetModel) return;
          var st = getModelPickState(targetModel);
          setSkusChecked(collectModelSkuKeys(targetModel), !st.allChecked);
        }
      });

      groupedEl.addEventListener('change', function (e) {
        var colorCheck = e.target.closest('.dapic-color-check');
        if (!colorCheck || !uiState.route) return;
        var mKey = colorCheck.getAttribute('data-model-key');
        var cNorm = colorCheck.getAttribute('data-color-norm');
        var targetModel = uiState.route.flatModels.find(function (m) { return m.modelKey === mKey; });
        if (!targetModel) return;
        var targetColor = targetModel.colors.find(function (c) { return c.colorNorm === cNorm; });
        if (!targetColor) return;
        setSkusChecked(collectColorSkuKeys(targetModel, targetColor), colorCheck.checked);
      });
    }

    if (cleanEl) {
      cleanEl.addEventListener('change', function (e) {
        var check = e.target.closest('.dapic-clean-check');
        if (!check) return;
        var skuKey = check.getAttribute('data-sku-key');
        if (!skuKey) return;
        setSkusChecked([skuKey], check.checked);
      });
    }
  }

  /**
   * Re-resolves stock locations and re-renders the workbench when stock changes.
   */
  function refreshFromStock() {
    if (typeof document === 'undefined') return;
    renderWorkbench();
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', function () {
      if (!document.getElementById('module-dapic')) return;
      restoreUiState();
      bindUiEvents();
      renderWorkbench();
    });
  }

  var exported = {
    STOCK_STORAGE_KEY: STOCK_STORAGE_KEY,
    DAPIC_ORDER_STORAGE_KEY: DAPIC_ORDER_STORAGE_KEY,
    SIZE_ORDER: SIZE_ORDER,
    normalizeText: normalizeText,
    detectGarmentCategory: detectGarmentCategory,
    parseAddressSortKey: parseAddressSortKey,
    compareSortKeys: compareSortKeys,
    parseDapicOrder: parseDapicOrder,
    loadStockRecords: loadStockRecords,
    resolveStockLocations: resolveStockLocations,
    buildPickingRoute: buildPickingRoute,
    formatCleanLines: formatCleanLines,
    refreshFromStock: refreshFromStock
  };

  root.JOELIK_DAPIC = exported;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
