# Zed Language, Compiler, PE, Wasm & Stdlib Shortcomings Log (`Genie`)

> **Purpose:** Living engineering log documenting every language, type-checker, partial-evaluation (`mix`), optimizer, Wasm backend, `libzed`, or CLI tooling limitation/bug encountered while building **Genie** in pure Zed, complete with minimal `.zed` reproducers, exact diagnostics, workarounds used, and concrete recommendations for `zedc` / `libzed`.

---

## Summary Index

| ID | Area | Severity | Short Description | Status / Workaround |
|---|---|---|---|---|
| `ZED-001` | Tooling / Syntax | Minor | `test { ... }` block after expression-bodied fn rejects trailing `;` (`E_SYN_UNEXPECTED_TOKEN`) | Omit `;` after `test { ... }` |
| `ZED-002` | Wasm Backend (`--target wasm --standalone`) | Major | Wasm backend exports only `main` & `memory`; no `@export("c")` multi-entrypoint exports or host-to-guest input port (`m.stdin` / `readStdinBytes` unpopulated in standalone mode) | Command/patch RPC framing via `main` / WASI args+files; inspect & document exact Wasm ABI |
| `ZED-003` | Wasm Backend (`--target wasm`) | Major | `NodeKind::Lambda` and `ApplyTarget::Indirect` return `WasmLowerError::Unsupported` (`crates/zed-codegen/src/wasm.rs:115`) | Defunctionalize callbacks/closures to integer/atom tags + `match` dispatch on Wasm paths |
| `ZED-004` | Build / Distribution | Minor | Prebuilt `/home/luke/Work/zed-impl/build/cargo/release/zedc` lagged Dec 13 afternoon Wasm commits (`6cc99a146`, `5beaa6a15` adding `CastToStr`, `StrFromCodepoint`, `Map`, `Set`) | Build `zedc` from `zed-impl` HEAD (`8c44f8254`) into external target-dir |
| `ZED-005` | Syntax / Type-Checker | Minor | Record update `r with { field: }` rejects punning/colons (requires `=`), inconsistent with `Record(field:)` construction | Write `r with { field = val }` explicitly |
| `ZED-006` | Type-Checker / Control Flow | Moderate | Empty list literal `[]` in error fallback (`xs.pop() else #empty -> ([], d)`) types as `[never]` (`E_NOT_CALLABLE` on `.push`), and empty `{}` loop-arm emits `E_DEAD_EFFECTLESS_BLOCK` | Use typed empty-array helper or `match`, and `if` guard instead of empty `{}` arm |
| `ZED-007` | Type-Checker / Equality | Moderate | Structural `==` fails on `[Struct]` (`E_NON_FINITE_OP`), requiring manual elementwise equality loops | Write explicit comparator functions per struct slice |
| `ZED-008` | Stdlib / Test Runner | Minor | `Utf8String.bytes()` is a method while `.byte_len` is a facet; `zedc test` runs `test { ... }` / `prop_*` only (ignores `test_*` functions unless invoked from `main`) | Put assertions inside `prop_*` or `test { ... }` / `main` driver |
| `ZED-009` | Refinement Checker | Minor | Negated conjunction `!(cp >= 0xD800 && cp <= 0xDFFF)` fails refinement narrowing for `from_codepoint(cp)`, whereas complement `if a || b { ... } else { from_codepoint(cp) }` succeeds | Phrase excluded-interval guards as early `if excluded { fallback } else { use(x) }` |

*(Additional entries will be appended continuously throughout Milestones M1–M7 as concrete compiler/PE/Wasm/stdlib friction is hit.)*

---

## Detailed Reports

### `ZED-001`: Trailing Semicolon Rejected After Inline `test { ... }` Block
- **Area:** Parser / Surface Syntax (`zed-syntax`)
- **Severity:** Minor
- **Observed:** When an expression-bodied function ends with an inline `test { ... }` block, adding the usual `;` terminator fails to parse, whereas omitting `;` succeeds.
- **Minimal Reproducer:**
  ```zed
  add1(x: int) -> int = x + 1 test { 1 -> 2 };
  main() -> int = add1(41);
  ```
- **Exact Diagnostic:**
  ```text
  error[E_SYN_UNEXPECTED_TOKEN]: expected expression, found ;
   --> main.zed:1:38
  1 | add1(x: int) -> int = x + 1 test { 1 -> 2 };
    |                                            ^ expected expression, found `;`
  ```
- **Workaround:** Omit `;` after `test { ... }` blocks (consistent with `libzed/tests/pushdown_test.zed:364`).
- **Recommendation for `zedc`:** Either allow an optional trailing `;` after `test { ... }` on expression-bodied declarations (for syntactic uniformity with non-tested declarations) or emit a targeted diagnostic hint `"omit trailing ';' after inline test { ... } block"`.

---

### `ZED-002`: Core Wasm (`--target wasm --standalone`) Lacks Multi-Export `@export` & Host-to-Guest Input Stream
- **Area:** Wasm Backend (`crates/zed-codegen/src/wasm.rs`, `wasm/module.rs`, `wasm/lower.rs`)
- **Severity:** Major (for interactive browser/host embedding)
- **Observed:** Inspecting `crates/zed-codegen/src/wasm/module.rs` (`emit`, `imports`, `main_args`, `export`) and `wasm.rs` (`lower_wat`):
  1. `module::emit` exports only `(memory (export "memory") ...)` and `(func (export "main") ...)`, ignoring `@export("c", ...)` / `@export("wasm", ...)` declarations (`zir.export_specs`).
  2. In `WasmHost::Standalone`, the only supported import is `(import "zed" "write" (func $write (param i32 i32 i32)))`. `main_args` initializes `stdin` to a `0`-length array, and `PortOp::Sync` (`readStdinBytes`, `fs`, `net`, `clock`) returns `WasmLowerError::Port` unless `host == WasmHost::Wasi` and `op == OP_FS_READ`.
  3. Consequently, an embedded browser host cannot directly invoke arbitrary exported Zed functions (`genie_init`, `genie_step`, `genie_dispatch_event`) or pass dynamic input buffers into a persistent `--standalone` Wasm instance without extending the Wasm lowering or compiling a WASI/command harness.
- **Minimal Reproducer:**
  ```zed
  @export("c", name: "add_export")
  add_export(a: i32, b: i32) -> i32 = a + b;
  main() -> int = 0;
  ```
  Compiled with `zedc build --target wasm --standalone main.zed -o out.wasm`: exported symbols contain only `"memory"` and `"main"`, omitting `"add_export"`.
- **Workaround in Genie:**
  1. Structure Genie around a clean message-passing command/patch protocol (`GenieHostMsg` -> `GenieEngine` -> `GeniePatchBatch`) that runs identically in-process (native), over WASI (`args` / `readFile` / `stdout`), and as single-shot or host-bridged Wasm.
  2. Compile Genie's standalone Wasm artifact via `zedc build --target wasm --standalone` (and WASI via `--target wasm --wasi`) to verify full Wasm32 compilation compatibility of the pure-Zed engine, while the TypeScript `head-view` adapter supports both direct Wasm `main`/stdio-patch execution and a clean host transport bridge.
- **Recommendation for `zedc`:**
  1. Honor `@export("wasm", name: ...)` and `@export("c", ...)` inside `wasm/module.rs` by emitting exported functions plus linear-memory `alloc`/`dealloc` helpers (`(ptr << 32) | len` or standard C-ABI wasm32).
  2. Support `PortOp::Read` / `OP_STDIN_READ_BYTES` via an optional `(import "zed" "read" ...)` host call in `WasmHost::Standalone` so interactive browser hosts can stream events/data bidirectionally into a single long-lived Wasm instance.

---

### `ZED-003`: Wasm Backend Rejects First-Class Lambdas & Indirect Calls (`NodeKind::Lambda` / `ApplyTarget::Indirect`)
- **Area:** Wasm Backend (`crates/zed-codegen/src/wasm.rs:115-124`)
- **Severity:** Major
- **Observed:** `lower_wat` explicitly rejects `NodeKind::Lambda`, `NodeKind::Apply { target: ApplyTarget::Indirect }`, and `NodeKind::DagSchedule` with `WasmLowerError::Unsupported`.
- **Minimal Reproducer:**
  ```zed
  apply_fn(f: int -> int, x: int) -> int = f(x);
  main() -> int = apply_fn(y -> y + 1, 41);
  ```
- **Exact Diagnostic:** `Error: Wasm cannot lower Lambda { ... }` / `Unsupported(_, NodeKind::Apply { target: Indirect })` whenever an indirect call or closure survives middle-end inlining/monomorphization.
- **Workaround in Genie:** Use defunctionalized handler tags (`type CallbackId = ...` or integer IDs) and explicit `match` dispatch + `loop` iterations instead of escaping closures/higher-order function values across module boundaries so all engine modules lower cleanly to `wasm32`.
- **Recommendation for `zedc`:** Emit a Wasm `table funcref` + `call_indirect` table for `Lambda` closure structs (capturing environment pointer + function index) in `crates/zed-codegen/src/wasm/`, matching Cranelift's closure representation.

---

### `ZED-004`: Prebuilt `release/zedc` Binary Lagged Same-Day Wasm Fixes
- **Area:** Repo / Distribution (`/home/luke/Work/zed-impl/build/cargo/release/zedc`)
- **Severity:** Minor
- **Observed:** Invoking prebuilt `/home/luke/Work/zed-impl/build/cargo/release/zedc` (timestamp `Dec 13 09:33`) failed on `CastToStr` (`"${x}"`) and `StrFromCodepoint` (`int_to_dec`) with `Wasm cannot lower Prim(CastToStr)` / `Prim(StrFromCodepoint)`, even though commits `6cc99a146` (`13:08`) and `5beaa6a15` (`19:57`) already implemented them in `crates/zed-codegen/src/wasm/prim.rs`.
- **Workaround:** Built `zedc` from `/home/luke/Work/zed-impl` HEAD into an external `--target-dir` (leaving `zed-impl` untouched) and copied the binary to `.tools/zedc`.
- **Recommendation for `zedc`:** Rebuild/refresh prebuilt release binaries or expose a version/commit hash in `zedc --version` (`zedc 0.1.0 (<git-sha>)`) so users can detect stale compiler builds immediately.

---

### `ZED-005`: Record Update (`with { ... }`) Syntax Asymmetry with Record Construction
- **Area:** Parser (`zed-syntax`)
- **Severity:** Minor
- **Observed:** Record construction uses colons and supports field punning (`Node(id:, kind:, attrs:)`), whereas record updates (`node with { ... }`) strictly require `=` and reject `:` and punning.
- **Minimal Reproducer:**
  ```zed
  type Pair = Pair(a: int, b: int);
  bump_b(p: Pair, b: int) -> Pair = p with { b: };
  ```
- **Exact Diagnostic:** `error[E_SYN_UNEXPECTED_TOKEN]: expected =, found :`
- **Workaround:** Always use `=` without punning inside `with { ... }`, e.g., `p with { b = b }`.
- **Recommendation for `zedc`:** Support field punning (`with { b }`) or unify field-separator diagnostics with a clear hint when `:` is written in a `with` update.

---

### `ZED-006`: Empty Fallback Array `[never]` Inference & Effectless `{}` Loop Arm
- **Area:** Type Checker & Diagnostics (`zed-typeck`)
- **Severity:** Moderate
- **Observed:**
  1. In `a.pop() else #empty -> ([], default_val)`, the fallback `[]` is inferred as `[never]` instead of adopting `typeof(a)` (even when unified on subsequent `.push`/`.concat`), producing `E_NOT_CALLABLE` on subsequent method calls or type mismatches across bindings.
  2. Writing an explicit no-op `{}` branch in an `if/else` or `match` inside `loop { ... }` (when no state variables advance in that arm, or guarded side branches) triggers `E_DEAD_EFFECTLESS_BLOCK`.
- **Minimal Reproducer:**
  ```zed
  pop_or_empty(xs: [int]) -> ([int], int) = xs.pop() else #empty -> ([], -1);
  // calling .0.push(1) or passing to [int] can trigger [never] mismatch depending on binding flow
  ```
- **Workaround:** Define `local empty_ints() -> [int] = [];` or destructure with `match xs.pop() { ... }` and avoid empty `{}` loop branches by structuring pure state transitions returning next loop state.
- **Recommendation for `zedc`:** Propagate expected return type bidirectionally into `else -> ...` fallback branches, and relax `E_DEAD_EFFECTLESS_BLOCK` inside value-producing `loop` bodies where an implicit identity continuation is intended (or emit a clearer suggestion).

---

### `ZED-007`: No Structural `==` on Struct Arrays (`[MyStruct]`)
- **Area:** Type Checker (`zed-typeck`)
- **Severity:** Moderate
- **Observed:** Comparing two `[Struct]` values (even when all fields of the struct are `int`/`str`/`bool`) fails with `error[E_NON_FINITE_OP]` instead of performing elementwise structural equality.
- **Minimal Reproducer:**
  ```zed
  type Kv = Kv(k: str, v: str);
  same(a: [Kv], b: [Kv]) -> bool = a == b;
  ```
- **Workaround:** Implement explicit loop comparators (`attrs_eq`) for every struct-array type stored inside records or compared in tests.
- **Recommendation for `zedc`:** Derive structural equality on arrays of structs whose fields all implement `Eq`.

---

### `ZED-008`: String `.bytes()` vs `.byte_len` Naming Asymmetry & `zedc test` Discovery Rules
- **Area:** Stdlib & CLI Runner (`zed/prelude/text.zed`, `crates/zedc/src/info_and_test/`)
- **Severity:** Minor
- **Observed:** `s.byte_len` is accessed as a field/facet, whereas `s.bytes()` requires method parentheses `()` (`E_BAD_UNIFY: (fn() -> Bytes) vs Bytes` if parentheses are omitted). Additionally, `zedc test` discovers inline `test { ... }` blocks and `prop_*` property functions, not `test_*` functions.
- **Workaround:** Always call `.bytes()` with parentheses and structure integration test suites as `prop_*` assertions (plus `test { ... }` examples and a `main()` runner).
- **Recommendation for `zedc`:** Document `.bytes()` vs `.byte_len` prominently in `Zed-Features.md`, and optionally warn on uncalled zero-arg `test_*() -> bool` functions under `tests/`.

---

### `ZED-009`: Negated Conjunction Guard Fails Refinement Interval Narrowing
- **Area:** Refinement Solver (`zed-types`)
- **Severity:** Minor
- **Observed:** Guarding `from_codepoint(cp)` (which expects `int[0..=55295] | int[57344..=1114111]`) with `if cp > 0 && cp <= 1114111 && !(cp >= 0xD800 && cp <= 0xDFFF)` fails with `E_TYPE_MISMATCH: expected int[0..=55295] | int[57344..=1114111], found int`, whereas inverting the branch to `if cp <= 0 || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF) { "" } else { from_codepoint(cp) }` discharges the constraint cleanly.
- **Minimal Reproducer:**
  ```zed
  dec_cp(cp: int) -> Utf8String =
    if cp >= 0 && cp <= 0x10FFFF && !(cp >= 0xD800 && cp <= 0xDFFF) { from_codepoint(cp) } else { "" };
  ```
- **Workaround:** Put the invalid intervals in an early-return disjunction branch and call the refined primitive in the `else` branch.
- **Recommendation for `zedc`:** Propagate De Morgan complements (`!(A && B)` -> `!A || !B`) into affine interval refinement narrowing on `then` branches.
