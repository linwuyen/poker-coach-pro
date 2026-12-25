import assert from 'node:assert/strict';
import test from 'node:test';
import type { HistoryItem, Scenario, Street } from '../src/types';
import { currentDueReviews, getHistoryMasteryKey, isDue } from '../src/learning-engine';
import { utcDayKey } from '../src/learning-engine/calendarDay';
import { buildKnowledgeStates } from '../src/learning-engine/closedLoop';
import { inferSituationIdsFromHistory } from '../src/learning-engine/contextIdentity';
import { buildSituationCoverage, normalizeSituationId } from '../src/learning-engine/coverageMatrix';
import { buildInfiniteCandidatePool, duePokerBenchExposureKey } from '../src/learning-engine/infiniteHandGenerator';
import {
  calculateSituationLeaks,
  inferSituationIdsFromHistory as leakSituationIds,
} from '../src/learning-engine/situationGraph';
import {
  calculateSkillMastery,
  groupAttemptsBySkill,
  historySkillIds,
  inferScenarioStepSkillIds,
  inferSkillIds,
  SKILL_GRAPH,
} from '../src/learning-engine/skillGraph';
import { solverCorpusRole } from '../src/learning-engine/solverCurriculum';
import { hasValidLearningContext } from '../src/learning-engine/transferBenchmark';
import { historyForTrainingTrack } from '../src/domain/trainingTrack';
import type { PokerBenchPostflopRow } from '../src/solver-data/pokerbench';
import { practicalCurriculum } from '../src/teaching/practicalCurriculum';
import { scenarios } from '../src/teaching/scenarioCatalog';
import { makeSyntheticHistory } from './helpers/synthetic-history';

/*
 * Whole-history reports index and group the history in one pass instead of rescanning it
 * per skill, per situation or per attempt. Each test below states the straightforward
 * definition and checks the fast path against it on a long, mixed history.
 */

const NOW = Date.UTC(2026, 0, 15, 12);
const history = makeSyntheticHistory(6000, { now: NOW - 3600000 });

type SkillFormat = Scenario['type'] | HistoryItem['gameFormat'];

function referenceCompatibleSkill(id: string, street?: Street, format?: SkillFormat): boolean {
  if ((format === 'Cash Game' || format === 'Cash') && id.startsWith('tournament.')) return false;
  if (street === 'Preflop' && id.startsWith('postflop.')) return false;
  if (street && street !== 'Preflop' && (id.startsWith('preflop.') || id === 'tournament.push-fold')) return false;
  return true;
}

function referenceInferSkillIds(category: string[] = [], street?: Street, format?: SkillFormat): string[] {
  const text = `${category.join(' ')} ${street || ''}`;
  const ids = SKILL_GRAPH.filter(
    skill => referenceCompatibleSkill(skill.id, street, format) && skill.patterns.some(pattern => pattern.test(text)),
  ).map(skill => skill.id);
  const arithmeticExercise = /Exact Math/i.test(text);
  if (
    !arithmeticExercise &&
    street === 'Preflop' &&
    !ids.some(id => id.startsWith('preflop.') || id.startsWith('tournament.'))
  )
    ids.push('preflop.rfi');
  if (!arithmeticExercise && street && street !== 'Preflop' && !ids.some(id => id.startsWith('postflop.')))
    ids.push('postflop.board-texture');
  return [...new Set(ids)];
}

/** One linear scan of the curriculum per attempt: the definition the course index must reproduce. */
function referenceHistorySkillIds(item: HistoryItem): string[] {
  const scenario = practicalCurriculum.find(
    course => course.id === item.scenarioId || course.id === item.decisionFamilyId,
  );
  if (scenario && (item.trainingType === undefined || item.trainingType === 'scenario')) {
    const step = item.stepId
      ? scenario.steps.find(candidate => candidate.id === item.stepId)
      : scenario.steps.length === 1
        ? scenario.steps[0]
        : undefined;
    if (step?.skillIds !== undefined) return inferScenarioStepSkillIds(scenario, step);
  }
  return item.skillIds?.length
    ? [...new Set(item.skillIds.filter(id => referenceCompatibleSkill(id, item.street, item.gameFormat)))]
    : referenceInferSkillIds(item.category || [], item.street, item.gameFormat);
}

function attempt(overrides: Partial<HistoryItem>): HistoryItem {
  return { scenarioId: 'unit', category: [], score: 10, judgment: 'test', timestamp: NOW, ...overrides };
}

test('the synthetic history covers the attribution paths being compared', () => {
  const courseIds = new Set(practicalCurriculum.map(course => course.id));
  assert.ok(history.some(item => courseIds.has(item.scenarioId)));
  assert.ok(history.some(item => !item.skillIds && !courseIds.has(item.scenarioId)));
  assert.ok(history.some(item => item.skillIds?.length && !courseIds.has(item.scenarioId)));
  assert.ok(history.some(item => item.trainingType === 'custom'));
  assert.ok(history.some(item => !hasValidLearningContext(item)));
  assert.ok(history.some(item => item.datasetRowId && item.examMode));
  assert.ok(history.some(item => item.gameFormat === 'MTT'));
});

test('skill attribution matches a per-attempt scan of the curriculum', () => {
  for (const item of history) assert.deepEqual(historySkillIds(item), referenceHistorySkillIds(item));
});

test('skill attribution keeps curriculum order when scenario and family name different courses', () => {
  // Two single-step courses that attribute to different skills, so picking the wrong one shows.
  const resolved = (course: Scenario) => inferScenarioStepSkillIds(course, course.steps[0]).join('+');
  const single = practicalCurriculum.filter(course => course.steps.length === 1 && course.steps[0].skillIds);
  const first = single[0];
  const second = single.find(course => resolved(course) !== resolved(first))!;
  assert.ok(practicalCurriculum.indexOf(first) < practicalCurriculum.indexOf(second));
  const ids = (scenarioId: string, decisionFamilyId?: string) =>
    historySkillIds(attempt({ scenarioId, decisionFamilyId, skillIds: ['math.spr'], street: 'Flop' })).join('+');
  assert.equal(ids(first.id, second.id), resolved(first));
  assert.equal(ids(second.id, first.id), resolved(first));
  assert.equal(ids('not-a-course', second.id), resolved(second));
  assert.equal(ids(second.id, 'not-a-course'), resolved(second));
  assert.equal(ids('not-a-course'), 'math.spr');
  for (const [scenarioId, decisionFamilyId] of [
    [first.id, second.id],
    [second.id, first.id],
    ['not-a-course', second.id],
    [second.id, 'not-a-course'],
    ['not-a-course', undefined],
  ] as const) {
    for (const stepId of [undefined, first.steps[0].id, second.steps[0].id, 'missing-step']) {
      for (const trainingType of [undefined, 'scenario', 'transfer'] as const) {
        const item = attempt({
          scenarioId,
          decisionFamilyId,
          stepId,
          trainingType,
          skillIds: ['math.spr'],
          street: 'Flop',
        });
        assert.deepEqual(historySkillIds(item), referenceHistorySkillIds(item));
      }
    }
  }
});

test('skill attribution follows an attempt that is edited after it was first read', () => {
  const item = attempt({ category: ['3-Bet'], street: 'Preflop', gameFormat: 'Cash' });
  assert.deepEqual(historySkillIds(item), ['preflop.3bet']);
  item.skillIds = ['postflop.value', 'math.spr'];
  assert.deepEqual(historySkillIds(item), ['math.spr']);
  item.street = 'River';
  assert.deepEqual(historySkillIds(item), ['postflop.value', 'math.spr']);
  item.skillIds = [];
  item.category = ['Bluff Catch'];
  assert.deepEqual(historySkillIds(item), ['postflop.bluff-catch']);
});

test('inferred skill ids match the pattern scan and are never shared between calls', () => {
  const categories = [
    [],
    ['RFI'],
    ['ICM', '泡沫'],
    ['Exact Math', 'Pot Odds'],
    ['Bluff', 'Bluff Catch'],
    ['a b'],
    ['a', 'b'],
  ];
  const streets: Array<Street | undefined> = [undefined, 'Preflop', 'Flop', 'Turn', 'River'];
  const formats: SkillFormat[] = [undefined, 'Cash', 'MTT', 'Cash Game', 'Tournament'];
  for (const category of categories)
    for (const street of streets)
      for (const format of formats) {
        const expected = referenceInferSkillIds(category, street, format);
        const first = inferSkillIds(category, street, format);
        assert.deepEqual(first, expected);
        first.push('caller-owned');
        assert.deepEqual(inferSkillIds(category, street, format), expected);
      }
});

test('skill groups hold exactly the attempts a per-skill filter of the history finds', () => {
  for (const track of [undefined, 'cash', 'tournament'] as const) {
    const scoped = track ? historyForTrainingTrack(history, track) : history;
    const groups = groupAttemptsBySkill(scoped);
    const skillIds = new Set([...SKILL_GRAPH.map(node => node.id), ...groups.keys()]);
    const byFilter = new Map<string, HistoryItem[]>();
    for (const skillId of skillIds) {
      const items = scoped.filter(
        item =>
          hasValidLearningContext(item) &&
          item.trainingType !== 'custom' &&
          referenceHistorySkillIds(item).includes(skillId),
      );
      byFilter.set(skillId, items);
      const group = groups.get(skillId) || [];
      assert.equal(group.length, items.length, skillId);
      group.forEach((item, index) => assert.equal(item, items[index], skillId));
    }
    for (const record of calculateSkillMastery(scoped, NOW))
      assert.equal(record.attempts, byFilter.get(record.skillId)!.length, record.skillId);
    const knowledge = buildKnowledgeStates(scoped, track);
    assert.equal(knowledge.length, SKILL_GRAPH.filter(node => track !== 'cash' || node.parent !== 'tournament').length);
    for (const state of knowledge)
      assert.equal(state.evidenceCount, byFilter.get(state.skillId)!.length, state.skillId);
  }
});

test('situation reports count the attempts a per-situation filter of the history finds', () => {
  const coverage = buildSituationCoverage(scenarios, history);
  assert.ok(coverage.some(state => state.attempts > 0));
  for (const state of coverage) {
    const items = history.filter(
      item =>
        item.trainingType !== 'custom' &&
        inferSituationIdsFromHistory(item).map(normalizeSituationId).includes(state.situationId),
    );
    assert.equal(state.attempts, items.length, state.situationId);
  }
  const everySituation = new Set(history.flatMap(item => inferSituationIdsFromHistory(item).map(normalizeSituationId)));
  for (const id of everySituation)
    assert.ok(
      coverage.some(state => state.situationId === id),
      id,
    );

  const leaks = calculateSituationLeaks(history);
  const gradable = history.filter(item => item.trainingType !== 'custom');
  assert.deepEqual(
    new Set(leaks.map(leak => leak.situationId)),
    new Set(gradable.flatMap(item => leakSituationIds(item))),
  );
  for (const leak of leaks)
    assert.equal(
      leak.attempts,
      gradable.filter(item => leakSituationIds(item).includes(leak.situationId)).length,
      leak.situationId,
    );
});

test('utcDayKey separates timestamps exactly as the ISO calendar date does', () => {
  const isoDay = (timestamp: number) => new Date(timestamp).toISOString().slice(0, 10);
  const day = 86400000;
  const year10000 = 253402300800000;
  const samples = [
    0,
    0.5,
    1,
    day - 1,
    day - 0.5,
    day,
    day + 1,
    NOW,
    NOW + 0.25,
    Date.UTC(2024, 1, 29, 23, 59, 59, 999),
    Date.UTC(2024, 2, 1),
    year10000 - 1,
    year10000,
    year10000 + 40 * day,
    -1,
    -0.5,
    -day,
    -day - 1,
    Date.UTC(1969, 11, 31, 12),
    ...history.slice(0, 400).map(item => item.timestamp),
  ];
  for (const left of samples)
    for (const right of samples)
      assert.equal(utcDayKey(left) === utcDayKey(right), isoDay(left) === isoDay(right), `${left} vs ${right}`);
  for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY, 9e15])
    assert.throws(() => utcDayKey(invalid), RangeError);
});

/** The schedule definition with every dataset key serialized where it is used. */
function referenceCurrentDueReviews(items: HistoryItem[], now: number): HistoryItem[] {
  const practice = items.filter(
    item =>
      item.trainingType !== 'custom' &&
      !item.examMode &&
      item.trainingType !== 'benchmark' &&
      item.trainingType !== 'solver-benchmark',
  );
  const datasetBase = (item: HistoryItem) =>
    JSON.stringify([item.truthSourceId || 'pokerbench-aaai2025', item.datasetRowId]);
  const knownSplits = new Map<string, Set<string>>();
  for (const item of practice) {
    if (!item.datasetRowId || !item.datasetSplit) continue;
    const base = datasetBase(item);
    const splits = knownSplits.get(base) || new Set<string>();
    splits.add(item.datasetSplit);
    knownSplits.set(base, splits);
  }
  const latest = new Map<string, HistoryItem>();
  for (const item of practice) {
    let key = getHistoryMasteryKey(item);
    if (item.datasetRowId) {
      const splits = knownSplits.get(datasetBase(item));
      const split = item.datasetSplit || (splits?.size === 1 ? [...splits][0] : '');
      key = JSON.stringify(['dataset', datasetBase(item), split]);
    }
    const previous = latest.get(key);
    if (!previous || previous.timestamp < item.timestamp) latest.set(key, item);
  }
  for (const item of practice) {
    const key = item.reviewCoversMasteryKey;
    if (!key || typeof item.coveredNextReviewAt !== 'number') continue;
    const covered = latest.get(key);
    if (!covered || covered.timestamp >= item.timestamp) continue;
    latest.set(key, {
      ...covered,
      timestamp: item.timestamp,
      nextReviewAt: item.coveredNextReviewAt,
      reviewIntervalDays: item.coveredReviewIntervalDays,
    });
  }
  return [...latest.values()].filter(item => isDue(item, now));
}

test('due reviews are unchanged when dataset keys are serialized once per attempt', () => {
  // Legacy rows without a split, and a second source reusing a row id.
  const mixed = history.map((item, index) =>
    item.datasetRowId && index % 7 === 0
      ? { ...item, datasetSplit: undefined }
      : item.datasetRowId && index % 11 === 0
        ? { ...item, truthSourceId: 'another-source' }
        : item,
  );
  for (const now of [NOW - 200 * 86400000, NOW - 86400000, NOW, NOW + 90 * 86400000]) {
    const due = currentDueReviews(mixed, now);
    assert.deepEqual(due, referenceCurrentDueReviews(mixed, now));
    if (now === NOW) assert.ok(due.length > 0);
  }
});

function reservedRows(): PokerBenchPostflopRow[] {
  const ranks = 'AKQJT98765432';
  const rows: PokerBenchPostflopRow[] = [];
  for (let index = 0; index < 400; index += 1)
    rows.push({
      id: `postflop-${index}`,
      split: 'postflop',
      preflopAction: `${['UTG', 'HJ', 'CO', 'BTN'][index % 4]}/2.5bb/BB/call`,
      boardFlop: `${ranks[index % 13]}h${ranks[(index * 3 + 1) % 13]}d${ranks[(index * 5 + 2) % 13]}c`,
      boardTurn: '',
      boardRiver: '',
      aggressorPosition: 'OOP',
      postflopAction: `OOP_BET_${2 + (index % 9)}`,
      evaluationAt: 'Flop',
      availableMoves: ['Fold', 'Call', 'Raise 9'],
      potSize: 6 + (index % 17),
      heroPosition: 'IP',
      holding: `${ranks[(index * 7) % 13]}s${ranks[(index * 2 + 5) % 13]}s`,
      correctDecision: 'Call',
    });
  return rows;
}

test('the candidate pool changes only when the due reserved-row key changes', () => {
  const rows = reservedRows();
  assert.ok(rows.some(row => solverCorpusRole(row) !== 'training'));
  const practice = history.filter(item => item.datasetRowId?.startsWith('postflop-'));
  const snapshot = (items: HistoryItem[]) =>
    JSON.stringify(
      buildInfiniteCandidatePool([], [], rows, items, NOW).map(candidate => [candidate.id, candidate.reviewOnly]),
    );
  const pools = new Map<string, string>();
  for (let length = 0; length <= practice.length; length += 25) {
    const items = practice.slice(0, length);
    const key = duePokerBenchExposureKey(items, NOW);
    const pool = snapshot(items);
    if (pools.has(key)) assert.equal(pool, pools.get(key), `history of ${length} practice attempts`);
    pools.set(key, pool);
  }
  // The key is a real signal: reserved rows enter and leave the pool as their reviews fall due.
  assert.ok(pools.size > 3);
  assert.ok(new Set(pools.values()).size > 3);
});
