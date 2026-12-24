import assert from 'node:assert/strict';
import test from 'node:test';
import { ActionType, Scenario } from '../src/types';
import { validateScenarios } from '../src/utils/validateScenarios';

function makeScenario(id: string, bestAction: ActionType = 'Call'): Scenario {
  return {
    id,
    title: `Scenario ${id}`,
    category: ['Preflop'],
    difficulty: '新手',
    type: 'Cash Game',
    blinds: '1/2',
    ante: false,
    userStack: '200',
    userBB: 100,
    position: 'BB',
    holeCards: [
      { rank: 'A', suit: 'spades' },
      { rank: '8', suit: 'diamonds' },
    ],
    preAction: 'BTN Open 2BB',
    effectiveStack: '100BB',
    tableSize: '6max',
    benchmarkRole: 'training',
    steps: [
      {
        id: 'decision',
        street: 'Preflop',
        communityCards: [],
        description: 'Hero to act',
        potSize: 3.5,
        options: ['Fold', 'Call'],
        feedbacks: {
          Fold: {
            judgment: bestAction === 'Fold' ? '正確' : '錯誤',
            score: bestAction === 'Fold' ? 10 : 0,
            bestAction,
            why: 'test',
            conceptualError: 'test',
            remember: 'test',
            nextStepId: 'next_hand',
          },
          Call: {
            judgment: bestAction === 'Call' ? '正確' : '錯誤',
            score: bestAction === 'Call' ? 10 : 0,
            bestAction,
            why: 'test',
            conceptualError: 'test',
            remember: 'test',
            nextStepId: 'next_hand',
          },
        },
      },
    ],
  };
}

test('scenario validator rejects contradictory bestAction declarations', () => {
  const broken = makeScenario('broken');
  broken.steps[0].feedbacks.Fold!.bestAction = 'Fold';
  const errors = validateScenarios([broken]);
  assert.ok(errors.some(error => error.includes('disagree on canonical bestAction')));
});

test('scenario validator rejects judgment and score contradictions', () => {
  const broken = makeScenario('broken-score');
  broken.steps[0].feedbacks.Call!.score = 5;
  const errors = validateScenarios([broken]);
  assert.ok(errors.some(error => error.includes('judgment "正確" requires score >= 8')));
});
