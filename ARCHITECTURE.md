# HD2Lab 白花館 — Architecture

**ADOP0002 · SHIROBANAKAN (白花館)** is an auto-ML modelling platform that runs entirely in the browser.
A *Modeling Project* declares its own schema (N independent variables X and one numeric Y); the engine
encodes it, trains seven regression algorithms on one deterministic split, ranks them on real holdout
and cross-validation metrics, and keeps an operational champion that is replaced only when a retrained
candidate genuinely improves.

This document describes the layers, the data model, the training and leakage guarantees, the retraining
policy, the AI boundary, persistence/export, and the test surface. The former BOM cost studios are
preserved for reference and described at the end.

---

## 1. Principles

1. **Real models, real metrics.** Every score comes from predictions the engine actually produced on rows
   that were excluded from the fit. There is no synthetic leaderboard, no hard-coded accuracy.
2. **One split for everyone.** A seeded shuffle defines the holdout and the k folds once per run; every
   algorithm is fitted and measured on those exact rows, so the comparison is apples to apples.
3. **No leakage by construction.** `fitEncoder` receives only the rows a given fit is allowed to see —
   the holdout fit gets the training rows, and each fold fit gets that fold's training rows.
4. **Offline first.** No network, account, or key is needed. AI is BYOK, browser-direct, off by default.
5. **Honest reporting.** A failed model is reported as failed; a degraded retraining round keeps the
   previous champion and says so; stored summaries never pretend a model is still loaded.

---

## 2. Layer map

```
┌───────────────────────────────────────────────────────────────────────────┐
│ UI (React 19)                                                             │
│  Workspace Drawer (4 sections) — PROJECT · ML · RESEARCH · STORAGE          │
│  #/overview #/project #/schema #/dataset #/training #/registry #/history   │
│  #/research/* #/predict #/insights #/snapshots                             │
│  top bar (6 controls) · theme · connection modal · panels · SVG charts     │
├───────────────────────────────────────────────────────────────────────────┤
│ ML engine (pure TypeScript — no React, no DOM, no network)                 │
│  sample.ts     20 種 × 5 仕様の検証データと真の原価プロセス                   │
│  schema.ts     project/row validation, CSV mapping, coercion               │
│  preprocess.ts one-hot / ordinal / z-score encoder (fit on train only)     │
│  split.ts      seeded holdout + k-fold partitions                          │
│  models/       linear (OLS, Ridge, Lasso), tree, forest, boosting, knn     │
│  metrics.ts    MAE · RMSE · R² · CV mean/std                              │
│  trainer.ts    prepare → trainAlgorithm → finalizeRun (one split)          │
│  retrain.ts    promotion rule + evolution entry                            │
│  insight.ts    deterministic analysis of the run's own numbers             │
│  viz.ts        Phase 2: permutation importance, PDP, response surface,     │
│                histogram, per-level error stats (all real re-scoring)      │
│  history.ts    Phase 2: per-round / per-algorithm score record (VIS-02)    │
├───────────────────────────────────────────────────────────────────────────┤
│ AI gateway (optional)                                                     │
│  adapters/aiAdapter.ts  provider transport (shared with the legacy panel)  │
│  adapters/mlAi.ts       ML prompt + JSON parsing + local fallback          │
├───────────────────────────────────────────────────────────────────────────┤
│ Storage & export                                                          │
│  lib/mlStore.ts   IndexedDB → localStorage → memory (separate DB)          │
│  lib/mlExport.ts  JSON · CSV · multi-sheet XLSX (reuses the OOXML writer)  │
│  state/MlProvider.tsx  project, run, evolution, snapshots, training state  │
└───────────────────────────────────────────────────────────────────────────┘
```

The engine imports nothing from React. The UI never computes a metric itself — `formatMetric` only
formats values the run contains.

---

## 3. Data model (`src/engine/ml/types.ts`)

| Type | Role |
| --- | --- |
| `MlProject` | The document: schema version, name, domain, `features[]`, `target`, `seed`, measured `rows[]`. |
| `FeatureSpec` | One X: `id`, `name`, `type` (`numeric`/`categorical`), `unit`, numeric `min`/`max` or categorical `categories[]`. |
| `TargetSpec` | Y name and unit (single numeric output in v1). |
| `DataRow` | Raw values keyed by feature id, measured `y`, `source` (`sample`/`virtual`/`manual`/`csv`), timestamp, ingestion `batch`. |
| `TrainingRun` | Results of one benchmark: split, per-algorithm results, champion, family champions, holdout truth, warnings, and in-memory fitted champions. |
| `AlgorithmResult` | Test + CV metrics, fit time, params, encoding, importance, coefficients, holdout predictions, status/error. |
| `FittedChampion` | The fitted encoder + model, holdout residual sd, training rows and time (memory only). |
| `EvolutionEntry` | One retraining: round, rows, decision, candidate/previous/champion metrics, delta, reason. |
| `RunSummary` | The persisted projection of a run (no model objects). |
| `Snapshot` | Project + evolution + summary saved by hand. |
| `MlInsight` | A finding with kind, detail, evidence, confidence and origin (`local-ml`/`ai`). |

---

## 4. Training pipeline

### 4.1 Encoding (`preprocess.ts`)

- numeric → `(x − mean) / sd`, with `mean`/`sd` taken from the rows passed to `fitEncoder`.
- categorical → one-hot with the first declared level dropped as the reference (avoids a singular
  intercept column). An ordinal code encoding is available for callers that want it.
- Unknown levels encode to the reference / zero rather than throwing; invalid project documents are
  rejected earlier by `validateProject`.

### 4.2 Split (`split.ts`)

- `splitIndices(n, {seed, holdout, folds})`: one Mulberry32 shuffle decides the holdout, a derived
  shuffle deals the training rows into k folds. Test count is clamped so training never starves.
- `foldPartitions` keeps every training row and never produces an empty fold.

### 4.3 Fit and evaluation (`trainer.ts`)

```
prepareBenchmark(project, options)      → split + train/test rows + actual Y
trainAlgorithm(project, prepared, id)   → holdout fit, holdout prediction, k-fold CV
finalizeRun(project, prepared, results) → ranking, champion, family champions, warnings
```

`runBenchmark` composes the three synchronously. The UI drives the same steps one algorithm per turn,
which is what makes the progress bar reflect real per-model completion. Every fold re-fits the encoder
on that fold's training rows only.

### 4.4 Metrics (`metrics.ts`)

MAE, RMSE and R² are computed from the stored prediction arrays (the tests recompute them from
`testPredictions` and compare). CV aggregates as mean ± sample standard deviation over folds.

### 4.5 Champion

Global champion = lowest holdout RMSE, tie-broken by CV RMSE. Family champions (linear / tree /
ensemble / instance) are the best result of each `ALGORITHM_FAMILY` group.

---

## 5. Continuous retraining (`retrain.ts`)

```
new rows persisted
  → runBenchmark on the unified split
  → best candidate = lowest holdout RMSE
  → previous champion re-scored on this round's holdout (same rows as the candidate)
  → decidePromotion
      candidate missing                    → FAILED            (incumbent stays)
      candidate < incumbent × (1 − 0.0005) → PROMOTED
      otherwise                            → RETAINED_PREVIOUS
  → EvolutionEntry(PROMOTED | RETAINED_PREVIOUS | FAILED)
  → run.operational points at the model actually in service
```

- The incumbent is re-scored with its *own* encoder and model, never with the new round's fitted objects.
- A stored summary carries an RMSE from a different holdout; it is used as a baseline only when the
  incumbent's model is still in memory. After a reload the next round simply adopts its best model.
- When retained, the incumbent's fitted object is kept on the run (`champions[championId]`) so the
  Predict studio keeps working.

---

## 6. AI boundary (`adapters/mlAi.ts`)

- The prompt contains the numeric summary only: schema, split, leaderboard, champion metrics,
  importance, residual diagnostics and the last retraining entries. Measured rows never leave the tab.
- Transport is the same hardened `completeText` used by the legacy cost panel: https only (loopback
  http allowed), redirects refused, 45 s timeout, key kept in tab memory.
- Any failure falls back to `analyzeMlRun` (deterministic findings from the run itself) and the panel
  shows the reason next to the result. An AI result is never presented as local, nor the reverse.

---

## 7. Persistence and export

- `lib/mlStore.ts` uses its own IndexedDB database (`adop0002.ml`) with the same
  IndexedDB → localStorage → memory fallback as the cost sheet.
- Stored: the project document (schema + rows + seed), the latest `RunSummary`, the evolution log, and
  snapshots. Not stored: fitted models — they are cheap to retrain and a stale serialized tree would be
  a trap. The UI states that prediction requires retraining after a reload.
- `lib/mlExport.ts` writes JSON, CSV (leaderboard, dataset) and a three-sheet XLSX through the existing
  OOXML writer (`sheetXml` + styles exported from `modelExport.ts`).

---

## 8. Test surface (177 tests)

| File | Focus |
| --- | --- |
| `tests/ml/metrics.test.ts` | MAE/RMSE/R² by definition, CV mean/std, empty input |
| `tests/ml/preprocess.test.ts` | train-only statistics, unseen validation rows, reference level, ordinal, split determinism and fold completeness |
| `tests/ml/algorithms.test.ts` | OLS coefficient recovery, Ridge shrinkage/collinearity, Lasso zeroing, CART thresholds, forest/boosting non-linearity, KNN smoothness |
| `tests/ml/trainer.test.ts` | seven models on one split, recomputed metrics, CV folds, encoder leakage check, reproducibility, importance, data shortage |
| `tests/ml/retrain.test.ts` | promotion rule (promote/retain/fail/margin), first round, append+retrain, retention on thin data, failure retention, sample DGP coverage |
| `tests/ml/uat-gate1.test.ts` | the eight acceptance steps end to end (engine) + data-volume effect |
| `tests/ml/viz.test.ts` | Phase 2 engine: permutation importance on real holdout rows (including a pure-noise column), numeric/categorical PDP, response surface + hull/extrapolation/support, histogram, per-level error quartiles, what-if scoring |
| `tests/ml/history.test.ts` | Phase 2 history: run → point, upsert, series, improvement, champion swaps, evolution-log fallback, store round-trip |
| `tests/app.test.ts` | DOM smoke test of the eight steps through the real UI, theme, connection modal |
| `tests/app-phase2.test.ts` | DOM smoke test of VIS-01…VIS-06 from a real run: every tab renders, bar drill-down, metric/legend toggles, PDP switch, surface fixed values, what-if change + baseline delta, second retraining round |
| `tests/engine/*` | 93 preserved tests for the legacy cost engine, parser, DAG, export and AI adapter |

84 tests cover the ML platform; 93 cover the preserved cost engine.

---

## 9. Legacy BOM studios (preserved, not routed)

The Phase 1 scope correction moved the product to the ML platform. These remain in the repository for
reference and reuse but are absent from `TOOLS` in `src/adapters/registry.ts`, so no navigation path
exposes them:

- `src/engine/cost/` — model types, formula parser/evaluator, dependency graph, evaluation engine, samples.
- `src/tools/sheet|builder|analyzer|docs|catalog/` — the former studios.
- `src/state/ModelProvider.tsx`, `src/lib/modelStore.ts`, `src/lib/modelSchema.ts`, `src/lib/modelExport.ts`.
- `tests/engine/` — 93 passing tests over that engine.

`modelExport.ts` is the only shared module the new code depends on (its OOXML sheet writer is re-used);
everything it did for the cost studios still works and is still tested.

---

## 10. Visual Research Center (Phase 2 — VIS-01 ~ VIS-06)

The research screens are the Visual Research Center: seven routes under `#/research/*`, all reading the
same run. `#/research/overview` keeps the original one-glance dashboard; VIS-01…06 drill into the same
numbers. The top-level `#/overview` is reduced to five summaries (WO-06).

| # | Section | Engine source | What the reader sees |
| --- | --- | --- | --- |
| 00 | Overview | `trainer` + `insight` | Champion strip, leaderboard, actual vs predicted, residual plot, champion RMSE/R² per retraining round, evolution table |
| 01 | Model Arena | `AlgorithmResult` | Metric switch (MAE / RMSE / R²) on horizontal bars, champion + family champion marks, bar click → parameters, fit time, fold CV, error summary |
| 02 | Model Evolution | `history.ts` | One line per algorithm over cumulative measured rows, champion-swap markers, first→latest improvement, legend toggles |
| 03 | Cost Sensitivity | `viz.ts` | Permutation importance (real re-scoring of the holdout), numeric PDP with a 10–90 band and a support rug, per-level cost distribution and level-average predictions |
| 04 | Cost Landscape | `viz.ts` | 2-D heat map and 3-D surface (drag to rotate, wheel/buttons to zoom, hover readout), axis selection, fixed values for the other columns, extrapolation / hull / zero-support marking |
| 05 | Model Diagnostics | `insight` + `viz.ts` | Actual vs predicted, residual plot, error histogram, per-level residual boxes and scores, worst residuals |
| 06 | What-if | `predict` / `predictAll` | Schema-generated inputs, live prediction with a 95% interval, delta in money and % against a saved baseline, every fitted algorithm side by side, baseline save/restore |

### 10.1 Real numbers only

- Permutation importance re-scores the champion on **this run's holdout rows** (never the training rows) and
  shuffles one column at a time; the model is not refitted. The shuffle is seeded, so a run is reproducible.
- PDP sets one column across a grid of the observed range and averages the champion's predictions; the band is
  the 10–90 percentile of the per-row predictions, and the rug is how many holdout rows back each point.
- The response surface transforms the whole grid in one pass; each cell is one prediction. Support counts come
  from binning the actual rows, `inHull` from a monotone-chain convex hull of the (x, y) data, and
  `extrapolated` from the observed min/max.
- No chart invents a series: `charts.tsx` (Phase 1) and the Phase 2 kit (`tools/ml/research/vizKit.tsx`) draw
  only engine output, with SVG viewBox scaling so a chart works on a phone and in the expanded modal.

### 10.2 Evolution record

`history.ts` adds one `HistoryPoint` per round: rows, decision, champion and every successful algorithm's
holdout/CV scores. It is persisted in the same store (key `history:<projectId>`) and cleared with the run
history. Projects trained before Phase 2 derive a partial record from the evolution log, so the tab never
shows an empty chart when a real history exists. The default axis is **CV RMSE** because it is defined the same
way in every round (out-of-fold on that round's training rows); holdout metrics are offered too, labelled as
per-round.

### 10.3 Interaction policy

Tooltips and a per-tab glossary explain MAE, RMSE, R², permutation importance, PDP, residual and extrapolation.
Every chart has an expand control (modal), hover readouts, and — for the surface — rotation/zoom plus fixed-value
controls. All controls are keyboard-reachable (`role="button"` on bars, range sliders for the surface) and the
layout collapses to a single column below 900 px.
