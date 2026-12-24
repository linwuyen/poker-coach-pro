import { HistoryItem, Scenario, Street } from '../types';
import { currentDueReviews, getHistoryMasteryKey, isHistoryCorrect } from './index';
import type { InfiniteHandCandidate } from './infiniteHandGenerator';
import { getSkillNode, inferScenarioStepSkillIds } from './skillGraph';
import { solverConceptTag } from './solverConcepts';

/* ------------------------------------------------------------------------------------------
 * Concepts
 * A "family" in this codebase is one authored hand (plus its suit-isomorphic copies). That is
 * too narrow for learning: reviewing a family means replaying the same hand. A concept is the
 * skill the hand trains (pot odds, BB defense, river bluff catch …) and groups many hands.
 * ---------------------------------------------------------------------------------------- */

export function candidateConceptId(candidate: InfiniteHandCandidate): string {
  if (candidate.kind === 'solver') return solverConceptTag(candidate.row).conceptId;
  const step = candidate.scenario.steps[0];
  return (step && inferScenarioStepSkillIds(candidate.scenario, step)[0]) || `family:${candidate.familyId}`;
}

export function historyConceptId(item: HistoryItem): string | undefined {
  if (item.conceptId) return item.conceptId;
  const skill = item.skillIds?.find(id => !id.endsWith('.solver-decision'));
  return skill;
}

/** Rank-only signature: suit permutations of the same hand share it. */
export function candidateHandSignature(candidate: InfiniteHandCandidate): string {
  if (candidate.kind === 'solver') {
    const holding = candidate.row.holding
      .replace(/[^AKQJT2-9]/gi, '')
      .toUpperCase()
      .split('')
      .sort()
      .join('');
    return `solver:${holding}:${candidate.row.split === 'postflop' ? candidate.row.boardFlop.replace(/[^AKQJT2-9]/gi, '').toUpperCase() : ''}`;
  }
  const scenario = candidate.scenario;
  const hole = scenario.holeCards
    .map(card => card.rank)
    .sort()
    .join('');
  const board = (scenario.steps[0]?.communityCards || []).map(card => card.rank).join('');
  // Numeric spot inputs separate math drills that reuse the same cards with different prices.
  const numbers = scenario.steps.map(step => `${step.potSize}|${step.potOdds || ''}|${step.spr ?? ''}`).join(',');
  return `scenario:${scenario.position}:${scenario.userBB}:${hole}:${board}:${numbers}`;
}

export interface RuleCard {
  conceptId: string;
  title: string;
  rule: string;
  cue: string;
}

/** 30-second rule cards: general study principles, not solver output. */
export const CONCEPT_RULE_CARDS: Record<string, Omit<RuleCard, 'conceptId'>> = {
  'preflop.rfi': {
    title: '翻前開池',
    rule: '位置越後面，開池範圍越寬；前位只開強牌與高可實現性的同花牌。',
    cue: '先看位置，再看牌。',
  },
  'preflop.bb-defense': {
    title: '大盲防守',
    rule: '大盲已投入 1BB，面對小尺寸偷盲時價格很好，可以用很寬的範圍跟注。',
    cue: '先算價格：要跟多少、底池多大。',
  },
  'preflop.3bet': {
    title: '3-Bet',
    rule: '3-bet 範圍由價值牌加上有阻擋或可實現性的詐唬組成；被支配的不同花高張常常直接棄牌。',
    cue: '這手牌是價值、詐唬，還是只是想看翻牌？',
  },
  'preflop.4bet': {
    title: '面對 3-Bet / 4-Bet',
    rule: '每多一次加注，繼續範圍就大幅收緊；沒位置時少跟注、多 4-bet 或棄牌。',
    cue: '先問：我在這個範圍的前段還是後段？',
  },
  'tournament.push-fold': {
    title: '短碼推或棄',
    rule: '15BB 以下以全下或棄牌為主；後位、對手越少、籌碼越短，推的範圍越寬。',
    cue: '看有效籌碼和後面還有幾人。',
  },
  'tournament.icm': {
    title: 'ICM 風險',
    rule: '錦標賽籌碼輸掉的價值大於贏到的價值；接近泡沫或獎金跳級時要更緊地跟注全下。',
    cue: '這一手輸了會失去多少獎金權益？',
  },
  'math.pot-odds': {
    title: '底池賠率',
    rule: '需要的勝率 = 跟注額 ÷（底池 + 對手下注 + 跟注額）。你的勝率高於它就跟注有利。',
    cue: '半池下注要 25%，滿池下注要 33%。',
  },
  'math.equity': {
    title: '勝率與 outs',
    rule: '二四法則：翻牌時 outs × 4、轉牌時 outs × 2，約等於到河牌前中牌的百分比。',
    cue: '先數乾淨的 outs，再扣掉會給對手更大牌的。',
  },
  'math.spr': {
    title: 'SPR',
    rule: 'SPR 越低，越容易用頂對全下；SPR 越高，單對要越謹慎。',
    cue: 'SPR = 有效籌碼 ÷ 底池。',
  },
  'range.construction': {
    title: '範圍思考',
    rule: '不要只想自己的牌，要想你和對手在這條行動線上的整個範圍。',
    cue: '對手會用哪些牌這樣打？',
  },
  'range.combo-counting': {
    title: '組合計數',
    rule: '對子 6 組、同花 4 組、不同花 12 組；公共牌和你手上的牌會移除組合。',
    cue: '數一數對手價值牌和詐唬牌各幾組。',
  },
  'range.blockers': {
    title: '阻擋牌',
    rule: '詐唬時偏好阻擋對手跟注牌的手牌；抓詐唬時偏好不阻擋對手詐唬牌的手牌。',
    cue: '我手上的牌讓對手少了哪些組合？',
  },
  'postflop.value': {
    title: '價值下注',
    rule: '下注要能被更差的牌跟注；如果只有更好的牌會跟，就改過牌。',
    cue: '列出三手會跟注而且比你差的牌。',
  },
  'postflop.bluff': {
    title: '詐唬',
    rule: '好的詐唬能讓更好的牌棄牌，並且有後續中牌的機會或關鍵阻擋牌。',
    cue: '對手的範圍裡有多少牌會棄？',
  },
  'postflop.bluff-catch': {
    title: '抓詐唬',
    rule: '抓詐唬比的是對手詐唬的頻率是否高於你需要的勝率，而不是你的牌絕對多強。',
    cue: '對手這條線有合理的詐唬牌嗎？',
  },
  'postflop.bet-sizing': {
    title: '下注尺寸',
    rule: '範圍優勢大、牌面乾燥用小注；極化範圍、牌面濕潤用大注。',
    cue: '我要誰跟、誰棄？',
  },
  'postflop.board-texture': {
    title: '牌面結構',
    rule: '乾燥高牌面利於翻前加注者；低張連張濕潤牌面利於跟注方。',
    cue: '這個牌面打中誰的範圍比較多？',
  },
  'postflop.multiway': {
    title: '多人底池',
    rule: '人越多，詐唬越少、價值下注門檻越高；單對要更謹慎。',
    cue: '至少一個人有好牌的機率很高。',
  },
  'decision.boundary': {
    title: '決策邊界',
    rule: '找出讓答案翻轉的那個條件（價格、勝率、籌碼），比背答案更重要。',
    cue: '改變哪一個數字會讓答案改變？',
  },
};

export function ruleCardForConcept(conceptId: string | undefined): RuleCard | undefined {
  if (!conceptId) return undefined;
  const card = CONCEPT_RULE_CARDS[conceptId];
  return card ? { conceptId, ...card } : undefined;
}

export function conceptLabel(conceptId: string | undefined): string {
  if (!conceptId) return '未分類';
  return CONCEPT_RULE_CARDS[conceptId]?.title || getSkillNode(conceptId)?.label || conceptId;
}

/* ------------------------------------------------------------------------------------------
 * Blocked acquisition → interleaving
 * ---------------------------------------------------------------------------------------- */

export const ACQUISITION_MAX_REPS = 8;
export const ACQUISITION_STREAK = 4;

export type ConceptStage = 'new' | 'acquiring' | 'interleaved';

export interface ConceptProgress {
  conceptId: string;
  attempts: number;
  trailingCorrect: number;
  stage: ConceptStage;
}

function isPracticeAttempt(item: HistoryItem): boolean {
  return (
    !item.examMode &&
    item.trainingType !== 'benchmark' &&
    item.trainingType !== 'solver-benchmark' &&
    item.trainingType !== 'custom'
  );
}

export function conceptProgress(history: HistoryItem[], conceptId: string): ConceptProgress {
  const attempts = history
    .filter(item => isPracticeAttempt(item) && historyConceptId(item) === conceptId)
    .sort((a, b) => a.timestamp - b.timestamp);
  let trailingCorrect = 0;
  for (let index = attempts.length - 1; index >= 0 && isHistoryCorrect(attempts[index]); index -= 1)
    trailingCorrect += 1;
  const stage: ConceptStage =
    attempts.length === 0
      ? 'new'
      : attempts.length < ACQUISITION_MAX_REPS && trailingCorrect < ACQUISITION_STREAK
        ? 'acquiring'
        : 'interleaved';
  return { conceptId, attempts: attempts.length, trailingCorrect, stage };
}

/* ------------------------------------------------------------------------------------------
 * Planner: decides whether the next hand should come from a learning lane instead of the
 * ordinary adaptive selector. Returning undefined means "use the ordinary selector".
 * ---------------------------------------------------------------------------------------- */

export interface LiveHandTarget {
  liveHandId: string;
  conceptId: string;
  remaining: number;
}

export interface LearningPlan {
  candidate: InfiniteHandCandidate;
  lane: NonNullable<HistoryItem['learningLane']>;
  conceptId: string;
  reason: string;
  /** Concept review: the due item this hand settles. */
  covers?: HistoryItem;
  liveHandId?: string;
}

export interface PlannerInput {
  pool: InfiniteHandCandidate[];
  history: HistoryItem[];
  /** Candidate ids served this session, oldest first, including the one just finished. */
  recentCandidateIds: string[];
  /** Lanes of hands served this session, aligned with recentCandidateIds (undefined = ordinary). */
  recentLanes: Array<HistoryItem['learningLane'] | undefined>;
  liveTargets?: LiveHandTarget[];
  random?: () => number;
  now?: number;
}

function exposureCount(history: HistoryItem[]): Map<string, number> {
  const counts = new Map<string, number>();
  history.forEach(item => {
    [item.decisionFamilyId, item.scenarioId].forEach(key => {
      if (key) counts.set(key, (counts.get(key) || 0) + 1);
    });
  });
  return counts;
}

function pickFresh(
  candidates: InfiniteHandCandidate[],
  history: HistoryItem[],
  random: () => number,
): InfiniteHandCandidate | undefined {
  if (!candidates.length) return undefined;
  const exposures = exposureCount(history);
  const seen = (candidate: InfiniteHandCandidate) =>
    (exposures.get(candidate.familyId) || 0) +
    (candidate.kind === 'scenario' ? exposures.get(candidate.scenario.id) || 0 : 0);
  const minimum = Math.min(...candidates.map(seen));
  const least = candidates.filter(candidate => seen(candidate) === minimum);
  return least[Math.floor(Math.min(0.999999, Math.max(0, random())) * least.length)];
}

export function planNextLearningStep(input: PlannerInput): LearningPlan | undefined {
  const { pool, history, recentCandidateIds, recentLanes } = input;
  const random = input.random || Math.random;
  const now = input.now ?? Date.now();
  if (!pool.length) return undefined;
  const byId = new Map(pool.map(candidate => [candidate.id, candidate]));
  const recentIds = new Set(recentCandidateIds.slice(-64));
  const recentSignatures = new Set(
    recentCandidateIds
      .slice(-24)
      .map(id => byId.get(id))
      .filter(Boolean)
      .map(candidate => candidateHandSignature(candidate!)),
  );
  const conceptOf = new Map(pool.map(candidate => [candidate.id, candidateConceptId(candidate)]));
  const fresh = (candidate: InfiniteHandCandidate) =>
    !candidate.reviewOnly && !recentIds.has(candidate.id) && !recentSignatures.has(candidateHandSignature(candidate));

  // 1. Blocked acquisition: keep the concept that was just practised while it is still being acquired.
  const lastId = recentCandidateIds[recentCandidateIds.length - 1];
  const last = lastId ? byId.get(lastId) : undefined;
  if (last && last.kind === 'scenario') {
    const conceptId = conceptOf.get(last.id)!;
    const progress = conceptProgress(history, conceptId);
    let blockLength = 0;
    for (
      let index = recentCandidateIds.length - 1;
      index >= 0 && conceptOf.get(recentCandidateIds[index]) === conceptId;
      index -= 1
    )
      blockLength += 1;
    if (progress.stage === 'acquiring' && blockLength < ACQUISITION_MAX_REPS) {
      const siblings = pool.filter(
        candidate =>
          candidate.kind === 'scenario' &&
          conceptOf.get(candidate.id) === conceptId &&
          fresh(candidate) &&
          candidate.familyId !== last.familyId,
      );
      const candidate = pickFresh(siblings, history, random);
      if (candidate) {
        return {
          candidate,
          lane: 'acquisition',
          conceptId,
          reason: `新概念集中練習 · ${conceptLabel(conceptId)} · 連對 ${progress.trailingCorrect}/${ACQUISITION_STREAK}`,
        };
      }
    }
  }

  // 2. Concept review: a due hand is reviewed with a *different* hand of the same concept.
  // Alternate with ordinary hands so reviews never starve new learning, unless reviews pile up.
  const due = currentDueReviews(history, now)
    .filter(item => item.trainingType === 'scenario' && !item.datasetRowId)
    .sort((a, b) => (a.nextReviewAt || 0) - (b.nextReviewAt || 0));
  const lastLane = recentLanes[recentLanes.length - 1];
  if (due.length && (lastLane !== 'concept-review' || due.length > 5)) {
    for (const item of due) {
      const conceptId = historyConceptId(item);
      if (!conceptId) continue;
      const original = pool.find(
        candidate => candidate.kind === 'scenario' && candidate.scenario.id === item.scenarioId,
      );
      const originalSignature = original ? candidateHandSignature(original) : undefined;
      const dueFamily = item.decisionFamilyId;
      const siblings = pool.filter(
        candidate =>
          candidate.kind === 'scenario' &&
          conceptOf.get(candidate.id) === conceptId &&
          candidate.familyId !== dueFamily &&
          candidateHandSignature(candidate) !== originalSignature &&
          fresh(candidate),
      );
      const candidate = pickFresh(siblings, history, random);
      if (candidate) {
        return {
          candidate,
          lane: 'concept-review',
          conceptId,
          covers: item,
          reason: `到期複習 · ${conceptLabel(conceptId)} · 換一手不同的牌測同一個概念`,
        };
      }
    }
  }

  // 3. Live-hand drills: every third hand while a logged real hand still has drills remaining.
  const targets = (input.liveTargets || []).filter(target => target.remaining > 0);
  const sinceLive = (() => {
    let count = 0;
    for (let index = recentLanes.length - 1; index >= 0 && recentLanes[index] !== 'live-hand'; index -= 1) count += 1;
    return count;
  })();
  if (targets.length && sinceLive >= 2) {
    for (const target of targets) {
      const siblings = pool.filter(candidate => conceptOf.get(candidate.id) === target.conceptId && fresh(candidate));
      const candidate = pickFresh(siblings, history, random);
      if (candidate) {
        return {
          candidate,
          lane: 'live-hand',
          conceptId: target.conceptId,
          liveHandId: target.liveHandId,
          reason: `實戰手牌延伸練習 · ${conceptLabel(target.conceptId)} · 尚餘 ${target.remaining} 手`,
        };
      }
    }
  }
  return undefined;
}

/* ------------------------------------------------------------------------------------------
 * Fluency: correct but slow answers are not yet automatic and should come back sooner.
 * ---------------------------------------------------------------------------------------- */

export const FLUENCY_THRESHOLD_MS: Record<'preflop' | 'postflop', number> = { preflop: 8000, postflop: 15000 };

export function fluencyThresholdMs(street: Street | undefined): number {
  return street === 'Preflop' ? FLUENCY_THRESHOLD_MS.preflop : FLUENCY_THRESHOLD_MS.postflop;
}

export function isFluent(
  item: Pick<HistoryItem, 'durationMs' | 'street'> & { correct?: boolean; score?: number },
): boolean | undefined {
  if (typeof item.durationMs !== 'number' || !Number.isFinite(item.durationMs)) return undefined;
  const correct = item.correct ?? (item.score ?? 0) >= 8;
  return correct && item.durationMs <= fluencyThresholdMs(item.street);
}

/**
 * Cap interval growth for correct-but-slow answers: the interval may not grow beyond the
 * previous one (minimum one day). Wrong answers and fluent answers are untouched.
 */
export function applyFluencyToSchedule(
  schedule: Pick<HistoryItem, 'nextReviewAt' | 'reviewIntervalDays'>,
  attempt: { correct: boolean; durationMs?: number; street?: Street },
  previous: HistoryItem | undefined,
  now: number,
): Pick<HistoryItem, 'nextReviewAt' | 'reviewIntervalDays'> {
  if (
    !attempt.correct ||
    typeof attempt.durationMs !== 'number' ||
    attempt.durationMs <= fluencyThresholdMs(attempt.street)
  )
    return schedule;
  const days = schedule.reviewIntervalDays;
  if (typeof days !== 'number') return schedule;
  const cap = Math.max(
    1,
    previous?.reviewIntervalDays && previous.reviewIntervalDays >= 1 ? previous.reviewIntervalDays : 1,
  );
  if (days <= cap) return schedule;
  return { nextReviewAt: now + cap * 86400000, reviewIntervalDays: cap };
}

export interface FluencyBucket {
  samples: number;
  correct: number;
  fluent: number;
  /** Share of correct answers that were also fast. */
  fluencyRate?: number;
  medianCorrectMs?: number;
}

export interface FluencyReport {
  preflop: FluencyBucket;
  postflop: FluencyBucket;
}

export function fluencyReport(history: HistoryItem[], now = Date.now(), days = 14): FluencyReport {
  const since = now - days * 86400000;
  const bucket = (predicate: (item: HistoryItem) => boolean): FluencyBucket => {
    const items = history.filter(
      item =>
        item.timestamp >= since && isPracticeAttempt(item) && typeof item.durationMs === 'number' && predicate(item),
    );
    const correct = items.filter(isHistoryCorrect);
    const fluent = correct.filter(item => isFluent(item));
    const sorted = correct.map(item => item.durationMs!).sort((a, b) => a - b);
    return {
      samples: items.length,
      correct: correct.length,
      fluent: fluent.length,
      fluencyRate: correct.length ? Math.round((fluent.length / correct.length) * 100) : undefined,
      medianCorrectMs: sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : undefined,
    };
  };
  return {
    preflop: bucket(item => item.street === 'Preflop'),
    postflop: bucket(item => Boolean(item.street) && item.street !== 'Preflop'),
  };
}

/* ------------------------------------------------------------------------------------------
 * Personal rulebook: one take-away line per missed decision, from the authored `remember`.
 * ---------------------------------------------------------------------------------------- */

export interface RulebookEntry {
  rule: string;
  conceptId?: string;
  conceptLabel: string;
  misses: number;
  lastMissAt: number;
  resolved: boolean;
  scenarioTitle: string;
}

export function takeawayForAttempt(
  scenario: Scenario,
  item: Pick<HistoryItem, 'stepId' | 'bestAction'>,
): string | undefined {
  const step =
    scenario.steps.find(candidate => candidate.id === item.stepId) ||
    (scenario.steps.length === 1 ? scenario.steps[0] : undefined);
  if (!step) return undefined;
  const feedbacks = Object.values(step.feedbacks).filter(Boolean);
  const best =
    (item.bestAction && step.feedbacks[item.bestAction as keyof typeof step.feedbacks]) ||
    feedbacks.find(feedback => feedback!.score >= 8) ||
    feedbacks[0];
  const rule = best?.remember?.trim();
  return rule || undefined;
}

export function buildRulebook(history: HistoryItem[], scenarios: Scenario[]): RulebookEntry[] {
  const byId = new Map(scenarios.map(scenario => [scenario.id, scenario]));
  const ordered = history
    .filter(item => item.trainingType === 'scenario' && !item.examMode)
    .sort((a, b) => a.timestamp - b.timestamp);
  const entries = new Map<string, RulebookEntry & { familyKey: string }>();
  const latestByFamily = new Map<string, HistoryItem>();
  for (const item of ordered) {
    const familyKey = getHistoryMasteryKey(item);
    latestByFamily.set(familyKey, item);
    if (isHistoryCorrect(item)) continue;
    const scenario = byId.get(item.scenarioId);
    if (!scenario) continue;
    const rule = takeawayForAttempt(scenario, item);
    if (!rule) continue;
    const conceptId = historyConceptId(item);
    const existing = entries.get(rule);
    entries.set(rule, {
      rule,
      conceptId,
      conceptLabel: conceptLabel(conceptId),
      misses: (existing?.misses || 0) + 1,
      lastMissAt: item.timestamp,
      resolved: false,
      scenarioTitle: scenario.title,
      familyKey,
    });
  }
  return [...entries.values()]
    .map(({ familyKey, ...entry }) => {
      const latest = latestByFamily.get(familyKey);
      return { ...entry, resolved: Boolean(latest && latest.timestamp > entry.lastMissAt && isHistoryCorrect(latest)) };
    })
    .sort((a, b) => Number(a.resolved) - Number(b.resolved) || b.lastMissAt - a.lastMissAt);
}

/* ------------------------------------------------------------------------------------------
 * Learning efficiency: Hidden Exam accuracy gained per 10 minutes of training in between.
 * ---------------------------------------------------------------------------------------- */

export interface ExamPoint {
  sessionId: string;
  completedAt: number;
  accuracy: number;
  samples: number;
}

export interface LearningEfficiency {
  exams: ExamPoint[];
  trainingMinutesBetween?: number;
  /** Percentage points of exam accuracy per 10 training minutes, latest pair of exams. */
  gainPer10Min?: number;
  /** First → latest exam. */
  overallGainPer10Min?: number;
  overallTrainingMinutes?: number;
  reason?: string;
}

function trainingMinutes(history: HistoryItem[], from: number, to: number): number {
  const ms = history
    .filter(item => isPracticeAttempt(item) && item.timestamp > from && item.timestamp <= to)
    .reduce((sum, item) => sum + Math.max(0, Math.min(10 * 60000, item.trainingDwellMs ?? item.durationMs ?? 0)), 0);
  return ms / 60000;
}

export function learningEfficiency(history: HistoryItem[]): LearningEfficiency {
  const sessions = new Map<string, HistoryItem[]>();
  history
    .filter(item => item.examMode && item.examCompletedAt)
    .forEach(item => {
      const key = item.examSessionId || String(item.examCompletedAt);
      sessions.set(key, [...(sessions.get(key) || []), item]);
    });
  const exams: ExamPoint[] = [...sessions.entries()]
    .map(([sessionId, items]) => ({
      sessionId,
      completedAt: Math.max(...items.map(item => item.examCompletedAt || item.timestamp)),
      accuracy: Math.round((items.filter(isHistoryCorrect).length / items.length) * 1000) / 10,
      samples: items.length,
    }))
    .filter(point => point.samples >= 5)
    .sort((a, b) => a.completedAt - b.completedAt);
  if (exams.length < 2) return { exams, reason: '需要至少兩次完成的 Hidden Exam（每次 ≥5 題）才能計算學習效率。' };
  const previous = exams[exams.length - 2];
  const latest = exams[exams.length - 1];
  const first = exams[0];
  const between = trainingMinutes(history, previous.completedAt, latest.completedAt);
  const overall = trainingMinutes(history, first.completedAt, latest.completedAt);
  const per10 = (gain: number, minutes: number) =>
    minutes >= 1 ? Math.round((gain / (minutes / 10)) * 100) / 100 : undefined;
  const result: LearningEfficiency = {
    exams,
    trainingMinutesBetween: Math.round(between * 10) / 10,
    gainPer10Min: per10(latest.accuracy - previous.accuracy, between),
    overallTrainingMinutes: Math.round(overall * 10) / 10,
    overallGainPer10Min: per10(latest.accuracy - first.accuracy, overall),
  };
  if (result.gainPer10Min === undefined) result.reason = '最近兩次測驗之間的訓練時間不足 1 分鐘。';
  return result;
}
