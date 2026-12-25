import { ChangeEvent, useState } from 'react';
import { Cloud, Database, Download, Loader2, Save, Settings2, Trash2, Upload, X } from 'lucide-react';
import { HistoryItem, PlayerProfile } from '../../types';
import { exportTrainingData, makeTrainingBackup, parseTrainingBackup, TrainingBackup } from '../../utils/history';
import { formatStorageSize, isQuotaError, LOW_HEADROOM_DECISIONS, StorageStatus } from '../../utils/storageHealth';
import {
  loadCloudSyncSettings,
  pullCloudBackup,
  pushCloudBackup,
  saveCloudSyncSettings,
} from '../../services/cloudSync';

interface SettingsDrawerProps {
  open: boolean;
  profile: PlayerProfile;
  history: HistoryItem[];
  starredIds: string[];
  storage: StorageStatus;
  onClose: () => void;
  onEditProfile: () => void;
  /**
   * Rejects when the history could not be written; nothing is replaced in that case.
   * Resolves with complete=false when history was restored but starred ids or
   * preferences could not be saved.
   */
  onRestore: (backup: TrainingBackup) => Promise<{ complete: boolean }>;
  onClearHistory: () => Promise<void>;
}

function failureMessage(reason: unknown, fallback: string): string {
  if (isQuotaError(reason)) return '瀏覽器儲存空間不足，資料沒有寫入。';
  if (reason instanceof SyntaxError) return '這不是有效的備份檔。';
  return reason instanceof Error && reason.message ? reason.message : fallback;
}

export function SettingsDrawer({
  open,
  profile,
  history,
  starredIds,
  storage,
  onClose,
  onEditProfile,
  onRestore,
  onClearHistory,
}: SettingsDrawerProps) {
  const [sync, setSync] = useState(loadCloudSyncSettings);
  const [endpoint, setEndpoint] = useState(sync.endpoint);
  const [passphrase, setPassphrase] = useState('');
  const [token, setToken] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);
  const [dataStatus, setDataStatus] = useState('');
  const [confirmingClear, setConfirmingClear] = useState(false);
  if (!open) return null;

  const exportBackup = () => {
    try {
      exportTrainingData(history, starredIds, profile);
      setDataStatus('備份檔已下載。');
    } catch (reason) {
      setDataStatus(failureMessage(reason, '匯出失敗。'));
    }
  };
  const importBackup = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setConfirmingClear(false);
    try {
      const backup = parseTrainingBackup(await file.text());
      const { complete } = await onRestore(backup);
      setDataStatus(
        complete
          ? `已還原備份：${backup.history.length} 筆訓練紀錄。`
          : `已還原 ${backup.history.length} 筆訓練紀錄，但偏好設定或標記清單沒有存下來。`,
      );
    } catch (reason) {
      setDataStatus(failureMessage(reason, '匯入失敗。'));
    }
  };
  const clearHistory = async () => {
    setConfirmingClear(false);
    try {
      await onClearHistory();
      setDataStatus('訓練紀錄已清除。');
    } catch (reason) {
      setDataStatus(failureMessage(reason, '清除失敗。'));
    }
  };

  const saveEndpoint = () => {
    const next = { ...sync, endpoint, enabled: Boolean(endpoint) };
    saveCloudSyncSettings(next);
    setSync(next);
    setStatus('同步端點已儲存；加密密碼與 Token 不會保存。');
  };
  const push = async () => {
    setLoading(true);
    setStatus('');
    try {
      const next = await pushCloudBackup(
        { ...sync, endpoint },
        makeTrainingBackup(history, starredIds, profile),
        passphrase,
        token || undefined,
      );
      setSync(next);
      setStatus('加密備份已上傳。');
    } catch (reason) {
      setStatus(reason instanceof Error ? reason.message : '上傳失敗。');
    } finally {
      setLoading(false);
    }
  };
  const pull = async () => {
    setLoading(true);
    setStatus('');
    try {
      const backup = await pullCloudBackup({ ...sync, endpoint }, passphrase, token || undefined);
      const { complete } = await onRestore(backup);
      setStatus(complete ? '雲端備份已解密並恢復。' : '雲端備份的訓練紀錄已恢復，但偏好設定或標記清單沒有存下來。');
    } catch (reason) {
      setStatus(failureMessage(reason, '下載失敗。'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[115] bg-black/60 backdrop-blur-sm"
      onMouseDown={event => {
        if (event.currentTarget === event.target) onClose();
      }}
    >
      <aside className="ml-auto h-full w-full max-w-lg overflow-y-auto border-l border-slate-800 bg-slate-950 p-5 text-slate-100 shadow-2xl">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Settings2 className="h-5 w-5 text-emerald-400" />
            <div>
              <div className="font-semibold">設定</div>
              <div className="text-xs text-slate-500">正常訓練不需要填任何額外資料</div>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-2 text-slate-500 hover:bg-slate-800">
            <X className="h-5 w-5" />
          </button>
        </header>

        <section className="mt-6 rounded-2xl border border-slate-800 bg-slate-900/55 p-5">
          <div className="font-semibold">玩家偏好</div>
          <p className="mt-2 text-xs leading-6 text-slate-500">
            這些偏好只用來決定你比較常看到哪些牌局。訓練中不會再要求重填。
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-400">
            <Value label="賽制" value={profile.formats.join(' / ')} />
            <Value label="桌型" value={profile.tableSizes.join(' / ')} />
            <Value label="籌碼" value={profile.stackBands.join(' / ')} />
            <Value label="每日基準" value={`${profile.dailyQuestions} 決策`} />
          </div>
          <button
            type="button"
            onClick={onEditProfile}
            className="mt-4 w-full rounded-xl border border-emerald-500/30 px-4 py-3 text-sm font-semibold text-emerald-300"
          >
            修改偏好
          </button>
        </section>

        <section
          className="mt-5 rounded-2xl border border-slate-800 bg-slate-900/55 p-5"
          data-testid="settings-data-backup"
        >
          <div className="flex items-center gap-2 font-semibold">
            <Database className="h-4 w-4 text-emerald-400" />
            資料與備份
          </div>
          <p className="mt-2 text-xs leading-6 text-slate-500">
            訓練紀錄只存在這台裝置的瀏覽器裡，清除瀏覽器資料就會消失。定期匯出備份，換裝置後也可以還原。
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-400">
            <Value label="訓練紀錄" value={`${history.length.toLocaleString('zh-TW')} 筆`} />
            <Value label="已用儲存空間" value={formatStorageSize(storage.usedBytes)} />
          </div>
          {storage.lowHeadroom && (
            <p
              className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-5 text-amber-100"
              data-testid="settings-storage-low"
            >
              剩餘空間不到約 {LOW_HEADROOM_DECISIONS} 手。存滿後新的作答不會被記錄。
            </p>
          )}
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="settings-export-backup"
              onClick={exportBackup}
              className="flex items-center justify-center gap-2 rounded-xl border border-emerald-500/30 px-3 py-3 text-sm font-semibold text-emerald-300"
            >
              <Download className="h-4 w-4" />
              匯出備份
            </button>
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-700 px-3 py-3 text-sm text-slate-300 focus-within:ring-2 focus-within:ring-emerald-500/50">
              <Upload className="h-4 w-4" />
              匯入備份
              <input
                type="file"
                accept="application/json,.json"
                data-testid="settings-import-backup"
                onChange={importBackup}
                className="sr-only"
              />
            </label>
          </div>
          <p className="mt-2 text-[11px] leading-5 text-slate-600">匯入會以備份檔取代目前的訓練紀錄。</p>
          {confirmingClear ? (
            <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4">
              <p className="text-xs leading-6 text-rose-100">
                會刪除全部 {history.length.toLocaleString('zh-TW')}{' '}
                筆作答、複習排程與考試曝光紀錄，無法復原。請確認已經匯出備份。
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="settings-clear-history-confirm"
                  onClick={clearHistory}
                  className="rounded-lg bg-rose-500 px-3 py-2.5 text-xs font-semibold text-rose-950"
                >
                  確定清除
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingClear(false)}
                  className="rounded-lg border border-slate-700 px-3 py-2.5 text-xs text-slate-300"
                >
                  取消
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              data-testid="settings-clear-history"
              disabled={!history.length}
              onClick={() => setConfirmingClear(true)}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-slate-800 px-3 py-2.5 text-xs text-slate-400 disabled:opacity-40"
            >
              <Trash2 className="h-4 w-4" />
              清除訓練紀錄
            </button>
          )}
          {dataStatus && (
            <div
              role="status"
              className="mt-3 rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs leading-relaxed text-slate-300"
            >
              {dataStatus}
            </div>
          )}
        </section>

        <details className="mt-5 rounded-2xl border border-slate-800 bg-slate-900/40 p-5">
          <summary className="cursor-pointer list-none font-semibold text-slate-300">
            <span className="flex items-center gap-2">
              <Cloud className="h-4 w-4 text-blue-400" />
              進階：跨裝置加密同步
            </span>
          </summary>
          <p className="mt-3 text-xs leading-relaxed text-slate-500">
            完全選配。只有你要使用自己的 HTTPS PUT/GET endpoint 時才需要設定；日常訓練不需要。
          </p>
          <label className="mt-4 block text-xs text-slate-500">
            同步檔案 URL
            <input
              value={endpoint}
              onChange={event => setEndpoint(event.target.value)}
              placeholder="https://example.com/poker-backup.json"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200"
            />
          </label>
          <label className="mt-3 block text-xs text-slate-500">
            加密密碼
            <input
              type="password"
              value={passphrase}
              onChange={event => setPassphrase(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            />
          </label>
          <label className="mt-3 block text-xs text-slate-500">
            Bearer Token（選填）
            <input
              type="password"
              value={token}
              onChange={event => setToken(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            />
          </label>
          <div className="mt-4 grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={saveEndpoint}
              className="flex items-center justify-center gap-1 rounded-lg border border-slate-700 px-2 py-2.5 text-xs"
            >
              <Save className="h-4 w-4" />
              儲存端點
            </button>
            <button
              type="button"
              onClick={push}
              disabled={loading}
              className="flex items-center justify-center gap-1 rounded-lg bg-blue-500/15 px-2 py-2.5 text-xs text-blue-300"
            >
              <Upload className="h-4 w-4" />
              上傳
            </button>
            <button
              type="button"
              onClick={pull}
              disabled={loading}
              className="flex items-center justify-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-2.5 text-xs text-emerald-300"
            >
              <Download className="h-4 w-4" />
              下載
            </button>
          </div>
          {loading && (
            <div className="mt-3 flex items-center gap-2 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              同步處理中
            </div>
          )}
          {status && (
            <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs leading-relaxed text-slate-300">
              {status}
            </div>
          )}
          {sync.lastSyncedAt && (
            <div className="mt-2 text-[11px] text-slate-600">
              最後同步：{new Date(sync.lastSyncedAt).toLocaleString('zh-TW')}
            </div>
          )}
        </details>
      </aside>
    </div>
  );
}

function Value({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-slate-950/50 p-3">
      <div className="text-slate-600">{label}</div>
      <div className="mt-1 font-medium text-slate-300">{value}</div>
    </div>
  );
}
