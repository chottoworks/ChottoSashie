import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "../api";
import type { StillImage } from "../api";
import { SectionHead } from "../SectionHead";
import { useLightbox } from "../Lightbox";
import { DropPlace, FoldFilter, FoldRow, FoldToolbar, movedOrder, useFoldDrag, useFoldList } from "../fold";
import { useProgressByItem } from "../jobs";
import { StatusPill } from "../parts";
import { CompositionPicker, StillImageCard } from "./StillImageCard";

export function characterNames(item: StillImage, characters: api.Character[]): string {
  return item.character_ids
    .map((id) => characters.find((c) => c.id === id)?.name)
    .filter((value): value is string => Boolean(value))
    .join("、");
}

// ============================ 静止画の一覧 ============================

const STILL_IMAGE_FILTERS: FoldFilter<StillImage>[] = [
  { key: "all", label: "すべて", matches: () => true },
  { key: "pending", label: "未合成", matches: (item) => !item.has_image },
  { key: "composed", label: "合成済み", matches: (item) => item.has_image },
];

/** 一覧の行に出す状態。合成中かどうかはカードが知らせてくる。 */
function StillImageStatus({ stillImage, progress }: { stillImage: StillImage; progress?: number }) {
  if (progress !== undefined) {
    return <StatusPill tone="idle">合成中 {Math.round(progress * 100)}%</StatusPill>;
  }
  if (stillImage.has_image) return <StatusPill tone="ok">合成済み</StatusPill>;
  if (!stillImage.can_compose) return <StatusPill tone="warn">合成できません</StatusPill>;
  return <StatusPill tone="idle">未合成</StatusPill>;
}

/**
 * 静止画の一覧と、新しい静止画を作るところ。
 *
 * 挿絵として使うならここが完成地点で、動画を作る場合はこの1枚が「シーン」の起点になる。
 *
 * 一覧は1行に1枚で並べ、開くのは1枚だけにする。追加した静止画はその場で開き、そこまで画面を
 * 送る（末尾に足されて操作が遠くならないように）。
 *
 * 並びは入れ替えられる。シーンの並びと、全カットを書き出すときの順もこの並びに従う。
 * 絞り込んでいるときは、見えている隣との間で動かす。
 */
export function StillImagesTab({ projectId, projectName }: { projectId: string; projectName: string }) {
  const [stillImages, setStillImages] = useState<StillImage[]>([]);
  const [characters, setCharacters] = useState<api.Character[]>([]);
  const [backgrounds, setBackgrounds] = useState<api.Asset[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fold = useFoldList({
    name: "still-image",
    projectId,
    items: stillImages,
    loaded,
    filters: STILL_IMAGE_FILTERS,
  });
  const [creating, setCreating] = useState(false);
  const [composing, reportComposeProgress] = useProgressByItem();
  // 並べ替えを送っている間に重ねて動かさない。ボタンは押せないようにせず（押したボタンから
  // 選択が外れ、キーボードで続けて動かせなくなる）、送っている間の操作を受け流す。
  const reordering = useRef(false);

  const [name, setName] = useState("");
  const [bg, setBg] = useState("");
  const [charIds, setCharIds] = useState<string[]>([]);
  // 1枚に入れられる人数。作品によらないのでここで一度だけ読む。
  const [maxCharacters, setMaxCharacters] = useState<number | null>(null);
  const [frame, setFrame] = useState<{ width: number; height: number } | null>(null);
  // 出来上がった静止画の拡大。前後の静止画へ送れるよう、一覧の側で持つ。
  const stillImageLightbox = useLightbox();

  useEffect(() => {
    void (async () => {
      try {
        const limits = await api.getCompositionLimits();
        setMaxCharacters(limits.max_characters);
        setFrame({ width: limits.width, height: limits.height });
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, []);

  const reload = useCallback(async () => {
    try {
      setStillImages(await api.listStillImages(projectId));
      setCharacters(await api.listCharacters(projectId));
      setBackgrounds(await api.listAssets(projectId, "background-assets"));
      setLoaded(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [projectId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  /** 静止画を、別の1枚の手前か後ろへ移す。 */
  async function moveStillImage(id: string, targetId: string, place: DropPlace) {
    const current = stillImages.map((item) => item.id);
    const order = movedOrder(current, id, targetId, place);
    if (reordering.current || order.join(",") === current.join(",")) return;
    reordering.current = true;
    try {
      setStillImages(await api.reorderStillImages(projectId, order));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      // 見ている一覧が古かったときは、読み直してから並べ替えてもらう。
      await reload();
    } finally {
      reordering.current = false;
    }
  }
  const dragRow = useFoldDrag((id, targetId, place) => void moveStillImage(id, targetId, place));
  const shownStillImages = stillImages.filter(fold.isShown);

  const newOverLimit = maxCharacters !== null && charIds.length > maxCharacters;
  // 1枚も無いうちは、作成欄を開いた状態で出す。
  const showCreate = creating || (loaded && stillImages.length === 0);

  return (
    <div>
      {error && <div className="vs-error">{error}</div>}
      <FoldToolbar
        title={`静止画（${stillImages.length}枚）`}
        filterLabel="表示する静止画"
        filters={STILL_IMAGE_FILTERS}
        items={stillImages}
        filterKey={fold.filterKey}
        onFilterChange={fold.setFilterKey}
      >
        <button className="vs-btn" disabled={showCreate} onClick={() => setCreating(true)}>
          ＋ 静止画を追加
        </button>
      </FoldToolbar>

      {showCreate && (
        <div className="vs-card">
          <SectionHead title="静止画を作成" />
          <p className="vs-muted">
            背景と、登場人物の立ち絵を1枚に合成します。ここで出来上がった1枚が挿絵になります。
          </p>
          <div className="vs-field">
            <label>名前</label>
            <input className="vs-input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <CompositionPicker
            characters={characters}
            backgrounds={backgrounds}
            backgroundId={bg}
            characterIds={charIds}
            onChange={(next) => {
              setBg(next.backgroundId);
              setCharIds(next.characterIds);
            }}
            maxCharacters={maxCharacters}
          />
          <div className="vs-row">
            <button
              className="vs-btn"
              disabled={newOverLimit}
              onClick={() => void (async () => {
                try {
                  const created = await api.createStillImage(projectId, {
                    name,
                    background_asset_id: bg || null,
                    character_ids: charIds,
                  });
                  setName("");
                  setBg("");
                  setCharIds([]);
                  setCreating(false);
                  await reload();
                  // 追加した1枚を開いて、そこまで画面を送る。続けて合成の操作に移れる。
                  fold.open(created.id, { always: true });
                } catch (e) {
                  setError(e instanceof Error ? e.message : String(e));
                }
              })()}
            >
              静止画を追加
            </button>
            {stillImages.length > 0 && (
              <button className="vs-btn ghost" onClick={() => setCreating(false)}>
                やめる
              </button>
            )}
          </div>
        </div>
      )}

      {loaded && stillImages.length > 0 && fold.shownCount === 0 && (
        <p className="vs-muted">{fold.activeFilter.label}の静止画はありません。</p>
      )}
      <div className="vs-fold-list">
        {stillImages.map((stillImage) => {
          const background = backgrounds.find((b) => b.id === stillImage.background_asset_id);
          const shownIndex = shownStillImages.indexOf(stillImage);
          const above = shownStillImages[shownIndex - 1];
          const below = shownStillImages[shownIndex + 1];
          const label = `#${stillImage.ordinal} ${stillImage.name || "（無題）"}`;
          return (
            <FoldRow
              key={stillImage.id}
              rowId={fold.rowId(stillImage.id)}
              open={stillImage.id === fold.openId}
              hidden={!fold.isShown(stillImage)}
              onToggle={() => fold.toggle(stillImage.id)}
              thumbnailSrc={stillImage.has_image ? api.stillImageSrc(stillImage) : null}
              title={label}
              meta={`背景: ${background?.name ?? "なし"} ／ 人物: ${characterNames(stillImage, characters) || "なし"}`}
              status={<StillImageStatus stillImage={stillImage} progress={composing[stillImage.id]} />}
              order={{
                label,
                onMoveUp: above ? () => void moveStillImage(stillImage.id, above.id, "before") : null,
                onMoveDown: below ? () => void moveStillImage(stillImage.id, below.id, "after") : null,
                drag: dragRow(stillImage.id),
              }}
            >
              {fold.isMounted(stillImage.id) && (
                <StillImageCard
                  stillImage={stillImage}
                  projectName={projectName}
                  characters={characters}
                  backgrounds={backgrounds}
                  onChanged={reload}
                  onDuplicated={async (id) => {
                    await reload();
                    fold.open(id, { always: true });
                  }}
                  onEnlarge={() => {
                    const shown = stillImages.filter((item) => item.has_image);
                    stillImageLightbox.openGallery(
                      shown.map((item) => ({
                        src: api.stillImageSrc(item),
                        caption: `静止画 #${item.ordinal} ${item.name || "（無題）"}`,
                      })),
                      shown.findIndex((item) => item.id === stillImage.id),
                    );
                  }}
                  onComposeProgress={reportComposeProgress}
                  maxCharacters={maxCharacters}
                  frame={frame}
                />
              )}
            </FoldRow>
          );
        })}
      </div>
      {stillImageLightbox.node}
    </div>
  );
}

// ============================ シーン（静止画から作るカット） ============================
