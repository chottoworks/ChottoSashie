import type { ReactNode } from "react";

/**
 * 画面・カードの見出し。見出しの大きさと、前後に置くもの（戻る・手順の番号・状態の札・操作）の
 * 並べ方をここに揃える。画面ごとに見出しを組むと、大きさや余白がばらつく。
 *
 * 並び: [戻る] [STEP n] 見出し [札…] ……… [操作…]
 */
export function SectionHead({
  title,
  titleElement,
  titleId,
  step,
  back,
  badges,
  actions,
}: {
  /** 見出しの文言。`titleElement` を渡したときは使わない。 */
  title?: ReactNode;
  /** 見出しを丸ごと差し替える（名前をその場で変えられる見出しなど）。 */
  titleElement?: ReactNode;
  /** 見出しに付ける id（ダイアログの aria-labelledby から指すとき）。 */
  titleId?: string;
  /** セットアップの手順番号。付けると見出しの前に「STEP n」を出す。 */
  step?: number;
  /** 見出しの前に置く戻るボタン。 */
  back?: { label: ReactNode; onClick: () => void; disabled?: boolean };
  /** 見出しのすぐ後ろに置く札（状態・枚数など）。 */
  badges?: ReactNode;
  /** 右端に寄せる札や操作。 */
  actions?: ReactNode;
}) {
  return (
    <div className="vs-section-head">
      {back && (
        <button className="vs-btn ghost" disabled={back.disabled} onClick={back.onClick}>
          ← {back.label}
        </button>
      )}
      {titleElement ?? (
        <h2 id={titleId}>
          {step !== undefined && <span className="vs-step-no">STEP {step}</span>}
          {title}
        </h2>
      )}
      {badges}
      {actions && <div className="vs-section-head-actions">{actions}</div>}
    </div>
  );
}
