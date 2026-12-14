export type DomNamespaceStr = 'html' | 'svg' | 'mathml';

export type PatchOp =
  | { readonly op: 'reset' }
  | { readonly op: 'createElem'; readonly handle: number; readonly tag: string; readonly ns: DomNamespaceStr }
  | { readonly op: 'createText'; readonly handle: number; readonly text: string }
  | { readonly op: 'setAttr'; readonly handle: number; readonly name: string; readonly value: string }
  | { readonly op: 'removeAttr'; readonly handle: number; readonly name: string }
  | { readonly op: 'setText'; readonly handle: number; readonly text: string }
  | { readonly op: 'insertBefore'; readonly parent: number; readonly child: number; readonly ref: number }
  | { readonly op: 'removeNode'; readonly handle: number }
  | { readonly op: 'setStyleText'; readonly handle: number; readonly css: string }
  | { readonly op: 'setValue'; readonly handle: number; readonly value: string }
  | { readonly op: 'setChecked'; readonly handle: number; readonly checked: boolean }
  | { readonly op: 'setTitle'; readonly title: string }
  | { readonly op: 'setStylesheet'; readonly css: string }
  | { readonly op: 'focus'; readonly handle: number }
  | { readonly op: 'scrollTo'; readonly handle: number; readonly x: number; readonly y: number };

export interface ViewportSize {
  readonly width: number;
  readonly height: number;
}

export interface RebasedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface MetricsQueryResult {
  readonly rect: RebasedRect;
  readonly offset: { readonly top: number; readonly left: number; readonly width: number; readonly height: number };
  readonly scroll: { readonly top: number; readonly left: number; readonly width: number; readonly height: number };
  readonly computed: string;
}

export interface PendingFetch {
  readonly id: number;
  readonly method: string;
  readonly url: string;
  readonly body: string;
}

export interface ConsoleEntry {
  readonly level: string;
  readonly text: string;
}

export interface EngineResponse {
  readonly ok: boolean;
  readonly output: string;
  readonly error: string;
  readonly url: string;
  readonly title: string;
  readonly viewport: ViewportSize;
  readonly patches: readonly PatchOp[];
  readonly metrics: MetricsQueryResult | null;
  readonly pendingFetch: readonly PendingFetch[];
  readonly console: readonly ConsoleEntry[];
  readonly handleCount: number;
}

export type EngineRequest =
  | { readonly op: 'init'; readonly url?: string; readonly width?: number; readonly height?: number; readonly nowMs?: number; readonly seed?: number }
  | { readonly op: 'loadHtml'; readonly html: string; readonly url?: string; readonly execScripts?: boolean }
  | { readonly op: 'agentCmd'; readonly cmd: string }
  | { readonly op: 'snapshot'; readonly flags?: string }
  | { readonly op: 'eval'; readonly code: string }
  | { readonly op: 'tick'; readonly deltaMs?: number }
  | {
      readonly op: 'dispatchEvent';
      readonly handle: number;
      readonly type: string;
      readonly value?: string;
      readonly checked?: boolean;
      readonly key?: string;
      readonly code?: string;
      readonly clientX?: number;
      readonly clientY?: number;
    }
  | { readonly op: 'metricReply'; readonly vpWidth?: number; readonly vpHeight?: number; readonly text?: string; readonly fontSize?: number; readonly width?: number; readonly height?: number }
  | { readonly op: 'queryMetrics'; readonly handle: number; readonly prop?: string }
  | { readonly op: 'networkReply'; readonly reqId: number; readonly status: number; readonly statusText: string; readonly url?: string; readonly body: string; readonly headers?: readonly (readonly [string, string])[]; readonly networkError?: string }
  | { readonly op: 'wsEvent'; readonly wsId: number; readonly kind: string; readonly data?: string; readonly code?: number; readonly reason?: string }
  | { readonly op: 'sseChunk'; readonly esId: number; readonly chunk: string };

export interface EngineTransport {
  send(req: EngineRequest): Promise<EngineResponse>;
}

/** Minimal structural DOM types allowing real browsers and Node test doubles with zero dependencies. */
export interface HostRectLike {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface HostNodeLike {
  readonly nodeType: number;
  parentNode: HostNodeLike | null;
  textContent: string | null;
  appendChild<T extends HostNodeLike>(node: T): T;
  insertBefore<T extends HostNodeLike>(newNode: T, refNode: HostNodeLike | null): T;
  removeChild<T extends HostNodeLike>(oldChild: T): T;
}

export interface HostElementLike extends HostNodeLike {
  readonly tagName: string;
  className: string;
  value?: string;
  checked?: boolean;
  scrollLeft: number;
  scrollTop: number;
  readonly style: { cssText: string };
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  getAttribute(name: string): string | null;
  addEventListener(type: string, listener: (ev: unknown) => void, options?: boolean | { capture?: boolean; passive?: boolean }): void;
  removeEventListener(type: string, listener: (ev: unknown) => void, options?: boolean | { capture?: boolean }): void;
  focus(): void;
  getBoundingClientRect(): HostRectLike;
}

export interface HostShadowRootLike extends HostNodeLike {
  readonly mode: 'closed' | 'open';
  appendChild<T extends HostNodeLike>(node: T): T;
}

export interface HostDocumentLike {
  createElement(tagName: string): HostElementLike;
  createElementNS(namespaceURI: string, qualifiedName: string): HostElementLike;
  createTextNode(data: string): HostNodeLike;
}

export interface HostContainerLike extends HostElementLike {
  attachShadow(init: { mode: 'closed' | 'open' }): HostShadowRootLike;
  readonly ownerDocument: HostDocumentLike;
}
