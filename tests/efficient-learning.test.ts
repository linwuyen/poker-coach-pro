import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { scenarios } from '../src/data';
import { coreScenarios } from '../src/teaching/scenarioCatalog';
import { buildGeneratedVariantPool } from '../src/learning-engine/variantGenerator';
import {
  buildInfiniteCandidatePool,
  InfiniteHandCandidate,
  SOURCE_TARGET,
} from '../src/learning-engine/infiniteHandGenerator';
import {
  ACQUISITION_MAX_REPS,
  applyFluencyToSchedule,
  buildRulebook,
  candidateConceptId,
  candidateHandSignature,
  conceptProgress,
  CONCEPT_RULE_CARDS,
  fluencyReport,
  learningEfficiency,
  planNextLearningStep,
  ruleCardForConcept,
} from '../src/learning-engine/efficientLearning';
import { currentDueReviews, getHistoryMasteryKey } from '../src/learning-engine';
import { postflopFacingBet, solverConceptTag } from '../src/learning-engine/solverConcepts';
import {
  liveHandProgress,
  liveHandTargets,
  LIVE_HAND_DRILLS,
  LiveHandEntry,
  loadLiveHands,
  saveLiveHand,
} from '../src/learning-engine/liveHandLog';
import { allGridLabels, gradeRangeGrid, targetRange } from '../src/features/range/rangeGrid';
import { SKILL_GRAPH } from '../src/learning-engine/skillGraph';
import type { HistoryItem } from '../src/types';
import type { PokerBenchPostflopRow, PokerBenchPreflopRow } from '../src/solver-data/pokerbench';

const pool = buildInfiniteCandidatePool(scenarios, buildGeneratedVariantPool(coreScenarios, 6), []);
const scenarioPool = pool.filter(
  (candidate): candidate is Extract<InfiniteHandCandidate, { kind: 'scenario' }> => candidate.kind === 'scenario',
);
const NOW = Date.UTC(2026, 11, 6, 9);
const DAY = 86400000;
const seq = () => 0.42;

function attempt(
  candidate: Extract<InfiniteHandCandidate, { kind: 'scenario' }>,
  correct: boolean,
  timestamp: number,
  extra: Partial<HistoryItem> = {},
): HistoryItem {
  const step = candidate.scenario.steps[0];
  return {
    attemptId: `${candidate.id}:${timestamp}`,
    trainingType: 'scenario',
    scenarioId: candidate.scenario.id,
    decisionFamilyId: candidate.familyId,
    stepId: step.id,
    conceptId: candidateConceptId(candidate),
    category: candidate.scenario.category || [],
    score: correct ? 10 : 2,
    correct,
    judgment: correct ? '正確' : '錯誤',
    timestamp,
    street: step.street,
    durationMs: 4000,
    ...extra,
  };
}

function conceptWithFamilies(minFamilies: number): string {
  const families = new Map<string, Set<string>>();
  scenarioPool.forEach(candidate => {
    const concept = candidateConceptId(candidate);
    families.set(concept, (families.get(concept) || new Set()).add(candidate.familyId));
  });
  const found = [...families.entries()].find(([, set]) => set.size >= minFamilies);
  assert.ok(found, 'catalog has a concept with several distinct hands');
  return found[0];
}

test('label-only PokerBench rows are a minority of the practice mix', () => {
  assert.ok(SOURCE_TARGET.pokerbench <= 0.2);
  assert.ok(SOURCE_TARGET.curated > SOURCE_TARGET.pokerbench);
  assert.ok(Math.abs(SOURCE_TARGET.curated + SOURCE_TARGET['safe-variant'] + SOURCE_TARGET.pokerbench - 1) < 1e-9);
});

test('every catalog hand maps to a concept and most concepts have a rule card', () => {
  const concepts = new Set(scenarioPool.map(candidateConceptId));
  assert.ok(concepts.size >= 10);
  for (const concept of concepts) assert.ok(!concept.startsWith('family:'), concept);
  for (const node of SKILL_GRAPH.filter(node => !node.id.endsWith('solver-decision')))
    assert.ok(CONCEPT_RULE_CARDS[node.id], `rule card for ${node.id}`);
  assert.equal(ruleCardForConcept('math.pot-odds')?.title, '底池賠率');
});

test('suit-isomorphic copies share a hand signature, so reviews cannot replay them', () => {
  const variants = buildGeneratedVariantPool(coreScenarios, 6);
  const source = coreScenarios.find(scenario => variants.some(variant => variant.reviewSourceId === scenario.id))!;
  const variant = variants.find(item => item.reviewSourceId === source.id)!;
  const a = pool.find(candidate => candidate.kind === 'scenario' && candidate.scenario.id === source.id);
  const b = buildInfiniteCandidatePool([], [variant], []).find(candidate => candidate.kind === 'scenario');
  assert.ok(a && b);
  assert.equal(candidateHandSignature(a), candidateHandSignature(b));
});

test('concept review serves a different hand of the same concept and settles the due key', () => {
  const concept = conceptWithFamilies(3);
  const original = scenarioPool.find(candidate => candidateConceptId(candidate) === concept)!;
  const missed = attempt(original, false, NOW - 2 * 3600000, {
    nextReviewAt: NOW - 3600000,
    reviewIntervalDays: 10 / 1440,
  });
  const history = [missed];
  assert.equal(currentDueReviews(history, NOW).length, 1);

  const plan = planNextLearningStep({
    pool,
    history,
    recentCandidateIds: ['other'],
    recentLanes: [undefined],
    random: seq,
    now: NOW,
  });
  assert.ok(plan);
  assert.equal(plan.lane, 'concept-review');
  assert.equal(plan.conceptId, concept);
  assert.notEqual(plan.candidate.familyId, original.familyId);
  assert.notEqual(candidateHandSignature(plan.candidate), candidateHandSignature(original));
  assert.equal(plan.covers?.scenarioId, original.scenario.id);

  const review = attempt(plan.candidate as typeof original, true, NOW, {
    learningLane: 'concept-review',
    reviewCoversMasteryKey: getHistoryMasteryKey(missed),
    coveredNextReviewAt: NOW + DAY,
    coveredReviewIntervalDays: 1,
    nextReviewAt: NOW + DAY,
    reviewIntervalDays: 1,
  });
  assert.equal(currentDueReviews([...history, review], NOW + 60000).length, 0, 'covered key is no longer due');
  assert.equal(currentDueReviews([...history, review], NOW + DAY + 1).length, 2, 'both keys come back on schedule');
});

test('concept reviews alternate with ordinary hands unless reviews pile up', () => {
  const concept = conceptWithFamilies(3);
  const original = scenarioPool.find(candidate => candidateConceptId(candidate) === concept)!;
  const history = [attempt(original, false, NOW - 7200000, { nextReviewAt: NOW - 1 })];
  const plan = planNextLearningStep({
    pool,
    history,
    recentCandidateIds: ['x'],
    recentLanes: ['concept-review'],
    random: seq,
    now: NOW,
  });
  assert.equal(plan, undefined);
});

test('a new concept is practised as a block until a streak, then interleaved', () => {
  const concept = conceptWithFamilies(5);
  const members = scenarioPool.filter(candidate => candidateConceptId(candidate) === concept);
  const first = members[0];
  let history = [attempt(first, false, NOW - 1000, { nextReviewAt: NOW + DAY })];
  assert.equal(conceptProgress(history, concept).stage, 'acquiring');
  const plan = planNextLearningStep({
    pool,
    history,
    recentCandidateIds: [first.id],
    recentLanes: [undefined],
    random: seq,
    now: NOW,
  });
  assert.equal(plan?.lane, 'acquisition');
  assert.equal(plan?.conceptId, concept);
  assert.notEqual(plan?.candidate.familyId, first.familyId);

  history = [
    ...history,
    ...members.slice(1, 5).map((member, index) => attempt(member, true, NOW + index, { nextReviewAt: NOW + DAY })),
  ];
  assert.equal(conceptProgress(history, concept).stage, 'interleaved');
  const after = planNextLearningStep({
    pool,
    history,
    recentCandidateIds: members.slice(0, 5).map(item => item.id),
    recentLanes: [],
    random: seq,
    now: NOW + 10,
  });
  assert.notEqual(after?.lane, 'acquisition');
});

test('acquisition blocks stop at the maximum length even without a streak', () => {
  const concept = conceptWithFamilies(3);
  const members = scenarioPool.filter(candidate => candidateConceptId(candidate) === concept);
  const history = [attempt(members[0], false, NOW - 10, { nextReviewAt: NOW + DAY })];
  const ids = Array.from({ length: ACQUISITION_MAX_REPS }, () => members[0].id);
  const plan = planNextLearningStep({ pool, history, recentCandidateIds: ids, recentLanes: [], random: seq, now: NOW });
  assert.notEqual(plan?.lane, 'acquisition');
});

test('correct but slow answers do not grow their review interval', () => {
  const previous = { reviewIntervalDays: 3 } as HistoryItem;
  const grown = { nextReviewAt: NOW + 7 * DAY, reviewIntervalDays: 7 };
  assert.deepEqual(
    applyFluencyToSchedule(grown, { correct: true, durationMs: 3000, street: 'Preflop' }, previous, NOW),
    grown,
  );
  assert.deepEqual(
    applyFluencyToSchedule(grown, { correct: true, durationMs: 12000, street: 'Preflop' }, previous, NOW),
    { nextReviewAt: NOW + 3 * DAY, reviewIntervalDays: 3 },
  );
  assert.deepEqual(
    applyFluencyToSchedule(grown, { correct: true, durationMs: 12000, street: 'River' }, previous, NOW),
    grown,
    'postflop allows more time',
  );
  const wrong = { nextReviewAt: NOW + 600000, reviewIntervalDays: 10 / 1440 };
  assert.deepEqual(
    applyFluencyToSchedule(wrong, { correct: false, durationMs: 60000, street: 'Flop' }, previous, NOW),
    wrong,
  );
  const report = fluencyReport(
    [
      { ...attempt(scenarioPool[0], true, NOW - 1000), street: 'Preflop', durationMs: 5000 },
      { ...attempt(scenarioPool[1], true, NOW - 900), street: 'Preflop', durationMs: 20000 },
    ],
    NOW,
  );
  assert.equal(report.preflop.fluencyRate, 50);
});

test('rulebook collects the authored take-away for misses and marks fixes', () => {
  const candidate = scenarioPool.find(item => item.source === 'curated')!;
  const miss = attempt(candidate, false, NOW - 2000);
  let book = buildRulebook([miss], scenarios);
  assert.equal(book.length, 1);
  assert.ok(book[0].rule.length > 5);
  assert.equal(book[0].resolved, false);
  book = buildRulebook([miss, attempt(candidate, true, NOW - 1000)], scenarios);
  assert.equal(book[0].resolved, true);
});

test('learning efficiency needs two completed exams and reports gain per 10 minutes', () => {
  const exam = (session: string, at: number, correct: number): HistoryItem[] =>
    Array.from({ length: 10 }, (_, index) => ({
      scenarioId: `exam-${index}`,
      category: [],
      score: index < correct ? 10 : 0,
      correct: index < correct,
      judgment: '',
      timestamp: at,
      examMode: true,
      examSessionId: session,
      examCompletedAt: at,
    }));
  const training = Array.from({ length: 20 }, (_, index) => ({
    ...attempt(scenarioPool[index % scenarioPool.length], true, NOW + 1000 + index),
    trainingDwellMs: 60000,
  }));
  assert.ok(learningEfficiency(exam('a', NOW, 5)).reason);
  const result = learningEfficiency([...exam('a', NOW, 5), ...training, ...exam('b', NOW + 100000, 7)]);
  assert.equal(result.trainingMinutesBetween, 20);
  assert.equal(result.gainPer10Min, 10);
});

test('PokerBench rows get a situation concept and generic principles, never EV claims', () => {
  const preflop: PokerBenchPreflopRow = {
    id: 'p',
    split: 'preflop',
    prevLine: 'UTG/2.0bb/HJ/fold/CO/fold',
    numPlayers: 4,
    numBets: 1,
    holding: 'AhJd',
    heroPosition: 'BTN',
    potSize: 3.5,
    availableMoves: ['fold', 'call', 'raise 7.5'],
    correctDecision: 'raise 7.5',
  };
  assert.equal(solverConceptTag(preflop).conceptId, 'preflop.3bet');
  assert.equal(solverConceptTag({ ...preflop, prevLine: '' }).conceptId, 'preflop.rfi');
  assert.equal(solverConceptTag({ ...preflop, heroPosition: 'BB' }).conceptId, 'preflop.bb-defense');
  const river: PokerBenchPostflopRow = {
    id: 'r',
    split: 'postflop',
    availableMoves: ['Fold', 'Call'],
    correctDecision: 'Call',
    potSize: 18,
    heroPosition: 'OOP',
    holding: 'Kh8c',
    preflopAction: 'SB/3.0bb/BB/call',
    boardFlop: 'Ks7h2d',
    boardTurn: 'Jc',
    boardRiver: '7c',
    aggressorPosition: 'IP',
    postflopAction: 'OOP_CHECK/IP_BET_2/OOP_CALL/DealCard/Jc/OOP_CHECK/IP_CHECK/DealCard/7c/OOP_CHECK/IP_BET_8',
    evaluationAt: 'River',
  };
  assert.equal(postflopFacingBet(river), true);
  const tag = solverConceptTag(river);
  assert.equal(tag.conceptId, 'postflop.bluff-catch');
  assert.ok(tag.principles.length >= 2);
  assert.ok(tag.principles.every(line => !/\bEV\b|頻率\s*\d/.test(line)));
  assert.equal(
    postflopFacingBet({ ...river, postflopAction: 'OOP_CHECK/IP_BET_2/OOP_CALL/DealCard/Jc/OOP_CHECK' }),
    false,
  );
});

test('live-hand log drives drills until the quota is met', () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
  const concept = conceptWithFamilies(3);
  const entry: LiveHandEntry = {
    id: 'live-1',
    createdAt: NOW - 1000,
    format: 'cash',
    position: 'BTN',
    street: 'River',
    conceptId: concept,
  };
  saveLiveHand(entry, storage);
  assert.equal(loadLiveHands(storage).length, 1);
  let targets = liveHandTargets(loadLiveHands(storage), [], 'cash', NOW);
  assert.deepEqual(targets, [{ liveHandId: 'live-1', conceptId: concept, remaining: LIVE_HAND_DRILLS }]);
  assert.equal(liveHandTargets(loadLiveHands(storage), [], 'tournament', NOW).length, 0);

  const plan = planNextLearningStep({
    pool,
    history: [],
    recentCandidateIds: ['a', 'b'],
    recentLanes: [undefined, undefined],
    liveTargets: targets,
    random: seq,
    now: NOW,
  });
  assert.equal(plan?.lane, 'live-hand');
  assert.equal(plan?.conceptId, concept);
  assert.equal(
    planNextLearningStep({
      pool,
      history: [],
      recentCandidateIds: ['a'],
      recentLanes: ['live-hand'],
      liveTargets: targets,
      random: seq,
      now: NOW,
    }),
    undefined,
  );

  const drills = scenarioPool
    .slice(0, LIVE_HAND_DRILLS)
    .map((candidate, index) => attempt(candidate, true, NOW + index, { liveHandId: 'live-1' }));
  targets = liveHandTargets(loadLiveHands(storage), drills, 'cash', NOW + 100);
  assert.equal(targets.length, 0);
  assert.equal(liveHandProgress(loadLiveHands(storage), drills, NOW + 100)[0].correct, LIVE_HAND_DRILLS);
});

test('range grid grades combo-weighted accuracy against the chart', () => {
  assert.equal(allGridLabels().length, 169);
  assert.equal(new Set(allGridLabels()).size, 169);
  const btn = targetRange('BTN', '6max');
  const perfect = gradeRangeGrid(btn, 'BTN', '6max');
  assert.equal(perfect.comboAccuracy, 1);
  assert.equal(perfect.passed, true);
  const withoutAces = gradeRangeGrid(
    [...btn].filter(label => label !== 'AA'),
    'BTN',
    '6max',
  );
  assert.deepEqual(withoutAces.missing, ['AA']);
  assert.ok(Math.abs(withoutAces.comboAccuracy - (1 - 6 / 1326)) < 1e-12);
  assert.equal(gradeRangeGrid([], 'BTN', '6max').passed, false);
  assert.ok(targetRange('UTG', '6max').size < btn.size);
});

test('training UI wires the planner, rule card, rulebook and lanes', () => {
  const table = readFileSync('src/features/training/InfiniteTrainingTable.tsx', 'utf8');
  assert.match(table, /planNextLearningStep\(/);
  assert.match(table, /data-testid="concept-rule-card"/);
  assert.match(table, /reviewCoversMasteryKey/);
  const session = readFileSync('src/features/training/TrainingSession.tsx', 'utf8');
  assert.match(session, /data-testid="takeaway-rule"/);
  assert.match(session, /applyFluencyToSchedule\(/);
  const solver = readFileSync('src/features/training/SolverDecisionSession.tsx', 'utf8');
  assert.match(solver, /solverConceptTag\(/);
  assert.match(solver, /applyFluencyToSchedule\(/);
  const app = readFileSync('src/app/AppV2.tsx', 'utf8');
  assert.match(app, /buildRulebook\(/);
  assert.match(app, /learningEfficiency\(/);
  assert.match(app, /fluencyReport\(/);
  assert.match(app, /RangeGridTrainer/);
  assert.match(app, /LiveHandLogger/);
});
