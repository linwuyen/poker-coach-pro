import { PokerBenchRow, pokerBenchVisibleBoard } from '../solver-data/pokerbench';
import { analyzeBoardTexture } from './boardTexture';

/**
 * PokerBench rows only carry a main-action label. To make a label-only row teachable
 * we attach a *situation* concept derived from what is visible in the row (line,
 * position, street, board texture, whether Hero faces a bet) and generic study
 * principles for that situation. The principles are explicitly not the solver's
 * rationale for the row and never claim frequencies or EV.
 */
export interface SolverConceptTag {
  /** Skill-graph id used for concept grouping (acquisition blocks, live-hand drills). */
  conceptId: string;
  /** Finer situation key: two rows with the same key present the same strategic question. */
  situationKey: string;
  label: string;
  features: string[];
  principles: string[];
}

function preflopRaiseCount(line: string): number {
  if (!line.trim()) return 0;
  const sized = line.match(/\d+(?:\.\d+)?\s*bb/gi)?.length ?? 0;
  const worded = line.match(/\braises?\b/gi)?.length ?? 0;
  return Math.max(sized, worded);
}

export function postflopFacingBet(row: Extract<PokerBenchRow, { split: 'postflop' }>): boolean {
  const tokens = row.postflopAction
    .split('/')
    .map(token => token.trim())
    .filter(Boolean);
  let lastDeal = -1;
  tokens.forEach((token, index) => {
    if (/^DealCard$/i.test(token)) lastDeal = index;
  });
  // Tokens after "DealCard" start with the dealt card itself.
  const street = tokens.slice(lastDeal >= 0 ? lastDeal + 2 : 0);
  const last = street[street.length - 1];
  if (!last) return false;
  const hero = row.heroPosition.trim().toUpperCase();
  const actor = last.split('_')[0]?.toUpperCase();
  return actor !== hero && /_(BET|RAISE|ALLIN|ALL-IN)/i.test(last);
}

const PREFLOP_PRINCIPLES: Record<string, string[]> = {
  unopened: [
    '無人入池：位置越後面，開池範圍越寬；前位以高張與對子為主。',
    '同花、連張的牌比同點數的不同花更適合開池，因為翻後可實現性較高。',
  ],
  'facing-open': [
    '面對開池：先看開池者位置；後位開池範圍寬，可用更多牌 3-bet 或跟注。',
    '被支配的不同花高張（如 KJo 面對前位）通常是棄牌而非跟注。',
  ],
  'facing-3bet': [
    '面對 3-bet：繼續範圍大幅收緊；有位置時可多跟注，沒位置時偏向 4-bet 或棄牌。',
    'A5s 這類帶阻擋牌的同花 A 常被用作 4-bet 詐唬。',
  ],
  'facing-4bet': ['面對 4-bet 以上：範圍已極窄，主要比較籌碼深度與是否被支配。'],
};

export function solverConceptTag(row: PokerBenchRow): SolverConceptTag {
  if (row.split === 'preflop') {
    const raises = preflopRaiseCount(row.prevLine);
    const kind =
      raises === 0 ? 'unopened' : raises === 1 ? 'facing-open' : raises === 2 ? 'facing-3bet' : 'facing-4bet';
    const position = row.heroPosition.trim().toUpperCase();
    const conceptId =
      kind === 'unopened'
        ? 'preflop.rfi'
        : kind === 'facing-open'
          ? position === 'BB'
            ? 'preflop.bb-defense'
            : 'preflop.3bet'
          : kind === 'facing-3bet'
            ? 'preflop.4bet'
            : 'preflop.4bet';
    const kindLabel =
      kind === 'unopened'
        ? '無人入池'
        : kind === 'facing-open'
          ? '面對開池'
          : kind === 'facing-3bet'
            ? '面對 3-bet'
            : '面對 4-bet+';
    return {
      conceptId,
      situationKey: `pf:${kind}:${position}`,
      label: `翻前 · ${position} · ${kindLabel}`,
      features: [`位置 ${position}`, kindLabel, `剩餘 ${row.numPlayers} 人`],
      principles: PREFLOP_PRINCIPLES[kind],
    };
  }

  const board = pokerBenchVisibleBoard(row);
  const texture = analyzeBoardTexture(board);
  const hero = row.heroPosition.trim().toUpperCase();
  const heroIsAggressor = row.aggressorPosition.trim().toUpperCase() === hero;
  const facing = postflopFacingBet(row);
  const dryHigh = texture.dynamics === 'static';
  const textureLabel =
    texture.pairing !== 'unpaired'
      ? '公對牌面'
      : texture.tone === 'monotone'
        ? '單色牌面'
        : dryHigh
          ? '乾燥牌面'
          : texture.dynamics === 'dynamic'
            ? '濕潤連張牌面'
            : '半濕潤牌面';
  const street = row.evaluationAt;
  const principles: string[] = [];
  if (facing) {
    principles.push('面對下注：先算需要的勝率＝跟注額 ÷（底池＋下注＋跟注額），再看你的牌能否對抗對手的下注範圍。');
    if (street === 'River') {
      principles.push('河牌沒有後續聽牌價值；跟注只看能否贏過對手的詐唬，抓詐唬時偏好阻擋對手價值牌的手牌。');
      return tag('postflop.bluff-catch');
    }
    principles.push('有聽牌時把隱含賠率與後續街的可實現性一起考慮；無位置時實現較差。');
  } else if (heroIsAggressor) {
    principles.push(
      dryHigh
        ? '翻前加注者在乾燥高牌面通常範圍優勢明顯，可用小尺寸高頻下注。'
        : '牌面越濕、越利於跟注方，翻前加注者越需要過牌保護範圍或用較大尺寸極化。',
    );
    principles.push('下注前先問：是為了價值（被更差的牌跟注）還是詐唬（讓更好的牌棄牌）？兩者都不是時偏向過牌。');
  } else {
    principles.push('非翻前加注方：對手過牌後可以用有攤牌價值較低但有勝率的牌拿走底池或建立聽牌。');
    principles.push('沒有好理由下注時，過牌保留攤牌價值與控池。');
  }
  if (street === 'River' && !facing)
    principles.push('河牌下注要能被更差的牌跟注（價值）或讓更好的牌棄牌（詐唬）；中等牌力常是過牌。');
  const conceptId = facing ? 'math.pot-odds' : heroIsAggressor ? 'postflop.board-texture' : 'postflop.bluff';
  return tag(street === 'River' && !facing ? 'postflop.value' : conceptId);

  function tag(id: string): SolverConceptTag {
    const role = heroIsAggressor ? '翻前加注方' : '翻前跟注方';
    const action = facing ? '面對下注' : '可主動行動';
    return {
      conceptId: id,
      situationKey: `post:${street}:${hero}:${heroIsAggressor ? 'pfr' : 'caller'}:${facing ? 'facing' : 'open'}:${texture.dynamics}:${texture.pairing === 'unpaired' ? 'unpaired' : 'paired'}`,
      label: `${street} · ${hero} · ${role} · ${action} · ${textureLabel}`,
      features: [street, hero === 'IP' ? '有位置' : hero === 'OOP' ? '無位置' : hero, role, action, textureLabel],
      principles,
    };
  }
}
