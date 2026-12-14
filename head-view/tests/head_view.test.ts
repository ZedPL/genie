import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  auditCaptiveTransparency,
  GenieHeadView,
  mountGenieHeadView,
  rebaseClientCoords,
  rebaseRect,
  scopeCaptiveCss,
  type EngineRequest,
  type EngineResponse,
  type EngineTransport,
  type HostContainerLike,
  type HostDocumentLike,
  type HostElementLike,
  type HostNodeLike,
  type HostRectLike,
  type HostShadowRootLike,
} from '../src/index.js';
import { CliNdjsonTransport, WasiBatchTransport } from '../src/wasi_transport.js';

class MockNode implements HostNodeLike {
  readonly nodeType: number;
  parentNode: HostNodeLike | null = null;
  readonly childNodes: MockNode[] = [];
  private _text = '';

  constructor(nodeType: number, text = '') {
    this.nodeType = nodeType;
    this._text = text;
  }

  get firstChild(): HostNodeLike | null {
    return this.childNodes[0] ?? null;
  }

  get textContent(): string | null {
    if (this.nodeType === 3) return this._text;
    return this.childNodes.map((c) => c.textContent ?? '').join('');
  }

  set textContent(v: string | null) {
    if (this.nodeType === 3) {
      this._text = v ?? '';
    } else {
      for (const c of this.childNodes) c.parentNode = null;
      this.childNodes.length = 0;
      if (v) {
        this.appendChild(new MockNode(3, v));
      }
    }
  }

  appendChild<T extends HostNodeLike>(node: T): T {
    return this.insertBefore(node, null);
  }

  insertBefore<T extends HostNodeLike>(newNode: T, refNode: HostNodeLike | null): T {
    const child = newNode as unknown as MockNode;
    if (child.parentNode && child.parentNode !== this) {
      child.parentNode.removeChild(child);
    }
    const oldIdx = this.childNodes.indexOf(child);
    if (oldIdx >= 0) this.childNodes.splice(oldIdx, 1);
    const refIdx = refNode ? this.childNodes.indexOf(refNode as unknown as MockNode) : -1;
    if (refIdx >= 0) {
      this.childNodes.splice(refIdx, 0, child);
    } else {
      this.childNodes.push(child);
    }
    child.parentNode = this;
    return newNode;
  }

  removeChild<T extends HostNodeLike>(oldChild: T): T {
    const idx = this.childNodes.indexOf(oldChild as unknown as MockNode);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      (oldChild as unknown as MockNode).parentNode = null;
    }
    return oldChild;
  }
}

class MockElement extends MockNode implements HostElementLike {
  readonly tagName: string;
  readonly attrs = new Map<string, string>();
  readonly listeners = new Map<string, Array<(ev: unknown) => void>>();
  readonly ownerDocument: HostDocumentLike;
  value?: string;
  checked?: boolean;
  scrollLeft = 0;
  scrollTop = 0;
  focusCount = 0;
  mockRect: HostRectLike = { left: 0, top: 0, width: 100, height: 24 };
  readonly style: { cssText: string } = { cssText: '' };
  private _closedShadow: MockShadowRoot | null = null;

  constructor(tagName: string, ownerDocument: HostDocumentLike) {
    super(1);
    this.tagName = tagName.toLowerCase();
    this.ownerDocument = ownerDocument;
  }

  get className(): string {
    return this.attrs.get('class') ?? '';
  }

  set className(v: string) {
    this.attrs.set('class', v);
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name.toLowerCase(), value);
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name.toLowerCase());
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name.toLowerCase()) ?? null;
  }

  addEventListener(type: string, listener: (ev: unknown) => void): void {
    const arr = this.listeners.get(type) ?? [];
    arr.push(listener);
    this.listeners.set(type, arr);
  }

  removeEventListener(type: string, listener: (ev: unknown) => void): void {
    const arr = this.listeners.get(type);
    if (!arr) return;
    const idx = arr.indexOf(listener);
    if (idx >= 0) arr.splice(idx, 1);
  }

  emitMockEvent(type: string, ev: unknown): void {
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
  }

  focus(): void {
    this.focusCount += 1;
  }

  getBoundingClientRect(): HostRectLike {
    return this.mockRect;
  }

  attachShadow(init: { mode: 'closed' | 'open' }): HostShadowRootLike {
    if (this._closedShadow) throw new Error('Shadow root already attached');
    const sr = new MockShadowRoot(init.mode);
    this._closedShadow = sr;
    return sr;
  }

  /** Closed Shadow DOM intentionally keeps public `.shadowRoot` `undefined`. */
  get shadowRoot(): HostShadowRootLike | undefined {
    return this._closedShadow?.mode === 'open' ? this._closedShadow : undefined;
  }
}

class MockShadowRoot extends MockNode implements HostShadowRootLike {
  readonly mode: 'closed' | 'open';
  constructor(mode: 'closed' | 'open') {
    super(11);
    this.mode = mode;
  }
}

function createMockHostEnv(): {
  doc: HostDocumentLike;
  parentBody: MockElement;
  parentSecret: MockElement;
  mountContainer: MockElement & HostContainerLike;
} {
  const doc: HostDocumentLike = {
    createElement(tagName: string): HostElementLike {
      return new MockElement(tagName, doc);
    },
    createElementNS(_ns: string, qualifiedName: string): HostElementLike {
      return new MockElement(qualifiedName, doc);
    },
    createTextNode(data: string): HostNodeLike {
      return new MockNode(3, data);
    },
  };
  const parentBody = new MockElement('body', doc);
  const parentSecret = new MockElement('div', doc);
  parentSecret.setAttribute('id', 'host-secret');
  parentSecret.textContent = 'TOP_SECRET_TOKEN=xyz';
  parentBody.appendChild(parentSecret);

  const mountContainer = new MockElement('div', doc);
  mountContainer.setAttribute('id', 'captive-mount');
  mountContainer.mockRect = { left: 120, top: 240, width: 1024, height: 768 };
  parentBody.appendChild(mountContainer);

  return { doc, parentBody, parentSecret, mountContainer };
}

test('Negative-Control XSS, Script, Attribute & CSS Containment in Closed Shadow DOM', async () => {
  const { mountContainer, parentBody, parentSecret } = createMockHostEnv();
  const dispatched: EngineRequest[] = [];
  const transport: EngineTransport = {
    async send(req) {
      dispatched.push(req);
      if (req.op === 'init') {
        return {
          ok: true,
          output: 'init',
          error: '',
          url: 'https://app.genie.test/',
          title: '',
          viewport: { width: 1024, height: 768 },
          patches: [
            { op: 'reset' },
            {
              op: 'setStylesheet',
              css: [
                '@import url("https://evil.test/exfil.css");',
                ':host(.host-secret) { display: none; }',
                ':host-context(.admin) { color: red; }',
                ':root { --accent: #09f; }',
                'body { background: #fafafa; }',
                '.modal { position: fixed; top: 0; left: 0; width: expression(alert(1)); }',
              ].join('\n'),
            },
            { op: 'createElem', handle: 2, tag: 'html', ns: 'html' },
            { op: 'createElem', handle: 3, tag: 'body', ns: 'html' },
            // Even if hostile patches arrive directly, HeadView defense-in-depth blocks them!
            { op: 'createElem', handle: 4, tag: 'script', ns: 'html' },
            { op: 'createElem', handle: 5, tag: 'base', ns: 'html' },
            { op: 'createElem', handle: 6, tag: 'iframe', ns: 'html' },
            { op: 'createElem', handle: 7, tag: 'a', ns: 'html' },
            { op: 'createText', handle: 8, text: 'Click' },
            { op: 'insertBefore', parent: 1, child: 2, ref: 0 },
            { op: 'insertBefore', parent: 2, child: 3, ref: 0 },
            { op: 'insertBefore', parent: 3, child: 4, ref: 0 },
            { op: 'insertBefore', parent: 3, child: 5, ref: 0 },
            { op: 'insertBefore', parent: 3, child: 6, ref: 0 },
            { op: 'insertBefore', parent: 3, child: 7, ref: 0 },
            { op: 'insertBefore', parent: 7, child: 8, ref: 0 },
            { op: 'setAttr', handle: 7, name: 'onclick', value: 'window.pwnHost()' },
            { op: 'setAttr', handle: 7, name: 'ONERROR', value: 'alert(2)' },
            { op: 'setAttr', handle: 7, name: 'srcdoc', value: '<script>evil()</script>' },
            { op: 'setAttr', handle: 7, name: 'href', value: '  jAvA\nScRiPt:alert(3)' },
            { op: 'setAttr', handle: 7, name: 'src', value: 'data:text/html,<script>x()</script>' },
            { op: 'setAttr', handle: 7, name: 'data-safe', value: 'ok' },
            { op: 'setStyleText', handle: 7, css: 'position: fixed; color: blue; width: expression(x())' },
          ],
          metrics: null,
          pendingFetch: [],
          console: [],
          handleCount: 8,
        };
      }
      return {
        ok: true,
        output: '',
        error: '',
        url: 'https://app.genie.test/',
        title: '',
        viewport: { width: 1024, height: 768 },
        patches: [],
        metrics: null,
        pendingFetch: [],
        console: [],
        handleCount: 8,
      };
    },
  };

  const hv = await mountGenieHeadView(mountContainer, transport);

  // 1. Closed ShadowRoot cannot be read externally on host container.
  assert.equal(mountContainer.shadowRoot, undefined);

  // 2. Host <script> & <base> blocked completely; <iframe> rewritten to inert <div>.
  assert.equal(hv.handles.resolveElement(4), null);
  assert.equal(hv.handles.resolveElement(5), null);
  const inertFrame = hv.handles.resolveElement(6);
  assert.ok(inertFrame);
  assert.equal(inertFrame.tagName, 'div');
  assert.equal(inertFrame.getAttribute('data-genie-inert-tag'), 'iframe');

  // 3. Dangerous attributes stripped; safe attributes preserved; fixed -> absolute.
  const anchor = hv.handles.resolveElement(7);
  assert.ok(anchor);
  assert.equal(anchor.getAttribute('onclick'), null);
  assert.equal(anchor.getAttribute('onerror'), null);
  assert.equal(anchor.getAttribute('srcdoc'), null);
  assert.equal(anchor.getAttribute('href'), null);
  assert.equal(anchor.getAttribute('src'), null);
  assert.equal(anchor.getAttribute('data-safe'), 'ok');
  assert.ok(anchor.style.cssText.includes('position: absolute'));
  assert.ok(!anchor.style.cssText.includes('position: fixed'));
  assert.ok(!anchor.style.cssText.includes('expression'));

  // 4. Scoped stylesheet neutralizes @import, :host probes, expression(), fixed, and rewrites :root/body.
  const css = hv.scopedCss;
  assert.ok(!css.includes('@import'));
  assert.ok(!css.includes(':host'));
  assert.ok(!css.includes('expression'));
  assert.ok(!css.includes('position: fixed'));
  assert.ok(css.includes('.genie-doc'));
  assert.ok(css.includes('[data-genie-tag="body"]'));
  assert.ok(css.includes('position: absolute'));
  assert.equal(scopeCaptiveCss(':host { color: red }'), '.genie-blocked-host { color: red }');

  // 5. Negative-control parent DOM escape / forged event / non-captive handle queries fail closed.
  assert.equal(hv.handles.resolveHandle(parentSecret), null);
  assert.equal(hv.handles.resolveHandle(parentBody), null);
  assert.equal(hv.handles.resolveHandle(mountContainer), null);
  assert.equal(hv.elementHandleFromHostHit(parentSecret), null);
  assert.deepEqual(hv.filterComposedPath([anchor, hv.sandbox.shadowRoot, mountContainer, parentSecret]), [7]);
  assert.equal(hv.getRebasedElementRect(0), null);
  assert.equal(hv.getRebasedElementRect(-1), null);
  assert.equal(hv.getRebasedElementRect(999), null);

  // Forged event targeting parent host node outside ShadowRoot is dropped fail-closed!
  const beforeCount = dispatched.length;
  (hv.sandbox.viewport as MockElement).emitMockEvent('click', {
    target: parentSecret,
    clientX: 300,
    clientY: 400,
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(dispatched.length, beforeCount);

  // 6. Valid captive coordinate rebasing subtracts viewport origin accurately (0 parent offset leak).
  (hv.sandbox.viewport as MockElement).mockRect = { left: 120, top: 240, width: 1024, height: 768 };
  (anchor as MockElement).mockRect = { left: 164, top: 290, width: 88, height: 32 };
  assert.deepEqual(hv.getRebasedElementRect(7), { x: 44, y: 50, w: 88, h: 32 });
  assert.deepEqual(rebaseRect({ left: 100, top: 200, width: -5, height: Number.NaN }, { left: 120, top: 240, width: 800, height: 600 }), {
    x: -20,
    y: -40,
    w: 0,
    h: 0,
  });
  assert.deepEqual(rebaseClientCoords(150, 270, { left: 120, top: 240, width: 1024, height: 768 }), {
    clientX: 30,
    clientY: 30,
  });

  // Legitimate captive click forwards opaque handle 7 with rebased coordinates!
  (hv.sandbox.viewport as MockElement).emitMockEvent('click', {
    target: anchor,
    clientX: 180,
    clientY: 305,
  });
  await new Promise((r) => setTimeout(r, 10));
  const lastEv = dispatched.at(-1);
  assert.ok(lastEv && lastEv.op === 'dispatchEvent');
  assert.equal(lastEv.handle, 7);
  assert.equal(lastEv.clientX, 60);
  assert.equal(lastEv.clientY, 65);
  hv.dispose();
});

test('E2E Head View + Built Pure-Zed Native CLI Engine + Anti-Detection Transparency', async (t) => {
  const candidates = [
    resolve(process.cwd(), 'build/genie'),
    resolve(process.cwd(), '../build/genie'),
  ];
  const cliPath = candidates.find((p) => existsSync(p));
  if (!cliPath) {
    t.skip(`Native CLI binary not built at ${candidates.join(' or ')}`);
    return;
  }
  const { mountContainer } = createMockHostEnv();
  const transport = new CliNdjsonTransport(cliPath);
  const hv = await mountGenieHeadView(mountContainer, transport, { width: 1024, height: 768 });
  try {
    const loadResp = await hv.loadHtml(
      [
        '<!DOCTYPE html><html><head><title>CaptiveShop</title>',
        '<style>body { font-size: 16px; } .banner { position: fixed; top: 0; }</style>',
        '</head><body>',
        '<input id="q" type="text" value="shoes" />',
        '<button id="go" onclick="hostXss()">Search</button>',
        '<div id="res" class="banner">idle</div>',
        '<script>',
        'document.getElementById("go").addEventListener("click", () => {',
        '  document.getElementById("res").firstChild.nodeValue = "found:" + document.getElementById("q").value;',
        '});',
        '</script></body></html>',
      ].join(''),
      'https://shop.genie.test/',
    );
    assert.equal(loadResp.ok, true);
    assert.equal(hv.title, 'CaptiveShop');
    assert.ok(hv.scopedCss.includes('[data-genie-tag="body"]'));
    assert.ok(!hv.scopedCss.includes('position: fixed'));

    // Find mirrored <button> handle in closed Shadow DOM without ever trusting parent DOM!
    const btnHandle = 5;
    const btn = hv.handles.resolveElement(btnHandle, true);
    assert.ok(btn);
    assert.equal(btn.tagName, 'button');
    assert.equal(btn.getAttribute('onclick'), null);

    // Click mirrored button via Shadow DOM event listener -> engine updates DOM -> incremental patch!
    (hv.sandbox.viewport as MockElement).mockRect = { left: 200, top: 100, width: 1024, height: 768 };
    (hv.sandbox.viewport as MockElement).emitMockEvent('click', {
      target: btn,
      clientX: 225,
      clientY: 130,
    });
    await new Promise((r) => setTimeout(r, 80));

    const resNode = hv.handles.resolveElement(7, true);
    assert.ok(resNode);
    assert.equal(resNode.textContent, 'found:shoes');

    // Audit captive transparency (guest JS sees realistic Chrome + top === self + webdriver === false).
    const audit = await auditCaptiveTransparency(transport);
    assert.equal(audit.passed, true);
    assert.equal(audit.webdriverFalse, true);
    assert.equal(audit.topIsSelf, true);
    assert.equal(audit.parentIsSelf, true);
    assert.equal(audit.frameElementNull, true);
    assert.equal(audit.looksLikeChrome, true);
    assert.equal(audit.noLeakedHostGlobals, true);

    // Confirm agent compaction snapshot reflects live mutated DOM accurately.
    const snap = await hv.snapshot('-i');
    assert.equal(snap.ok, true);
    assert.ok(snap.output.includes('Search'));
  } finally {
    hv.dispose();
    transport.close();
  }
});

test('E2E Head View + In-Process Wasm (node:wasi genie_wasi.wasm) + Closed Shadow DOM', async (t) => {
  const candidates = [
    resolve(process.cwd(), 'build/genie_wasi.wasm'),
    resolve(process.cwd(), '../build/genie_wasi.wasm'),
  ];
  const wasmPath = candidates.find((p) => existsSync(p));
  if (!wasmPath) {
    t.skip(`WASI Wasm module not built at ${candidates.join(' or ')}`);
    return;
  }
  const { mountContainer, parentSecret } = createMockHostEnv();
  const transport = new WasiBatchTransport(wasmPath);
  const hv = await mountGenieHeadView(mountContainer, transport, { width: 960, height: 640 });
  try {
    const loadResp = await hv.loadHtml(
      [
        '<!DOCTYPE html><html><head><title>WasmHeadView</title></head><body>',
        '<input id="u" type="text" value="alice" />',
        '<button id="btn" onclick="escapeToParent()">Run</button>',
        '<div id="msg">pending</div>',
        '<script>',
        'document.getElementById("btn").addEventListener("click", () => {',
        '  document.getElementById("msg").firstChild.nodeValue = "wasm:" + document.getElementById("u").value;',
        '});',
        '</script></body></html>',
      ].join(''),
      'https://wasm.genie.test/',
    );
    assert.equal(loadResp.ok, true);
    assert.equal(hv.title, 'WasmHeadView');
    const btn = hv.handles.resolveElement(5, true);
    assert.ok(btn);
    assert.equal(btn.tagName, 'button');
    assert.equal(btn.getAttribute('onclick'), null);
    assert.equal(hv.handles.resolveHandle(parentSecret), null);

    (hv.sandbox.viewport as MockElement).mockRect = { left: 50, top: 80, width: 960, height: 640 };
    (hv.sandbox.viewport as MockElement).emitMockEvent('click', {
      target: btn,
      clientX: 70,
      clientY: 110,
    });
    await new Promise((r) => setTimeout(r, 120));

    const msgNode = hv.handles.resolveElement(7, true);
    assert.ok(msgNode);
    assert.equal(msgNode.textContent, 'wasm:alice');
    const audit = await auditCaptiveTransparency(transport);
    assert.equal(audit.passed, true);
  } finally {
    hv.dispose();
  }
});
