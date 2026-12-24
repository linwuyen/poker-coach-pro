import test from 'node:test';
import assert from 'node:assert/strict';
import { improvementProbabilityFromHistory } from '../src/learning-engine/errorModel';
import { solverContextFamilyId, solverCorpusRole } from '../src/learning-engine/solverCurriculum';
import { HistoryItem } from '../src/types';
import { PokerBenchPreflopRow } from '../src/solver-data/pokerbench';

function preflop(id: string, holding: string): PokerBenchPreflopRow {
  return {
    id,
    split: 'preflop',
    prevLine: 'BTN/2.5bb',
    heroPosition: 'BB',
    holding,
    correctDecision: 'Call',
    numPlayers: 6,
    numBets: 1,
    availableMoves: ['Fold', 'Call', 'Raise 9'],
    potSize: 4,
  };
}

test('solver train and holdout split is stable at context-family level', () => {
  const ak = preflop('row-ak', 'AsKh');
  const aq = preflop('row-aq', 'AsQh');
  assert.equal(solverContextFamilyId(ak), solverContextFamilyId(aq));
  assert.equal(solverCorpusRole(ak), solverCorpusRole(aq));
});

test('repair probability learns from repeated recovery instead of only fixed heuristics', () => {
  const improving: HistoryItem[] = [false, true, false, true].map((correct, index) => ({
    scenarioId: 'repair',
    category: ['x'],
    score: correct ? 10 : 0,
    judgment: correct ? '正確' : '錯誤',
    timestamp: index * 1000,
    correct,
  }));
  const stuck: HistoryItem[] = [false, false, false, false].map((correct, index) => ({
    scenarioId: 'stuck',
    category: ['x'],
    score: 0,
    judgment: '錯誤',
    timestamp: index * 1000,
    correct,
  }));
  assert.ok(improvementProbabilityFromHistory(improving) > improvementProbabilityFromHistory(stuck));
});
