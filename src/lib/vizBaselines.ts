/**
 * Saved "what-if" specifications (VIS-06).
 *
 * Small and local: a baseline is a named input vector per project, kept in
 * localStorage beside the theme setting. If storage is unavailable the studio
 * still works for the session — it just cannot remember the baseline.
 */

export interface WhatIfBaseline {
  id: string;
  label: string;
  values: Record<string, string | number>;
  predicted: number | null;
  at: string;
}

const PREFIX = 'adop0002.whatif.v1.';
const LIMIT = 12;

function key(projectId: string): string {
  return `${PREFIX}${projectId}`;
}

export function loadBaselines(projectId: string): WhatIfBaseline[] {
  try {
    const raw = localStorage.getItem(key(projectId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is WhatIfBaseline =>
        Boolean(entry) &&
        typeof (entry as WhatIfBaseline).id === 'string' &&
        typeof (entry as WhatIfBaseline).label === 'string' &&
        typeof (entry as WhatIfBaseline).values === 'object' &&
        (entry as WhatIfBaseline).values !== null,
    );
  } catch {
    return [];
  }
}

export function saveBaselines(projectId: string, baselines: WhatIfBaseline[]): WhatIfBaseline[] {
  const trimmed = baselines.slice(0, LIMIT);
  try {
    localStorage.setItem(key(projectId), JSON.stringify(trimmed));
  } catch {
    /* storage blocked — the session keeps its list in memory */
  }
  return trimmed;
}

export function newBaselineId(): string {
  return `wif_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e5).toString(36)}`;
}
