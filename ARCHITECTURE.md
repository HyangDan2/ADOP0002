# HD2Lab 白花館 — Architecture

**ADOP0002 · SHIROBANAKAN (白花館)** is a self-evolving cost-modelling platform that runs entirely in the
browser. A cost model is a plain JSON document; every number on screen is produced by one deterministic
engine; AI is an optional, explicitly-invoked layer that can only *propose*, never compute.

This document describes the four layers, the data model, the calculation pipeline, the persistence and
export formats, the AI boundary, and where Phase 2 will attach.

---

## 1. Principles

1. **Deterministic core.** The sheet, the graph, the comparison drawer and every export read the same
   `ModelEvaluation`. There is no second path where a number could come from somewhere else.
2. **No `eval`.** Formulas are parsed by a hand-written recursive-descent parser into an AST and
   interpreted by `src/engine/cost/evaluator.ts`. A formula cannot reach the DOM, the network or the
   global object.
3. **Offline first.** The app works with no network, no account and no key. AI is BYOK, browser-direct,
   off by default, and never required to save, export or reopen a model.
4. **Everything is the document.** Categories, line items, constants, scenarios and the commercial
   frame live in one `CostModel`, so export → import → restore is lossless.
5. **Honest reporting.** An unparsable formula, a cycle or an unknown reference is reported on the row,
   in the banner and in the diagnostics tab — never silently replaced by a plausible number.

---

## 2. Layer map

```
┌──────────────────────────────────────────────────────────────────────────┐
│  UI Layer (React 19)                                                     │
│  白妙 #/sheet   花菱 #/builder   千草 #/analyzer   白羽 #/docs   花暦 #/catalog │
│  top bar · model bar · scenario bar · summary · table · drawers · modals  │
├──────────────────────────────────────────────────────────────────────────┤
│  Cost Engine Layer (pure TypeScript, no React, no DOM)                   │
│  evaluator.ts  (parser + AST evaluator + references)                     │
│  dag.ts        (dependency graph, topological order, cycle path)          │
│  engine.ts     (model evaluation, scenario overrides, comparison matrix)  │
│  model.ts      (factories, duplication, ordering helpers)                 │
│  samples.ts    (two sample models + sample unit-rate catalog)             │
├──────────────────────────────────────────────────────────────────────────┤
│  AI Evolution Layer                                                      │
│  adapters/aiAdapter.ts                                                   │
│   · local-rules  — deterministic proposals from the evaluation            │
│   · ai           — BYOK OpenAI / Anthropic / Gemini / custom, opt-in      │
│  components/ConnectionSettingsModal.tsx                                  │
├──────────────────────────────────────────────────────────────────────────┤
│  Storage & Export Layer                                                  │
│  lib/modelStore.ts   (IndexedDB → localStorage → memory)                 │
│  lib/modelSchema.ts  (validation, normalisation, JSON document)          │
│  lib/modelExport.ts  (JSON · CSV · .xlsx via jszip)                      │
│  state/ModelProvider.tsx (autosave, switching, snapshots, import)        │
└──────────────────────────────────────────────────────────────────────────┘
```

The engine never imports React. The UI never computes a number itself. That separation is what makes
the unit tests (98 of them) able to cover every calculation without rendering anything.

---

## 3. Domain model (`src/engine/cost/types.ts`)

| Type | Role |
| --- | --- |
| `CostModel` | The whole document: currency, categories, items, constants, scenarios, `economics`, timestamps. `schemaVersion: 1`. |
| `CostCategory` | A group of rows with a `kind` (labor / cloud / hardware / license / logistics / material / overhead / other) and a colour used by the sheet, graph and exports. |
| `CostLineItem` | `code`, `name`, `unit`, `quantity`, `unitCost`, optional `formula` and `benchmarkId`, `notes`. |
| `ModelConstant` | A named input (`HEADCOUNT`, `USD_JPY`, …) addressable from formulas. |
| `ModelEconomics` | Output volume + unit name, target unit price, target margin rate → target unit cost. |
| `Scenario` / `ScenarioOverride` | A named what-if that overrides a quantity, a unit cost or a constant. |
| `FormulaAST` (`FormulaNode`) | `number` · `reference` (+ `amount`/`rate`/`qty` member) · `unary` · `binary` · `call`. |
| `DependencyGraph` | Nodes with depth, edges, topological `order`, `levels`, optional `cycle` path, `missing` names, `unparsed` item ids. |
| `ModelEvaluation` | Per-item results, category subtotals, grand total, cost per output, margin frame, issues, elapsed time. |
| `EvaluationIssue` | `severity`, `code`, message, and the item/column it belongs to. |
| `BenchmarkDatum` | A reference rate with min/typical/max, source and capture date. |
| `EvolutionProposal` | A proposal with kind, detail, target, estimated impact, confidence, evidence, origin. |
| `AuditTrailEntry` | Reserved for the Phase 2 audit log. |
| `ModelSnapshot` | A stored document plus its label, time and total. |

### Units

* Amount = `quantity × unitCost` (rounded to 6 decimals).
* A formula **computes the unit cost**, not the amount. `ALLOC_FEE = (ENG_LABOR + SUPPORT_LABOR) * 0.08`
  therefore reads two *amounts* and produces a *rate* of 915,200 applied to quantity 1.
* Currency: JPY shows no decimals, USD/EUR two. Rates keep up to two decimals (four below 1).
* `¥` and `,` are accepted while typing; full-width digits are normalised.

---

## 4. Formula language

Grammar (lowest → highest precedence):

```
comparison     := additive (('>' | '<' | '>=' | '<=' | '==' | '!=') additive)*
additive       := multiplicative (('+' | '-') multiplicative)*
multiplicative := unary (('*' | '/') unary)*
unary          := ('-' | '+') unary | power
power          := primary ('^' unary)?
primary        := number | ident ('.' member)? | call | '(' comparison ')'
member         := amount | rate | qty   (aliases: total, unitCost/price, quantity)
```

* `-2^2` is −4 and `2^-3` is 0.125.
* `==` compares with a 1e-9 relative tolerance so `0.1 + 0.2 == 0.3` is true.
* Functions: `SUM`, `AVG`, `MIN`, `MAX` (variadic), `ROUND(x[,digits])`, `CEIL`, `FLOOR`, `ABS`,
  `IF(cond,a,b)`, `CLAMP(x,min,max)`, `POW(a,b)`, `SQRT(x)`, `LOOKUP(key,k1,v1,…,default?)`.
* `IF` evaluates only the branch it selects, so `IF(qty == 0, 0, amount/qty)` is safe.
* Errors carry a code — `syntax`, `unknown_reference`, `unknown_function`, `arity`,
  `division_by_zero`, `numeric_domain`, `not_finite` — and a character position where one exists.

---

## 5. Evaluation pipeline

```
CostModel + scenarioId
        │
        ├─ resolveScenario()            base is the anchor when the id is unknown
        ├─ buildOverrideMaps()          item id/code + constant key → value
        ├─ analyzeDependencies()        Kahn topological sort, levels, cycle path
        │
        ├─ for each item in topological order
        │     quantity  ← override ?? base
        │     unitCost  ← rate override ?? formula(resolver) ?? base
        │     amount    ← round6(quantity × unitCost)
        │     errors    → issues (row + banner + diagnostics)
        │
        ├─ category subtotals, grand total, shares
        └─ margin frame: revenue, profit, target unit cost, variance, on-target
```

**Scenario precedence:** a scenario's *unit-cost override* wins even over a formula, because the point
of "what if this rate changed?" is to replace the computed rate. The cell keeps showing the formula and
prints the overridden rate beneath it with `上書き`. A *quantity* override feeds every formula that
reads that row, and a *constant* override feeds every formula that reads the constant — so an exchange
rate change flows into every USD-priced line in one edit.

**Cycles:** `analyzeDependencies` never throws; it reports the cycle path (e.g. `A → B → A`) and the
engine marks those rows with an error and 0 while the rest of the sheet keeps calculating. A row that
reads a broken row gets a `dependency_error` warning naming the source.

**Cost:** an 18-row model with 5 formulas evaluates in well under a millisecond in the browser, so the
sheet can re-evaluate on every keystroke without a debounce.

---

## 6. UI layer

* **Routing.** Hash routes (`#/sheet`, `#/builder`, `#/analyzer`, `#/docs`, `#/catalog`) parsed by
  `adapters/registry.ts`; `#/builder/<itemId>` deep-links into the graph.
* **State.** `state/ModelProvider.tsx` owns the active model, the selected scenario, the derived
  `evaluation` and `graph`, the autosave queue, the snapshot list and the toast. Tools read it through
  `useModel()`; none of them own a copy of the model.
* **Autosave.** Edits replace the model, mark `dirty`, and schedule a save 450 ms later; `visibilitychange`
  and `pagehide` flush immediately. The status bar shows the real save state, not a decoration.
* **Sheet (白妙).** A CSS-grid table: code · name (+note subtitle) · unit · quantity · rate/formula ·
  amount · actions. Category header rows carry a colour dot, editable name, item count, subtotal, share
  and reorder/delete controls. A row expands into a detail panel with the formula editor, its live
  syntax check, notes, upstream/downstream chips and per-row diagnostics. Below 760 px each row becomes
  a labelled card, so the same table is usable on a phone.
* **Builder (花菱).** Layered SVG graph (depth = topological level). Clicking a node highlights its
  ancestors in jade and descendants in amber, dims the rest, and loads it into the formula builder:
  function palette, constant/item chips, caret-aware insertion, live validation and preview, one-click
  apply. Pan by dragging the background, zoom with the wheel or the controls, `全体` to fit.
* **Theming.** `data-theme="light" | "dark"` on `<html>` with a palette swapped in one paint
  (`data-theme-switch="instant"` disables transitions for that frame so labels never flash).
  **白磁** (alabaster/chalk/jade) and **墨影** (ink/sage) are both first-class.
* **Type.** Mincho (serif) for studio names and headline totals, Inter/system sans for UI, mono for
  codes, formulas and money.

---

## 7. AI Evolution Layer

```
propose(request, settings, key)
   │
   ├─ settings.provider === 'local'  or  !settings.enabled
   │        → local-rules proposals (offline, deterministic)
   │
   └─ otherwise → POST to the user's endpoint
            ├─ success → proposals parsed from JSON (validated, capped at 6)
            └─ failure → local-rules + fallbackReason shown in the UI
```

**Local rules** (fixed order, same input → same output):

| Rule | Trigger | Output |
| --- | --- | --- |
| R1 cost-reduction | total above target cost | top-3 rows, 8% each, quantified saving vs the gap |
| R2 structure | one category ≥ 35% of cost | concentration risk with the exact 10% sensitivity |
| R3 catalog | a row linked to a catalog entry is above that entry's max | gap to the typical rate × quantity |
| R4 formula | any error issue | the broken row and what it affects |

**Transport.** `endpointFor()` builds the provider URL; `validateBaseUrl()` accepts `https` and a
loopback `http` gateway only; `redirect: 'error'` prevents a credential from being replayed to another
origin; a 45 s timeout aborts the call. Anthropic uses `x-api-key` + `anthropic-version`, Gemini uses
`x-goog-api-key` (never a query parameter), OpenAI/custom use `Authorization: Bearer`.

**Key handling.** The API key lives in a module-level variable in `aiAdapter.ts` — this tab's memory.
It is never written to storage, never included in an export, never logged; the settings modal says so
where the field is, masks it, allows one reveal, and offers a clear button. `testConnection()` sends a
16-token ping with no model data.

**Consent.** The AI proposal button is a user action; nothing is sent on load, on edit or on save.

---

## 8. Storage & export

`modelStore` resolves one driver at start:

1. **IndexedDB** (`adop0002`, stores `models` / `snapshots` / `meta`, out-of-line keys).
2. **localStorage** (`adop0002.v1.<store>`, one JSON object per store) when IndexedDB is missing,
   blocked or slow to open (2 s guard — private modes can leave `open` pending forever).
3. **memory** (this tab only) when storage is fully blocked; the status bar always names the driver in
   use, so nobody believes a model was saved when it was not.

On first visit `ensureSeed()` writes the two sample models. `validateModel()` runs on every read, so a
hand-edited or older record is repaired (missing ids, unknown categories, missing scenarios) or
rejected with reasons — never rendered as `NaN`.

**Snapshots** keep up to 12 full documents per model, including automatic ones before an import or a
restore. Restoring validates the stored document and captures the present state first, so a restore is
itself reversible.

**Exports**

| Format | Contents |
| --- | --- |
| JSON | `{kind, version, exportedAt, model}` — re-importable, validated on the way in |
| CSV | UTF-8 with BOM, header block + rows + category subtotals + grand total |
| .xlsx | OOXML written by hand through `jszip`: `原価シート` (frozen header, real numeric cells, percent cells) and `シナリオ比較`. No formulas — the file carries the values the screen shows, which is what an audit needs. |

---

## 9. Security & privacy

* CSP meta tag injected at build time (`src/lib/cspPolicy.ts`) — `script-src 'self'`, no inline script,
  `frame-src 'none'`, `form-action 'none'`, `object-src 'none'`. `connect-src` allows `https:` because
  the AI gateway host is chosen by the user at run time, and is narrowed in code (https-only, exact
  origin, no redirects).
* No analytics, no telemetry, no font or script CDN. React and JSZip are bundled.
* Model data stays in the browser's storage; the only way out is an export the user triggers, or a
  prompt the user sends from the AI panel.

---

## 10. Testing

| Suite | What it covers |
| --- | --- |
| `tests/engine/evaluator.test.ts` | precedence, `^` associativity, members, functions, lazy `IF`, LOOKUP, error codes/positions, reference extraction, IME normalisation |
| `tests/engine/dag.test.ts` | edges, levels, depth, Kahn order, cycles (2-node, self, 3-node), missing refs, unparsed formulas, ancestors/descendants |
| `tests/engine/engine.test.ts` | both sample totals (22,073,684 / 59,030,880), category sums, margin math, dependency propagation, scenario overrides (rate over formula, constants, quantity), cycles/unknown refs/div-by-zero, duplicate codes, empty model |
| `tests/engine/export.test.ts` | JSON round trip, validation + repair, CSV quoting/BOM, OOXML parts, XML escaping, real zip round trip |
| `tests/engine/aiAdapter.test.ts` | rule determinism and quantification, URL policy, settings bounds, endpoints, prompt content, AI JSON parsing, fallbacks |
| `tests/app.test.ts` | mounts the real app: sample load, all five studios, scenario switch + comparison drawer, an inline edit that propagates through a formula, theme toggle |

Run: `npm test` (Vitest 3 + happy-dom), `npx tsc --noEmit`, `npm run build`.

---

## 11. Phase 2 attachment points

| Feature | Where it lands |
| --- | --- |
| Sensitivity / tornado | `engine.ts` already exposes per-item `share` and `depth`; add a perturbation runner next to `compareScenarios` |
| Monte Carlo | a sampler over `constants` + item rates, feeding `evaluateModel` N times; the `ScenarioOverride` shape is the input |
| Benchmark sync | replace `SAMPLE_CATALOG` with a store; `benchmarkId` on a row is already the link |
| Audit log | `AuditTrailEntry` exists; append from `ModelProvider.update()` and render in 白羽 |
| Snapshot diff | both documents validate independently; diff `items` by id and formula text |
| AI evolution loop | `EvolutionProposal` already carries kind, impact, confidence and evidence; apply = a single `update()` |
