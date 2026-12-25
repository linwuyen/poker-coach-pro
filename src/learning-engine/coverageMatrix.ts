import type { HistoryItem, Scenario } from '../types';
import { isHiddenBenchmarkScenario } from './benchmark';
import { inferSituationIdsFromHistory, inferSituationIdsFromScenario } from './contextIdentity';
import { firstTransferEvidence } from './transferBenchmark';

export interface SituationCoverageState {
  situationId: string;
  label: string;
  availableScenarios: number;
  trainingScenarios: number;
  holdoutScenarios: number;
  attempts: number;
  accuracy?: number;
  transferAttempts: number;
  transferAccuracy?: number;
  verifiedEvSamples: number;
  averageVerifiedEvLossBB?: number;
  priority: number;
  dataGap: boolean;
}

function correct(item: HistoryItem): boolean {
  return item.correct ?? item.score >= 8;
}

function average(values: number[]): number | undefined {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : undefined;
}

function accuracy(items: HistoryItem[]): number | undefined {
  return items.length ? (items.filter(correct).length / items.length) * 100 : undefined;
}

function verifiedEv(item: HistoryItem): boolean {
  return (
    (item.truthTier === 'exact-math' || item.truthTier === 'verified-solver') &&
    item.gameFormat === 'Cash' &&
    item.utilityUnit === 'bb' &&
    item.utilityModel === 'cash-chip-ev' &&
    typeof item.evLossBB === 'number' &&
    Number.isFinite(item.evLossBB)
  );
}

export function normalizeSituationId(id: string): string {
  return id.trim().replace(/^situation\./i, '');
}

function labelForSituation(id: string): string {
  const normalized = normalizeSituationId(id);
  const [dimension, ...rest] = normalized.split('.');
  const value = rest.join(' · ') || normalized;
  const labels: Record<string, string> = {
    format: 'Format',
    position: 'Position',
    stack: 'Stack',
    table: 'Table',
    ante: 'Ante',
    street: 'Street',
    board: 'Board',
    boundary: 'Boundary',
    size: 'Sizing',
    math: 'Math',
    postflop: 'Postflop',
    preflop: 'Preflop',
  };
  return `${labels[dimension] || dimension} · ${value}`;
}

function historySituationIds(item: HistoryItem): string[] {
  return [...new Set(inferSituationIdsFromHistory(item).map(normalizeSituationId))];
}

/**
 * Compare the scenario catalog's state-space with the player's actual evidence.
 * Zero-attempt states remain visible instead of disappearing from reports.
 */
export function buildSituationCoverage(scenarios: Scenario[], history: HistoryItem[]): SituationCoverageState[] {
  const transferEvidence = new Set(firstTransferEvidence(history));
  const universe = new Map<string, { available: number; training: number; holdout: number }>();
  scenarios.forEach(scenario => {
    const hidden = isHiddenBenchmarkScenario(scenario);
    inferSituationIdsFromScenario(scenario)
      .map(normalizeSituationId)
      .forEach(id => {
        const row = universe.get(id) || { available: 0, training: 0, holdout: 0 };
        row.available += 1;
        if (hidden) row.holdout += 1;
        else row.training += 1;
        universe.set(id, row);
      });
  });

  // Preserve contexts discovered from solver/transfer evidence even if the curated
  // scenario catalog does not contain that situation id. Normalize producer-specific
  // `situation.*` prefixes so solver and curated evidence share the same row.
  // The same pass groups the gradable attempts by situation, each group in history order,
  // so no situation has to scan the whole history again.
  const attempts = new Map<string, HistoryItem[]>();
  history.forEach(item =>
    historySituationIds(item).forEach(id => {
      if (!universe.has(id)) universe.set(id, { available: 0, training: 0, holdout: 0 });
      if (item.trainingType === 'custom') return;
      const group = attempts.get(id);
      if (group) group.push(item);
      else attempts.set(id, [item]);
    }),
  );

  return [...universe.entries()]
    .map(([situationId, source]) => {
      const items = attempts.get(situationId) || [];
      const transfer = items.filter(item => transferEvidence.has(item));
      const evItems = items.filter(verifiedEv);
      const hitRate = accuracy(items);
      const transferRate = accuracy(transfer);
      const evLoss = average(evItems.map(item => Math.max(0, item.evLossBB || 0)));
      const evidenceGap = Math.max(0, 1 - Math.min(1, items.length / 8));
      const accuracyGap = hitRate === undefined ? 0.5 : 1 - hitRate / 100;
      const transferGap = transferRate === undefined ? 0.65 : 1 - transferRate / 100;
      const evSeverity = Math.min(1, (evLoss || 0) / 1.5);
      const catalogGap = source.training === 0 ? 1 : source.training <= 2 ? 0.55 : 0;
      const priority = Math.round(
        Math.min(
          1,
          0.28 * evidenceGap + 0.22 * accuracyGap + 0.24 * transferGap + 0.16 * evSeverity + 0.1 * catalogGap,
        ) * 100,
      );
      return {
        situationId,
        label: labelForSituation(situationId),
        availableScenarios: source.available,
        trainingScenarios: source.training,
        holdoutScenarios: source.holdout,
        attempts: items.length,
        accuracy: hitRate === undefined ? undefined : Math.round(hitRate),
        transferAttempts: transfer.length,
        transferAccuracy: transferRate === undefined ? undefined : Math.round(transferRate),
        verifiedEvSamples: evItems.length,
        averageVerifiedEvLossBB: evLoss,
        priority,
        dataGap: items.length < 3 || source.training === 0,
      };
    })
    .sort(
      (left, right) =>
        right.priority - left.priority ||
        Number(right.dataGap) - Number(left.dataGap) ||
        left.label.localeCompare(right.label),
    );
}
