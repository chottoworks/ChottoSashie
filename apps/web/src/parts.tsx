import type { ReactNode } from "react";

/**
 * 実行中の処理の進捗と「中止」。
 *
 * GPUを使う処理は一度に1件しか走らないため、止められないと次の操作に進めない。
 * 進捗を出すところには必ず中止も置く。
 */
export function Progress({
  value,
  label,
  runner,
  setError,
}: {
  value: number;
  label: string;
  runner?: { cancel: (setError: (value: string | null) => void) => Promise<void>; cancelling: boolean; jobId: string | null };
  setError?: (value: string | null) => void;
}) {
  return (
    <div className="vs-progress-block">
      <div className="vs-muted">{label}</div>
      <div className="vs-progress">
        <div style={{ width: `${Math.round(value * 100)}%` }} />
      </div>
      {runner?.jobId && setError && (
        <button
          className="vs-btn ghost vs-cancel"
          disabled={runner.cancelling}
          onClick={() => void runner.cancel(setError)}
        >
          {runner.cancelling ? "中止しています…" : "中止する"}
        </button>
      )}
    </div>
  );
}

// ============================ セットアップ ============================

/** 状態を一目で示す短いラベル。 */
export function StatusPill({ tone, children }: { tone: "ok" | "warn" | "idle"; children: ReactNode }) {
  return <span className={`vs-status ${tone}`}>{children}</span>;
}

/**
 * 「不足への対処」の1手順。済んだ手順は自動で畳み、残りの作業だけが開いた状態になる。
 */
export function SubStep({
  index,
  title,
  done,
  doneLabel = "完了",
  todoLabel = "要対応",
  keepOpen = false,
  children,
}: {
  index: number;
  title: string;
  done: boolean;
  doneLabel?: string;
  todoLabel?: string;
  /** 済んでいても開いておく（任意で足せるものが残っているときなど）。 */
  keepOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <details className={`vs-substep ${done ? "done" : ""}`} open={!done || keepOpen}>
      <summary>
        <span className="vs-substep-index">{index}</span>
        <strong>{title}</strong>
        <StatusPill tone={done ? "ok" : "warn"}>{done ? doneLabel : todoLabel}</StatusPill>
      </summary>
      <div className="vs-substep-body">{children}</div>
    </details>
  );
}

/** たまにしか使わない指定を開く小さなボタン1つ分。 */
export type ExtraToggle = { key: string; label: string; open: boolean; onToggle: () => void };

/**
 * たまにしか使わない指定を開く小さなボタンの列。
 *
 * 普段の流れで使わない欄を常に並べると、使う欄が埋もれる。押したときだけ開き、
 * 使っている指定は呼び出し側で開いたままにする（効いている指定を隠さない）。
 */
export function ExtraToggles({ items }: { items: ExtraToggle[] }) {
  if (items.length === 0) return null;
  return (
    <div className="vs-extras">
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          className="vs-extra-toggle"
          aria-expanded={item.open}
          onClick={item.onToggle}
        >
          {item.open ? "－" : "＋"} {item.label}
        </button>
      ))}
    </div>
  );
}
