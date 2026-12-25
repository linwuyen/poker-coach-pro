import { useEffect, useState } from 'react';
import { exportStoredTrainingData } from '../utils/history';
import { StorageFailure, subscribeStorageFailure } from '../utils/storageHealth';

/**
 * Shown whenever a training record could not be written. Mounted above every route so
 * no trainer can lose a decision without the learner being told.
 */
export function StorageAlert() {
  const [failure, setFailure] = useState<StorageFailure | null>(null);
  const [exportFailed, setExportFailed] = useState(false);
  useEffect(() => subscribeStorageFailure(setFailure), []);
  if (!failure) return null;
  const exportBackup = () => {
    try {
      exportStoredTrainingData();
      setExportFailed(false);
    } catch {
      setExportFailed(true);
    }
  };
  return (
    <div
      role="alert"
      data-testid="storage-alert"
      className="fixed inset-x-0 top-0 z-[130] border-b border-amber-500/40 bg-amber-950/95 px-4 py-3 text-amber-50 shadow-lg backdrop-blur"
    >
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 text-sm leading-6">
          <div className="font-semibold">剛才的資料沒有存下來</div>
          <p className="text-xs leading-5 text-amber-100/80">
            {failure.reason === 'quota'
              ? '瀏覽器儲存空間已滿，之後的作答也不會被記錄。請先匯出備份，再到「設定 → 資料與備份」清出空間。'
              : '瀏覽器目前不允許寫入儲存空間（例如無痕模式或已停用網站資料），之後的作答也不會被記錄。'}
          </p>
          {exportFailed && <p className="mt-1 text-xs text-rose-200">匯出失敗，請再試一次。</p>}
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            data-testid="storage-alert-export"
            onClick={exportBackup}
            className="rounded-lg bg-amber-400 px-3 py-2 text-xs font-semibold text-amber-950"
          >
            匯出備份
          </button>
          <button
            type="button"
            onClick={() => setFailure(null)}
            className="rounded-lg border border-amber-400/40 px-3 py-2 text-xs text-amber-100"
          >
            關閉
          </button>
        </div>
      </div>
    </div>
  );
}
