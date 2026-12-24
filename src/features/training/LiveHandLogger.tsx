import { ReactNode, useMemo, useState } from 'react';
import { ArrowLeft, NotebookPen, Trash2 } from 'lucide-react';
import { HistoryItem, Street } from '../../types';
import { conceptLabel } from '../../learning-engine/efficientLearning';
import {
  defaultLiveConcept,
  LIVE_CONCEPT_OPTIONS,
  LIVE_HAND_DRILLS,
  liveHandProgress,
  LiveHandEntry,
  loadLiveHands,
  removeLiveHand,
  saveLiveHand,
} from '../../learning-engine/liveHandLog';
import { createAttemptId } from '../../utils/history';

const POSITIONS = ['UTG', 'UTG1', 'MP', 'HJ', 'CO', 'BTN', 'SB', 'BB'];
const STREETS: Street[] = ['Preflop', 'Flop', 'Turn', 'River'];
const STREET_LABEL: Record<Street, string> = { Preflop: '翻前', Flop: '翻牌', Turn: '轉牌', River: '河牌' };

/**
 * 30-second note for a real hand you were unsure about. Nothing here is graded or treated
 * as truth; it only points the next training hands at the same concept.
 */
export function LiveHandLogger({
  track,
  history,
  onExit,
  onTrain,
}: {
  track: 'cash' | 'tournament';
  history: HistoryItem[];
  onExit: () => void;
  onTrain: () => void;
}) {
  const [entries, setEntries] = useState<LiveHandEntry[]>(() => loadLiveHands());
  const [position, setPosition] = useState('BTN');
  const [street, setStreet] = useState<Street>('Flop');
  const [conceptId, setConceptId] = useState(() => defaultLiveConcept('Flop', track));
  const [stackBB, setStackBB] = useState(track === 'tournament' ? '25' : '100');
  const [heroAction, setHeroAction] = useState('');
  const [note, setNote] = useState('');
  const options = LIVE_CONCEPT_OPTIONS.filter(
    option => option.formats.includes(track) && option.streets.includes(street),
  );
  const progress = useMemo(
    () =>
      liveHandProgress(
        entries.filter(entry => entry.format === track),
        history,
      ),
    [entries, history, track],
  );

  const changeStreet = (next: Street) => {
    setStreet(next);
    if (
      !LIVE_CONCEPT_OPTIONS.some(
        option => option.conceptId === conceptId && option.streets.includes(next) && option.formats.includes(track),
      )
    )
      setConceptId(defaultLiveConcept(next, track));
  };

  const save = () => {
    const stack = Number(stackBB);
    const entry: LiveHandEntry = {
      id: createAttemptId(),
      createdAt: Date.now(),
      format: track,
      position,
      street,
      conceptId,
      stackBB: Number.isFinite(stack) && stack > 0 ? stack : undefined,
      heroAction: heroAction.trim() || undefined,
      note: note.trim().slice(0, 280) || undefined,
    };
    setEntries(saveLiveHand(entry));
    setHeroAction('');
    setNote('');
  };

  return (
    <div data-testid="live-hand-logger" className="mx-auto max-w-3xl space-y-5 text-slate-100">
      <header className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
        <button
          type="button"
          onClick={onExit}
          className="flex items-center gap-2 rounded-lg px-2 py-2 text-sm text-slate-400 hover:bg-slate-800"
        >
          <ArrowLeft className="h-4 w-4" />
          離開
        </button>
        <div className="flex items-center gap-2 font-semibold">
          <NotebookPen className="h-4 w-4 text-emerald-400" />
          記一手實戰沒把握的牌（30 秒）
        </div>
      </header>

      <section className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/45 p-5">
        <Field label="位置">
          <div className="flex flex-wrap gap-2">
            {POSITIONS.map(pos => (
              <Chip key={pos} active={position === pos} onClick={() => setPosition(pos)}>
                {pos}
              </Chip>
            ))}
          </div>
        </Field>
        <Field label="卡在哪一條街">
          <div className="flex flex-wrap gap-2">
            {STREETS.map(value => (
              <Chip key={value} active={street === value} onClick={() => changeStreet(value)}>
                {STREET_LABEL[value]}
              </Chip>
            ))}
          </div>
        </Field>
        <Field label="你在猶豫什麼">
          <div className="flex flex-wrap gap-2">
            {options.map(option => (
              <Chip
                key={option.conceptId}
                testId="live-hand-concept"
                active={conceptId === option.conceptId}
                onClick={() => setConceptId(option.conceptId)}
              >
                {option.label}
              </Chip>
            ))}
          </div>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="有效籌碼（BB，可略）">
            <input
              inputMode="decimal"
              value={stackBB}
              onChange={event => setStackBB(event.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            />
          </Field>
          <Field label="你當時的動作（可略）">
            <input
              value={heroAction}
              onChange={event => setHeroAction(event.target.value)}
              placeholder="例：跟注 2/3 池"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            />
          </Field>
        </div>
        <Field label="一句話備註（可略）">
          <input
            value={note}
            maxLength={280}
            onChange={event => setNote(event.target.value)}
            placeholder="例：A♠J♠ 在 K72 乾燥牌面被過牌加注"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
          />
        </Field>
        <div className="flex flex-wrap gap-3">
          <button
            data-testid="live-hand-save"
            type="button"
            onClick={save}
            className="rounded-xl bg-emerald-500 px-5 py-3 font-semibold text-emerald-950"
          >
            記下來
          </button>
          <button
            type="button"
            onClick={onTrain}
            className="rounded-xl border border-emerald-500/30 px-5 py-3 text-sm text-emerald-200"
          >
            開始練這些概念
          </button>
        </div>
        <p className="text-[11px] leading-5 text-slate-500">
          這不是牌局匯入，也不會被評分；系統只會在接下來的無限牌局中，每 3 手插入 1 手相同概念的題目，每筆紀錄{' '}
          {LIVE_HAND_DRILLS} 個決策，14 天內有效。資料只存在這台裝置。
        </p>
      </section>

      <section className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/45 p-5">
        <h3 className="font-semibold">最近記錄</h3>
        {progress.length ? (
          progress
            .slice()
            .reverse()
            .map(item => (
              <div
                key={item.entry.id}
                data-testid="live-hand-entry"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/35 p-3 text-sm"
              >
                <div>
                  <div className="font-medium">
                    {item.entry.position} · {STREET_LABEL[item.entry.street]} · {conceptLabel(item.entry.conceptId)}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {new Date(item.entry.createdAt).toLocaleDateString()}
                    {item.entry.heroAction ? ` · ${item.entry.heroAction}` : ''}
                    {item.entry.note ? ` · ${item.entry.note}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs ${item.remaining ? 'bg-cyan-500/10 text-cyan-200' : 'bg-emerald-500/10 text-emerald-300'}`}
                  >
                    已練 {item.drilled}/{LIVE_HAND_DRILLS}
                    {item.drilled ? ` · 對 ${item.correct}` : ''}
                  </span>
                  <button
                    type="button"
                    aria-label="刪除"
                    onClick={() => setEntries(removeLiveHand(item.entry.id))}
                    className="text-slate-500 hover:text-red-300"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))
        ) : (
          <p className="text-sm text-slate-500">還沒有紀錄。打完牌後把最沒把握的一兩手記下來。</p>
        )}
      </section>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <div className="text-xs text-slate-400">{label}</div>
      {children}
    </div>
  );
}

function Chip({
  active,
  onClick,
  children,
  testId,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={active}
      onClick={onClick}
      className={`rounded-lg border px-3 py-1.5 text-xs ${active ? 'border-emerald-500 bg-emerald-500/15 text-emerald-200' : 'border-slate-700 text-slate-300'}`}
    >
      {children}
    </button>
  );
}
