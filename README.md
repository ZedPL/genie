# Genie — Pure-Zed Parallel Browser Engine, JS Engine & Isolated Head View

**Genie** is a standalone, non-media parallel browser engine, ES2024+ JavaScript VM, CDP-free `@eN` agent DOM-compaction engine, and encapsulated TypeScript Head View built in idiomatic `#dotAssign` **Zed**, targeting **Native ELF**, **WASI Preview 1 (`wasm32-wasi`)**, and **Core WebAssembly (`wasm32-standalone`)**.

For design specifications, WebIDL scope, and upstream compiler notes, see:
- [ARCHITECTURE.md](./ARCHITECTURE.md) — Subsystem architecture, memory/RC ownership model, Wasm/Head-View ABI boundary, and milestone plan (M1–M7)
- [docs/WEB_API_PARETO_95.md](./docs/WEB_API_PARETO_95.md) — Chrome/Blink non-media WebIDL Pareto ~95% coverage matrix
- [ZED_SHORTCOMINGS.md](./ZED_SHORTCOMINGS.md) — Empirical compiler, PE, type-checker, runtime, Wasm backend, and `libzed` findings (`ZED-001`–`ZED-027`)

---

## Repository Layout

```text
src/
  core/          Flat RC=1 arena & byte helpers, Wasm-safe float/int/FNV-1a utilities
  dom/           WHATWG HTML5 tokenizer & tree builder, Shadow DOM + <slot>, Custom Elements, Range, TreeWalker, XMLSerializer
  css/           CSS Syntax L3 tokenizer/parser, Selectors L4, Bloom fast-reject, Rule Tree, Cascade/@layer/vars, DBSP restyle cutoff
  layout/        Box tree + BFC, IFC line breaking, Flex, CSS Grid, Tables, Floats, Positioned/Sticky, CSSOM rect/offset/client/scroll
  net/           URL/Origin, RFC 6265 CookieJar, WebStorage, History, CSP, Fetch/CORS/XHR, FormData/Abort, Streams, WebSocket/SSE, EventLoop
  js/            Lexer, Pratt parser, Register bytecode compiler, Shapes/MIC heap, Cycle GC, ES2024+ VM, RegExp, PE trace specialization
  webapi/        DOM/Window/Style/Event proxies, WebCrypto (SHA-256/512, HMAC, AES-GCM, UUID), Base64, structuredClone, Observers
  agent/         CDP-free accessibility tree builder, AccName & visibility pruning, non-recycling @eN ref registry, snapshot & commands
  protocol/      Fail-closed OpaqueHandleTable, sanitized PatchOp diffing, coordinate clamping, JSON-RPC bridge
  cli/           Native CLI (`--eval-json`, `--snapshot-file`, persistent `--ndjson` stdin/stdout streaming)
  wasm/          Wasm32 / WASI Preview 1 entrypoint (`m.args[1..]` JSON-RPC batch executor)
head-view/       Strict TypeScript closed Shadow DOM Head View, CSS scoping, handle table, coordinate rebasing & anti-detection shim
benchmarks/      JS partial evaluation & Futamura trace specialization benchmark
tests/           M1–M7 pure-Zed property & end-to-end integration test suites
```

---

## Building & Running Tests

Compiler tooling expects `zedc` at `.tools/zedc` (built from `zed-impl`) and TypeScript + Node `v22+` (`wasmtime` optional for CLI WASI runs).

### 1. Format & Type/Effect Check (`PortCaps = []` enforced across pure subsystems)

```bash
find src tests benchmarks -name '*.zed' | sort | xargs -n1 .tools/zedc fmt --check
.tools/zedc check --deny-warnings tests/m7_e2e_test.zed
.tools/zedc check --deny-warnings src/cli/main.zed
.tools/zedc check --deny-warnings src/wasm/entry.zed
```

### 2. Run Pure-Zed Test Suites (`tests/m1_*` .. `tests/m7_*`)

```bash
for t in tests/m1_dom_test.zed tests/m1_net_test.zed tests/m2_css_layout_test.zed \
         tests/m3_js_test.zed tests/m4_webapi_test.zed tests/m5_agent_test.zed \
         tests/m6_protocol_test.zed tests/m7_e2e_test.zed; do
  .tools/zedc test --no-cache "$t"
done
```

### 3. Build Native CLI, WASI Wasm & Standalone Wasm

```bash
mkdir -p build

# Native CLI (build without --strip due to Cranelift's 999,999 B budget cap on large binaries; see ZED-023)
.tools/zedc build src/cli/main.zed -o build/genie

# WASI Preview 1 WebAssembly (~1.4 MB)
.tools/zedc build src/wasm/entry.zed --target wasm --wasi -o build/genie_wasi.wasm
wasmtime run build/genie_wasi.wasm \
  '{"op":"loadHtml","html":"<!DOCTYPE html><html><head><title>App</title></head><body><button id=\"b\">Go</button></body></html>"}' \
  '{"op":"snapshot","flags":"-i"}'

# Core Standalone WebAssembly (~1.4 MB, instantiates with { zed: { write } })
.tools/zedc build src/wasm/entry.zed --target wasm --standalone -o build/genie_standalone.wasm
```

### 4. Build & Test Isolated TypeScript Head View (`head-view/`)

```bash
cd head-view
npm run build
npm test
```

Verified `head-view` security guarantees:
- Mounts strictly inside `attachShadow({ mode: 'closed' })` + `.genie-viewport` with `all: initial; contain: layout style size paint; transform: translateZ(0)`.
- Neutralizes `@import`, `:host` / `:host-context` probes, `position: fixed`, `expression()`, and rewrites `:root`/`html`/`body` onto scoped captive elements.
- Drops `<script>`, `<base>`, `<object>`, `<embed>`, `on*` inline event attributes, `srcdoc`, and `javascript:`/`vbscript:`/`data:text/html` URIs across both Genie ABI and Head View DOM patchers.
- Resolves nodes exclusively through bidirectional `OpaqueHandleTable` (`handle >= 1`), rejecting `0`, negative, unknown, stale, or parent-DOM handles fail-closed (`null` / `InvalidHandle`).
- Rebases rects and pointer coordinates strictly to the captive viewport origin and audits captive anti-detection (`navigator.webdriver === false`, `window.top === window.self`, `window.frameElement === null`).

---

## JS Partial Evaluation Benchmark (`benchmarks/js_pe_bench.zed`)

Stripped native AOT binary (`582,472` bytes, `iters = 20000`, `total = 297000000`):
- Generic register bytecode dispatch (`js_vm_exec_proto`): `4,802,871 us`
- Constant-prototype specialized (`js_vm_run_fast`): `2,036,953 us` (**2.36x speedup**)
- Futamura-1 fused trace plan (`js_run_spec_plan`): `1,168,029 us` (**4.11x speedup**)
