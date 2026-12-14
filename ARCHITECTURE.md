# Genie — Architecture & Implementation Plan

> **Genie** is a parallel-first captive browser engine, ultra-fast JS engine, `agent-browser` DOM compaction runtime, and isolated TypeScript Head View built in **pure Zed** (`SyntaxMode::DotAssign`) targeting native execution, WASI (`wasm32-wasi`), and standalone WebAssembly (`wasm32`).

---

## 1. Design Goals & Non-Negotiable Constraints

1. **Zero edits outside `/home/luke/Work/genie`:** Uses `zedc` from `/home/luke/Work/zed-impl` and imports reusable primitives from `/home/luke/Work/libzed` (`core.ds`, `core.intern`, `core.hash`, `text.text`, `algo.incremental`, `sys.parallel`, `codec.base`, `proto.json_rpc`), with zero modifications to `zed-impl` or `libzed`.
2. **Pure by default (`PortCaps = []`):** All parsing, DOM, CSS/Stylo, Layout, JS VM, Security, and Compaction subsystems live in pure capability-free Zed units. Host/WASI/Wasm I/O enters solely at thin outer boundary units (`src/cli/`, `src/wasm/`).
3. **Arena & Perceus `RC=1` discipline:** Every tree/graph (`DomArena`, `CssArena`, `LayoutArena`, `JsHeap`) is a flat contiguous array addressed by integer IDs (`NodeId`, `RuleId`, `BoxId`, `ObjId`) with bounds-checked `.set(...) else #outOfBounds -> []` updates for `O(1)` in-place reuse and `live_objects() == 0` leak-freedom.
4. **Strict `<= O(n log n)` iterative algorithms:** Zero unbounded recursion, zero `O(n^2)` scans; explicit iterative worklists, Bloom-filter fast-rejects, rule trees, and radix/sorted tables.
5. **1-Core == N-Core deterministic parallelism & PE:** Parallel CSS selector matching, layout passes, and incremental restyle cones preserve deterministic ordering across core counts; JS VM dispatch uses Zed Partial Evaluation (`S0`/`I1` staging + `mix`) for Futamura-projected execution speedups.
6. **Zero parent-page leakage & full captive transparency:** The Head View (`head-view/`) isolates captive UI inside a closed ShadowRoot + CSS containment using opaque handle tables, coordinate rebasing, and standard Chrome environment semantics.

---

## 2. Repository & Package Layout

```text
/home/luke/Work/genie/
├── zed.manifest                  # Package manifest (cprefix = "genie", explicit minimal grants)
├── ARCHITECTURE.md               # This architecture & milestone plan
├── ZED_SHORTCOMINGS.md           # Living log of zedc/libzed/PE/Wasm findings & reproducers
├── docs/
│   └── WEB_API_PARETO_95.md      # Blink WebIDL survey & Pareto ~95% coverage matrix
├── src/
│   ├── core/                     # Shared IDs, string pool, deterministic PRNG, UTF-8/byte helpers
│   ├── dom/                      # HTML5 tokenizer, tree builder, DOM arena, Shadow DOM, Observers, Forms, Events
│   ├── css/                      # CSS Syntax L3, Selectors L4, Cascade/@layer, Stylo Bloom/RuleTree/Parallel, CSSOM
│   ├── layout/                   # Quantum/Servo Box tree, BFC/IFC, Flex, Grid, Table, Floats, Positioned, Stacking
│   ├── net/                      # URL/Origin/SOP, RFC 6265 Cookies, Storage, History, EventLoop, Fetch/CORS/WS/SSE, CSP
│   ├── js/                       # JS Lexer/Parser/Compiler, Compact Register Bytecode, Shapes/ICs, RC+CycleGC, PE mix
│   ├── webapi/                   # Pareto-95 JS <-> Browser Engine native bindings (Window, DOM, Net, Streams, Crypto)
│   ├── agent/                    # agent-browser DOM compaction, ARIA roles/names, @eN ref lifecycle, command engine
│   ├── protocol/                 # Genie Host <-> Wasm patch/event/metric ABI & JSON-RPC framing
│   ├── cli/                      # Native / WASI CLI runner & interactive command loop
│   └── wasm/                     # Standalone Wasm & WASI entrypoints
├── head-view/                    # Pluggable TypeScript -> JS isolated Head View shim
│   ├── tsconfig.json
│   ├── src/
│   │   ├── index.ts              # Public mountGenieHeadView(container, options) API
│   │   ├── protocol.ts           # PatchOps, HostEvents, MetricQueries, Opaque HandleTable
│   │   ├── sandbox.ts            # Closed ShadowRoot, CSS scoping/containment, coordinate rebasing
│   │   ├── metrics.ts            # Live DOMRect/offset/client/scroll/computedStyle/matchMedia/text measure
│   │   └── anti_detect.ts        # Captive transparency & parent-escape guards
│   └── tests/                    # Node + isolated DOM containment & negative-control test suite
├── tests/                        # Pure Zed unit, WPT-conformance, JS spec, integration & parity tests
└── benchmarks/                   # Interpreted vs PE-mix JS benchmarks & scaling checks
```

---

## 3. Core Subsystem Architectures

### 3.1 HTML5 Parser & Arena DOM (`src/dom/`)
Porting WHATWG HTML5 + Servo's `html5ever` architecture into iterative Zed:
- **Tokenizer (`html5_tok.zed`):** Iterative state machine (`#data`, `#tagOpen`, `#tagName`, `#beforeAttrName`, `#attrName`, `#afterAttrName`, `#beforeAttrVal`, `#attrValDouble`, `#attrValSingle`, `#attrValUnquoted`, `#selfClosingStartTag`, `#bogusComment`, `#commentStart`, `#rcdata`, `#rawtext`, `#scriptData`, `#doctype`) using `IntervalSet` ASCII character classes and preallocated attribute vectors.
- **Tree Builder (`html5_tree.zed`):**
  - Insertion modes (`#initial`, `#beforeHtml`, `#beforeHead`, `#inHead`, `#afterHead`, `#inBody`, `#text`, `#inTable`, `#inTableText`, `#inCaption`, `#inColumnGroup`, `#inTableBody`, `#inRow`, `#inCell`, `#inSelect`, `#inTemplate`, `#afterBody`, `#inFrameset`, `#afterFrameset`).
  - **Open Elements Stack & Active Formatting Elements List:** Implements the **Adoption Agency Algorithm** (bounded outer/inner loop caps per WHATWG §13.2.6.4.7) and **Foster Parenting** (inserting misnested content before the last `<table>` when inside table modes).
  - **Document Modes:** `#standards`, `#limitedQuirks`, `#quirks` inferred from DOCTYPE tokens.
  - **Foreign Content (SVG / MathML):** Automatic namespace switching, camelCase/adjusted SVG & MathML tag/attribute name fixup tables, and foreign-content breakout tags.
  - **`<template>` & Fragments:** Inert template-content `DocumentFragment` nodes (`content_root_id`); context-aware fragment parsing (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `DOMParser`).
- **DOM Arena (`dom_arena.zed`):**
  - Flat `[DomNode]` vector with parent/first_child/last_child/prev_sibling/next_sibling integer links (`-1` sentinel inside internal arena representation only; public Zed APIs return `NodeId | #none` or `#outOfBounds`), attribute slice store, text payload pool, `RC=1` mutation helpers, and generation counters for safe ref/iterator invalidation.
  - **Shadow DOM & `<slot>` Distribution (`shadow.zed`):** Open/closed `ShadowRoot` attached to host `Element`, `slot` assignment by name, flattened-tree children traversal for style/layout/compaction, and `CustomElementRegistry` lifecycle callbacks (`connectedCallback`, `disconnectedCallback`, `attributeChangedCallback`) queued via Custom Element Reaction Queue.
  - **`MutationObserver`, `Range`, `TreeWalker` (`observers.zed`, `range.zed`):** Microtask-batched `MutationRecord` emission (`childList`, `attributes`, `characterData`, `oldValue`), live range boundary adjustment, and filtered traversal.

### 3.2 Stylo-Style Parallel CSS Engine (`src/css/`)
Porting Firefox Quantum / Servo **Stylo** (`components/style`):
- **CSS Syntax Level 3 (`css_tok.zed`, `css_parse.zed`):** Zero-backtracking streaming tokenizer (`Ident`, `Function`, `AtKeyword`, `Hash`, `String`, `Url`, `Number`, `Percentage`, `Dimension`, `Delim`, `Whitespace`, `Comment`, `{ } [ ] ( ) : ; ,`) and qualified rule / at-rule parser (`@layer`, `@media`, `@supports`, `@container`, `@keyframes`, `@import`).
- **Selectors Level 4 (`selectors.zed`):** Compiled selector lists & specificity `(a, b, c)` tuples; combinators (` `, `>`, `+`, `~`), pseudo-classes (`:is`, `:where`, `:not`, `:has`, `:nth-child(An+B [of S])`, `:first-child`, `:last-child`, `:empty`, `:checked`, `:disabled`, `:valid`, `:invalid`, `:focus`, `:hover`), and attribute operators (`=`, `~=`, `|=`, `^=`, `$=`, `*=`).
- **Stylo Fast Matching & Rule Sharing:**
  - **Ancestor Bloom Filter (`bloom.zed`):** 64-bit counting Bloom filter (push/pop per element on top-down traversal) enabling `O(1)` fast-reject of descendant/child selectors when ancestor tag/id/class hashes are absent.
  - **Rule Tree (`rule_tree.zed`):** Shared persistent trie of `(RuleNode -> parent, declaration_block_id, cascade_priority)` deduplicating identical matched rule paths across sibling elements.
  - **Cascade & `@layer` (`cascade.zed`):** Author/User/UA origins, `!important` reversal, explicit `@layer` priority ranks, specificity tie-breaking, source order, CSS Custom Properties (`--*`) inheritance + `var(--x, fallback)` cycle-detecting expansion, `calc()`/`min()`/`max()`/`clamp()` resolution, `@media`/`@supports`/`@container` query evaluation, and `@keyframes` interpolation.
  - **Parallel Traversal & Incremental Invalidation (`restyle.zed`):** Level-by-level parallel style computation (`partition_chunks` / `reduce_tree` deterministic order) + dirty-cone invalidation tracked via `libzed.algo.incremental` (`IncDag` / dirty flags + early cutoff when computed style hash is unchanged).

### 3.3 Quantum / Servo Parallel Layout Engine (`src/layout/`)
No pixel rasterizer, no media decoders; full geometric box tree and CSSOM measurement engine:
- **Box Tree Construction (`box_tree.zed`):** Parallel flow tree construction from DOM + ComputedStyle; anonymous block wrappers around mixed block/inline children, `display: none` / `display: contents` flattening, table fixup wrappers (`table` -> `table-row-group` -> `table-row` -> `table-cell`).
- **Pluggable Text Metrics Interface (`text_metrics.zed`):**
  - Mode A (**Deterministic Built-in Metrics** for headless/CLI/WASI/testing): exact proportional & monospace glyph advance/line-height/ascent/descent tables + word-break/CJK/whitespace rules.
  - Mode B (**Live Head-View Callback Metrics**): forwards text measurement queries through the Head View bridge (`metrics.ts`) when mounted inside a real browser!
- **Parallel Layout Algorithms (`bfc.zed`, `ifc.zed`, `flex.zed`, `grid.zed`, `table.zed`, `positioned.zed`):**
  - **BFC:** Width/margin/border/padding resolution (`box-sizing: content-box | border-box`), auto margins centering, top/bottom margin collapsing across siblings and empty blocks, `min/max-width/height`.
  - **IFC:** Line-box fragmentation, soft/hard line breaking, `text-align`, `vertical-align`, inline-block boxes.
  - **Flexbox:** Row/column main & cross axes, `flex-wrap`, `flex-grow`/`flex-shrink` frozen-violation loop, `justify-content`, `align-items`/`align-content`/`align-self`, `gap`, `order`.
  - **CSS Grid:** Explicit/implicit track sizing (`px`, `%`, `fr`, `auto`, `minmax()`), auto-placement (`row`/`column`/`dense`), span resolution, grid alignment.
  - **Tables:** Fixed (`table-layout: fixed`) and automatic column width distribution, `colspan`/`rowspan`.
  - **Floats & Positioned:** Left/right float band placement & `clear`, `relative` visual offset, `absolute`/`fixed` containing-block resolution, `sticky` viewport-clamped offset, stacking context tree (`z-index` sorted layers).
- **CSSOM Query Engine (`cssom_layout.zed`):** Computes exact `DOMRect`s (`getBoundingClientRect`, `getClientRects`), `offsetTop/Left/Width/Height/Parent`, `clientTop/Left/Width/Height`, `scrollTop/Left/Width/Height`, and `getComputedStyle` resolved values (delegating to live Head View when attached, or pure Zed layout tree when headless).

### 3.4 Core Browser Subsystems (`src/net/`)
- **URL, Origin, SOP (`url.zed`):** Full WHATWG URL parser/serializer, percent-encoding/decoding, relative resolution, tuple origin `(scheme, host, port)` & opaque origin equality, same-origin / same-site checks.
- **RFC 6265 Cookie Jar (`cookies.zed`):** Parses `Set-Cookie`, enforces `Domain` (tail-match & PSL guard hooks), `Path` prefix match, `Expires`/`Max-Age`, `Secure`, `HttpOnly` (hidden from `document.cookie`, sent on HTTP requests), `SameSite=Strict|Lax|None`, host-only flag, eviction on expiry/overwrite.
- **Storage & History (`storage.zed`, `history.zed`):** Origin-partitioned `localStorage` and session-partitioned `sessionStorage`; session history ring with `pushState`/`replaceState`/`back`/`forward`/`go` firing `PopStateEvent`/`HashChangeEvent`.
- **Event Loop (`event_loop.zed`):** Macrotask queues (timers, network, UI input, DOM manipulation), microtask checkpoint draining `Promise` reaction jobs and `MutationObserver` deliveries after every script/task boundary, `requestAnimationFrame` frame step, deterministic virtual clock + wall clock support.
- **Fetch / CORS / Streams / Realtime (`fetch.zed`, `realtime.zed`, `streams.zed`):** `Headers`, `Request`, `Response`, CORS preflight & `Access-Control-Allow-*` validation, redirect handling (`follow`/`error`/`manual`), `WebSocket` & `EventSource` state machines wired to host network port.
- **CSP Level 3 (`csp.zed`):** Policy parser (`default-src`, `script-src`, `style-src`, `connect-src`, `frame-ancestors`, `'self'`, `'none'`, `'unsafe-inline'`, `'unsafe-eval'`, `'nonce-...'`, `'sha256-...'`) enforced before script evaluation, style injection, `fetch`/`XHR`/`WebSocket`, and `eval`/`Function`.

### 3.5 Zed-Idiomatic JS Engine + Futamura Partial Evaluation (`src/js/`)

#### Architectural Synthesis Across Modern Compact JS Engines
| Engine | Key Idea Adopted in Genie JS |
|---|---|
| **Hermes** | Compact fixed-width register bytecode (`Op` + `dst, a, b`), pre-compiled/flattened constant & string tables, eager bytecode verification. |
| **QuickJS / QuickJS-NG** | Clean minimal ES2024+ spec coverage, compact interned atom IDs (`builtins` + dynamic `StringInterner`), small predictable value tagging, deterministic `RC` + explicit cycle collector (`gc_mark_sweep_cycles`). |
| **V8 / QuickJS-NG / Zipp** | Hidden-class **Shapes** (`ShapeArena` mapping `(shape_id, prop_atom) -> slot_offset`) + monomorphic/polymorphic **Inline Caches (ICs)** indexed by bytecode PC. |
| **Boa** | Clean modular Rust/functional separation of lexer, Pratt parser, AST, bytecode compiler, VM, and built-in prototypes (`Object`, `Array`, `Function`, `Promise`, `Map`, `Set`, `RegExp`, `TypedArray`, `Proxy`). |
| **Lumen** | Functional/dataflow-friendly immutable bytecode & arena representations eliminating hidden shared mutable aliasing. |
| **Zed Native** | Perceus `RC=1` in-place array/object slot mutation, bounded `IntervalSet` character scanning, and **Partial Evaluation (`mix`) / 1st Futamura Projection**! |

#### Value Representation & Cycle-Safe Perceus Memory Model
- **`JsVal`:** Tagged algebraic value in Zed (`#jsUndef | #jsNull | #jsBool(bool) | #jsInt(int) | #jsNum(f64) | #jsStr(int) | #jsSym(int) | #jsBigInt(Utf8String) | #jsObj(int) | #jsFn(int) | #jsHost(int)`), avoiding pointer-tag UB and compiling cleanly on both Cranelift native and Wasm32!
- **Heap Arenas (`JsHeap`):** Contiguous `[JsObj]` (shape_id + dense property `[JsVal]` + array elements `[JsVal]` + prototype `obj_id` + internal slot kind/data), `[JsClosure]` (func_id + captured upvalue cell IDs), and `[JsCell]` (mutable closure bindings). All updates bounds-check first and `.set(...) else #outOfBounds -> []` for `RC=1` in-place speed.
- **Deterministic Cycle Collector (`gc_collect_cycles`):** Because JS closures (`fn -> env -> fn`) and `obj.self = obj` create cycles while Zed uses Perceus RC over DAG arenas, `JsHeap` tracks an explicit root set (VM stack, globals, microtask queue, active event listeners, DOM-pinned wrappers) and periodically runs an iterative tri-color mark-and-sweep **free-list collector** inside `JsHeap`'s object/cell arenas — zero `RC` leaks in Zed (`live_objects() == 0`) AND zero JS reference cycles!

#### Partial Evaluation & 1st Futamura Projection (`src/js/pe_specialize.zed`)
We exploit Zed's Partial Evaluation (`mix`, `S0`/`I1` staging, Jones's "The Trick") at two levels:
1. **1st Futamura Projection via `mix(js_vm_run_static, constant_bytecode_bundle)`:**
   - Pure interpreter kernel `js_vm_exec_prog(prog: StaticBytecode, arg0: int, arg1: int) -> int` is structured with pure dataflow transitions so `prog` (code words, constant pool, jump targets, pre-resolved monomorphic property slot offsets from Shapes) is fixed at **`S0`/`I1`** while runtime inputs (`arg0`, `arg1`, dynamic register state) arrive at **`H_inf`**.
   - Calling `specialized_kernel = mix(js_vm_exec_prog, hot_bytecode)` causes `zed-stage` to unroll/specialize away the bytecode fetch-decode switch and constant pool lookups into residual straight-line Zed / Wasm / native loops!
2. **Staged Inline Caches & Shape Specialization:**
   - Monomorphic property lookups (`obj.x + obj.y`) carry a `StaticShapeExpect` at `S0`/`I1`, turning dynamic hash/shape-tree walks into a single `if obj.shape == EXPECTED_SHAPE` fast-path direct array load!
3. **Empirical Verification & `ZED_SHORTCOMINGS.md`:**
   - Every PE limitation encountered when `mix` evaluates loops, allocations, or polymorphic dispatch over JS bytecode arenas will be measured, documented with minimal `.zed` reproducers in `ZED_SHORTCOMINGS.md`, and benchmarked (`interpreted` vs `mix`-specialized) in `benchmarks/js_pe_bench.zed`.

### 3.6 `agent-browser` DOM Compaction Engine (`src/agent/`)
Faithfully implementing the `agent-browser` accessibility & `@eN` ref workflow natively without CDP:
- **Semantic Role & Name Engine:** Maps HTML elements + explicit ARIA (`role`, `aria-label`, `aria-labelledby`, `aria-describedby`, `aria-hidden`, `aria-disabled`, `aria-checked`, `aria-selected`, `aria-expanded`, `aria-pressed`, `aria-modal`, `tabindex`) and `<label for="...">` associations into canonical accessible roles, names, values, and states.
- **Visibility & Interactability Filtering:** Prunes `display: none`, `visibility: hidden`, `hidden`, `inert`, `aria-hidden="true"`, and zero-sized unrendered nodes.
  - `snapshot -i`: interactive elements only + ancestor containers needed for structure (`form`, `dialog`, `nav`, `Iframe`).
  - `snapshot -c`: compact mode preserving visible text/status nodes & direct ancestors while pruning empty structural wrappers.
  - `hint="..."` disambiguation: automatically appends `hint="..."` (`name:`, `id:`, `icon:`, `img:`, `in:<context>`) whenever a control has an empty accessible name or shares `(role, name)` with another ref in the snapshot.
- **Deterministic Non-Recycling `@eN` Ref Table (`RefRegistry`):**
  - Refs increment monotonically (`@e1`, `@e2`, ...); deleted/replaced DOM nodes invalidate their refs (never recycled in session).
  - `--delta` mode computes snapshot diffs and emits `removedRefs`.
  - Unique `(role, name)` fallback recovery matches replaced nodes **only** when `(role, name)` was unique in the previous snapshot; ambiguous duplicates fail closed (`#staleRefAmbiguous`).
- **Full Agent Command Set:** `open`, `snapshot`, `click`, `dblclick`, `fill`, `type`, `press`, `select`, `check`, `uncheck`, `hover`, `focus`, `scroll`, `scrollintoview`, `wait`, `eval`, `read`, `get`, `is`, `find`, `console`, `errors`, `network`, `cookies`, `storage`, `back`, `forward`, `reload`, `tab`.

### 3.7 Wasm ABI & Isolated Head View (`src/protocol/`, `head-view/`)
- **Transport Architecture:**
  - `GenieEngine` in Zed exposes a deterministic command-step / patch-stream ABI:
    - **Inbound (`Host -> Genie`):** `Init { url, viewport, ua }`, `LoadHtml { html, base_url }`, `DispatchEvent { handle_id, type, payload }`, `MetricReply { query_id, rects/box/style/text_width }`, `NetworkReply { req_id, status, headers, body }`, `AgentCmd { cmd, args }`, `Tick { now_ms }`.
    - **Outbound (`Genie -> Host`):** `PatchOps` (`CreateElement`, `CreateText`, `SetAttr`, `RemoveAttr`, `SetProp`, `InsertBefore`, `RemoveNode`, `SetStyleText`, `SetClass`, `SetValue`, `SetChecked`, `Focus`, `ScrollTo`), `MetricQuery`, `NetworkRequest`, `AgentReply`, `ConsoleEntry`.
  - Compiles via `zedc` to **Native (`x86_64`/`aarch64`)**, **WASI (`--target wasm --wasi`)**, and **Core Wasm (`--target wasm --standalone`)** (honoring current `zedc` Wasm ABI capabilities and logging any gaps in `ZED_SHORTCOMINGS.md`).
- **Isolated Head View (`head-view/`):**
  - `mountGenieHeadView(container: HTMLElement, opts)` creates a closed ShadowRoot (`container.attachShadow({ mode: 'closed' })`) with an inner sandbox wrapper (`contain: layout style size; position: relative; overflow: auto; isolation: isolate; all: initial`).
  - **CSS Scoping & Containment:** Rewrites captive stylesheets before inserting `<style>` inside the closed ShadowRoot: `:root`/`html` → `.genie-doc`, `body` → `.genie-body`, strips `@import` (unless handled by Genie fetch), rewrites `position: fixed` to container-scoped `position: fixed` trapped via `transform: translateZ(0)` on the captive viewport wrapper so fixed modals/headers cannot escape onto the parent page!
  - **Opaque Handle Table & Coordinate Rebasing:** Every mirrored DOM node has an integer `handleId` in `HandleTable` (`Map<number, Node>` + `WeakMap<Node, number>`). Host DOM nodes outside `shadowRoot` have NO `handleId` and are rejected by every lookup/event/metric API. All `DOMRect`s returned from `getBoundingClientRect` / `getClientRects` / `elementFromPoint` / pointer events subtract `(viewportRect.left, viewportRect.top)`.
  - **Captive Anti-Detection:** Captive JS environment receives `window.top === window.self`, `window.parent === window.self`, `window.frameElement === null`, `navigator.webdriver === false`, realistic Chrome UA + `userAgentData`, standard `screen`/`devicePixelRatio`, and zero leaked shim globals.

---

## 4. Phased Verification & Implementation Roadmap

| Milestone | Scope & Deliverables | Verification Gates |
|---|---|---|
| **M0: Toolchain, Architecture & Specs** | `zed.manifest`, `ARCHITECTURE.md`, `docs/WEB_API_PARETO_95.md`, initial `ZED_SHORTCOMINGS.md`, `zedc` Wasm/PE smoke baseline | `zedc check/test/run` + Wasm/WASI smoke pass |
| **M1: HTML5 Parser, DOM Arena & Core Browser State** | HTML5 tokenizer + tree builder (adoption agency, foster parenting, `<template>`, SVG/MathML, Shadow DOM + `<slot>`), DOM arena (`RC=1`), `MutationObserver`, `Range`, `TreeWalker`, `URL`, RFC 6265 `CookieJar`, `Storage`, `History`, `CSP` | Unit & WPT-style DOM/HTML5/Cookie/URL conformance suite (`zedc test`) |
| **M2: Stylo Parallel CSS & Quantum/Servo Layout** | CSS3 parser, Selectors L4, Bloom fast-reject, Rule Tree, `@layer`/cascade/`var()`/`@media`/`@supports`/`@keyframes`, incremental restyle (`libzed.algo.incremental`), parallel BFC/IFC/Flex/Grid/Table/Float/Positioned layout + CSSOM queries | Style specificity/cascade/Bloom tests + Flex/Grid/BFC/CSSOM rect tests + determinism checks |
| **M3: Zed-Idiomatic JS Engine + Futamura PE (`mix`)** | JS lexer/parser/compiler, compact register bytecode, Shapes + ICs, Perceus `RC=1` arenas + cycle collector, ES2024+ runtime (`Promise`/`async`/`await`, closures, classes, `Map`/`Set`/`TypedArray`/`RegExp`/`Proxy`/`JSON`/ESM), `mix` PE specialization | JS conformance suite (closures, prototypes, async/await, GC cycles, Proxy, ESM) + PE vs interpreted benchmark (`benchmarks/js_pe_bench.zed`) |
| **M4: Pareto-95 Web APIs & Event Loop** | JS ↔ Browser Engine bindings across all Tier 1–3 Web APIs (`EventTarget`, UI events, `FormData`, `fetch`/`Headers`/`XHR`/`WebSocket`/`EventSource`, Streams, Timers, `crypto.getRandomValues`/`subtle`, Observers) | Real-world mini-React / SPA router / OAuth PKCE + form validation + fetch/WS flow integration tests |
| **M5: `agent-browser` Compaction & Automation** | Native ARIA role/name/visibility engine, `@eN` non-recycling ref table, `hint` disambiguation, `-i`/`-c`/`--delta`/`--json`, full interactive command loop | Agent workflow integration tests (login form, ambiguous icons, stale ref rejection, `--delta` removedRefs) |
| **M6: Isolated TypeScript Head View + Wasm Build** | `head-view/` TypeScript bundle (`tsc`), closed ShadowRoot, CSS containment/rewriting, opaque `HandleTable`, bidirectional patches/events/metrics, anti-detection + negative-control escape tests, Wasm/WASI builds | `tsc` strict build + Head View Node DOM isolation/anti-detection/coordinate-rebase suite + Wasm execution tests |
| **M7: End-to-End Integration, Polish & Audit** | Full captive app E2E (HTML+CSS+JS SPA + Fetch + Cookies + Agent snapshot/click/fill + Head View patch stream), formatting (`zedc fmt --check`), doc checks, full `ZED_SHORTCOMINGS.md` audit | 100% green across `zedc test`, Wasm/WASI, TS Head View tests, and PE benchmarks; clean git history |
