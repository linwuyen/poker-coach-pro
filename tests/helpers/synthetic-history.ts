import type { ConfidenceLevel, HistoryItem, Scenario, ScenarioStep, Street } from '../../src/types';
import { coreScenarios, scenarios } from '../../src/teaching/scenarioCatalog';
import { buildGeneratedVariantPool } from '../../src/learning-engine/variantGenerator';
import { inferScenarioStepSkillIds } from '../../src/learning-engine/skillGraph';
import {
  inferSituationIdsFromScenarioStep,
  scenarioContextFamilyId,
  scenarioDecisionFamilyId,
} from '../../src/learning-engine/contextIdentity';
import { getDifficultyWeight, makeMasteryKey } from '../../src/learning-engine';

const DAY = 86400000;

/** Small deterministic generator, so a failing comparison is reproducible from the seed alone. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SyntheticHistoryOptions {
  seed?: number;
  /** Timestamp of the newest record. */
  now?: number;
  /** Calendar span the records are spread over. */
  days?: number;
}

/**
 * A long training history shaped like the records the trainers write: authored-course and
 * catalog scenarios, generated variants, dataset practice, hidden exams, transfer and
 * contrastive drills, plus legacy rows that lack the derived fields. It exists so
 * whole-history learning metrics can be compared and timed on realistic input.
 */
export function makeSyntheticHistory(count: number, options: SyntheticHistoryOptions = {}): HistoryItem[] {
  const random = mulberry32(options.seed ?? 20260101);
  const now = options.now ?? Date.UTC(2026, 0, 15, 12);
  const span = (options.days ?? 400) * DAY;
  const bank: Scenario[] = [...scenarios, ...buildGeneratedVariantPool(coreScenarios, 6)];
  const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)];
  const chance = (probability: number) => random() < probability;
  const previousByKey = new Map<string, HistoryItem>();
  const history: HistoryItem[] = [];
  let examSession = 0;
  let examRemaining = 0;
  let examStartedAt = 0;

  for (let index = 0; index < count; index += 1) {
    // Mostly chronological, with a little jitter so sorts have real work to do.
    const timestamp = Math.round(now - span + (span * (index + random() * 3)) / (count + 3));
    const roll = random();
    const correct = chance(0.68);
    const score = correct ? pick([8, 9, 10]) : pick([0, 1, 4, 6]);
    const confidence = chance(0.45) ? (pick([1, 2, 3, 4]) as ConfidenceLevel) : undefined;
    const durationMs = 1500 + Math.floor(random() * 20000);
    const dwell = chance(0.8) ? durationMs + Math.floor(random() * 15000) : undefined;
    const timing: Partial<HistoryItem> = {
      durationMs,
      ...(dwell === undefined
        ? {}
        : {
            trainingDwellMs: dwell,
            trainingDwellStartedAt: timestamp - durationMs,
            trainingDwellCompletedAt: timestamp - durationMs + dwell,
          }),
    };
    const schedule = (key: string): Partial<HistoryItem> => {
      const previous = previousByKey.get(key);
      const days = correct ? pick([1, 3, 7, 13, 23]) : 10 / 1440;
      return {
        isReview: Boolean(previous),
        isDelayedReview: Boolean(previous && timestamp - previous.timestamp >= 4 * 3600000),
        isUnseen: !previous,
        nextReviewAt: timestamp + days * DAY,
        reviewIntervalDays: days,
      };
    };

    let item: HistoryItem;
    if (roll < 0.3) {
      // Dataset practice: many distinct rows, a smaller set of context fingerprints.
      const split = chance(0.3) ? 'preflop' : 'postflop';
      const street: Street = split === 'preflop' ? 'Preflop' : pick(['Flop', 'Turn', 'River'] as const);
      const rowId = `${split}-${Math.floor(random() * 4000)}`;
      const family = `solver:${split}:${Math.floor(random() * 240)}`;
      const datasetSplit = split === 'preflop' ? 'preflop_1k_test' : 'postflop_10k_test';
      const exam = examRemaining > 0;
      if (!exam && chance(0.004)) {
        examSession += 1;
        examRemaining = 20;
        examStartedAt = timestamp;
      }
      const inExam = examRemaining > 0;
      if (inExam) examRemaining -= 1;
      const key = makeMasteryKey(family, 'solver-decision');
      item = {
        schemaVersion: 6,
        decisionContextVersion: 2,
        attemptId: `synthetic-${index}`,
        trainingType: inExam ? 'solver-benchmark' : 'solver-corpus',
        scenarioId: `${inExam ? `exam-solver:${split}` : `daily-solver:${datasetSplit}`}:${rowId}`,
        decisionFamilyId: family,
        stepId: 'solver-decision',
        masteryKey: key,
        skillIds: [split === 'preflop' ? 'preflop.solver-decision' : 'postflop.solver-decision'],
        situationIds: [
          `situation.position.${pick(['btn', 'bb', 'sb', 'co', 'utg'])}`,
          `situation.street.${street.toLowerCase()}`,
        ],
        category: ['PokerBench', inExam ? 'Hidden Exam' : 'Daily Practice', street],
        score,
        correct,
        judgment: correct ? '最佳' : '偏離',
        timestamp,
        street,
        position: pick(['BTN', 'BB', 'SB', 'CO', 'UTG']),
        truthTier: 'verified-solver',
        truthSourceId: 'pokerbench-aaai2025',
        datasetSplit,
        datasetRowId: rowId,
        difficultyWeight: pick([0.85, 1, 1.2]),
        gameFormat: 'Cash',
        contextFingerprint: `fp-${split}-${Math.floor(random() * 900)}`,
        solverCorpusRole: inExam ? 'holdout' : 'training',
        confidence,
        ...timing,
        ...schedule(key),
        ...(inExam
          ? {
              examMode: true,
              examSessionId: `exam-${examSession}`,
              examStartedAt,
              examCompletedAt: examStartedAt + 40 * 60000,
              isTransferTest: true,
              transferLevel: 'structural' as const,
              utilityUnit: 'bb' as const,
              utilityModel: 'cash-chip-ev' as const,
              evLossBB: correct ? 0 : Math.round(random() * 200) / 100,
            }
          : { isTransferTest: false }),
      };
      previousByKey.set(key, item);
    } else {
      const scenario = pick(bank);
      const step: ScenarioStep = pick(scenario.steps);
      const family = scenarioDecisionFamilyId(scenario);
      const key = makeMasteryKey(family, step.id);
      const evLoss = chance(0.5) ? (correct ? 0 : Math.round(random() * 150) / 100) : undefined;
      const verified = scenario.type === 'Cash Game' && evLoss !== undefined && chance(0.5);
      item = {
        schemaVersion: 6,
        attemptId: `synthetic-${index}`,
        trainingType: 'scenario',
        scenarioId: scenario.id,
        decisionFamilyId: family,
        stepId: step.id,
        masteryKey: key,
        skillIds: inferScenarioStepSkillIds(scenario, step),
        category: [...(scenario.category || []), ...(step.conceptIds || [])],
        score,
        correct,
        judgment: correct ? '最佳' : '偏離',
        timestamp,
        street: step.street,
        position: scenario.position,
        evLossBB: evLoss,
        truthTier: verified ? 'exact-math' : pick(['expert-baseline', 'heuristic-estimate', 'population-exploit']),
        difficultyWeight: getDifficultyWeight(scenario.difficulty),
        questionLabel: scenario.title,
        gameFormat: scenario.type === 'Tournament' ? 'MTT' : 'Cash',
        contextFamilyId: scenarioContextFamilyId(scenario),
        situationIds: inferSituationIdsFromScenarioStep(scenario, step),
        utilityUnit: verified ? 'bb' : undefined,
        utilityModel: verified ? 'cash-chip-ev' : undefined,
        confidence,
        reasoningProbeResult: chance(0.2) ? pick(['pass', 'fail', 'skipped'] as const) : undefined,
        predictedSuccessProbability: chance(0.6) ? Math.round(random() * 1000) / 1000 : undefined,
        ...timing,
        ...schedule(key),
      };
      previousByKey.set(key, item);
      if (roll < 0.36) {
        // Explicit transfer and counterfactual drills.
        item.trainingType = chance(0.5) ? 'transfer' : 'counterfactual';
        item.isTransferTest = true;
        if (chance(0.7)) item.transferLevel = pick(['near', 'context', 'structural'] as const);
      } else if (roll < 0.4) {
        // Contrastive screens; older ones lack the decision context that makes them gradable.
        item.trainingType = 'contrastive';
        item.decisionContextVersion = chance(0.5) ? 3 : 2;
        item.contrastivePairId = `pair-${Math.floor(random() * 50)}`;
      } else if (roll < 0.42) {
        item.trainingType = 'custom';
      } else if (roll < 0.45) {
        item.trainingType = 'range';
        item.category = ['Range', '範圍建構', '組合'];
        item.skillIds = ['range.construction', 'range.combo-counting'];
        item.stepId = undefined;
      } else if (roll < 0.52) {
        // Legacy rows from before attribution and context fields were stored.
        item.skillIds = undefined;
        item.masteryKey = undefined;
        item.situationIds = undefined;
        item.contextFamilyId = undefined;
        if (chance(0.5)) item.decisionFamilyId = undefined;
        if (chance(0.5)) item.stepId = undefined;
        if (chance(0.3)) item.gameFormat = undefined;
        if (chance(0.2)) item.trainingType = undefined;
        if (chance(0.2)) item.correct = undefined;
      } else if (roll < 0.56) {
        // Concept reviews that settle another key's schedule.
        const covered = pick(history.length ? history : [item]);
        item.learningLane = 'concept-review';
        item.reviewCoversMasteryKey = covered.masteryKey;
        item.coveredNextReviewAt = timestamp + 3 * DAY;
        item.coveredReviewIntervalDays = 3;
      }
    }
    history.push(item);
  }
  return history;
}
