import { OpaqueHandleTable } from './handles.js';
import {
  rebaseClientCoords,
  rebaseRect,
  sanitizeComposedPath,
  sanitizeElementFromPoint,
} from './metrics.js';
import type {
  EngineRequest,
  EngineResponse,
  EngineTransport,
  HostContainerLike,
  HostElementLike,
  HostNodeLike,
  PatchOp,
  RebasedRect,
} from './protocol.js';
import {
  isBlockedTag,
  isSafeAttribute,
  rewriteSafeTag,
  sanitizeInlineStyle,
  scopeCaptiveCss,
} from './sanitizers.js';
import { createIsolatedSandbox, type IsolatedSandbox } from './sandbox.js';

export { OpaqueHandleTable } from './handles.js';
export * from './anti_detect.js';
export * from './metrics.js';
export * from './protocol.js';
export * from './sanitizers.js';
export * from './sandbox.js';

export interface HeadViewOptions {
  readonly initialUrl?: string;
  readonly width?: number;
  readonly height?: number;
  readonly onTitleChange?: (title: string) => void;
  readonly onPatchesApplied?: (ops: readonly PatchOp[]) => void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';

interface EventShape {
  readonly target?: unknown;
  readonly clientX?: number;
  readonly clientY?: number;
  readonly key?: string;
  readonly code?: string;
}

export class GenieHeadView {
  readonly transport: EngineTransport;
  readonly sandbox: IsolatedSandbox;
  readonly handles: OpaqueHandleTable;
  private readonly options: HeadViewOptions;
  private readonly blockedHandles = new Set<number>();
  private currentTitle = '';
  private disposed = false;
  private readonly unbindListeners: Array<() => void> = [];

  constructor(container: HostContainerLike, transport: EngineTransport, options: HeadViewOptions = {}) {
    this.transport = transport;
    this.options = options;
    this.sandbox = createIsolatedSandbox(container);
    this.handles = new OpaqueHandleTable(this.sandbox.docRoot, this.sandbox.shadowRoot);
    this.attachViewportEvents();
  }

  private attachViewportEvents(): void {
    const vp = this.sandbox.viewport;
    const forward = async (type: string, rawEv: unknown): Promise<void> => {
      if (this.disposed) return;
      const ev = (rawEv && typeof rawEv === 'object' ? rawEv : {}) as EventShape;
      // Fail-closed: only forward events whose target resides cleanly in captive Shadow DOM.
      const handle = this.handles.resolveHandle(ev.target);
      if (handle === null) return;
      const vpRect = vp.getBoundingClientRect();
      const coords =
        typeof ev.clientX === 'number' && typeof ev.clientY === 'number'
          ? rebaseClientCoords(ev.clientX, ev.clientY, vpRect)
          : { clientX: 0, clientY: 0 };
      const targetEl = this.handles.resolveElement(handle, true);
      const valOpt = targetEl && typeof targetEl.value === 'string' ? { value: targetEl.value } : {};
      const chkOpt =
        targetEl && typeof targetEl.checked === 'boolean' && (type === 'change' || type === 'input')
          ? { checked: targetEl.checked }
          : {};
      const keyOpt = typeof ev.key === 'string' ? { key: ev.key } : {};
      const codeOpt = typeof ev.code === 'string' ? { code: ev.code } : {};
      await this.request({
        op: 'dispatchEvent',
        handle,
        type,
        ...coords,
        ...valOpt,
        ...chkOpt,
        ...keyOpt,
        ...codeOpt,
      });
    };

    const specs: ReadonlyArray<readonly [string, (ev: unknown) => void]> = [
      ['click', (ev) => { void forward('click', ev); }],
      ['input', (ev) => { void forward('input', ev); }],
      ['change', (ev) => { void forward('change', ev); }],
      ['keydown', (ev) => { void forward('keydown', ev); }],
      ['focusin', (ev) => { void forward('focus', ev); }],
    ];
    for (const [evtName, fn] of specs) {
      vp.addEventListener(evtName, fn);
      this.unbindListeners.push(() => vp.removeEventListener(evtName, fn));
    }
  }

  async init(): Promise<EngineResponse> {
    const req: EngineRequest = {
      op: 'init',
      ...(this.options.initialUrl !== undefined ? { url: this.options.initialUrl } : {}),
      ...(this.options.width !== undefined ? { width: this.options.width } : {}),
      ...(this.options.height !== undefined ? { height: this.options.height } : {}),
    };
    return this.request(req);
  }

  async loadHtml(html: string, url?: string, execScripts = true): Promise<EngineResponse> {
    return this.request({
      op: 'loadHtml',
      html,
      ...(url !== undefined ? { url } : {}),
      execScripts,
    });
  }

  async snapshot(flags = '-i'): Promise<EngineResponse> {
    return this.request({ op: 'snapshot', flags });
  }

  async agentCmd(cmd: string): Promise<EngineResponse> {
    return this.request({ op: 'agentCmd', cmd });
  }

  async evalJs(code: string): Promise<EngineResponse> {
    return this.request({ op: 'eval', code });
  }

  async tick(deltaMs = 16): Promise<EngineResponse> {
    return this.request({ op: 'tick', deltaMs });
  }

  async request(req: EngineRequest): Promise<EngineResponse> {
    if (this.disposed) {
      throw new Error('GenieHeadView is disposed');
    }
    const resp = await this.transport.send(req);
    this.applyPatches(resp.patches);
    return resp;
  }

  /** Applies sanitized engine [PatchOp]s inside the closed ShadowRoot container. */
  applyPatches(ops: readonly PatchOp[]): void {
    for (const op of ops) {
      switch (op.op) {
        case 'reset': {
          this.clearDocRoot();
          this.handles.reset();
          this.blockedHandles.clear();
          break;
        }
        case 'createElem': {
          if (isBlockedTag(op.tag)) {
            this.blockedHandles.add(op.handle);
            break;
          }
          const rewritten = rewriteSafeTag(op.tag);
          const el =
            op.ns === 'svg'
              ? this.sandbox.doc.createElementNS(SVG_NS, rewritten.tag)
              : op.ns === 'mathml'
                ? this.sandbox.doc.createElementNS(MATHML_NS, rewritten.tag)
                : this.sandbox.doc.createElement(rewritten.tag);
          if (rewritten.tag === 'html' || rewritten.tag === 'body') {
            el.setAttribute('data-genie-tag', rewritten.tag);
          }
          if (rewritten.inertFrom) {
            el.setAttribute('data-genie-inert-tag', rewritten.inertFrom);
          }
          this.handles.registerCreatedNode(op.handle, el);
          break;
        }
        case 'createText': {
          const tn = this.sandbox.doc.createTextNode(op.text);
          this.handles.registerCreatedNode(op.handle, tn);
          break;
        }
        case 'setAttr': {
          if (!isSafeAttribute(op.name, op.value)) break;
          const el = this.handles.resolveElement(op.handle);
          if (el) el.setAttribute(op.name, op.value);
          break;
        }
        case 'removeAttr': {
          if (!isSafeAttribute(op.name, '')) break;
          const el = this.handles.resolveElement(op.handle);
          if (el) el.removeAttribute(op.name);
          break;
        }
        case 'setText': {
          const nd = this.handles.resolveNode(op.handle);
          if (nd) nd.textContent = op.text;
          break;
        }
        case 'insertBefore': {
          if (this.blockedHandles.has(op.child) || this.blockedHandles.has(op.parent)) break;
          const parent = this.handles.resolveNode(op.parent);
          const child = this.handles.resolveNode(op.child);
          const refNode = op.ref > 0 ? this.handles.resolveNode(op.ref) : null;
          if (parent && child) {
            parent.insertBefore(child, refNode);
          }
          break;
        }
        case 'removeNode': {
          const nd = this.handles.resolveNode(op.handle);
          if (nd && nd.parentNode) {
            nd.parentNode.removeChild(nd);
          }
          this.handles.removeNode(op.handle);
          this.blockedHandles.delete(op.handle);
          break;
        }
        case 'setStyleText': {
          const el = this.handles.resolveElement(op.handle);
          if (el) el.style.cssText = sanitizeInlineStyle(op.css);
          break;
        }
        case 'setValue': {
          const el = this.handles.resolveElement(op.handle);
          if (el) {
            el.value = op.value;
            el.setAttribute('value', op.value);
          }
          break;
        }
        case 'setChecked': {
          const el = this.handles.resolveElement(op.handle);
          if (el) {
            el.checked = op.checked;
            if (op.checked) el.setAttribute('checked', '');
            else el.removeAttribute('checked');
          }
          break;
        }
        case 'setTitle': {
          this.currentTitle = op.title;
          this.options.onTitleChange?.(op.title);
          break;
        }
        case 'setStylesheet': {
          this.sandbox.setCaptiveStylesheet(op.css);
          break;
        }
        case 'focus': {
          const el = this.handles.resolveElement(op.handle, true);
          if (el) el.focus();
          break;
        }
        case 'scrollTo': {
          const el = this.handles.resolveElement(op.handle, true) ?? this.sandbox.viewport;
          el.scrollLeft = Math.max(0, op.x);
          el.scrollTop = Math.max(0, op.y);
          break;
        }
      }
    }
    this.options.onPatchesApplied?.(ops);
  }

  private clearDocRoot(): void {
    const root = this.sandbox.docRoot as HostNodeLike & { firstChild?: HostNodeLike | null };
    while (root.firstChild) {
      root.removeChild(root.firstChild);
    }
  }

  /** Returns viewport-rebased bounding rect for captive handle ID, or `null` if invalid/foreign. */
  getRebasedElementRect(handle: number): RebasedRect | null {
    const el = this.handles.resolveElement(handle, true);
    if (!el) return null;
    return rebaseRect(el.getBoundingClientRect(), this.sandbox.viewport.getBoundingClientRect());
  }

  elementHandleFromHostHit(node: unknown): number | null {
    return sanitizeElementFromPoint(node, this.handles);
  }

  filterComposedPath(path: readonly unknown[]): number[] {
    return sanitizeComposedPath(path, this.handles);
  }

  get title(): string {
    return this.currentTitle;
  }

  get scopedCss(): string {
    return this.sandbox.getAppliedScopedCss() || scopeCaptiveCss('');
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const unbind of this.unbindListeners) unbind();
    this.unbindListeners.length = 0;
    this.handles.reset();
    this.clearDocRoot();
  }
}

export async function mountGenieHeadView(
  container: HostContainerLike,
  transport: EngineTransport,
  options: HeadViewOptions = {},
): Promise<GenieHeadView> {
  const hv = new GenieHeadView(container, transport, options);
  await hv.init();
  return hv;
}
