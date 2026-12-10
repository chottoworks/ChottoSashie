import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import * as api from "../api";
import type { StillImage } from "../api";
import { useLightbox } from "../Lightbox";
import { safeFileName } from "../format";
import { chosenFigureId, withChosenFigure } from "../stillImageFigure";
import { useRememberedSetting } from "../preferences";
import { useDeletion } from "../useDeletion";
import { useJobRunner, useResumeJob } from "../jobs";
import { Progress } from "../parts";

const EMPTY_STILL_IMAGE_CHARACTER_SPEC: api.StillImageCharacterSpec = {
  pose: "",
  expression: "",
  direction: "",
  placement: "",
  notes: "",
  size: "as_is",
};

function StillImageCharacterPanel({
  character,
  info,
  figures,
  spec,
  onSpecChange,
  onChooseFigure,
}: {
  character: api.Character;
  info?: api.StillImageCharacter;
  /** この人物の立ち絵（出来上がっているものだけ）。 */
  figures: api.CharacterFigure[];
  /** 画面に出ている指定。保存は合成のときにまとめて行う。 */
  spec: api.StillImageCharacterSpec;
  onSpecChange: (spec: api.StillImageCharacterSpec) => void;
  /** 使う立ち絵を選び直す。空文字は「既定の立ち絵を使う」。 */
  onChooseFigure: (figureId: string) => Promise<void>;
}) {
  // 空文字は「既定の立ち絵を使う」。選び直すとすぐ info に反映されるので、ここでは持たない。
  const figureId = chosenFigureId(info);
  const [error, setError] = useState<string | null>(null);
  const lightbox = useLightbox();

  const chooseFigure = async (next: string) => {
    setError(null);
    try {
      await onChooseFigure(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const figureLabel = (figure: api.CharacterFigure, index: number) =>
    figure.label || `立ち絵${index + 1}`;

  return (
    <div className="vs-state-box">
      <div className="vs-state-title">{character.name} の指定</div>
      {error && <div className="vs-error">{error}</div>}
      {!info?.has_figure && (
        <div className="vs-warn vs-block-reason">
          この人物の立ち絵がありません。素材作成の「登場人物」タブで立ち絵を作ってください。
        </div>
      )}
      {info?.figure_url && (
        <div className="vs-state-preview">
          <img
            className="vs-thumb vs-state-thumb"
            src={api.apiUrl(info.figure_url)}
            alt={`${character.name} の立ち絵`}
            onClick={() => lightbox.open(api.apiUrl(info.figure_url!), `${character.name} の立ち絵`)}
          />
          <span className="vs-muted">
            {info.figure_is_default
              ? `既定の立ち絵を使います${info.figure_label ? `（${info.figure_label}）` : ""}`
              : `この静止画では「${info.figure_label || "選んだ立ち絵"}」を使います`}
          </span>
        </div>
      )}
      {figures.length > 1 && (
        <div className="vs-field">
          <label>使う立ち絵</label>
          <select
            className="vs-select"
            value={figureId}
            onChange={(e) => void chooseFigure(e.target.value)}
          >
            <option value="">既定の立ち絵を使う</option>
            {figures.map((figure, index) => (
              <option key={figure.id} value={figure.id}>
                {figureLabel(figure, index)}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="vs-state-grid">
        <div>
          <label>ポーズ</label>
          <input className="vs-input" value={spec.pose} onChange={(e) => onSpecChange({ ...spec, pose: e.target.value })} placeholder="例: 椅子に座って右手をあげる" />
        </div>
        <div>
          <label>表情</label>
          <input className="vs-input" value={spec.expression} onChange={(e) => onSpecChange({ ...spec, expression: e.target.value })} placeholder="例: 笑顔" />
        </div>
        <div>
          <label>向き</label>
          <input className="vs-input" value={spec.direction} onChange={(e) => onSpecChange({ ...spec, direction: e.target.value })} placeholder="例: 右向き" />
        </div>
        <div>
          <label>配置・位置</label>
          <input className="vs-input" value={spec.placement} onChange={(e) => onSpecChange({ ...spec, placement: e.target.value })} placeholder="例: 画面の右寄り" />
        </div>
        <div>
          <label>人物の大きさ</label>
          <select className="vs-select" value={spec.size} onChange={(e) => onSpecChange({ ...spec, size: e.target.value as api.StillImageFigureSize })}>
            <option value="as_is">そのまま</option>
            <option value="small">小さめ</option>
            <option value="smaller">もっと小さく</option>
          </select>
        </div>
      </div>
      <div className="vs-state-field">
        <label>補足</label>
        <input className="vs-input" value={spec.notes} onChange={(e) => onSpecChange({ ...spec, notes: e.target.value })} placeholder="上の項目に収まらない指定" />
      </div>
      <div className="vs-state-actions">
        <span className="vs-muted">
          空のままにすると、立ち絵の姿勢・表情・向きのまま合成します。
          人物を小さくするほど、顔や絵柄が立ち絵から変わりやすくなります。
        </span>
      </div>
      {lightbox.node}
    </div>
  );
}

/** 姿を作るのに使う指定だけを並べた文字列。配置は姿ではなく、置く位置で決める。 */
function posingKey(spec: api.StillImageCharacterSpec): string {
  return JSON.stringify([spec.pose, spec.expression, spec.direction, spec.notes]);
}

/** 姿を作ったときの指定と、画面に出ている指定が違うか（「姿を作る」を押すまで姿は前のまま）。 */
function poseDraftDiffers(info: api.StillImageCharacter | undefined, spec: api.StillImageCharacterSpec): boolean {
  return Boolean(info?.pose_spec) && posingKey(info!.pose_spec!) !== posingKey(spec);
}

/**
 * 置いて合成するときの、1人ぶんの姿づくり。
 *
 * 立ち絵1枚にポーズ・向き・表情を付けて切り抜く。1人ずつ作るので指定は確実に効き、
 * 崩れても合成の前にここで見て作り直せる。指定は「姿を作る」を押したときに保存する。
 */
function StillImagePosePanel({
  stillImageId,
  character,
  info,
  figures,
  spec,
  onSpecChange,
  onChooseFigure,
  beforeStart,
  onPoseMade,
}: {
  stillImageId: string;
  character: api.Character;
  info?: api.StillImageCharacter;
  figures: api.CharacterFigure[];
  /** 画面に出ている指定。保存は姿を作るときに行う。 */
  spec: api.StillImageCharacterSpec;
  onSpecChange: (spec: api.StillImageCharacterSpec) => void;
  onChooseFigure: (figureId: string) => Promise<void>;
  /** 姿づくりを頼む前に待つもの（立ち絵の選び直しの保存）。 */
  beforeStart: () => Promise<unknown>;
  onPoseMade: () => Promise<void>;
}) {
  const figureId = chosenFigureId(info);
  const [error, setError] = useState<string | null>(null);
  const pose = useJobRunner();
  // 開いたとき、この人物の姿づくりが途中なら、その進み具合を追い直す。
  useResumeJob(
    info ? [{ jobId: info.pose_job_id, key: null }] : null,
    (jobId) => void pose.attach(jobId, onPoseMade, setError),
    setError,
  );
  const lightbox = useLightbox();
  const differs = poseDraftDiffers(info, spec);
  const empty = posingKey(spec) === posingKey(EMPTY_STILL_IMAGE_CHARACTER_SPEC);

  const chooseFigure = async (next: string) => {
    setError(null);
    try {
      await onChooseFigure(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const field = (key: "pose" | "expression" | "direction", label: string, placeholder: string) => (
    <div>
      <label>{label}</label>
      <input
        className="vs-input"
        value={spec[key]}
        onChange={(e) => onSpecChange({ ...spec, [key]: e.target.value })}
        placeholder={placeholder}
      />
    </div>
  );

  return (
    <div className="vs-state-box">
      <div className="vs-state-title">{character.name}</div>
      {error && <div className="vs-error">{error}</div>}
      {!info?.has_figure && (
        <div className="vs-warn vs-block-reason">
          この人物の立ち絵がありません。素材作成の「登場人物」タブで立ち絵を作ってください。
        </div>
      )}
      {figures.length > 1 && (
        <div className="vs-field">
          <label>使う立ち絵</label>
          <select
            className="vs-select"
            value={figureId}
            onChange={(e) => void chooseFigure(e.target.value)}
          >
            <option value="">既定の立ち絵を使う</option>
            {figures.map((figure, index) => (
              <option key={figure.id} value={figure.id}>
                {figure.label || `立ち絵${index + 1}`}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="vs-pose-row">
        <div className="vs-pose-figures">
          {info?.figure_url && (
            <figure>
              <img
                className="vs-pose-thumb"
                src={api.apiUrl(info.figure_url)}
                alt={`${character.name} の立ち絵`}
                onClick={() => lightbox.open(api.apiUrl(info.figure_url!), `${character.name} の立ち絵`)}
              />
              <figcaption className="vs-muted">立ち絵</figcaption>
            </figure>
          )}
          <figure>
            {info?.pose_url ? (
              <img
                className="vs-pose-thumb vs-pose-cutout"
                src={api.apiUrl(info.pose_url)}
                alt={`${character.name} の姿`}
                onClick={() => lightbox.open(api.apiUrl(info.pose_url!), `${character.name} の姿`)}
              />
            ) : (
              <div className="vs-pose-thumb empty">
                <span className="vs-muted">まだありません</span>
              </div>
            )}
            <figcaption className="vs-muted">この静止画での姿</figcaption>
          </figure>
        </div>
        <div className="vs-pose-fields">
          <div className="vs-state-grid">
            {field("pose", "ポーズ", "例: 椅子に座って右手をあげる")}
            {field("expression", "表情", "例: 笑顔")}
            {field("direction", "向き", "例: 右向き")}
          </div>
          <div className="vs-state-field">
            <label>補足</label>
            <input
              className="vs-input"
              value={spec.notes}
              onChange={(e) => onSpecChange({ ...spec, notes: e.target.value })}
              placeholder="上の項目に収まらない指定"
            />
          </div>
          <div className="vs-state-actions">
            <button
              className="vs-btn"
              disabled={pose.running || !info?.has_figure}
              onClick={() =>
                void pose.run(
                  async () => {
                    await beforeStart();
                    const started = await api.makeStillImagePose(stillImageId, character.id, spec);
                    return { job_id: started.job_id };
                  },
                  onPoseMade,
                  setError,
                )
              }
            >
              {pose.running ? "作っています..." : info?.pose_url ? "姿を作り直す" : "姿を作る"}
            </button>
            {differs && !pose.running && (
              <button className="vs-btn ghost" onClick={() => onSpecChange({ ...spec, ...info!.pose_spec!, placement: spec.placement, size: spec.size })}>
                書き換えを戻す
              </button>
            )}
          </div>
          {pose.running && (
            <Progress value={pose.progress} label={pose.message} runner={pose} setError={setError} />
          )}
          <div className="vs-muted">
            {empty
              ? "空のままなら、立ち絵の姿勢・表情・向きのまま切り抜きます。"
              : "立ち絵に指定を付けてから切り抜きます。1人あたり1分ほどかかります。"}
          </div>
          {differs && (
            <div className="vs-warn">
              指定を書き換えています。「姿を作り直す」を押すまで、合成には前の姿を使います。
            </div>
          )}
          {!differs && info?.pose_outdated && (
            <div className="vs-warn">
              姿を作ったあとに立ち絵か指定が変わりました。「姿を作り直す」を押してください。
            </div>
          )}
          {info?.pose_url && (
            <UsedPrompt
              summary="姿を作ったプロンプト"
              lead="この姿を作ったときに ComfyUI へ渡したプロンプトです。"
              prompt={info.pose_prompt || null}
              missing={
                info.pose_prompt === ""
                  ? "指定が空だったので、プロンプトを使わずに立ち絵をそのまま切り抜きました。"
                  : "この姿を作ったときのプロンプトは記録されていません。作り直すと記録されます。"
              }
            />
          )}
        </div>
      </div>
      {lightbox.node}
    </div>
  );
}

/** 生成に使ったプロンプト。長いので、開いたときだけ出す。 */
function UsedPrompt({
  summary,
  lead,
  prompt,
  missing,
}: {
  summary: string;
  lead: string;
  /** 使ったプロンプト。無いときは missing を出す。 */
  prompt: string | null;
  missing: string;
}) {
  return (
    <details className="vs-collapse">
      <summary>{summary}</summary>
      {prompt ? (
        <>
          <div className="vs-muted">{lead}</div>
          <pre className="vs-prompt-preview">{prompt}</pre>
        </>
      ) : (
        <div className="vs-muted">{missing}</div>
      )}
    </details>
  );
}

/** 背景の上に置く1人。 */
interface PlacedPerson {
  id: string;
  name: string;
  /** 切り抜いた姿。まだ無ければ立ち絵を薄く出して、置く場所の目安にする。 */
  src: string | null;
  cutout: boolean;
  layout: api.StillImageCharacterLayout;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * 背景の上へ人物を置く。ドラッグで位置、頭の上のつまみで大きさを変える。
 *
 * 位置は出来上がる静止画に対する割合で持つ（足もとの位置と身長）。背景は出来上がりと同じ
 * 縦横比の枠へ、隙間なく広げてはみ出しを中央で切る。APIが下書きを作るときと同じ見せ方
 * なので、ここで置いた位置がそのまま下書きの位置になる。
 */
function PlacementEditor({
  backgroundSrc,
  frame,
  people,
  onChange,
}: {
  backgroundSrc: string;
  frame: { width: number; height: number };
  people: PlacedPerson[];
  onChange: (id: string, layout: api.StillImageCharacterLayout) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    id: string;
    mode: "move" | "size";
    startX: number;
    startY: number;
    start: api.StillImageCharacterLayout;
  } | null>(null);

  const begin = (event: ReactPointerEvent, person: PlacedPerson, mode: "move" | "size") => {
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    drag.current = { id: person.id, mode, startX: event.clientX, startY: event.clientY, start: person.layout };
  };
  const move = (event: ReactPointerEvent) => {
    const current = drag.current;
    const rect = box.current?.getBoundingClientRect();
    if (!current || !rect) return;
    const dx = (event.clientX - current.startX) / rect.width;
    const dy = (event.clientY - current.startY) / rect.height;
    onChange(
      current.id,
      current.mode === "move"
        ? { ...current.start, x: clamp(current.start.x + dx, 0, 1), y: clamp(current.start.y + dy, 0, 1) }
        : { ...current.start, height: clamp(current.start.height - dy, 0.05, 1.5) },
    );
  };
  const end = () => {
    drag.current = null;
  };

  // 足もとが下（手前）の人物ほど上に重ねる。下書きを作るときと同じ順。
  const ordered = [...people].sort((a, b) => a.layout.y - b.layout.y);

  return (
    <div
      ref={box}
      className="vs-placement"
      style={{ aspectRatio: `${frame.width} / ${frame.height}` }}
    >
      <img className="vs-placement-background" src={backgroundSrc} alt="背景" draggable={false} />
      {ordered.map((person, index) => (
        <div
          key={person.id}
          className={`vs-placement-person${person.cutout ? "" : " pending"}`}
          style={{
            left: `${person.layout.x * 100}%`,
            top: `${(person.layout.y - person.layout.height) * 100}%`,
            height: `${person.layout.height * 100}%`,
            zIndex: index + 1,
          }}
          title={`${person.name}（ドラッグで動かす）`}
          onPointerDown={(e) => begin(e, person, "move")}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
        >
          {person.src ? (
            <img src={person.src} alt={person.name} draggable={false} />
          ) : (
            <span className="vs-placement-name">{person.name}</span>
          )}
          <span
            className="vs-placement-handle"
            title="上下にドラッグで大きさを変える"
            onPointerDown={(e) => begin(e, person, "size")}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
          />
        </div>
      ))}
    </div>
  );
}

/** この組み合わせが使う参照画像の枚数。数え方はAPI側の合成と同じ。 */
function referenceImageCount(backgroundId: string, characterIds: string[]): number {
  return characterIds.length + (backgroundId ? 1 : 0);
}

/** 静止画に使う素材の選択。新しく作るときと、あとから入れ替えるときで同じものを使う。
 *
 * 合成が受け取れる参照画像には上限があるため、選んでいる最中に枚数を出す。
 * 上限は合成のときに分かっても直しようがないので、選ぶこの場で知らせる。
 */
export function CompositionPicker({
  characters,
  backgrounds,
  backgroundId,
  characterIds,
  onChange,
  maxCharacters,
}: {
  characters: api.Character[];
  backgrounds: api.Asset[];
  backgroundId: string;
  characterIds: string[];
  onChange: (next: { backgroundId: string; characterIds: string[] }) => void;
  /** APIから受け取る人数の上限。まだ読めていない間は null。 */
  maxCharacters: number | null;
}) {
  const over = maxCharacters !== null && characterIds.length > maxCharacters;
  const full = maxCharacters !== null && characterIds.length >= maxCharacters;

  function toggled(list: string[], id: string): string[] {
    return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  }

  const background = backgrounds.find((b) => b.id === backgroundId);

  return (
    <>
      <div className="vs-field">
        <label>背景</label>
        <select
          className="vs-select"
          value={backgroundId}
          onChange={(e) => onChange({ backgroundId: e.target.value, characterIds })}
        >
          <option value="">（なし）</option>
          {backgrounds.map((b) => (
            <option key={b.id} value={b.id}>{b.name}</option>
          ))}
        </select>
        {/* 名前だけでは似た背景（時間帯違いなど）を見分けにくいので、選んだ1枚を出す。 */}
        {background && (
          background.has_image ? (
            <img
              className="vs-thumb vs-picked-background"
              src={api.assetImageSrc("background-assets", background)}
              alt={`背景「${background.name}」`}
            />
          ) : (
            <div className="vs-muted">この背景にはまだ画像がありません</div>
          )
        )}
      </div>
      <div className="vs-field">
        <label>登場人物</label>
        <div className="vs-row">
          {characters.length === 0 && <span className="vs-muted">まだ登場人物がありません</span>}
          {characters.map((c) => {
            const picked = characterIds.includes(c.id);
            return (
              <label
                key={c.id}
                className="vs-pill"
                style={{
                  cursor: !picked && full ? "not-allowed" : "pointer",
                  borderColor: picked ? "var(--color-primary)" : undefined,
                  opacity: !picked && full ? 0.5 : undefined,
                }}
                title={!picked && full ? `人物は${maxCharacters}人までです` : undefined}
              >
                <input
                  type="checkbox"
                  checked={picked}
                  disabled={!picked && full}
                  onChange={() => onChange({ backgroundId, characterIds: toggled(characterIds, c.id) })}
                /> {c.name}
                {c.figure_count === 0 && <span className="vs-muted">（立ち絵なし）</span>}
              </label>
            );
          })}
        </div>
      </div>
      {maxCharacters !== null && (
        <div className={over ? "vs-warn vs-block-reason" : "vs-muted"}>
          人物 {characterIds.length} / {maxCharacters} 人
          {over && ` — ${maxCharacters}人以内にしてください`}
          {!over && full && " — 3人以上を出したいときは、人物を入れた1枚を背景として登録し直してください"}
        </div>
      )}
    </>
  );
}

export function StillImageCard({
  stillImage,
  projectName,
  characters,
  backgrounds,
  onChanged,
  onDuplicated,
  onEnlarge,
  onComposeProgress,
  maxCharacters,
  frame,
}: {
  stillImage: StillImage;
  projectName: string;
  characters: api.Character[];
  backgrounds: api.Asset[];
  onChanged: () => Promise<void>;
  /** 複製を作ったとき。一覧を読み直して、複製した方を開く。 */
  onDuplicated: (stillImageId: string) => Promise<void>;
  /** 出来上がった静止画を拡大する。一覧の側で開き、前後の静止画へ送れるようにする。 */
  onEnlarge: () => void;
  /** 合成の進み具合（合成していないときは null）。閉じている間も一覧の行に出すために知らせる。 */
  onComposeProgress: (stillImageId: string, progress: number | null) => void;
  maxCharacters: number | null;
  /** 出来上がる静止画の大きさ。人物を置く枠はこの縦横比にする。まだ読めていない間は null。 */
  frame: { width: number; height: number } | null;
}) {
  const [charInfos, setCharInfos] = useState<api.StillImageCharacter[]>([]);
  // 画面に出ている人物ごとの指定。合成するときにこの内容を保存し、その内容で合成する。
  // 合成しなければ保存しない。
  const [specDrafts, setSpecDrafts] = useState<Record<string, api.StillImageCharacterSpec>>({});
  // 人物ごとの立ち絵。選び直せるように、この静止画に出ている人物の分だけ読む。
  const [figuresByCharacter, setFiguresByCharacter] = useState<Record<string, api.CharacterFigure[]>>({});
  const [prompt, setPrompt] = useState("");
  // 選んだ丁寧さは覚えておき、次に開いたときもそのまま出す。
  const [quality, setQuality] = useRememberedSetting("composition_quality");
  const [error, setError] = useState<string | null>(null);
  const compose = useJobRunner();
  useEffect(() => {
    onComposeProgress(stillImage.id, compose.running ? compose.progress : null);
  }, [stillImage.id, compose.running, compose.progress, onComposeProgress]);
  // 開いたとき、この静止画が合成中・順番待ちなら、その進み具合を追い直す。
  // 押した画面を離れても（シーンの画面を見に行くなど）、合成は続いている。
  useResumeJob(
    [{ jobId: stillImage.composition_job_id, key: null }],
    (jobId) => void compose.attach(jobId, onChanged, setError),
    setError,
  );
  const deletion = useDeletion(setError);
  // 保存は中身を受け取ってから行うので、その間を出す。
  const [saving, setSaving] = useState(false);
  // 保存し終えたことは画面で伝える。黙って終わると、保存できたのか分からない。
  const [saved, setSaved] = useState<string | null>(null);

  /** 合成した静止画を挿絵として保存する。名前は後から見て分かる形にし、保存先は選べるようにする。 */
  const saveImage = () =>
    void (async () => {
      setSaving(true);
      setError(null);
      setSaved(null);
      const name = safeFileName(
        [projectName, stillImage.name || `静止画${stillImage.ordinal}`],
        "png",
      );
      try {
        const outcome = await api.saveFile(
          api.stillImageSrc(stillImage),
          name,
          api.stillImageSaveAsPath(stillImage.id),
        );
        if (outcome === "saved") setSaved(name);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setSaving(false);
      }
    })();

  // 使う素材の入れ替え。保存するまではここだけで持つ。
  const savedComposition = {
    backgroundId: stillImage.background_asset_id ?? "",
    characterIds: stillImage.character_ids,
  };
  // 一覧を取り直すたびに配列は作り直されるので、中身を文字列にして比べる。
  // そうしないと、別の操作で一覧が更新されただけで編集中の内容が消える。
  const savedKey = [savedComposition.backgroundId, savedComposition.characterIds.join(",")].join("|");
  const [draft, setDraft] = useState(savedComposition);
  const [savingComposition, setSavingComposition] = useState(false);
  useEffect(() => {
    setDraft({
      backgroundId: stillImage.background_asset_id ?? "",
      characterIds: stillImage.character_ids,
    });
    // savedKey が変わったときだけ、保存済みの内容へ戻す。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);
  const draftKey = [draft.backgroundId, draft.characterIds.join(",")].join("|");
  const draftOverLimit = maxCharacters !== null && draft.characterIds.length > maxCharacters;
  const savedOverLimit =
    maxCharacters !== null && savedComposition.characterIds.length > maxCharacters;

  // 保存の列が読む最新の内容。setState の反映を待つと、選び直した直後の保存が古い内容を読む。
  const charInfosRef = useRef<api.StillImageCharacter[]>([]);
  const updateCharInfos = useCallback(
    (next: (current: api.StillImageCharacter[]) => api.StillImageCharacter[]) => {
      charInfosRef.current = next(charInfosRef.current);
      setCharInfos(charInfosRef.current);
    },
    [],
  );

  const reloadCharacters = useCallback(async () => {
    try {
      const infos = await api.listStillImageCharacters(stillImage.id);
      updateCharInfos(() => infos);
      const entries = await Promise.all(
        infos.map(async (info) => {
          const figures = await api.listCharacterFigures(info.character_id);
          return [info.character_id, figures.filter((f) => f.state === "completed")] as const;
        }),
      );
      setFiguresByCharacter(Object.fromEntries(entries));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [stillImage.id, updateCharInfos]);

  useEffect(() => {
    void reloadCharacters();
  }, [reloadCharacters]);

  // 保存済みの指定が変わったときだけ、画面の指定を置き換える。
  // 立ち絵を選び直しただけで charInfos は作り直されるので、そのたびに戻すと書きかけが消える。
  const savedSpecsKey = JSON.stringify(charInfos.map((info) => [info.character_id, info.spec]));
  useEffect(() => {
    setSpecDrafts(Object.fromEntries(charInfos.map((info) => [info.character_id, info.spec])));
    // savedSpecsKey が変わったときだけ戻す。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedSpecsKey]);

  // 画面で置いた人物の位置。置いて合成するときにこの内容を保存し、その位置で合成する。
  // 合成しなければ保存しない。保存済みの位置が変わったときだけ置き換える（指定と同じ扱い）。
  const [layoutDrafts, setLayoutDrafts] = useState<Record<string, api.StillImageCharacterLayout>>({});
  const savedLayoutsKey = JSON.stringify(charInfos.map((info) => [info.character_id, info.layout]));
  const draftLayoutsKey = JSON.stringify(
    charInfos.map((info) => [info.character_id, layoutDrafts[info.character_id] ?? info.layout]),
  );
  useEffect(() => {
    setLayoutDrafts(Object.fromEntries(charInfos.map((info) => [info.character_id, info.layout])));
    // savedLayoutsKey が変わったときだけ戻す。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedLayoutsKey]);

  const placed = stillImage.composition_method === "placed";
  const [switchingMethod, setSwitchingMethod] = useState(false);
  /** 作り方を切り替える。静止画の設定なので、選んだときに保存する。 */
  const chooseMethod = async (method: api.CompositionMethod) => {
    setSwitchingMethod(true);
    setError(null);
    try {
      await api.updateStillImage(stillImage.id, { composition_method: method });
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSwitchingMethod(false);
    }
  };

  // 立ち絵の選び直しの保存は、1本の列で順に送る。追い越しがあると、後から届いた古い選択で
  // 上書きされる。合成もこの列が空くのを待つ。
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  // 人物ごとに、立ち絵を何回選び直したか。古い選択への返事で画面を戻さないために使う。
  const figureChoiceCount = useRef<Record<string, number>>({});

  /** 使う立ち絵を選び直す。画面はすぐ切り替え、保存は後ろで送る。 */
  const chooseFigure = (characterId: string, figureId: string): Promise<void> => {
    const count = (figureChoiceCount.current[characterId] ?? 0) + 1;
    figureChoiceCount.current[characterId] = count;
    const figures = figuresByCharacter[characterId] ?? [];
    updateCharInfos((infos) =>
      infos.map((info) =>
        info.character_id === characterId ? withChosenFigure(info, figures, figureId) : info,
      ),
    );
    const task = saveQueue.current.then(async () => {
      try {
        const saved = await api.chooseStillImageFigure(stillImage.id, characterId, figureId || null);
        // あとから選び直していれば、画面はその選択のまま。
        if ((figureChoiceCount.current[characterId] ?? 0) !== count) return;
        updateCharInfos((infos) =>
          infos.map((info) => (info.character_id === characterId ? saved : info)),
        );
      } catch (e) {
        // 先に切り替えた画面を、保存されている内容に戻す。
        await reloadCharacters();
        throw e;
      }
    });
    saveQueue.current = task.catch(() => undefined);
    return task;
  };

  const background = backgrounds.find((b) => b.id === stillImage.background_asset_id);
  const stillImageChars = stillImage.character_ids
    .map((id) => characters.find((c) => c.id === id))
    .filter((c): c is api.Character => Boolean(c));
  // 立ち絵が無い人物がいると合成できない。指定の欄を開いた状態で出す。
  const missingFigure = charInfos.some((info) => !info.has_figure);
  // 姿が無いか、作り直しが要る人物がいる。姿の欄を開いた状態で出す。
  const needsPose = charInfos.some((info) => !info.pose_url || info.pose_outdated);
  // 画面で書き換えた指定がまだ姿になっていない。そのまま合成すると、画面と違う姿で合成される。
  const draftBlockReason =
    placed
    && charInfos.some((info) => poseDraftDiffers(info, specDrafts[info.character_id] ?? info.spec))
      ? "指定を書き換えた人物がいます。「姿を作り直す」を押すか、書き換えを戻してください"
      : "";
  const sourceLightbox = useLightbox();

  // 名前と状態は一覧の行に出ているので、ここには操作だけを置く。
  const [duplicating, setDuplicating] = useState(false);
  return (
    <div>
      <div className="vs-still-body-actions">
        {/* 同じ場所・同じ顔ぶれで表情や立ち位置だけ違う1枚を、選び直さずに作れるようにする。 */}
        <button
          className="vs-btn ghost"
          disabled={duplicating}
          onClick={() => void (async () => {
            setDuplicating(true);
            setError(null);
            try {
              const created = await api.duplicateStillImage(stillImage.id);
              await onDuplicated(created.id);
            } catch (e) {
              setError(e instanceof Error ? e.message : String(e));
            } finally {
              setDuplicating(false);
            }
          })()}
        >
          {duplicating ? "複製しています..." : "複製"}
        </button>
        <button
          className="vs-btn danger"
          onClick={() => void deletion.ask(async () => {
            const preview = await api.getStillImageDeletionPreview(stillImage.id);
            const items: string[] = [];
            if (preview.shot_count) items.push(`カット ${preview.shot_count}件`);
            if (preview.video_count) items.push(`生成済みの動画 ${preview.video_count}件`);
            if (preview.has_image) items.push("合成した静止画");
            return {
              title: `静止画「${preview.name || `#${preview.ordinal}`}」を削除しますか？`,
              lead: "この静止画と、そこから作ったものを削除します。元には戻せません。",
              items,
              perform: async () => {
                await api.deleteStillImage(stillImage.id);
                await onChanged();
              },
            };
          })}
        >
          静止画を削除
        </button>
      </div>
      {error && <div className="vs-error">{error}</div>}
      {/* 合成に渡る素材をそのまま並べる。人物は、この静止画で実際に使う立ち絵を出す。 */}
      <div className="vs-still-sources">
        <figure className="vs-still-source">
          {background?.has_image ? (
            <img
              className="vs-still-source-image"
              src={api.assetImageSrc("background-assets", background)}
              alt={`背景「${background.name}」`}
              onClick={() =>
                sourceLightbox.open(
                  api.assetImageSrc("background-assets", background),
                  `背景「${background.name}」`,
                )
              }
            />
          ) : (
            <div className="vs-still-source-image empty">
              <span className="vs-muted">{background ? "画像なし" : "背景なし"}</span>
            </div>
          )}
          <figcaption className="vs-muted">背景: {background?.name ?? "なし"}</figcaption>
        </figure>
        {stillImageChars.map((char) => {
          const info = charInfos.find((item) => item.character_id === char.id);
          const figureUrl = info?.figure_url ? api.apiUrl(info.figure_url) : null;
          return (
            <figure key={char.id} className="vs-still-source">
              {figureUrl ? (
                <img
                  className="vs-still-source-image figure"
                  src={figureUrl}
                  alt={`${char.name} の立ち絵`}
                  onClick={() => sourceLightbox.open(figureUrl, `${char.name} の立ち絵`)}
                />
              ) : (
                <div className="vs-still-source-image figure empty">
                  <span className="vs-muted">{info ? "立ち絵なし" : "読み込み中"}</span>
                </div>
              )}
              <figcaption className="vs-muted">{char.name}</figcaption>
            </figure>
          );
        })}
      </div>
      {/* 合成できない組み合わせになっていることは、ここでしか直せない。
          人数が上限を超えているときは開いた状態で出す。 */}
      <details className="vs-collapse" open={savedOverLimit}>
        <summary>使う素材を変える</summary>
        <div className="vs-detail-body">
          <p className="vs-muted">
            選び直して保存すると、次の合成からこの組み合わせを使います。合成済みの画像はそのまま残ります。
          </p>
          <CompositionPicker
            characters={characters}
            backgrounds={backgrounds}
            backgroundId={draft.backgroundId}
            characterIds={draft.characterIds}
            onChange={setDraft}
            maxCharacters={maxCharacters}
          />
          <div className="vs-row">
            <button
              className="vs-btn"
              disabled={savingComposition || draftOverLimit || draftKey === savedKey}
              onClick={() => void (async () => {
                setSavingComposition(true);
                setError(null);
                try {
                  await api.updateStillImage(stillImage.id, {
                    background_asset_id: draft.backgroundId || null,
                    character_ids: draft.characterIds,
                  });
                  await onChanged();
                } catch (e) {
                  setError(e instanceof Error ? e.message : String(e));
                } finally {
                  setSavingComposition(false);
                }
              })()}
            >
              {savingComposition ? "保存中..." : "この組み合わせで保存"}
            </button>
            <button
              className="vs-btn ghost"
              disabled={savingComposition || draftKey === savedKey}
              onClick={() => setDraft(savedComposition)}
            >
              変更を取り消す
            </button>
          </div>
        </div>
      </details>

      <div className="vs-still-layout">
        {/* 主役は出来上がった静止画。押すと拡大できる。 */}
        <div className="vs-still-preview">
          {stillImage.has_image ? (
            <button className="vs-still-image" onClick={onEnlarge}>
              <img src={api.stillImageSrc(stillImage)} alt="合成した静止画" />
              <span className="vs-muted">クリックで拡大</span>
            </button>
          ) : (
            <div className="vs-still-image empty">
              <span className="vs-muted">まだ静止画がありません</span>
            </div>
          )}
          {/* 挿絵として使うならこの1枚が完成品。アプリの外へ取り出せるようにする。 */}
          {stillImage.has_image && (
            <div className="vs-row vs-mt-8">
              <button className="vs-btn ghost" disabled={saving} onClick={saveImage}>
                {saving ? "保存しています..." : "名前を付けて保存"}
              </button>
            </div>
          )}
          {saved && <p className="vs-ok vs-mt-8">「{saved}」を保存しました。</p>}
          {stillImage.has_image && (
            <UsedPrompt
              summary="合成に使ったプロンプト"
              lead="この静止画を合成したときに ComfyUI へ渡したプロンプトです。"
              prompt={stillImage.source_prompt || null}
              missing="この静止画を合成したときのプロンプトは記録されていません。合成し直すと記録されます。"
            />
          )}
        </div>

        <div className="vs-still-controls">
          {/* 作り方は静止画ごとに選ぶ。既定は背景となじみやすい指示文で合成。位置と大きさを決めたいときに置いて合成を選ぶ。 */}
          <div className="vs-field">
            <label>作り方</label>
            <div className="vs-row">
              <label className="vs-pill vs-method">
                <input
                  type="radio"
                  checked={!placed}
                  disabled={switchingMethod || compose.running}
                  onChange={() => void chooseMethod("text")}
                /> 指示文で合成
              </label>
              <label className="vs-pill vs-method">
                <input
                  type="radio"
                  checked={placed}
                  disabled={switchingMethod || compose.running}
                  onChange={() => void chooseMethod("placed")}
                /> 人物を置いて合成
              </label>
            </div>
            <div className="vs-muted">
              {placed
                ? "人物ごとに姿を作り、背景の上で位置と大きさを決めてから、人物のまわりだけをなじませます。置いたとおりの位置と大きさになり、背景はそのまま残ります。人物どうしが触れ合う構図は作れません。"
                : "人物と背景を指示文から1枚に描き起こすので、背景となじみやすくなります。握手など、人物どうしが触れ合う構図も作れます。位置は文では決まりにくく、背景も描き直されます。人物が背景に対して大きいときは、人物ごとの指定の「人物の大きさ」で小さくできます。"}
            </div>
          </div>

          {placed ? (
            <>
              {stillImageChars.length > 0 && (
                <details className="vs-collapse" open={needsPose || missingFigure}>
                  <summary>1. 人物の姿（{stillImageChars.length}人）</summary>
                  <p className="vs-muted vs-state-lead">
                    この静止画での、人物ごとのポーズ・表情・向きを決めて姿を作ります。指定は「姿を作る」を
                    押したときに保存されます。衣装を変えたいときは素材作成の「登場人物」タブで別の立ち絵を作ってください。
                  </p>
                  {stillImageChars.map((char) => {
                    const info = charInfos.find((item) => item.character_id === char.id);
                    return (
                      <StillImagePosePanel
                        key={char.id}
                        stillImageId={stillImage.id}
                        character={char}
                        info={info}
                        figures={figuresByCharacter[char.id] ?? []}
                        spec={specDrafts[char.id] ?? info?.spec ?? EMPTY_STILL_IMAGE_CHARACTER_SPEC}
                        onSpecChange={(spec) =>
                          setSpecDrafts((drafts) => ({ ...drafts, [char.id]: spec }))
                        }
                        onChooseFigure={(figureId) => chooseFigure(char.id, figureId)}
                        beforeStart={() => saveQueue.current}
                        onPoseMade={async () => {
                          await reloadCharacters();
                          await onChanged();
                        }}
                      />
                    );
                  })}
                </details>
              )}

              <div className="vs-field">
                <label>2. 背景に置く</label>
                {background?.has_image && frame ? (
                  <>
                    <PlacementEditor
                      backgroundSrc={api.assetImageSrc("background-assets", background)}
                      frame={frame}
                      people={stillImageChars.flatMap((char) => {
                        // 位置は読み込んだ記録から始める。読み込む前の人物はまだ出さない。
                        const info = charInfos.find((item) => item.character_id === char.id);
                        if (!info) return [];
                        const src = info.pose_url ?? info.figure_url;
                        return [{
                          id: char.id,
                          name: char.name,
                          src: src ? api.apiUrl(src) : null,
                          cutout: Boolean(info.pose_url),
                          layout: layoutDrafts[char.id] ?? info.layout,
                        }];
                      })}
                      onChange={(id, layout) =>
                        setLayoutDrafts((drafts) => ({ ...drafts, [id]: layout }))
                      }
                    />
                    <div className="vs-row">
                      <span className="vs-muted">
                        人物をドラッグして動かし、頭の上のつまみを上下にドラッグして大きさを変えます。
                        置いた位置は、静止画を合成したときに保存されます。
                      </span>
                      <button
                        className="vs-btn ghost"
                        disabled={savedLayoutsKey === draftLayoutsKey}
                        onClick={() =>
                          setLayoutDrafts(
                            Object.fromEntries(charInfos.map((info) => [info.character_id, info.layout])),
                          )
                        }
                      >
                        置き直しを取り消す
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="vs-muted">
                    {background ? "背景に画像がありません。" : "背景が選ばれていません。"}
                    「使う素材を変える」で、画像のある背景を選んでください。
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="vs-field">
              <label>合成の状況説明（任意）</label>
              <textarea
                className="vs-textarea"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={
                  stillImage.character_ids.length > 1
                    ? "例: 二人で話している"
                    : "例: 本を読んでいる"
                }
              />
              {/* 姿勢・表情・向きは人物ごとの欄で指定する。ここは出来事や人物どうしの関わりを書く場所。
                  人物ごとの欄が空なら立ち絵の向きのままと指示されるため、「向かい合う」をここに
                  書くだけでは、正面を向いたままという指示とぶつかる。 */}
              <div className="vs-muted">
                その場で起きていることや、人物どうしの関わりを書きます。姿勢・表情・向き・立ち位置は、
                下の「人物ごとの指定」で人物ごとに書きます。
                {stillImage.character_ids.length > 1
                  && "状況説明に名前を書くと、その人物だけに効きます。向かい合わせたいときは、それぞれの向きも人物ごとに書きます。"}
              </div>
            </div>
          )}
          {/* 速さと出来のどちらを取るかは作品づくりの判断なので、その場で選べるようにする。 */}
          <div className="vs-field vs-quality-field">
            <label>{placed ? "3. 合成の丁寧さ" : "合成の丁寧さ"}</label>
            <select
              className="vs-input"
              value={quality}
              onChange={(e) => setQuality(e.target.value as "fast" | "careful")}
            >
              {/* 置いて合成で描き直すのは人物のまわりだけ。姿勢や向きは姿で決まっているので、
                  丁寧にしても指定の反映は変わらず、変わるのは仕上がりの細かさと時間だけ。 */}
              <option value="fast">{placed ? "速さ優先（10秒ほど）" : "速さ優先（数秒）"}</option>
              <option value="careful">
                {placed ? "丁寧に合成（1分ほど）" : "丁寧に合成（数分・指定の反映が強い）"}
              </option>
            </select>
          </div>
          <button
            className="vs-btn"
            disabled={compose.running || !stillImage.can_compose || Boolean(draftBlockReason)}
            onClick={() =>
              void compose.run(
                async () => {
                  // 選び直した立ち絵の保存が届いてから合成する。届く前だと前の立ち絵で合成される。
                  await saveQueue.current;
                  const inThisImage = <T,>(drafts: Record<string, T>) =>
                    Object.fromEntries(
                      Object.entries(drafts).filter(([id]) => stillImage.character_ids.includes(id)),
                    );
                  // 置いた位置（置いて合成）か人物ごとの指定（指示文で合成）を、合成と一緒に保存する。
                  const r = await api.composeStillImage(
                    stillImage.id,
                    placed
                      ? { quality, layouts: inThisImage(layoutDrafts) }
                      : { prompt, quality, character_specs: inThisImage(specDrafts) },
                  );
                  // 保存された内容を読み直し、画面と保存済みの内容をそろえる。
                  void reloadCharacters();
                  return { job_id: r.job_id };
                },
                onChanged,
                setError,
              )
            }
          >
            {compose.running ? "合成中..." : "静止画を合成"}
          </button>
          {/* 押せない理由は必ずボタンのそばに出す（押して409で気づく形にしない）。 */}
          {!stillImage.can_compose ? (
            <div className="vs-warn vs-block-reason">{stillImage.compose_blocked_reason}</div>
          ) : (
            draftBlockReason && <div className="vs-warn vs-block-reason">{draftBlockReason}</div>
          )}
          {compose.running && (
            <Progress value={compose.progress} label={compose.message} runner={compose} setError={setError} />
          )}

          {/* 人物ごとの指定は、必要なときだけ開く。 */}
          {!placed && stillImageChars.length > 0 && (
            <details className="vs-collapse" open={missingFigure}>
              <summary>人物ごとの指定（{stillImageChars.length}人）</summary>
              <p className="vs-muted vs-state-lead">
                どの立ち絵を使うかと、姿勢・表情・向き・立ち位置をここで決めます。書かなければ
                立ち絵のままの姿勢で合成します。ここに書いた内容は、静止画を合成したときに保存されます。
                衣装を変えたいときは素材作成の「登場人物」タブで別の立ち絵を作ってください。
              </p>
              {stillImageChars.map((char) => {
                const info = charInfos.find((item) => item.character_id === char.id);
                return (
                  <StillImageCharacterPanel
                    key={char.id}
                    character={char}
                    info={info}
                    figures={figuresByCharacter[char.id] ?? []}
                    spec={specDrafts[char.id] ?? info?.spec ?? EMPTY_STILL_IMAGE_CHARACTER_SPEC}
                    onSpecChange={(spec) =>
                      setSpecDrafts((drafts) => ({ ...drafts, [char.id]: spec }))
                    }
                    onChooseFigure={(figureId) => chooseFigure(char.id, figureId)}
                  />
                );
              })}
            </details>
          )}
        </div>
      </div>
      {sourceLightbox.node}
      {deletion.dialog}
    </div>
  );
}

// ============================ 1行に1件の一覧 ============================
