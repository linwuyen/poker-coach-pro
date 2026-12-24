export type Suit = 'spades' | 'hearts' | 'diamonds' | 'clubs';
export type Rank = '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'T' | 'J' | 'Q' | 'K' | 'A';

export interface Card {
  rank: Rank;
  suit: Suit;
}

export type Street = 'Preflop' | 'Flop' | 'Turn' | 'River';
export type GameFormatTag = 'Cash' | 'MTT';
export type UtilityUnit = 'bb' | 'dollar-ev' | 'prize-pool-share' | 'seat-equity';
export type UtilityModel =
  'cash-chip-ev' | 'tournament-chip-ev' | 'icm' | 'pko' | 'satellite' | 'fgs' | 'priority-only';
export type TransferLevel = 'near' | 'context' | 'structural';

export interface HandAction {
  street: Street;
  seat: string;
  action: string;
  amountBB?: number;
  label?: string;
}

export interface HandState {
  tableSize?: '6max' | '9max';
  potSizeBB: number;
  heroStackBB?: number;
  villainStackBB?: number;
  actions: HandAction[];
}

export type ActionType =
  'Fold' | 'Call' | 'Raise' | '3-bet' | '4-bet (Raise)' | 'All-in' | 'Check' | 'Bet small' | 'Bet half pot' | 'Bet big';
export type DecisionActionKind = 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all-in';
export interface PokerDecisionAction {
  type: DecisionActionKind;
  sizeBB?: number;
  sizePot?: number;
}

export type ConfidenceLevel = 1 | 2 | 3 | 4;
export type FeedbackQuality = 'best' | 'acceptable' | 'suboptimal' | 'major-error' | 'label-mismatch';
export type MasteryStatus = 'new' | 'learning' | 'review' | 'mastered';
export type TruthTier =
  | 'verified-solver'
  | 'exact-math'
  | 'population-exploit'
  | 'expert-baseline'
  | 'derived-interpolation'
  | 'heuristic-estimate';
export type StrategyMode = 'theory' | 'exploit';
export type ContextMatchStatus = 'exact' | 'approximate' | 'unsupported';
export type SolverCorpusRole = 'training' | 'sibling' | 'holdout';
export type DecisionErrorType =
  | 'none'
  | 'label-mismatch'
  | 'knowledge-gap'
  | 'mental-model'
  | 'sizing-boundary'
  | 'action-boundary'
  | 'lucky-guess'
  | 'fragile-knowledge';
export type ReasoningProbeResult = 'pass' | 'fail' | 'skipped';

export interface FeedbackEvidence {
  actionUtility?: number;
  bestUtility?: number;
  utilityLoss?: number;
  utilityUnit?: UtilityUnit;
  utilityModel?: UtilityModel;
  objective?: string;
  heroRange?: string;
  villainRange?: string;
  continues?: string;
  blockers?: string;
  reversals?: string[];
  actionEvBB?: number;
  bestEvBB?: number;
  evLossBB?: number;
  sourceConfidence?: TruthTier;
  actionSizeBB?: number;
  actionSizePot?: number;
  bestActionSizeBB?: number;
  bestActionSizePot?: number;
}

export interface Feedback {
  judgment: '正確' | '可接受' | '偏鬆' | '偏緊' | '錯誤';
  score: number;
  bestAction: ActionType;
  why: string;
  conceptualError: string;
  remember: string;
  nextStepId: string | 'next_hand';
  quality?: FeedbackQuality;
  acceptableActions?: ActionType[];
  evidence?: FeedbackEvidence;
}

export interface ScenarioStep {
  potLabel?: string;
  /** Contributions already in the displayed pot, including the bet faced. */
  potAccounting?: { contributionsBB: number[]; rakeBB?: number; callCostBB?: number };
  id: string;
  street: Street;
  communityCards: Card[];
  description: string;
  /** Action history visible at this step; later branches must not reuse the opening line. */
  preAction?: string;
  potSize: number;
  spr?: number;
  potOdds?: string;
  options: ActionType[];
  feedbacks: Partial<Record<ActionType, Feedback>>;
  handState?: HandState;
  assumptions?: string[];
  strategySource?: string;
  conceptIds?: string[];
  /** Skills tested at this decision; takes precedence over display-category inference. */
  skillIds?: string[];
}

export interface Scenario {
  id: string;
  /** Canonical knowledge node shared by cosmetic/isomorphic variants. */
  decisionFamilyId?: string;
  title: string;
  category?: string[];
  difficulty: '新手' | '中階' | '進階';
  type: 'Tournament' | 'Cash Game';
  blinds: string;
  ante: boolean;
  tourneyInfo?: string;
  userStack: string;
  userBB: number;
  position: string;
  villainProfile?: string;
  heroImage?: string;
  holeCards: Card[];
  preAction: string;
  effectiveStack: string;
  steps: ScenarioStep[];
  reviewSourceId?: string;
  tableSize?: '6max' | '9max';
  benchmarkRole?: 'training' | 'holdout';
  spotFrequencyPer100Hands?: number;
  situationIds?: string[];
}

export interface HistoryItem {
  schemaVersion?: 3 | 4 | 5 | 6;
  attemptId?: string;
  trainingType?:
    | 'scenario'
    | 'gto'
    | 'custom'
    | 'benchmark'
    | 'range'
    | 'counterfactual'
    | 'transfer'
    | 'solver-corpus'
    | 'solver-benchmark'
    | 'contrastive'
    | 'strategy-surface';
  scenarioId: string;
  /** Canonical knowledge node. Scenario ids may still identify concrete variants. */
  decisionFamilyId?: string;
  stepId?: string;
  masteryKey?: string;
  skillIds?: string[];
  situationIds?: string[];
  transferGroupId?: string;
  category: string[];
  score: number;
  judgment: string;
  timestamp: number;
  selectedAction?: string;
  bestAction?: string;
  selectedDecision?: PokerDecisionAction;
  bestDecision?: PokerDecisionAction;
  street?: Street;
  position?: string;
  /** Decision latency: question shown until action submit. */
  durationMs?: number;
  /** Complete learning dwell: question shown until explicit Next, including explanation/probe reading. */
  trainingDwellMs?: number;
  /** Exact wall-clock interval for complete learning dwell; absent means ROI timing is not auditable. */
  trainingDwellStartedAt?: number;
  trainingDwellCompletedAt?: number;
  confidence?: ConfidenceLevel;
  correct?: boolean;
  feedbackQuality?: FeedbackQuality;
  chosenEvBB?: number;
  bestEvBB?: number;
  evLossBB?: number;
  truthTier?: TruthTier;
  truthSourceId?: string;
  truthSourceRef?: string;
  truthSourceLicense?: string;
  truthSourceRevision?: string;
  datasetSplit?: string;
  datasetRowId?: string;
  /** v2 records use only board cards visible at the decision street. */
  decisionContextVersion?: 2 | 3;
  strategyMode?: StrategyMode;
  spotFrequencyPer100Hands?: number;
  difficultyWeight?: number;
  isReview?: boolean;
  isDelayedReview?: boolean;
  isUnseen?: boolean;
  isTransferTest?: boolean;
  nextReviewAt?: number;
  reviewIntervalDays?: number;
  questionLabel?: string;
  notes?: string;
  aiAnalysis?: string;
  playerProfileVersion?: number;
  contextFingerprint?: string;
  contextMatchStatus?: ContextMatchStatus;
  strategyDistance?: number;
  reasoningConceptIds?: string[];
  reasoningProbeResult?: ReasoningProbeResult;
  predictedSuccessProbability?: number;
  learningPriorityScore?: number;
  examSessionId?: string;
  examMode?: boolean;
  /** Exact Hidden Exam session interval stamped atomically on every completed-session item. */
  examStartedAt?: number;
  examCompletedAt?: number;
  errorType?: DecisionErrorType;
  solverCorpusRole?: SolverCorpusRole;
  curriculumLevel?: 1 | 2 | 3 | 4 | 5;
  contrastivePairId?: string;
  boardTextureId?: string;

  // Generic training context / utility. These fields are produced by the internal trainer,
  // solver corpus, ICM/FGS or exact-math engines; they are not external-hand provenance.
  actionUtility?: number;
  bestUtility?: number;
  gameFormat?: GameFormatTag;
  contextFamilyId?: string;
  evidenceFamilyId?: string;
  utilityLoss?: number;
  utilityUnit?: UtilityUnit;
  utilityModel?: UtilityModel;
  transferLevel?: TransferLevel;

  // Efficient-learning planner annotations.
  /** Concept (skill-level) grouping used for blocked acquisition and concept review. */
  conceptId?: string;
  /** Why the planner served this hand. Absent means the ordinary adaptive selector. */
  learningLane?: 'acquisition' | 'concept-review' | 'live-hand';
  /** A concept review answered with a different hand settles this due mastery key. */
  reviewCoversMasteryKey?: string;
  coveredNextReviewAt?: number;
  coveredReviewIntervalDays?: number;
  /** Live-hand log entry that requested this drill. */
  liveHandId?: string;
}

export type PlayerExperience = 'beginner' | 'intermediate' | 'advanced';
export type StackBand = '10-20' | '20-40' | '40-100' | '100+';
export type FocusArea = 'preflop' | 'postflop' | 'short-stack' | 'math' | 'bluff-catching' | 'mixed';

export interface PlayerProfile {
  schemaVersion: 1;
  formats: Array<'cash' | 'tournament'>;
  tableSizes: Array<'6max' | '9max'>;
  stackBands: StackBand[];
  experience: PlayerExperience;
  focusAreas: FocusArea[];
  dailyQuestions: 8 | 12 | 20;
  onboardingComplete: boolean;
  updatedAt: number;
}
