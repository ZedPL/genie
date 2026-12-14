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
| `ZED-009` | Refinement Checker | Minor | Negated conjunction `!(cp >= 0xD800 && cp <= 0xDFFF)` fails refinement narrowing for `from_codepoint(cp)`, whereas complement `if a \|\| b { ... } else { from_codepoint(cp) }` succeeds | Phrase excluded-interval guards as early `if excluded { fallback } else { use(x) }` |
| `ZED-010` | Lexer / Parser | Minor | Tuple `.0` indexing (`p.0`) is rejected (`p[0]` required); `emit`, `float`, `int`, `test`, `desc` collide with reserved keywords/record fields; `${...}` triggers string interpolation inside plain JS test literals | Use `[0]` tuple indexing, `emit_op` / `desc_v` identifiers, and `"$" ++ "{...}"` |
| `ZED-011` | ZIR Elaboration / Stdlib | Major | `Utf8String.contains("...")` passes AST checking alone, then fails cross-module ZIR elaboration with `unresolved binding SymId(0)` | Use pure indexing `str_contains` in `src.core.str_ops` |
| `ZED-012` | Type-Checker / ADT Errors | Major | Discarding an ADT sum value via `_ = adt_val` or `(x, _) = call()` causes `zed-check` to flag every variant of that ADT as `E_UNHANDLED_FAILURE` | Use `res = call()[0]` tuple indexing and avoid `_ = adt_val` |
| `ZED-013` | Loops / Flow Inference | Moderate | `loop` `initial var = x` stays private unless dot-prefixed (`initial .var = x`); `match` arms must agree between Form 0 (`()`) and Form 1 (value); `int(x)` yields `#notFinite` | Always use `.field` for exported loop accumulators and explicit typed helpers for `[]` |
| `ZED-014` | Staging / Partial Eval | Major | `mix(fn, const_arg)` is registered in `prelude_corpus.rs` & typechecks cleanly, yet `kernel_bridge_step.rs::emit_kprelude` lacks a `"mix"` arm (`UnsupportedExpr: unsupported prelude function`) | Invoke specialized kernels directly on `S0` constants + emit fused `JsSpecPlan` traces |
| `ZED-015` | Parser / Codegen & JIT RC | Major | Chaining `arr[i] else #outOfBounds -> #variant is #otherVariant` parses/lowers into a runtime leaked/mis-tagged atom (`atom:545(int:3,int:0)`) & causes `JIT evaluation leaked heap objects` | Bind `x = arr[i] else #outOfBounds -> fallback;` in a local first, then match explicitly |
| `ZED-016` | Lexer / Numeric Prelude | Minor | `%` rejected (`mod` required); `min`/`max` restricted to `int` (`fmin`/`fmax` for `f64`); `int(f64)` returns `int \| #notFinite`; `shr(x, n)` requires `n: int[0..]` | Use `mod`, `fmin`/`fmax`, `else #notFinite -> 0`, and non-negative shift bounds |
| `ZED-017` | Type-Checker / Diagnostics | Moderate | Returning `(State, #variantA)` vs `(State, #variantB)` triggers huge (>100 KB) structural record expansion & widening failures; loop tuples need explicit bounds like `int[0..=3]` | Wrap pairs in nominal structs (`struct WinJsRes { w: BrowserWindow, val: JsVal }`) and annotate loop tuples |
| `ZED-018` | CLI Tooling (`zedc fmt`) | Minor | `zedc fmt a.zed b.zed` rejects multiple file arguments (`unexpected argument 'b.zed' found`) | Wrap `zedc fmt` / `--check` calls in a shell `for f` loop |
| `ZED-019` | Wasm Backend (`PortOp::Sync`) | Critical | `--target wasm` rejects all `PortOp::Sync` (`readLine()`, `readFile()`, `clockNow()`) (`unsupported Wasm port`), and initializes `m.stdin` / `m.env` empty | Route WASI commands via `m.args` + `m.stdout <-`, use Native CLI for persistent NDJSON streaming |
| `ZED-020` | Wasm Backend + `libzed` | Major | `Wasm cannot lower Prim(RangeContains)` on `x is int[48..=57]`, also breaking `libzed.codec.base` & `libzed.text.text.ascii_hex_val` on Wasm | Replace `is int[a..=b]` with `x >= a && x <= b` and implement local Wasm-safe hex/base64 codecs |
| `ZED-021` | Wasm Backend (`PrimOp::SeqConcat`) | Major | `a.concat(b)` / `a ++ b` on arrays emits `PrimOp::SeqConcat` (`lower_reduce.rs:415`) while `wasm/prim.rs:56` matches only `ArrayConcat` | Add `concat_ints`, `js_concat_vals`, and typed `.push` loops avoiding array `SeqConcat` |
| `ZED-022` | Wasm Backend + ZIR (`CastToInt`) | Major | `int(x)` on a variant-destructured `f64` leaves `edge_facts` as `ZirType::Unknown`, triggering `Wasm cannot lower Prim(CastToInt)` | Wrap inside a typed helper `f64_to_int_trunc(x: f64) -> int = int(x) else #notFinite -> 0` |
| `ZED-023` | CLI / Cranelift (`--strip`) | Major | `--strip` enforces `MAX_STANDALONE_AOT_BYTES = 999_999` (`agent_elf.rs:296`), rejecting full-scale binaries (`13.4 MB` ELF) | Build large native binaries without `--strip` (16.9 MB), run system `strip` afterward if needed |
| `ZED-024` | Elaboration (Loops + Ports) | Critical | `m.stdout <- expr` nested inside `match` / `if` inside a `loop { ... }` body is silently dropped at runtime on both `zedc run` and `zedc build` | Bind `out_line = match ...` inside the loop and emit a single top-level `m.stdout <- out_line;` |
| `ZED-025` | Wasm Runtime + `libzed.core.hash` | Critical | `wasm/runtime.wat:151` `$shift` checks signed `i64` overflow via `(a << b) >>s b == a`, trapping `unreachable` on `shl(0xffffffff, 32)` (breaks `libzed.core.hash`) | Replace `fnv1a_64_bytes` / `SplitMix64` with signed-safe 60-bit FNV-1a and 32-bit Xorshift+Weyl |
| `ZED-026` | Wasm Runtime (`CastToStr`) | Major | `wasm/collections.wat:134` `$cast_to_str` handles only `Str`/`Bool`/`Unit`/`Int`, trapping `unreachable` inside `$integer` on `Utf8String(x: f64)` | Format `f64` cleanly via pure integer-arithmetic `f64_to_str(x: f64)` |
| `ZED-027` | Type-Checker (`E_NOT_CALLABLE`) | Minor | Conditionally pushing narrow variants (`xs = if c { a.push(#v) } else { a }`) without `: [Union]` breaks subsequent `.push` resolution | Annotate `xs: [PatchOp] = ...` or call typed `push_op(ops: [PatchOp], op: PatchOp)` |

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

---

### `ZED-010`: Reserved Identifiers/Field Names & Tuple Indexing Asymmetry (`p[0]` vs `p.0`)
- **Area:** Lexer / Parser (`zed-syntax`)
- **Severity:** Minor
- **Observed:** Several common system identifiers cannot be used as bindings or record/variant field names in `.zed` source: `emit` is a reserved keyword; `float`/`int`/`test`/`desc` conflict in struct/variant field positions; tuple projection requires array-like syntax `pair[0]` rather than `pair.0`.
- **Minimal Reproducer:**
  ```zed
  struct Item { desc: Utf8String, test: int } // syntax/unexpected token
  fst(p: (int, int)) -> int = p.0;            // expects `[0]`
  ```
- **Workaround:** Name fields `desc_v` / `test_id` and helper functions `emit_op`; always index tuples as `p[0]` / `p[1]`.
- **Recommendation for `zedc`:** Allow contextual keywords (`desc`, `test`, `emit`) in record/variant field labels and clarify `.0` vs `[0]` in diagnostics.

---

### `ZED-011`: `Utf8String.contains` Passes AST Typecheck Yet Fails Cross-Module ZIR Elaboration
- **Area:** ZIR Lowering & Prelude (`zed-check::elab`, `zed/prelude/text.zed`)
- **Severity:** Major
- **Observed:** Calling `s.contains("abc")` on `Utf8String` typechecks locally in single-file checks, but once the module is imported and lowered into Kernel/ZIR by downstream callers (such as `tests/*.zed`), compilation aborts with:
  ```text
  staging error: ZIR elaboration failed: unresolved binding SymId(0)
  ```
  (Note: `Map.contains(k)` elaborates without issue; only `Utf8String.contains` triggers `SymId(0)`.)
- **Minimal Reproducer:**
  ```zed
  has_foo(s: Utf8String) -> bool = s.contains("foo");
  ```
- **Workaround:** Implement and call pure slice-based `str_contains(haystack, needle)` in `src.core.str_ops`.
- **Recommendation for `zedc`:** Wire `Utf8String.contains` properly in `kernel_bridge` / `prelude` ZIR lowering and add a cross-module regression test in `zed-stage`.

---

### `ZED-012`: Discarding ADT Sum Values (`_ = val` / `(x, _) = call()`) Emits Spurious `E_UNHANDLED_FAILURE`
- **Area:** Type-Checker / Failure-Tag Flow (`zed-check`)
- **Severity:** Major
- **Observed:** Any ADT sum type returned from a function (e.g., `type JsVal = #jsUndef | #jsInt(v: int) | ...` or `type JsFrame = #fkCode(...) | ...`) is treated as an active failure-atom carrier if discarded via `_ = adt_val` or `(vm1, _) = js_eval(...)`. The enclosing function fails with `error[E_UNHANDLED_FAILURE]: unhandled failure #jsUndef | ...` even when the variant tags are ordinary data constructors rather than error atoms.
- **Minimal Reproducer:**
  ```zed
  type Boxed = #vNone | #vInt(x: int);
  pair() -> (int, Boxed) = (42, #vInt(x: 1));
  use_it() -> int = { (n, _) = pair(); n }; // E_UNHANDLED_FAILURE: #vNone | #vInt
  ```
- **Workaround:** Replace tuple wildcard destructuring on ADT tails with `n = pair()[0]`, avoid `_ = adt_val` (use unused function parameter prefix `_x` instead), and bind values explicitly in typed locals when needed.
- **Recommendation for `zedc`:** Distinguish non-failure ADT data variants from failure-atom tags during wildcard pattern elaboration (`Pat::Wild`), rather than treating discarded ADT variants as propagated error exits.

---

### `ZED-013`: Loop Accumulator Visibility (`.field`), Match Form Parity, and Empty List `[]` Narrowing
- **Area:** Syntax / Type-Checker (`zed-check`)
- **Severity:** Moderate
- **Observed:** (1) Inside `st = loop i { initial x = 0; ... }`, `st.x` fails unless `initial` uses a leading dot (`initial .x = 0;`). (2) `match x { #a -> { st' = 1; }, _ -> () }` fails with mixed Form 0/Form 1 match arm shapes. (3) Bare `[]` in `else` fallback arms (`arr.set(i, v) else #outOfBounds -> []`) synthesizes `[never]`, triggering `E_NOT_CALLABLE` downstream unless explicitly typed. (4) Domain PE proves `a mod max(1, n)` cannot divide by zero and upgrades `else #divByZero` to `W_UNREACHABLE_HANDLER` (warning becomes error under `--deny-warnings`).
- **Workaround:** Always expose loop accumulators via `.field`, extract typed helper constructors like `local empty_T() -> [T] = [];`, use `t1: [T] = arr.set(...) else #outOfBounds -> []`, and omit redundant `else #divByZero` handlers whenever the divisor has domain `[1..]`.
- **Recommendation for `zedc`:** Allow `[T]` contextual element-type propagation into `else` handlers and provide clearer diagnostics distinguishing loop-private bindings vs exported `.field` record state.

---

### `ZED-014`: Explicit `mix(fn, static_arg)` Typechecks in `zed-check` Yet Fails ZIR Elaboration
- **Area:** Staging & Futamura Partial Evaluation (`zed-check/src/prelude_corpus.rs` vs `zed-check/src/elab/kernel_bridge_step.rs:386`)
- **Severity:** Major (blocks explicit surface-Zed Futamura projections via `mix`)
- **Observed:** Although `zed-stage` implements full ZIR partial evaluation (`mix_function`, `mix_module`, `mix_staged_unit`, `RtJitEngine`, `BtaSeeds`, Jones's Trick) and `zed-check/src/prelude_corpus.rs` (`lines 65, 132–140`) declares and refines `mix(fn, static_arg)` in AST typechecking, the Kernel-to-ZIR bridge `emit_kprelude` (`crates/zed-check/src/elab/kernel_bridge_step.rs:386–406`) has **no `"mix"` match arm**! Calling `mix(interp, const_prog)` in any standalone `.zed` file that reaches ZIR lowering aborts with:
  ```text
  Error: staging error: ZIR elaboration failed: unsupported R1 expression `unsupported prelude function` at Span { ... }
  ```
  (Even `zed/corpus/10-regex-matcher/main.zed` hits `E_CAP_UNGRANTED` in standalone checks and in `r7_stage_suite.rs` is tested via hand-built ZIR `build_hhmm_regex_zir` rather than lowered surface `mix(...)`!)
- **Minimal Reproducer:**
  ```zed
  interp(op: int, x: int) -> int = if op == 0 { x + 1 } else { x * 2 };
  spec_inc = mix(interp, 0);
  main() -> int = spec_inc(41);
  ```
- **Workaround:** Invoke pure specialized kernels (`js_vm_run_fast`) directly with zero-arg constant AST/proto builders (`hot_loop_proto_const()`) so static constant propagation/inlining applies at `S0`, alongside a pure-Zed Futamura-1 bytecode superinstruction & IC-slot specializer (`js_specialize_proto` -> `JsSpecPlan`).
- **Recommendation for `zedc`:** Lower `KCallKind::Prelude { name: "mix", ... }` in `kernel_bridge_step.rs::emit_kprelude` to a `zed-stage` specialization intrinsic / `SpecArg` request so source-level `mix(vm_dispatch, constant_bytecode)` works end-to-end across native and Wasm builds.

---

### `ZED-015`: Precedence/Lowering Bug When Chaining `else #atom -> ...` Directly Into `is #Variant`
- **Area:** Parser / Lowering / Perceus RC (`zed-syntax`, `zed-check`, JIT Runtime)
- **Severity:** Major
- **Observed:** Evaluating `if plan.ops[i] else #outOfBounds -> #spNop is #spMulAddAcc { ... }` inside a `loop` compiles without warning under `--deny-warnings`, yet at runtime either evaluates to a leaked/mis-tagged atom (`atom:545(int:3,int:0)`) or causes `zedc test` to fail with `Error: JIT evaluation leaked heap objects`. Separating the indexed fallback into a bound local `sop = plan.ops[i] else #outOfBounds -> #spNop;` followed by explicit `match sop { ... }` passes both native ELF (`0` exit code) and `zedc test` (`6 passed, 0 failed`, zero leaked objects).
- **Minimal Reproducer:**
  ```zed
  type Op = #a(x: int, y: int) | #b;
  has_b(ops: [Op]) -> bool = loop i {
    initial .hit = false;
    while i < ops.len && !hit;
    if ops[i] else #outOfBounds -> #b is #b { hit' = true; };
  }.hit;
  ```
- **Workaround:** Always bind `x = arr[i] else ...;` into a local variable first and inspect variants with `match x { ... }` rather than chaining `else ... is #Variant` inline.
- **Recommendation for `zedc`:** Verify precedence between postfix `else` failure-handling clauses and `is #Variant` pattern checks in `zed-syntax`, and ensure error/variant lowering cannot retain un-dropped RC words on non-matching paths.

---

### `ZED-016`: `%` Remainder Operator, `f64` `min`/`max`, `int(f64)` Failure & `shr` Refinement
- **Area:** Lexer / Numeric Prelude (`zed-syntax`, `zed/prelude/math.zed`)
- **Severity:** Minor
- **Observed:** During Milestone 4 WebCrypto (`SHA-512`, `AES-GCM`), Event Loop, and CSSOM metric implementations:
  1. `%` fails lexing with `error[E_LEX_UNEXPECTED_CHAR]` (`mod` keyword required).
  2. `min` / `max` reject `f64` (`fmin` / `fmax` required).
  3. `int(f64)` yields `int | #notFinite` rather than clamping directly, requiring `else #notFinite -> 0`.
  4. `shr(x, n)` fails unless the compiler proves `n: int[0..]`.
- **Minimal Reproducer:**
  ```zed
  f(x: f64, s: int) -> int {
    r = max(0.0, x);        // type error: expects int
    k = int(r);             // E_UNHANDLED_FAILURE: #notFinite
    shr(k, s) mod 2         // if s: int, fails `n: int[0..]`
  }
  ```
- **Workaround:** Use `fmax`/`fmin` for `f64`, attach `else #notFinite -> 0`, use `mod`, and clamp/prove shift amounts `int[0..]`.
- **Recommendation for `zedc`:** Add a targeted diagnostic hint mapping `% -> mod` and `min/max(f64) -> fmin/fmax`.

---

### `ZED-017`: Structural Record Expansion (>100 KB) & Variant Tuple Widening on Large State Structs
- **Area:** Type-Checker / Diagnostics (`zed-check`)
- **Severity:** Moderate
- **Observed:** Whenever a branch returns `(BrowserWindow, #jsInt(v: 1))` alongside `(BrowserWindow, #jsStr(v: "a"))`, or a loop accumulator lacks explicit field refinements (`phase: int` vs `int[0..=3]`), `zed-check` fails to widen tuple elements cleanly across union variants and prints full structural expansion of `BrowserWindow` (>100 KB per diagnostic, truncating actionable source spans).
- **Minimal Reproducer:**
  ```zed
  type Val = #a(int) | #b(Utf8String);
  struct BigState { x: int, y: Utf8String }
  pick(s: BigState, c: bool) -> (BigState, Val) = if c { (s, #a(1)) } else { (s, #b("x")) };
  ```
- **Workaround:** Replace anonymous `(BrowserWindow, JsVal)` return pairs across host handlers with a nominal struct wrapper `struct WinJsRes { w: BrowserWindow, val: JsVal }` + helper `wres(w, val)`, and add explicit refinement annotations on loop accumulator types (`initial .out: [(int, bool, int[0..=3])] = []`).
- **Recommendation for `zedc`:** Display nominal `struct`/`type` alias names in error diagnostics instead of full recursive structural expansion, and enable contextual target-type propagation across tuple branches carrying open variants.

---

### `ZED-018`: `zedc fmt` Rejects Multiple `<FILE>` Arguments
- **Area:** CLI Tooling (`zedc fmt`)
- **Severity:** Minor
- **Observed:** Passing multiple files to `zedc fmt file1.zed file2.zed` or `zedc fmt --check src/webapi/*.zed` aborts immediately with `error: unexpected argument 'file2.zed' found`.
- **Workaround:** Wrap formatting/check commands in a shell loop (`for f in ...; do .tools/zedc fmt --check "$f"; done`).
- **Recommendation for `zedc`:** Accept variadic `<FILES>...` arguments in `zedc fmt` (and `--check`).

---

### `ZED-019`: Wasm Backend Rejects All `PortOp::Sync` Operations & Leaves `m.stdin` Empty
- **Area:** Wasm Backend (`crates/zed-codegen/src/wasm.rs`, `wasm/module.rs`)
- **Severity:** Critical (blocks persistent WASI `stdin` streaming REPLs and `fs`/`clock` on Wasm)
- **Minimal Reproducer:**
  ```zed
  main(m: MainArgs) -> int {
    raw = readLine() else _ -> ();
    m.stdout <- match raw { () -> "eof\n", s -> s ++ "\n" };
    0
  }
  ```
- **Exact Diagnostic:**
  `Error: unsupported Wasm port 19 (Sync) at n81994` (`zed-codegen/src/wasm.rs:104-109` admits only `PortOp::Emit` on `stdout`, `stderr`, `stdio`). Additionally, `wasm/module.rs:226-230` populates `m.args` via WASI `$argv`, while `m.stdin` and `m.env` always receive empty zero-length sequences.
- **Workaround Used:** Accept batched JSON-RPC commands via `m.args[1..]` in `src/wasm/entry.zed` (wrapped by `WasiBatchTransport` in `head-view/src/wasi_transport.ts`), and reserve persistent `readLine()` NDJSON piping for `src/cli/main.zed`.
- **Recommendation for `zedc`:** Lower `OP_STDIN_READ_LINE`, `OP_STDIN_READ_BYTES`, and `OP_CLOCK_NOW` in `zed-codegen/src/wasm/` to WASI `fd_read` / `clock_time_get`.

---

### `ZED-020`: Wasm Backend Lacks `PrimOp::RangeContains` (Breaking `is int[a..=b]` and `libzed` Codecs)
- **Area:** Wasm Backend (`crates/zed-codegen/src/wasm/prim.rs`) + `libzed`
- **Severity:** Major
- **Minimal Reproducer:**
  ```zed
  is_digit(b: int) -> bool = b is int[48..=57];
  main() -> int = if is_digit(53) { 1 } else { 0 };
  ```
- **Exact Diagnostic:**
  `Error: Wasm cannot lower Prim(RangeContains) at n594`
- **Impact:** Directly breaks any Zed source using `x is int[lo..=hi]`, AND breaks `libzed.codec.base` (`base64_decode_u8`, `hex_encode_u8` via `text_enc.zed:18,91`) and `libzed.text.text.ascii_hex_val` on `--target wasm`.
- **Workaround Used:** Replaced all `x is int[...]` range tests with explicit comparisons (`x >= 48 && x <= 57`) and wrote self-contained range-free `ascii_hex_val`, `hex_encode_u8`, `base64_encode_u8`, and `base64_decode_u8` in `src/core/str_ops.zed`, `src/webapi/crypto.zed`, and `src/webapi/encoding.zed`.
- **Recommendation for `zedc`:** Lower `PrimOp::RangeContains` cleanly in `wasm/prim.rs` via compact interval comparisons (`i64.ge_s` / `i64.le_s`).

---

### `ZED-021`: Array `.concat()` / `++` Emits `PrimOp::SeqConcat` Which Wasm Backend Rejects
- **Area:** Wasm Backend (`crates/zed-codegen/src/wasm/prim.rs:56`) vs `zed-check` (`lower_reduce.rs:415`)
- **Severity:** Major
- **Minimal Reproducer:**
  ```zed
  main() -> int = [1, 2].concat([3, 4]).len;
  ```
- **Exact Diagnostic:**
  `Error: Wasm cannot lower Prim(SeqConcat) at n1276`
- **Workaround Used:** Added `concat_ints` (`src/core/str_ops.zed`), `js_concat_vals` (`src/js/atoms_val.zed`), and typed `.push(...)` loops eliminating every array `SeqConcat` across `dom`, `layout`, `js`, and `webapi`.
- **Recommendation for `zedc`:** Handle `PrimOp::SeqConcat` alongside `PrimOp::ArrayConcat | PrimOp::BytesConcat` in `wasm/prim.rs:56`.

---

### `ZED-022`: Wasm `CastToInt` Rejects Pattern-Destructured `f64` With `ZirType::Unknown` Edge Facts
- **Area:** ZIR Fact Propagation + Wasm Backend (`crates/zed-codegen/src/wasm/prim.rs:135-142`)
- **Severity:** Major
- **Minimal Reproducer:**
  ```zed
  type Tok = #tkNum(v: f64) \| #tkNone;
  f(t: Tok) -> int = match t { #tkNum(v:) -> int(v) else #notFinite -> 0, #tkNone -> 0 };
  main() -> int = f(#tkNum(v: 42.0));
  ```
- **Exact Diagnostic:**
  `Error: Wasm cannot lower Prim(CastToInt) at n6`
- **Workaround Used:** Extract `f64_to_int_trunc(x: f64) -> int = int(x) else #notFinite -> 0;` in `src/core/str_ops.zed` so `edge_facts` stamps parameter `x` as `ZirType::F64`.
- **Recommendation for `zedc`:** Stamp `AtomPayload` / `TupleGet` output edge types accurately in ZIR, or have `wasm/prim.rs` inspect runtime tags/cast when `self.ty(a[0]) == ZirType::Unknown`.

---

### `ZED-023`: `zedc build --strip` Enforces Hard `999,999`-Byte Budget Cap on Large Native Binaries
- **Area:** Native Cranelift Driver (`crates/zed-driver/src/agent_elf.rs:296`, `obj_emit.rs:200`)
- **Severity:** Major
- **Exact Diagnostic:**
  `Error: codegen error: cranelift backend error: ELF size 13444856 bytes reaches or exceeds budget 999999 bytes`
- **Workaround Used:** Build full Genie CLI (`src/cli/main.zed`, 117 units) without `--strip` (`build/genie`, 16.9 MB), and strip symbols separately with host `strip` if desired.
- **Recommendation for `zedc`:** Decouple DWARF/symbol stripping (`--strip`) from the `< 1 MB` canary budget flag (`--max-size-bytes=1000000`).

---

### `ZED-024`: Port Writes (`m.stdout <-`) Nested Inside `match` / `if` Within `loop` Are Silently Dropped
- **Area:** ZIR Port Elaboration & Lowering
- **Severity:** Critical (silent runtime data loss across `zedc run` and `zedc build`)
- **Minimal Reproducer:**
  ```zed
  main(m: MainArgs) -> int {
    res = loop step {
      initial .acc = 0; initial .done = false;
      while !done && step < 10;
      raw = readLine();
      m.stdout <- "ITER\n";
      match raw {
        () -> { done' = true; },
        line -> { m.stdout <- "GOT:" ++ line ++ "\n"; acc' = acc + 1; },
      };
    };
    m.stdout <- "AFTER:" ++ int_to_dec(res.acc) ++ "\n";
    0
  }
  ```
  On stdin `"hello\nworld\n"`, prints `ITER` x3 and `AFTER:2`, while completely dropping `"GOT:hello\n"` and `"GOT:world\n"` in both interpreter/JIT and AOT ELF!
- **Workaround Used:** Compute `out_line: Utf8String` inside `match` / `if` branches and place a single unconditional `m.stdout <- out_line;` directly at the top level of the `loop` body (`src/cli/main.zed`, `src/wasm/entry.zed`).
- **Recommendation for `zedc`:** Properly thread linear stdout/stderr port state tokens across nested `match` and `if` branches inside `loop` regions (or emit an explicit diagnostic rather than dropping effects).

---

### `ZED-025`: Wasm Runtime `$shift` Traps `unreachable` on Bit-63 Unsigned Shifts (Breaking `libzed.core.hash`)
- **Area:** Wasm Runtime (`crates/zed-codegen/src/wasm/runtime.wat:143-152`) + `libzed`
- **Severity:** Critical
- **Observed:** `shl(4294967295, 32)` sets bit 63; `$shift` executes `(a << b) >>s b != a -> unreachable`, trapping at runtime whenever `libzed.core.hash.{fnv1a_64_bytes, prng_new, prng_next}` or `blake3.u64_mask` runs in Wasm (`wasmtime: wasm trap: unreachable instruction executed`).
- **Workaround Used:** Replaced `fnv1a_64_bytes` and `SplitMix64` in `src/css/{selectors_ir,restyle}.zed` and `src/webapi/crypto.zed` with signed-safe 60-bit FNV-1a (`safe_fnv60_bytes`, max `< 2^60`) and 32-bit Marsaglia Xorshift+Weyl PRNG.
- **Recommendation for `zedc` / `libzed`:** Either provide unsigned bitshifts/wrapping `u64` shifts for `bitAnd`/`bitOr`/`shl` masks or update `libzed.core.hash` constants to signed-safe masks on `wasm32`.

---

### `ZED-026`: Wasm Runtime `$cast_to_str` Traps `unreachable` on `Utf8String(x: f64)`
- **Area:** Wasm Runtime (`crates/zed-codegen/src/wasm/collections.wat:134-158`)
- **Severity:** Major
- **Minimal Reproducer:**
  ```zed
  main(m: MainArgs) -> int { m.stdout <- Utf8String(12.5) ++ "\n"; 0 }
  ```
- **Observed:** Traps inside `$integer` -> `unreachable` because `$cast_to_str` dispatches only `Str` (`tag=5`), `Bool` (`tag=2`), `Unit` (`tag=4`), and falls through to `$integer` for `f64` (`tag=10`).
- **Workaround Used:** Replaced every `Utf8String(f64_expr)` call across 9 source modules with pure integer-arithmetic `f64_to_str(x: f64)` in `src/core/str_ops.zed`.
- **Recommendation for `zedc`:** Add `tag == 10` (`f64`) and `tag == 11` (`f32`) Ryu/fixed formatting arms to `$cast_to_str` in `collections.wat`.

---

### `ZED-027`: Conditional Variant-Narrow `.push()` Breaks Downstream `.push()` Type Resolution
- **Area:** Type-Checker (`E_NOT_CALLABLE`)
- **Severity:** Minor
- **Observed:** Writing `ob = if cond { oa.push(#poSetStyleText(...)) } else { oa }; oc = ob.push(...)` fails with `error[E_NOT_CALLABLE]: cannot call non-function push` unless explicitly typed as `ob: [PatchOp] = ...`.
- **Workaround Used:** Extracted `local push_op(ops: [PatchOp], op: PatchOp) -> [PatchOp] = ops.push(op);` in `src/protocol/patch.zed`.
- **Recommendation for `zedc`:** Unify/widen `[#variantA | PatchOp]` array branch joins cleanly back to `[PatchOp]` when merging conditional `.push` expressions.

