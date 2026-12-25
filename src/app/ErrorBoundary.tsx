import { Component, ErrorInfo, ReactNode } from 'react';
import { exportStoredTrainingData } from '../utils/history';
import { isQuotaError } from '../utils/storageHealth';

interface ErrorBoundaryState {
  error: unknown;
  exportFailed: boolean;
}

/**
 * Last line of defence: without it, one thrown error in a render or effect unmounts the
 * whole app and leaves an empty page. Training records live in browser storage, not in
 * React state, so they survive and can still be exported from here.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, exportFailed: false };

  static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    return { error: error ?? new Error('Unknown render error') };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('Poker Coach crashed while rendering', error, info.componentStack);
  }

  private exportBackup = () => {
    try {
      exportStoredTrainingData();
      this.setState({ exportFailed: false });
    } catch {
      this.setState({ exportFailed: true });
    }
  };

  private goHome = () => {
    window.location.hash = '';
    window.location.reload();
  };

  render() {
    const { error, exportFailed } = this.state;
    if (!error) return this.props.children;
    const storageFull = isQuotaError(error);
    const detail = error instanceof Error ? error.message : String(error);
    return (
      <div
        role="alert"
        data-testid="app-error-boundary"
        className="grid min-h-screen place-items-center bg-slate-950 px-4 py-10 text-slate-100"
      >
        <div className="w-full max-w-lg rounded-3xl border border-amber-500/30 bg-slate-900/70 p-6 md:p-8">
          <h1 className="text-xl font-semibold tracking-tight">這個畫面出了問題</h1>
          <p className="mt-3 text-sm leading-7 text-slate-300">
            {storageFull
              ? '瀏覽器的儲存空間已滿，畫面無法繼續。已經存下來的訓練紀錄還在這台裝置上。'
              : '畫面發生錯誤，無法繼續顯示。已經存下來的訓練紀錄還在這台裝置上。'}
          </p>
          <p className="mt-2 text-sm leading-7 text-slate-400">
            建議先匯出備份，再重新載入。
            {storageFull && '重新載入後，可以到「設定 → 資料與備份」清出空間。'}
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-emerald-950"
            >
              重新載入
            </button>
            <button
              type="button"
              data-testid="error-boundary-export"
              onClick={this.exportBackup}
              className="rounded-xl border border-slate-700 px-4 py-2.5 text-sm text-slate-200"
            >
              匯出備份
            </button>
            <button
              type="button"
              onClick={this.goHome}
              className="rounded-xl border border-slate-700 px-4 py-2.5 text-sm text-slate-400"
            >
              回到首頁
            </button>
          </div>
          {exportFailed && <p className="mt-3 text-xs text-rose-300">匯出失敗，請重新載入後再試一次。</p>}
          <p className="mt-5 break-words text-[11px] text-slate-600">錯誤訊息：{detail}</p>
        </div>
      </div>
    );
  }
}
