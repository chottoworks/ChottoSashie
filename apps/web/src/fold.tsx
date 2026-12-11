import { useEffect, useRef, useState } from "react";
import type { DragEvent as ReactDragEvent, ReactNode } from "react";

/** 一覧の絞り込み。先頭が「すべて」。 */
export interface FoldFilter<T> {
  key: string;
  label: string;
  matches: (item: T) => boolean;
}

/** 一覧で開いていた1件を覚える場所。 */
function openItemStorageKey(name: string, projectId: string): string {
  return `chotto-sashie.open-${name}.${projectId}`;
}

/** 次にその一覧を出したとき、この1件を開いた状態で始める（別の画面から1件を指して移るとき）。 */
export function rememberOpenFoldItem(name: string, projectId: string, id: string): void {
  window.localStorage.setItem(openItemStorageKey(name, projectId), id);
}

/**
 * 1行に1件並べ、開いた1件だけ中身を広げる一覧の状態。
 *
 * 件数が増えても目当ての1件へすぐ行けるようにする。開いていた1件は作品ごとに覚え、タブを
 * 行き来しても、起動し直しても、同じ1件から続けられるようにする。
 *
 * 一度開いた中身は、閉じても描いたままにする。書きかけの内容と生成の進み具合は中身が持って
 * いるので、外すと消えてしまう。開いたことのない1件は行だけを出し、中身はまだ読まない。
 */
export function useFoldList<T extends { id: string }>({
  name,
  projectId,
  items,
  loaded,
  filters,
}: {
  /** 開いていた1件を覚える名前。行の要素の id にも使う。 */
  name: string;
  projectId: string;
  items: T[];
  loaded: boolean;
  filters: FoldFilter<T>[];
}) {
  const storageKey = openItemStorageKey(name, projectId);
  const [openId, setOpenId] = useState<string | null>(() => window.localStorage.getItem(storageKey));
  const [mountedIds, setMountedIds] = useState<Set<string>>(() => new Set(openId ? [openId] : []));
  // 開いたあとに画面を送る先。always でなければ、行が画面の上へ外れたときだけ送る。
  const scrollTarget = useRef<{ id: string; always: boolean } | null>(
    openId ? { id: openId, always: true } : null,
  );
  const [filterKey, setFilterKey] = useState(filters[0].key);
  const rowId = (id: string) => `${name}-${id}`;

  const open = (id: string | null, scroll: { always: boolean } | null) => {
    setOpenId(id);
    if (id) {
      setMountedIds((current) => (current.has(id) ? current : new Set(current).add(id)));
      window.localStorage.setItem(storageKey, id);
    } else {
      window.localStorage.removeItem(storageKey);
    }
    scrollTarget.current = id && scroll ? { id, always: scroll.always } : null;
  };

  // 覚えていた1件が削除されていたら、何も開いていない状態に戻す。
  const idsKey = items.map((item) => item.id).join(",");
  useEffect(() => {
    if (loaded && openId && !idsKey.split(",").includes(openId)) {
      setOpenId(null);
      window.localStorage.removeItem(storageKey);
    }
  }, [loaded, openId, idsKey, storageKey]);

  // 開いた行が見える位置まで画面を送る。前に開いていた中身が閉じると、行が上へずれるため。
  useEffect(() => {
    const target = scrollTarget.current;
    if (!target) return;
    const row = document.getElementById(`${name}-${target.id}`);
    if (!row) return;
    scrollTarget.current = null;
    if (target.always || row.getBoundingClientRect().top < 0) {
      row.scrollIntoView({ block: "start" });
    }
  }, [name, openId, idsKey]);

  const activeFilter = filters.find((item) => item.key === filterKey) ?? filters[0];
  // 開いている1件は、絞り込みに合わなくなっても出したままにする（仕上がった途端に消えないように）。
  const isShown = (item: T) => item.id === openId || activeFilter.matches(item);

  return {
    openId,
    open,
    /** 行を押したとき。開いていれば閉じ、閉じていれば開く。 */
    toggle: (id: string) => open(openId === id ? null : id, openId === id ? null : { always: false }),
    isMounted: (id: string) => mountedIds.has(id),
    rowId,
    filterKey,
    setFilterKey,
    activeFilter,
    isShown,
    shownCount: items.filter(isShown).length,
  };
}

/** 掴んだ行を落とす位置。落とした先の行の手前か後ろ。 */
export type DropPlace = "before" | "after";

/** id の並びから1件を抜き、別の1件の手前か後ろへ入れ直した並び。 */
export function movedOrder(ids: string[], id: string, targetId: string, place: DropPlace): string[] {
  const rest = ids.filter((item) => item !== id);
  const index = rest.indexOf(targetId) + (place === "after" ? 1 : 0);
  return [...rest.slice(0, index), id, ...rest.slice(index)];
}

/** 行を掴んで動かすドラッグの、1行ぶんの受け口。 */
interface FoldRowDrag {
  dragging: boolean;
  /** いま掴んでいる行を落とす位置が、この行の手前か後ろなら、その位置。 */
  dropPlace: DropPlace | null;
  start: () => void;
  end: () => void;
  /** 掴んでいる行がこの行の上に来た。一覧の並べ替えのドラッグでなければ false を返す。 */
  over: (place: DropPlace) => boolean;
  drop: (place: DropPlace) => void;
}

/** 行を掴んで、別の行の手前か後ろへ動かすドラッグ。返すのは、行ごとの受け口を作る関数。 */
export function useFoldDrag(onDrop: (id: string, targetId: string, place: DropPlace) => void) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [target, setTarget] = useState<{ id: string; place: DropPlace } | null>(null);
  const end = () => {
    setDraggingId(null);
    setTarget(null);
  };
  return (id: string): FoldRowDrag => ({
    dragging: draggingId === id,
    dropPlace: draggingId && draggingId !== id && target?.id === id ? target.place : null,
    start: () => setDraggingId(id),
    end,
    over: (place) => {
      if (!draggingId) return false;
      setTarget((current) => (current?.id === id && current.place === place ? current : { id, place }));
      return true;
    },
    drop: (place) => {
      if (draggingId && draggingId !== id) onDrop(draggingId, id, place);
      end();
    },
  });
}

/** 行を並べ替える操作。上下の隣へ移すボタンと、行を掴んで動かすドラッグ。 */
interface FoldRowOrder {
  /** 読み上げに使う、この行の呼び名。 */
  label: string;
  /** 上（下）の隣へ移す。もう端にいて移せなければ null。 */
  onMoveUp: (() => void) | null;
  onMoveDown: (() => void) | null;
  drag: FoldRowDrag;
}

/** 一覧の上の帯。件数と絞り込みと、一覧に対する操作を並べる。 */
export function FoldToolbar<T>({
  title,
  filterLabel,
  filters,
  items,
  filterKey,
  onFilterChange,
  children,
}: {
  title: ReactNode;
  filterLabel: string;
  filters: FoldFilter<T>[];
  items: T[];
  filterKey: string;
  onFilterChange: (key: string) => void;
  children?: ReactNode;
}) {
  return (
    <div className="vs-fold-toolbar">
      <h2>{title}</h2>
      <div className="vs-row vs-fold-filters" role="group" aria-label={filterLabel}>
        {filters.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`vs-tab ${filterKey === item.key ? "active" : ""}`}
            aria-pressed={filterKey === item.key}
            onClick={() => onFilterChange(item.key)}
          >
            {item.label} {items.filter(item.matches).length}
          </button>
        ))}
      </div>
      {children}
    </div>
  );
}

/**
 * 一覧の1行。押すと、その下に中身を広げる。中身（children）は一度開くまで渡さない。
 *
 * 並べ替えられる一覧では、行の右に上下へ移すボタンを出し、行を掴んで動かせるようにする。
 * 落とす位置は、落とした先の行の見出しの上半分なら手前、それより下（開いた中身も含む）なら後ろ。
 */
export function FoldRow({
  rowId,
  open,
  hidden,
  onToggle,
  thumbnailSrc,
  title,
  meta,
  status,
  order,
  children,
}: {
  rowId: string;
  open: boolean;
  hidden: boolean;
  onToggle: () => void;
  /** 行の左に出す縮小画像。まだ無ければ null で、空の枠を出す。 */
  thumbnailSrc: string | null;
  title: ReactNode;
  meta: ReactNode;
  status: ReactNode;
  order?: FoldRowOrder;
  children?: ReactNode;
}) {
  const line = useRef<HTMLDivElement>(null);
  const placeAt = (event: ReactDragEvent): DropPlace => {
    const rect = line.current?.getBoundingClientRect();
    return rect && event.clientY < rect.top + rect.height / 2 ? "before" : "after";
  };
  const classes = [
    "vs-fold-item",
    open && "open",
    order?.drag.dragging && "dragging",
    order?.drag.dropPlace && `drop-${order.drag.dropPlace}`,
  ];
  return (
    <section
      id={rowId}
      className={classes.filter(Boolean).join(" ")}
      hidden={hidden}
      onDragOver={order && ((event) => {
        if (!order.drag.over(placeAt(event))) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
      })}
      onDrop={order && ((event) => {
        event.preventDefault();
        order.drag.drop(placeAt(event));
      })}
    >
      <div
        ref={line}
        className="vs-fold-line"
        draggable={Boolean(order)}
        onDragStart={order && ((event) => {
          event.dataTransfer.effectAllowed = "move";
          order.drag.start();
        })}
        onDragEnd={order?.drag.end}
      >
        <button
          type="button"
          className="vs-fold-head"
          aria-expanded={open}
          aria-controls={`${rowId}-body`}
          onClick={onToggle}
        >
          <span className="vs-fold-caret" aria-hidden="true">{open ? "▾" : "▸"}</span>
          {thumbnailSrc ? (
            <img className="vs-fold-thumb" src={thumbnailSrc} alt="" loading="lazy" draggable={false} />
          ) : (
            <span className="vs-fold-thumb empty" />
          )}
          <span className="vs-fold-text">
            <strong>{title}</strong>
            <span className="vs-muted">{meta}</span>
          </span>
          {status}
        </button>
        {order && (
          <div className="vs-fold-order">
            <span className="vs-fold-grip" title="掴んで上下へ動かせます" aria-hidden="true">⠿</span>
            <button
              type="button"
              className="vs-btn ghost"
              disabled={!order.onMoveUp}
              onClick={order.onMoveUp ?? undefined}
              title="上へ移す"
              aria-label={`${order.label}を上へ移す`}
            >
              ↑
            </button>
            <button
              type="button"
              className="vs-btn ghost"
              disabled={!order.onMoveDown}
              onClick={order.onMoveDown ?? undefined}
              title="下へ移す"
              aria-label={`${order.label}を下へ移す`}
            >
              ↓
            </button>
          </div>
        )}
      </div>
      {children && (
        <div id={`${rowId}-body`} className="vs-fold-body" hidden={!open}>
          {children}
        </div>
      )}
    </section>
  );
}
