import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/**
 * Loads an HTML page's <body> into the active jsdom document.
 */
export function loadHtmlFixture(relPath) {
  const full = path.join(REPO_ROOT, relPath);
  const html = fs.readFileSync(full, 'utf8');
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  document.documentElement.innerHTML = `<head></head><body>${bodyMatch ? bodyMatch[1] : html}</body>`;
}

/**
 * Evaluates a browser IIFE script in the current jsdom global context with its real file URL
 * so Vitest's V8 coverage engine attributes every executed line to the original source file.
 */
export function loadBrowserScript(relPath) {
  const full = path.join(REPO_ROOT, relPath);
  const code = fs.readFileSync(full, 'utf8');
  vm.runInThisContext(code, { filename: full });
}

/**
 * Installs lightweight Canvas 2D, BroadcastChannel, matchMedia, and rAF mocks on window.
 */
export function installBrowserMocks() {
  const noop = () => {};
  const ctx2d = {
    save: noop,
    restore: noop,
    scale: noop,
    translate: noop,
    rotate: noop,
    setTransform: noop,
    clearRect: noop,
    fillRect: noop,
    strokeRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    rect: noop,
    roundRect: noop,
    clip: noop,
    fill: noop,
    stroke: noop,
    drawImage: noop,
    fillText: noop,
    strokeText: noop,
    measureText: (t) => ({ width: String(t || '').length * 8 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    font: '14px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0
  };

  if (typeof HTMLCanvasElement !== 'undefined') {
    HTMLCanvasElement.prototype.getContext = function () {
      return ctx2d;
    };
    HTMLCanvasElement.prototype.toDataURL = function () {
      return 'data:image/png;base64,iVBORw0KGgo=';
    };
  }

  const channels = new Map();
  class MockBroadcastChannel {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      this._listeners = [];
      if (!channels.has(name)) channels.set(name, new Set());
      channels.get(name).add(this);
    }
    postMessage(data) {
      const peers = channels.get(this.name) || new Set();
      for (const peer of peers) {
        if (peer === this) continue;
        const ev = { data };
        if (typeof peer.onmessage === 'function') peer.onmessage(ev);
        for (const fn of peer._listeners) fn(ev);
      }
    }
    addEventListener(type, fn) {
      if (type === 'message') this._listeners.push(fn);
    }
    removeEventListener(type, fn) {
      if (type === 'message') this._listeners = this._listeners.filter((f) => f !== fn);
    }
    close() {
      const peers = channels.get(this.name);
      if (peers) peers.delete(this);
    }
  }
  globalThis.BroadcastChannel = MockBroadcastChannel;
  window.BroadcastChannel = MockBroadcastChannel;

  if (!window.matchMedia) {
    window.matchMedia = () => ({
      matches: false,
      media: '',
      addEventListener: noop,
      removeEventListener: noop,
      addListener: noop,
      removeListener: noop
    });
  }
  if (!window.requestAnimationFrame) {
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 0);
    window.cancelAnimationFrame = (id) => clearTimeout(id);
  }
  if (!globalThis.Image || !globalThis.Image.prototype.decode) {
    // Allow tests to control Image onload/onerror deterministically
    class MockImage {
      constructor() {
        this._src = '';
        this.complete = false;
        this.naturalWidth = 0;
        this.naturalHeight = 0;
        this.decoding = 'auto';
        this.onload = null;
        this.onerror = null;
      }
      get src() { return this._src; }
      set src(val) {
        this._src = String(val || '');
        if (!this._src) return;
        queueMicrotask(() => {
          this.complete = true;
          this.naturalWidth = 640;
          this.naturalHeight = 480;
          if (typeof this.onload === 'function') this.onload();
        });
      }
      decode() {
        return Promise.resolve();
      }
    }
    globalThis.Image = MockImage;
    window.Image = MockImage;
  }

  return { ctx2d, channels, MockBroadcastChannel };
}

export function jsonResponse(body, status = 200) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
    text: async () => text
  };
}
