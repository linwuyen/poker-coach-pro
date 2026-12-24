/**
 * Keeps the inventory numbers in README.md generated from the code.
 *   npm run readme:stats   rewrite the block between the markers
 *   npm run readme:check   fail when the block is out of date (part of `npm run check`)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { DEFAULT_PLAYER_PROFILE } from '../src/domain/playerProfile';
import { scenarioMatchesTrainingTrack, type TrainingTrack } from '../src/domain/trainingTrack';
import { buildInfiniteCandidatePool } from '../src/learning-engine/infiniteHandGenerator';
import { buildGeneratedVariantPool } from '../src/learning-engine/variantGenerator';
import { POKERBENCH_FILES } from '../src/solver-data/pokerbench';
import { heldOutTurnAssessments } from '../src/teaching/heldOutTurnAssessments';
import { practicalCurriculum } from '../src/teaching/practicalCurriculum';
import {
  coreScenarios,
  curatedTeachingVariants,
  scenarios,
  semanticTeachingScenarios,
} from '../src/teaching/scenarioCatalog';
import { tournamentTrainingScenarios } from '../src/teaching/tournamentMathScenarios';

const README = 'README.md';
const START = '<!-- stats:start -->';
const END = '<!-- stats:end -->';

const declaredFamilies = new Set(
  [
    ...coreScenarios,
    ...semanticTeachingScenarios,
    ...tournamentTrainingScenarios,
    ...practicalCurriculum,
    ...heldOutTurnAssessments,
  ].map(item => item.decisionFamilyId || item.id),
);
const variants = buildGeneratedVariantPool(coreScenarios, 6);
// Default preferences, PokerBench not loaded: what a new player can always practise offline.
const offlinePool = buildInfiniteCandidatePool(scenarios, variants, [], [], 0);

function track(name: TrainingTrack) {
  const pool = offlinePool.filter(
    item => item.kind === 'scenario' && scenarioMatchesTrainingTrack(item.scenario, name, DEFAULT_PLAYER_PROFILE),
  );
  return { hands: pool.length, families: new Set(pool.map(item => item.familyId)).size };
}

const isTournament = (type: string) => type === 'Tournament';
const cash = track('cash');
const tournament = track('tournament');
const rows: Array<[string, string]> = [
  ['題庫情境（含花色同構重現）', String(scenarios.length)],
  ['宣告題族', String(declaredFamilies.size)],
  ['核心情境', String(coreScenarios.length)],
  ['花色同構重現', String(curatedTeachingVariants.length)],
  [
    'Cash 精確算術題／獨立數值輸入',
    `${semanticTeachingScenarios.length} / ${new Set(semanticTeachingScenarios.map(item => item.steps[0].description)).size}`,
  ],
  [
    '策略課：Cash／MTT',
    `${practicalCurriculum.filter(item => !isTournament(item.type)).length} / ${practicalCurriculum.filter(item => isTournament(item.type)).length}`,
  ],
  ['MTT 效用算術練習', String(tournamentTrainingScenarios.length)],
  ['花色置換變式', String(variants.length)],
  [
    'PokerBench 資料列：翻前／翻後',
    `${POKERBENCH_FILES.preflop.rows.toLocaleString('en-US')} / ${POKERBENCH_FILES.postflop.rows.toLocaleString('en-US')}`,
  ],
  ['未標桌型、不進訓練池的情境', String(scenarios.filter(item => !item.tableSize).length)],
  ['預設偏好、未載入 PokerBench 時可練：Cash', `${cash.hands} 手／${cash.families} 題族`],
  ['預設偏好、未載入 PokerBench 時可練：MTT', `${tournament.hands} 手／${tournament.families} 題族`],
];

const block = [
  START,
  '<!-- 由 `npm run readme:stats` 產生，請勿手動修改。 -->',
  '',
  '| 項目 | 數量 |',
  '| --- | --- |',
  ...rows.map(([label, value]) => `| ${label} | ${value} |`),
  '',
  END,
].join('\n');

const readme = readFileSync(README, 'utf-8');
const start = readme.indexOf(START);
const end = readme.indexOf(END);
if (start < 0 || end < start) throw new Error(`${README} is missing the ${START} … ${END} markers.`);
const next = `${readme.slice(0, start)}${block}${readme.slice(end + END.length)}`;

if (process.argv.includes('--check')) {
  if (next !== readme) {
    console.error(`${README} inventory numbers are out of date. Run: npm run readme:stats`);
    process.exit(1);
  }
  console.log(`${README} inventory numbers match the code.`);
} else {
  writeFileSync(README, next);
  console.log(next === readme ? `${README} already up to date.` : `${README} inventory numbers updated.`);
}
