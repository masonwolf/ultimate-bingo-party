import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadBrowserScript, installBrowserMocks, jsonResponse } from './helpers/dom-env.mjs';

function makeLibrary(count, opts = {}) {
  const items = [];
  for (let i = 1; i <= count; i++) {
    const item = {
      number: i,
      label: `${opts.prefix || 'Item'} ${i}`
    };
    if (typeof opts.pinFn === 'function') {
      const col = opts.pinFn(i);
      if (col !== undefined) item.column = col;
    }
    items.push(item);
  }
  return items;
}

describe('web/shared/prng.js (BingoCore)', () => {
  beforeEach(() => {
    delete window.BingoCore;
    loadBrowserScript('web/shared/prng.js');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('exposes default constants and all 12 winning lines', () => {
    const C = window.BingoCore;
    expect(C.DEFAULT_COLUMN_CODES).toEqual(['B', 'I', 'N', 'G', 'O']);
    expect(C.DEFAULT_COLUMN_COLORS).toHaveLength(5);
    expect(C.WINNING_LINES).toHaveLength(12);
    expect(C.WINNING_LINES.filter((l) => l.type === 'across')).toHaveLength(5);
    expect(C.WINNING_LINES.filter((l) => l.type === 'vertical')).toHaveLength(5);
    expect(C.WINNING_LINES.filter((l) => l.type === 'diagonal')).toHaveLength(2);
  });

  describe('color and column helpers', () => {
    it('normalizes 6-digit, 3-digit, uppercase, whitespace, and invalid hex colors', () => {
      const C = window.BingoCore;
      expect(C.normalizeHexColor('  #AABBCC  ')).toBe('#aabbcc');
      expect(C.normalizeHexColor('#f0A')).toBe('#ff00aa');
      expect(C.normalizeHexColor('not-a-color', '#123456')).toBe('#123456');
      expect(C.normalizeHexColor('', undefined)).toBe('#93c5fd');
      expect(C.normalizeHexColor(null)).toBe('#93c5fd');
    });

    it('converts hex colors to rgba strings with alpha clamping', () => {
      const C = window.BingoCore;
      expect(C.hexToRgbaString('#ff0000', 0.5)).toBe('rgba(255, 0, 0, 0.5)');
      expect(C.hexToRgbaString('#00ff00', -2)).toBe('rgba(0, 255, 0, 0)');
      expect(C.hexToRgbaString('#0000ff', 5)).toBe('rgba(0, 0, 255, 1)');
    });

    it('computes high-contrast text colors for light, dark, and very dark backgrounds', () => {
      const C = window.BingoCore;
      expect(C.getContrastTextColor('#ffffff')).toBe('#111827');
      expect(C.getContrastTextColor('#fef08a')).toBe('#111827');
      expect(C.getContrastTextColor('#000000')).toBe('#ffffff');
      expect(C.getContrastTextColor('#050505')).toBe('#ffffff'); // hits s <= 0.03928 branch
      expect(C.getContrastTextColor('#1e3a8a')).toBe('#ffffff');
    });

    it('resolves column short codes, full names, display names, and colors', () => {
      const C = window.BingoCore;
      expect(C.resolveColumnShortCodes(null)).toEqual(['B', 'I', 'N', 'G', 'O']);
      expect(C.resolveColumnShortCodes(['A', ' ', null, 'D'])).toEqual(['A', 'I', 'N', 'D', 'O']);

      expect(C.resolveColumnFullNames(null)).toEqual(['', '', '', '', '']);
      expect(C.resolveColumnFullNames(['Lakes', '  ', 'Bridges'])).toEqual(['Lakes', '', 'Bridges', '', '']);

      expect(C.resolveColumnDisplayName(0, ['A'], ['Alpha'])).toBe('');
      expect(C.resolveColumnDisplayName(6, ['A'], ['Alpha'])).toBe('');
      expect(C.resolveColumnDisplayName(1, ['A'], ['Alpha'])).toBe('Alpha');
      expect(C.resolveColumnDisplayName(2, ['X', 'Y'], ['Alpha', ''])).toBe('Y');
      expect(C.resolveColumnDisplayName(3, undefined, undefined)).toBe('N');

      expect(C.resolveColumnColors(null)).toEqual(C.DEFAULT_COLUMN_COLORS);
      expect(C.resolveColumnColors(['#fff', 'bad', '#000000'])).toEqual([
        '#ffffff',
        C.DEFAULT_COLUMN_COLORS[1],
        '#000000',
        C.DEFAULT_COLUMN_COLORS[3],
        C.DEFAULT_COLUMN_COLORS[4]
      ]);
    });

    it('builds column gradients for both light and dark base colors', () => {
      const C = window.BingoCore;
      const lightGrad = C.buildColumnGradient('#fef08a');
      expect(lightGrad.textColor).toBe('#111827');
      expect(lightGrad.background).toContain('radial-gradient');
      expect(lightGrad.textShadow).toContain('rgba(255, 255, 255');

      const darkGrad = C.buildColumnGradient('#0f172a');
      expect(darkGrad.textColor).toBe('#ffffff');
      expect(darkGrad.textShadow).toContain('rgba(0, 0, 0');
    });
  });

  describe('PRNG and random integer helpers', () => {
    it('mulberry32 is deterministic for a given seed and stays in [0, 1)', () => {
      const C = window.BingoCore;
      const a = C.mulberry32(42);
      const b = C.mulberry32(42);
      const c = C.mulberry32(43);
      const seqA = Array.from({ length: 10 }, () => a());
      const seqB = Array.from({ length: 10 }, () => b());
      const seqC = Array.from({ length: 10 }, () => c());
      expect(seqA).toEqual(seqB);
      expect(seqA).not.toEqual(seqC);
      for (const v of seqA) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThan(1);
      }
    });

    it('cryptoRandomInt handles range <= 1, rejection sampling, and Math.random fallback', () => {
      const C = window.BingoCore;
      expect(C.cryptoRandomInt(7, 7)).toBe(7);
      expect(C.cryptoRandomInt(10, 5)).toBe(10);

      // Force one rejected sample (>= maxUnbiased) then an accepted sample
      let callCount = 0;
      const origGetRandomValues = window.crypto.getRandomValues.bind(window.crypto);
      vi.spyOn(window.crypto, 'getRandomValues').mockImplementation((buf) => {
        callCount++;
        if (callCount === 1) {
          buf[0] = 0xFFFFFFFF;
          return buf;
        }
        buf[0] = 2;
        return buf;
      });
      expect(C.cryptoRandomInt(10, 12)).toBe(12); // range=3, maxUnbiased=4294967295
      expect(callCount).toBe(2);

      // Test Math.random fallback when crypto.getRandomValues is unavailable
      vi.restoreAllMocks();
      const origCrypto = Object.getOwnPropertyDescriptor(window, 'crypto');
      Object.defineProperty(window, 'crypto', { value: undefined, configurable: true });
      vi.spyOn(Math, 'random').mockReturnValue(0.5);
      expect(C.cryptoRandomInt(10, 19)).toBe(15);
      if (origCrypto) Object.defineProperty(window, 'crypto', origCrypto);
      expect(typeof origGetRandomValues).toBe('function');
    });
  });

  describe('keys, normalization, pinning, fingerprinting, and seed parsing', () => {
    it('getItemKey and getPinnedColumn handle valid and edge inputs', () => {
      const C = window.BingoCore;
      expect(C.getItemKey(null)).toBe('');
      expect(C.getItemKey({ number: 7, label: '  Hello World  ' })).toBe('7|hello world');

      expect(C.getPinnedColumn(null)).toBeNull();
      expect(C.getPinnedColumn({})).toBeNull();
      expect(C.getPinnedColumn({ column: '' })).toBeNull();
      expect(C.getPinnedColumn({ column: 0 })).toBeNull();
      expect(C.getPinnedColumn({ column: 6 })).toBeNull();
      expect(C.getPinnedColumn({ column: 2.5 })).toBeNull();
      expect(C.getPinnedColumn({ column: 'abc' })).toBeNull();
      expect(C.getPinnedColumn({ column: 1 })).toBe(1);
      expect(C.getPinnedColumn({ column: '5' })).toBe(5);
    });

    it('normalizeLibrary sorts deterministically without mutating input', () => {
      const C = window.BingoCore;
      expect(C.normalizeLibrary(null)).toEqual([]);
      const input = [
        { number: 3, label: 'Charlie' },
        { number: 1, label: 'Zeta' },
        { number: 1, label: 'Alpha' },
        { number: 2, label: 'Beta' }
      ];
      const sorted = C.normalizeLibrary(input);
      expect(sorted.map((x) => `${x.number}:${x.label}`)).toEqual([
        '1:Alpha', '1:Zeta', '2:Beta', '3:Charlie'
      ]);
      expect(input[0].number).toBe(3);
    });

    it('computeLibraryFingerprint is deterministic and reacts to pins and edits', () => {
      const C = window.BingoCore;
      const libA = makeLibrary(5);
      const libB = makeLibrary(5, { pinFn: (i) => (i === 1 ? 3 : undefined) });
      const fpA1 = C.computeLibraryFingerprint(libA);
      const fpA2 = C.computeLibraryFingerprint(libA.slice().reverse());
      const fpB = C.computeLibraryFingerprint(libB);
      expect(fpA1).toMatch(/^[0-9A-F]{6}$/);
      expect(fpA1).toBe(fpA2);
      expect(fpA1).not.toBe(fpB);
    });

    it('parseSeedInput parses valid formats and rejects invalid or overflowing seeds', () => {
      const C = window.BingoCore;
      expect(C.parseSeedInput(null)).toBeNull();
      expect(C.parseSeedInput(undefined)).toBeNull();
      expect(C.parseSeedInput('')).toBeNull();
      expect(C.parseSeedInput('abc')).toBeNull();
      expect(C.parseSeedInput('482917')).toBe(482917);
      expect(C.parseSeedInput('#482917')).toBe(482917);
      expect(C.parseSeedInput('  Card #0042  ')).toBe(42);
      expect(C.parseSeedInput('0')).toBe(0);
      expect(C.parseSeedInput('4294967295')).toBe(4294967295);
      expect(C.parseSeedInput('4294967296')).toBeNull();
    });
  });

  describe('column partitioning and validation', () => {
    it('partitions N=24 into [5,5,4,5,5], N=25 into [5,5,5,5,5], and N=27 into [6,6,5,5,5]', () => {
      const C = window.BingoCore;
      expect(C.partitionLibraryIntoColumns(makeLibrary(24)).columns.map((c) => c.length)).toEqual([5, 5, 4, 5, 5]);
      expect(C.partitionLibraryIntoColumns(makeLibrary(25)).columns.map((c) => c.length)).toEqual([5, 5, 5, 5, 5]);
      expect(C.partitionLibraryIntoColumns(makeLibrary(27)).columns.map((c) => c.length)).toEqual([6, 6, 5, 5, 5]);
    });

    it('supports all-pinned libraries and mixed pinned+auto water-fill balancing', () => {
      const C = window.BingoCore;
      const allPinned = makeLibrary(25, { pinFn: (i) => ((i - 1) % 5) + 1 });
      const partPinned = C.partitionLibraryIntoColumns(allPinned);
      expect(partPinned.pinnedCount).toBe(25);
      expect(partPinned.columns.map((c) => c.length)).toEqual([5, 5, 5, 5, 5]);

      const mixed = [
        ...makeLibrary(6, { prefix: 'P1', pinFn: () => 1 }),
        ...makeLibrary(4, { prefix: 'A' })
      ];
      const partMixed = C.partitionLibraryIntoColumns(mixed);
      expect(partMixed.pinnedCount).toBe(6);
      expect(partMixed.columns[0].length).toBe(6);
      expect(partMixed.columnRanges[1].autoCount).toBe(1);
    });

    it('handles empty columns and duplicate numbers across lookup helpers', () => {
      const C = window.BingoCore;
      const lib = [
        { number: 1, label: 'One A', column: 1 },
        { number: 1, label: 'One B', column: 1 }
      ];
      const part = C.partitionLibraryIntoColumns(lib);
      expect(part.columnRanges[0].min).toBe(1);
      expect(part.columnRanges[0].max).toBe(1);
      expect(part.columnRanges[2].min).toBeNull();
      expect(part.columnRanges[2].max).toBeNull();

      expect(C.getItemColumn(lib, lib[1])).toBe(1);
      expect(C.getItemColumn(lib, 1)).toBe(1);
      expect(C.getItemColumn(lib, { number: 99, label: 'Missing' })).toBeNull();
      expect(C.getItemColumn(lib, 99)).toBeNull();
    });

    it('validateColumnCounts detects deficits with and without FREE space', () => {
      const C = window.BingoCore;
      const lib24 = makeLibrary(24);
      expect(C.validateColumnCounts(lib24, true).valid).toBe(true);
      const withoutFree = C.validateColumnCounts(lib24, false);
      expect(withoutFree.valid).toBe(false);
      expect(withoutFree.deficits).toEqual([{ col: 3, have: 4, need: 5 }]);
    });
  });

  describe('card generation', () => {
    it('generates deterministic 5x5 cards with and without FREE space', () => {
      const C = window.BingoCore;
      const lib24 = makeLibrary(24);
      const c1 = C.generateCardFromSeed(lib24, 123456, { freeSpace: true, freeText: '★' });
      const c2 = C.generateCardFromSeed(lib24, 123456, { freeSpace: true, freeText: '★' });
      const c3 = C.generateCardFromSeed(lib24, 654321, { freeSpace: true, freeText: '' });
      expect(c1.signature).toBe(c2.signature);
      expect(c1.signature).not.toBe(c3.signature);
      expect(c1.cells[12].isFree).toBe(true);
      expect(c1.cells[12].label).toBe('★');
      expect(c3.cells[12].label).toBe('FREE');

      const lib25 = makeLibrary(25);
      const noFree = C.generateCardFromSeed(lib25, 123456, { freeSpace: false });
      expect(noFree.freeSpace).toBe(false);
      expect(noFree.cells[12].isFree).toBe(false);
      expect(noFree.cells.every((cell) => !cell.isFree)).toBe(true);
    });

    it('throws helpful errors when library or pinned column has too few items', () => {
      const C = window.BingoCore;
      expect(() => C.generateCardFromSeed(makeLibrary(23), 1, { freeSpace: true })).toThrow(/at least 24/);
      expect(() => C.generateCardFromSeed(makeLibrary(24), 1, { freeSpace: false })).toThrow(/at least 25/);

      const unbalanced = [
        ...makeLibrary(20, { prefix: 'C1', pinFn: () => 1 }),
        ...makeLibrary(5, { prefix: 'C2', pinFn: () => 2 })
      ];
      expect(() => C.generateCardFromSeed(unbalanced, 1, { freeSpace: true })).toThrow(/Column 3 only has 0/);
    });

    it('generateUniqueCardBatch generates unique cards and throws when exhausted', () => {
      const C = window.BingoCore;
      const lib = makeLibrary(75);
      const batch = C.generateUniqueCardBatch(lib, 5, { seedMin: 1000, seedMax: 9999 });
      expect(batch).toHaveLength(5);
      expect(new Set(batch.map((c) => c.seed)).size).toBe(5);
      expect(new Set(batch.map((c) => c.signature)).size).toBe(5);

      const single = C.generateUniqueCardBatch(lib, 0);
      expect(single).toHaveLength(1);

      expect(() => C.generateUniqueCardBatch(lib, 5, { seedMin: 100, seedMax: 101 })).toThrow(
        /Could only generate/
      );
    });
  });

  describe('verifyCardBingo & drawRandomUnselected', () => {
    it('verifies all 12 winning lines individually (5 rows, 5 cols, 2 diagonals)', () => {
      const C = window.BingoCore;
      const lib = makeLibrary(75);
      const seed = 482917;
      const card = C.generateCardFromSeed(lib, seed, { freeSpace: true });

      for (const line of C.WINNING_LINES) {
        const drawnKeys = new Set();
        let lastKey = null;
        for (const idx of line.indices) {
          const cell = card.cells[idx];
          if (!cell.isFree) {
            drawnKeys.add(cell.key);
            lastKey = cell.key;
          }
        }
        const res = C.verifyCardBingo(lib, `Card #${seed}`, drawnKeys, {
          freeSpace: true,
          lastDrawnKey: lastKey
        });
        expect(res.hasBingo).toBe(true);
        expect(res.winningLines.some((w) => w.name === line.name)).toBe(true);
        expect(res.includesLastDrawn).toBe(true);
        for (const idx of line.indices) {
          expect(res.winningCellIndices.has(idx)).toBe(true);
          expect(res.card.cells[idx].inWinningLine).toBe(true);
        }
      }
    });

    it('detects multi-line wins, legacy number arrays, and non-winning cards', () => {
      const C = window.BingoCore;
      const lib = makeLibrary(75);
      const seed = 777777;
      const card = C.generateCardFromSeed(lib, seed, { freeSpace: true });

      // Row 1 + Column 1
      const indices = new Set([0, 1, 2, 3, 4, 5, 10, 15, 20]);
      const drawnNums = [...indices].map((i) => card.cells[i].number);
      const multi = C.verifyCardBingo(lib, seed, drawnNums, {
        freeSpace: true,
        lastDrawnNumber: card.cells[0].number
      });
      expect(multi.hasBingo).toBe(true);
      expect(multi.winningLines).toHaveLength(2);
      expect(multi.includesLastDrawn).toBe(true);

      // Non-winning card with only 2 cells drawn + null entry ignored
      const partial = C.verifyCardBingo(lib, seed, [card.cells[0].number, card.cells[1].number, null], {
        freeSpace: true
      });
      expect(partial.hasBingo).toBe(false);
      expect(partial.winningLines).toHaveLength(0);
      expect(partial.bestLine.matchedCount).toBe(2); // row 1 (cells 0, 1) or diag (cell 0, FREE)
      expect(partial.bestLine.missingCells.length).toBeGreaterThan(0);

      // Invalid seed throws
      expect(() => C.verifyCardBingo(lib, 'invalid', [])).toThrow(/Invalid card seed/);
    });

    it('handles non-freeSpace verification and drawRandomUnselected', () => {
      const C = window.BingoCore;
      const lib = makeLibrary(25);
      const card = C.generateCardFromSeed(lib, 999, { freeSpace: false });
      const res = C.verifyCardBingo(lib, 999, null, { freeSpace: false });
      expect(res.hasBingo).toBe(false);
      expect(res.totalMatched).toBe(0);
      expect(card.cells[12].isFree).toBe(false);

      const smallLib = makeLibrary(3);
      const drawn = new Set([C.getItemKey(smallLib[0]), smallLib[1].number]);
      const pick = C.drawRandomUnselected(smallLib, drawn);
      expect(pick.number).toBe(3);

      const drawnArr = [smallLib[0].number, smallLib[1].number, smallLib[2].number];
      expect(C.drawRandomUnselected(smallLib, drawnArr)).toBeNull();
    });
  });
});

describe('web/shared/api-client.js (BingoApi)', () => {
  beforeEach(() => {
    delete window.BingoApi;
    loadBrowserScript('web/shared/api-client.js');
    window.BingoApi.setCsrfToken(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('supports GET/POST/PUT/DELETE, JSON serialization, and CSRF token lifecycle', async () => {
    const api = window.BingoApi;
    expect(api.API_BASE).toBe('../api/v1');
    expect(api.getCsrfToken()).toBeNull();

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ ok: true, csrfToken: 'tok-123', value: 1 }))
      .mockResolvedValueOnce(jsonResponse({ ok: true, saved: true }))
      .mockResolvedValueOnce(jsonResponse({ ok: true, updated: true }))
      .mockResolvedValueOnce(jsonResponse({ ok: true, deleted: true }));
    globalThis.fetch = fetchMock;

    const getRes = await api.request('/status', { method: 'GET' });
    expect(getRes.value).toBe(1);
    expect(api.getCsrfToken()).toBe('tok-123');
    expect(fetchMock.mock.calls[0][1].headers['X-CSRF-Token']).toBeUndefined();

    await api.request('/items', { method: 'POST', body: { name: 'A' } });
    expect(fetchMock.mock.calls[1][1].headers['Content-Type']).toBe('application/json');
    expect(fetchMock.mock.calls[1][1].headers['X-CSRF-Token']).toBe('tok-123');
    expect(fetchMock.mock.calls[1][1].body).toBe('{"name":"A"}');

    await api.request('/items/1', { method: 'PUT', body: '{"name":"B"}' });
    expect(fetchMock.mock.calls[2][1].headers['Content-Type']).toBeUndefined();
    expect(fetchMock.mock.calls[2][1].headers['X-CSRF-Token']).toBe('tok-123');

    await api.request('/items/1', { method: 'DELETE' });
    expect(fetchMock.mock.calls[3][1].method).toBe('DELETE');
    expect(fetchMock.mock.calls[3][1].headers['X-CSRF-Token']).toBe('tok-123');

    api.setCsrfToken('');
    expect(api.getCsrfToken()).toBeNull();
  });

  it('handles HTTP error statuses 401/403/404/409/500 and missing error messages', async () => {
    const api = window.BingoApi;
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    for (const [status, msg] of [
      [401, 'Unauthorized'],
      [403, 'Forbidden CSRF'],
      [404, 'Not found'],
      [409, 'Conflict'],
      [500, '']
    ]) {
      globalThis.fetch = vi.fn().mockResolvedValueOnce(
        jsonResponse(msg ? { ok: false, error: msg } : { ok: false }, status)
      );
      await expect(api.request('/fail')).rejects.toMatchObject({
        status,
        message: msg || "We couldn't complete your request right now. Please try again in a moment."
      });
    }
    expect(errSpy).toHaveBeenCalled();

    // ok:true HTTP status with ok:false payload
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({ ok: false, error: 'Bad state' }, 200));
    await expect(api.request('/logic-fail')).rejects.toMatchObject({ status: 200, message: 'Bad state' });
  });

  it('handles invalid JSON responses and network failures', async () => {
    const api = window.BingoApi;
    vi.spyOn(console, 'error').mockImplementation(() => {});

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 502,
      json: async () => { throw new SyntaxError('Unexpected token'); }
    });
    await expect(api.request('/bad-json')).rejects.toMatchObject({
      status: 502,
      message: "We couldn't complete your request right now. Please try again in a moment."
    });

    globalThis.fetch = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(api.request('/offline')).rejects.toThrow('Failed to fetch');
  });

  it('uploadFormData sends FormData with optional CSRF token and handles errors', async () => {
    const api = window.BingoApi;
    const fd = new FormData();
    fd.append('file', 'abc');

    api.setCsrfToken('upload-tok');
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({ ok: true, url: '/img.png' }));
    const res = await api.uploadFormData('/upload', fd);
    expect(res.url).toBe('/img.png');
    expect(globalThis.fetch.mock.calls[0][1].headers['X-CSRF-Token']).toBe('upload-tok');

    api.setCsrfToken(null);
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 413,
      json: async () => { throw new Error('bad'); }
    });
    await expect(api.uploadFormData('/upload', fd)).rejects.toMatchObject({
      status: 413,
      message: 'Server returned invalid upload response (HTTP 413).'
    });

    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({ ok: false }, 500));
    await expect(api.uploadFormData('/upload', fd)).rejects.toMatchObject({
      status: 500,
      message: 'Upload failed (HTTP 500)'
    });
  });
});

function installMemoryLocalStorage() {
  const store = new Map();
  const mem = {
    getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
    setItem: (k, v) => { store.set(String(k), String(v)); },
    removeItem: (k) => { store.delete(String(k)); },
    clear: () => { store.clear(); },
    key: (i) => Array.from(store.keys())[i] ?? null,
    get length() { return store.size; }
  };
  Object.defineProperty(globalThis, 'localStorage', { value: mem, configurable: true, writable: true });
  Object.defineProperty(window, 'localStorage', { value: mem, configurable: true, writable: true });
  return mem;
}

describe('web/shared/sync.js (BingoSync)', () => {
  let memStorage;
  beforeEach(() => {
    memStorage = installMemoryLocalStorage();
    installBrowserMocks();
    delete window.BingoSync;
    loadBrowserScript('web/shared/sync.js');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('delivers messages across roles via BroadcastChannel, ignores self/invalid, and deduplicates', () => {
    const callerMsgs = [];
    const displayMsgs = [];
    const caller = window.BingoSync.createSyncNode('caller', (m) => callerMsgs.push(m));
    const display = window.BingoSync.createSyncNode('display', (m) => displayMsgs.push(m));

    caller.send('DRAW', { number: 12 });
    expect(displayMsgs).toHaveLength(1);
    expect(displayMsgs[0].type).toBe('DRAW');
    expect(displayMsgs[0].payload).toEqual({ number: 12 });
    expect(callerMsgs).toHaveLength(0);

    // Invalid / non-bingo / same-role / duplicate messages via postMessage
    const origin = window.location.origin;
    window.dispatchEvent(new MessageEvent('message', { origin: 'https://evil.example', data: { __bingoSync: true, sender: 'display', id: 'x1' } }));
    window.dispatchEvent(new MessageEvent('message', { origin, data: null }));
    window.dispatchEvent(new MessageEvent('message', { origin, data: { __bingoSync: false } }));
    window.dispatchEvent(new MessageEvent('message', { origin, data: { __bingoSync: true, sender: 'caller', id: 'self-1' } }));
    window.dispatchEvent(new MessageEvent('message', { origin, data: displayMsgs[0] })); // duplicate of broadcast? caller sent it so caller ignores anyway
    window.dispatchEvent(new MessageEvent('message', { origin, data: { __bingoSync: true, sender: 'display', id: 'dup-1', type: 'PING' } }));
    window.dispatchEvent(new MessageEvent('message', { origin, data: { __bingoSync: true, sender: 'display', id: 'dup-1', type: 'PING' } }));
    expect(callerMsgs).toHaveLength(1);
    expect(callerMsgs[0].type).toBe('PING');

    // Fill seenIds beyond 200 to exercise eviction branch
    for (let i = 0; i < 205; i++) {
      window.dispatchEvent(new MessageEvent('message', {
        origin,
        data: { __bingoSync: true, sender: 'display', id: `bulk-${i}`, type: 'TICK' }
      }));
    }
    expect(callerMsgs).toHaveLength(206);
    expect(display.hasOpenPeer()).toBe(false);
  });

  it('handles storage events, peer windows, opener, and malformed payloads', () => {
    const msgs = [];
    const node = window.BingoSync.createSyncNode('caller', (m) => msgs.push(m));

    const openPeer = { closed: false, postMessage: vi.fn() };
    const closedPeer = { closed: true, postMessage: vi.fn() };
    node.registerPeerWindow(null);
    node.registerPeerWindow(closedPeer);
    node.registerPeerWindow(openPeer);
    expect(node.hasOpenPeer()).toBe(true);

    const origOpener = window.opener;
    const openerMock = { closed: false, postMessage: vi.fn() };
    Object.defineProperty(window, 'opener', { value: openerMock, configurable: true });

    node.send('STATE', { ok: true });
    expect(openPeer.postMessage).toHaveBeenCalledTimes(1);
    expect(openerMock.postMessage).toHaveBeenCalledTimes(1);

    // Mark peer closed and verify send() cleans it up directly
    openPeer.closed = true;
    node.send('AFTER_CLOSE');
    expect(openPeer.postMessage).toHaveBeenCalledTimes(1);
    expect(node.hasOpenPeer()).toBe(false);

    // Trigger sourceWin registration via postMessage with a distinct source window
    const fakeSource = { closed: false, postMessage: vi.fn() };
    const evt = new MessageEvent('message', {
      origin: window.location.origin,
      source: window,
      data: { __bingoSync: true, id: 'src-1', sender: 'display', type: 'HELLO_PEER' }
    });
    Object.defineProperty(evt, 'source', { value: fakeSource });
    window.dispatchEvent(evt);
    expect(node.hasOpenPeer()).toBe(true);

    // Trigger opener.postMessage error branch
    openerMock.postMessage.mockImplementationOnce(() => { throw new Error('opener dead'); });
    expect(() => node.send('OPENER_ERR')).not.toThrow();

    Object.defineProperty(window, 'opener', { value: origOpener, configurable: true });

    // Storage event handling
    window.dispatchEvent(new StorageEvent('storage', { key: 'other-key', newValue: '{}' }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'bingo-studio-v2-last-msg', newValue: null }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'bingo-studio-v2-last-msg', newValue: '{bad-json' }));
    window.dispatchEvent(new StorageEvent('storage', {
      key: 'bingo-studio-v2-last-msg',
      newValue: JSON.stringify({ __bingoSync: true, id: 'st-1', sender: 'display', type: 'SYNC' })
    }));
    expect(msgs.map((m) => m.type)).toEqual(['HELLO_PEER', 'SYNC']);
  });

  it('survives BroadcastChannel, postMessage, and localStorage errors gracefully', () => {
    const origBC = window.BroadcastChannel;
    window.BroadcastChannel = class BrokenBC {
      constructor() { throw new Error('BC blocked'); }
    };
    memStorage.setItem = () => { throw new Error('QuotaExceeded'); };

    const node = window.BingoSync.createSyncNode('caller');
    const flakyPeer = { closed: false, postMessage: () => { throw new Error('dead'); } };
    node.registerPeerWindow(flakyPeer);
    expect(() => node.send('HELLO', { big: 'x'.repeat(100) })).not.toThrow();

    window.BroadcastChannel = origBC;
  });

  it('catches BroadcastChannel postMessage errors and skips oversized localStorage writes', () => {
    const origPost = window.BroadcastChannel.prototype.postMessage;
    window.BroadcastChannel.prototype.postMessage = () => { throw new Error('closed'); };
    const setSpy = vi.spyOn(memStorage, 'setItem');

    const node = window.BingoSync.createSyncNode('caller', () => {});
    node.send('HUGE', { blob: 'a'.repeat(2600000) });
    expect(setSpy).not.toHaveBeenCalled();

    window.BroadcastChannel.prototype.postMessage = origPost;
  });
});

describe('web/shared/qr.js (BingoQR)', () => {
  beforeEach(() => {
    delete window.BingoQR;
    loadBrowserScript('web/shared/qr.js');
  });

  it('generates valid matrices across versions 1 through 10 and UTF-8 payloads', () => {
    const QR = window.BingoQR;
    const v1 = QR.generateMatrix('HI');
    expect(v1.version).toBe(1);
    expect(v1.size).toBe(21);
    expect(v1.modules).toHaveLength(21);
    expect(v1.modules[0][0]).toBe(true); // top-left finder corner

    const v5 = QR.generateMatrix('https://ultimatebingo.party/play?game=ABCDEF123456&card=987654&extra=abcdefghij1234567890');
    expect(v5.version).toBeGreaterThanOrEqual(4);
    expect(v5.size).toBe(v5.version * 4 + 17);

    // Trigger V7–V10 (version info blocks, group 2 blocks, 16-bit char count for V10)
    const v10 = QR.generateMatrix('https://ultimatebingo.party/play?' + 'x'.repeat(160));
    expect(v10.version).toBe(10);
    expect(v10.size).toBe(57);

    const utf8 = QR.generateMatrix('Bingo 🎉 café');
    expect(utf8.version).toBeGreaterThanOrEqual(1);
    expect(utf8.modules.length).toBe(utf8.size);
  });

  it('renders crisp SVG strings with quietZone clamping and custom colors', () => {
    const QR = window.BingoQR;
    const svg = QR.toSvgString('https://ultimatebingo.party', {
      quietZone: 1, // clamped to 2
      darkColor: '#112233',
      lightColor: '#ffeeee'
    });
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('fill="#ffeeee"');
    expect(svg).toContain('fill="#112233"');
    expect(svg).toContain('<path ');

    const qr = QR.generateMatrix('https://ultimatebingo.party');
    expect(svg).toContain(`viewBox="0 0 ${qr.size + 4} ${qr.size + 4}"`);
  });

  it('throws when payload exceeds 213 bytes', () => {
    expect(() => window.BingoQR.generateMatrix('A'.repeat(214))).toThrow(/max 213 bytes/);
    expect(() => window.BingoQR.toSvgString('A'.repeat(220))).toThrow(/max 213 bytes/);
  });
});

describe('web/shared/themes.js (BingoThemes)', () => {
  beforeEach(() => {
    delete window.BingoThemes;
    loadBrowserScript('web/shared/themes.js');
  });

  it('returns curated theme presets as a defensive copy', () => {
    const list = window.BingoThemes.getThemes();
    expect(list.length).toBeGreaterThanOrEqual(5);
    expect(list.map((t) => t.id)).toContain('classic-hall');
    expect(list.map((t) => t.id)).toContain('midnight-neon');
    list.pop();
    expect(window.BingoThemes.getThemes().length).toBeGreaterThanOrEqual(5);
  });

  it('looks up themes by id and falls back to classic-hall for unknown ids', () => {
    expect(window.BingoThemes.getThemeById('warm-bistro').name).toBe('Dinner Night Bistro');
    expect(window.BingoThemes.getThemeById('does-not-exist').id).toBe('classic-hall');
    expect(window.BingoThemes.getThemeById(undefined).id).toBe('classic-hall');
  });

  it('applies theme onto a base template without mutating the base', () => {
    const base = { title: 'My Night', cardBgColor: '#123456' };
    const applied = window.BingoThemes.applyTheme(base, 'retro-carnival');
    expect(applied.title).toBe('My Night');
    expect(applied.themeId).toBe('retro-carnival');
    expect(applied.cardBgColor).toBe('#fffbeb');
    expect(base.cardBgColor).toBe('#123456');
  });
});

describe('web/shared/branding.js (BingoBranding)', () => {
  beforeEach(() => {
    sessionStorage.clear();
    document.head.innerHTML = '<meta name="theme-color" content="#000000"><link rel="shortcut icon" href="/old.ico">';
    document.body.innerHTML = [
      '<span data-brand-name></span>',
      '<span data-brand-site-name></span>',
      '<span data-brand-tagline></span>',
      '<div class="brand-emblem is-brand-pending" data-brand-emblem></div>'
    ].join('');
    delete window.BingoBranding;
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse({ ok: false }, 500));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('applies CSS custom properties, contrast text, theme-color, text slots, logo, and favicon', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({
      ok: true,
      siteName: 'Hall Bingo',
      tagline: 'Friday Nights',
      logoUrl: 'uploads/logo.png',
      faviconUrl: 'uploads/fav.png',
      colors: {
        primary: '#fef08a', // light -> dark text
        bg: '#101010',
        card: '#202020',
        elev: '#303030',
        text: '#ffffff',
        muted: 'invalid-hex' // should be ignored
      }
    }));

    const eventSpy = vi.fn();
    window.addEventListener('bingo:branding-updated', eventSpy);

    loadBrowserScript('web/shared/branding.js');
    await window.BingoBranding.ready;

    const rootStyle = document.documentElement.style;
    expect(rootStyle.getPropertyValue('--primary')).toBe('#fef08a');
    expect(rootStyle.getPropertyValue('--primary-text')).toBe('#0b1020');
    expect(rootStyle.getPropertyValue('--bg')).toBe('#101010');
    expect(document.querySelector('meta[name="theme-color"]').getAttribute('content')).toBe('#101010');
    expect(document.querySelector('[data-brand-name]').textContent).toBe('Hall Bingo');
    expect(document.querySelector('[data-brand-site-name]').textContent).toBe('Hall Bingo');
    expect(document.querySelector('[data-brand-tagline]').textContent).toBe('Friday Nights');

    const img = document.querySelector('[data-brand-emblem] img');
    expect(img).not.toBeNull();
    expect(img.getAttribute('src')).toContain('uploads/logo.png');
    img.onload();
    expect(document.querySelector('[data-brand-emblem]').classList.contains('is-brand-pending')).toBe(false);
    img.onerror();
    expect(document.querySelector('[data-brand-emblem]').textContent).toBe('B');

    expect(document.querySelector('link[rel="icon"]').getAttribute('href')).toContain('uploads/fav.png');
    expect(document.querySelector('link[rel="shortcut icon"]').getAttribute('href')).toContain('uploads/fav.png');
    expect(eventSpy).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem('bingo_site_branding_v1')).toContain('Hall Bingo');
  });

  it('uses cached branding, handles corrupt cache, clears pending emblem without logo, and handles fetch errors', async () => {
    sessionStorage.setItem('bingo_site_branding_v1', '{not-json');
    globalThis.fetch = vi.fn().mockRejectedValueOnce(new Error('offline'));

    loadBrowserScript('web/shared/branding.js');
    await window.BingoBranding.ready;

    expect(window.BingoBranding.current.siteName).toBe('Ultimate Bingo Party');
    const emblem = document.querySelector('[data-brand-emblem]');
    expect(emblem.classList.contains('is-brand-pending')).toBe(false);
    expect(emblem.textContent).toBe('B');

    // Invalid JSON on refresh
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => { throw new Error('bad'); }
    });
    const refreshed = await window.BingoBranding.refresh();
    expect(refreshed.siteName).toBe('Ultimate Bingo Party');

    // Dark primary color -> white contrast text, absolute logo URL
    const applied = window.BingoBranding.applyColors({
      colors: { primary: '#1e3a8a' },
      logoUrl: 'https://cdn.example.com/logo.png',
      faviconUrl: 'https://cdn.example.com/fav.png'
    }, true);
    expect(applied.colors.primary).toBe('#1e3a8a');
    expect(document.documentElement.style.getPropertyValue('--primary-text')).toBe('#ffffff');
    expect(document.querySelector('[data-brand-emblem] img').getAttribute('src')).toBe('https://cdn.example.com/logo.png');
  });

  it('handles sub-app API path detection, HTTP non-OK status, and cached logo on DOMContentLoaded', async () => {
    const origPath = window.location.pathname;
    window.history.pushState({}, '', '/studio/index.html');
    const origReady = Object.getOwnPropertyDescriptor(document, 'readyState');
    Object.defineProperty(document, 'readyState', { value: 'loading', configurable: true });

    sessionStorage.setItem('bingo_site_branding_v1', JSON.stringify({
      siteName: 'Cached Hall',
      logoUrl: 'uploads/cached.png'
    }));

    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ ok: false }, 503));
    globalThis.fetch = fetchMock;

    delete window.BingoBranding;
    loadBrowserScript('web/shared/branding.js');
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await window.BingoBranding.ready;

    expect(fetchMock.mock.calls[0][0]).toBe('../api/v1/branding');
    expect(window.BingoBranding.current.siteName).toBe('Cached Hall');
    expect(document.querySelector('[data-brand-emblem] img').getAttribute('src')).toContain('../uploads/cached.png');

    // Non-JSON / ok:false fallback with non-empty emblem
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({ ok: false }, 200));
    await window.BingoBranding.refresh();

    // Restore readyState & pathname
    if (origReady) {
      Object.defineProperty(document, 'readyState', origReady);
    } else {
      delete document.readyState;
    }
    window.history.pushState({}, '', origPath || '/');
  });

  it('ignores invalid colors and handles missing theme-color meta gracefully', () => {
    document.head.innerHTML = '';
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({ ok: true, siteName: 'Minimal' }));
    delete window.BingoBranding;
    loadBrowserScript('web/shared/branding.js');

    const res = window.BingoBranding.applyColors({
      colors: {
        primary: 'bad',
        bg: 'bad',
        card: '#112233',
        elev: '#223344',
        text: '#eeeeee',
        muted: '#aaaaaa'
      },
      logoUrl: '',
      faviconUrl: 'fav.ico'
    }, true);
    expect(res.colors.card).toBe('#112233');
    expect(document.querySelector('link[rel="icon"]').getAttribute('href')).toContain('fav.ico');
  });
});
