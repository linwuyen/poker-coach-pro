import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateMastery, getHistoryMasteryKey } from '../src/learning-engine';
import { HistoryItem } from '../src/types';

function attempt(scenarioId: string, timestamp: number): HistoryItem {
  return {
    scenarioId,
    stepId: 'decision',
    masteryKey: `${scenarioId}::decision`,
    category: ['Preflop'],
    score: 10,
    judgment: '正確',
    correct: true,
    timestamp,
  };
}

test('legacy teach/gen variant ids collapse into the same mastery node', () => {
  const a = attempt('teach-23-iso-2', 1000);
  const b = attempt('gen-23-iso-9', 2000);
  assert.equal(getHistoryMasteryKey(a), '23::decision');
  assert.equal(getHistoryMasteryKey(b), '23::decision');
  const mastery = calculateMastery([a, b], 3000);
  assert.equal(mastery.length, 1);
  assert.equal(mastery[0].scenarioId, '23');
  assert.equal(mastery[0].attempts, 2);
});
