import { useCallback, useEffect, useState } from "react";
import * as api from "../api";
import type { Project, StillImage } from "../api";
import { useLightbox } from "../Lightbox";
import { useMissingModelNote } from "../preferences";
import { useDeletion } from "../useDeletion";
import { FoldFilter, FoldRow, FoldToolbar, useFoldList } from "../fold";
import { useJobRunner, useProgressByItem, useResumeJob } from "../jobs";
import { ExtraToggles, Progress, StatusPill } from "../parts";
import { ScenePerson, ShotCard } from "./ShotCard";
import { characterNames } from "./StillImagesTab";

// 「未生成のカットを順に作る」の進み具合を出す場所。カットのidと重ならない。
const SCENE_BATCH_KEY = "__scene__";

/** 1枚の静止画から作るカットの一覧。動画を作る作品だけで使う。 */
function SceneCutsCard({
  stillImage,
  project,
  isFirstScene,
  onSceneChanged,
  people,
  onShotsChanged,
  onVideoProgress,
}: {
  stillImage: StillImage;
  project: Project;
  /** 並びの先頭のシーンか（前のシーンからの切り替えが無い）。 */
  isFirstScene: boolean;
  /** シーンの設定（前のシーンからの切り替え）を変えたとき。 */
  onSceneChanged: () => Promise<void>;
  /** この静止画に写っている人物（セリフの話す人の候補）。 */
  people: ScenePerson[];
  /** カットを読み直したとき。一覧の行に出すカットと動画の数を、そろえてもらう。 */
  onShotsChanged: () => Promise<void>;
  /** 動画生成の進み具合（生成していないときは null）。閉じている間も一覧の行に出すために知らせる。 */
  onVideoProgress: (stillImageId: string, progress: number | null) => void;
}) {
  const projectName = project.name;
  const [shots, setShots] = useState<api.Shot[]>([]);
  // 追加したばかりのカット。その動きの指示の欄へ移って、続けて書けるようにする。
  const [addedShotId, setAddedShotId] = useState<string | null>(null);
  // 動画の作り方は作品で決める（1つの作品の中で変えることはまれ）。カットごとに変えたい
  // ときは、カットの設定の奥で変える。
  const engine = project.video_engine;
  const engineLabel = api.VIDEO_ENGINES.find((option) => option.id === engine)?.label ?? engine;
  const engineNote = useMissingModelNote(
    "video_engine",
    Object.fromEntries(api.VIDEO_ENGINES.map((option) => [option.id, option.label])),
    engine,
  );
  // このシーンで動いている「未生成のカットを順に作る」処理。読む前は undefined。
  const [batchJobId, setBatchJobId] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const video = useJobRunner();
  useEffect(() => {
    onVideoProgress(stillImage.id, video.running ? video.progress : null);
  }, [stillImage.id, video.running, video.progress, onVideoProgress]);
  const deletion = useDeletion(setError);
  const lightbox = useLightbox();

  const reloadShots = useCallback(async () => {
    try {
      setShots(await api.listShots(stillImage.id));
      setBatchJobId((await api.getPendingShotsJob(stillImage.id)).job_id);
      await onShotsChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [stillImage.id, onShotsChanged]);

  useEffect(() => {
    void reloadShots();
  }, [reloadShots]);

  // 開いたとき、このシーンのカットの動画が生成中・順番待ちなら、その進み具合を追い直す。
  // 押した画面を離れても（静止画の合成を見に行くなど）、処理は続いている。
  // カットが無いうちは、まだ読んでいないのと同じ扱いにする（足したカットに処理は無い）。
  // 「未生成のカットを順に作る」が動いていれば、そちらを先に追い直す（その中で作っている
  // カットの進み具合も、まとめてここに出る）。
  useResumeJob(
    shots.length > 0 && batchJobId !== undefined
      ? [
          { jobId: batchJobId, key: SCENE_BATCH_KEY },
          ...shots.map((shot) => ({ jobId: shot.video_job_id, key: shot.id })),
        ]
      : null,
    (jobId, key) => void video.attach(jobId, reloadShots, setError, key),
    setError,
  );
  const batchRunning = video.activeKey === SCENE_BATCH_KEY;
  // 順に作っている間は、1本できるたびに読み直して、出来たカットの動画をその場に出す。
  const batchDone = batchRunning ? Number(video.result?.done ?? 0) : 0;
  useEffect(() => {
    if (batchDone > 0) void reloadShots();
  }, [batchDone, reloadShots]);
  const pendingCount = shots.filter((shot) => !shot.has_video).length;

  // 名前とカットの数は一覧の行に出ているので、ここには中身だけを置く。
  return (
    <div>
      {error && <div className="vs-error">{error}</div>}

      {/* このシーンの起点になる1枚を、カットのそばに出しておく。 */}
      {stillImage.has_image ? (
        <button
          className="vs-still-image vs-scene-start"
          onClick={() => lightbox.open(
            api.stillImageSrc(stillImage),
            `静止画 #${stillImage.ordinal} ${stillImage.name || "（無題）"}`,
          )}
        >
          <img src={api.stillImageSrc(stillImage)} alt="このシーンの起点になる静止画" />
          <span className="vs-muted">このシーンの起点（クリックで拡大）</span>
        </button>
      ) : (
        <div className="vs-warn vs-block-reason">
          まだ静止画が合成されていません。「静止画」の画面で合成すると、ここから動かせます。
        </div>
      )}

      <p className="vs-muted vs-mt-12">
        動画の作り方: {engineLabel}（作品の設定）
      </p>
      {engineNote && <div className="vs-note warn">{engineNote}</div>}
      <div className="vs-row">
        {/* 指示はカットの設定にまとめて書く。追加の前に書く欄を別に持つと、同じ指示の書き場所が2つになる。 */}
        <button
          className="vs-btn ghost"
          onClick={() => void (async () => {
            try {
              const created = await api.createShot(stillImage.id, {});
              setAddedShotId(created.id);
              await reloadShots();
            } catch (e) {
              setError(e instanceof Error ? e.message : String(e));
            }
          })()}
        >
          カットを追加
        </button>
        {/* 前のカットが出来てから次を始めるので、どのカットも前のカットの続きから始まる。 */}
        {pendingCount > 0 && (
          <button
            className="vs-btn ghost"
            disabled={video.running || !stillImage.has_image}
            onClick={() =>
              void video.run(
                () => api.generatePendingShots(stillImage.id),
                reloadShots,
                setError,
                SCENE_BATCH_KEY,
              )
            }
          >
            未生成のカットを順に作る（{pendingCount}件）
          </button>
        )}
      </div>
      {batchRunning && (
        <Progress value={video.progress} label={video.message} runner={video} setError={setError} />
      )}

      {shots.map((shot) => (
        <ShotCard
          key={shot.id}
          shot={shot}
          sceneBatchRunning={batchRunning}
          stillImage={stillImage}
          projectName={projectName}
          reload={reloadShots}
          runner={video}
          setError={setError}
          lightbox={lightbox}
          deletion={deletion}
          justAdded={shot.id === addedShotId}
          people={people}
        />
      ))}
      <SceneTransitionField
        stillImage={stillImage}
        project={project}
        isFirstScene={isFirstScene}
        onChanged={onSceneChanged}
        setError={setError}
      />
      {deletion.dialog}
      {lightbox.node}
    </div>
  );
}

/** 書き出しで、前のシーンからこのシーンへ切り替わるときの効果。作品の設定を上書きできる。 */
function SceneTransitionField({
  stillImage,
  project,
  isFirstScene,
  onChanged,
  setError,
}: {
  stillImage: StillImage;
  project: Project;
  isFirstScene: boolean;
  onChanged: () => Promise<void>;
  setError: (message: string | null) => void;
}) {
  const save = (input: Parameters<typeof api.updateStillImage>[1]) =>
    void (async () => {
      setError(null);
      try {
        await api.updateStillImage(stillImage.id, input);
        await onChanged();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  // シーンごとに切り替えを変えることはまれなので、作品の設定に従っている間は小さなボタンだけ出す。
  // 並びの先頭のシーンには前のシーンが無いので、何も出さない。
  const [open, setOpen] = useState(false);
  if (isFirstScene) return null;
  if (stillImage.scene_transition === "project" && !open) {
    return (
      <div className="vs-mt-12">
        <ExtraToggles
          items={[
            {
              key: "transition",
              label: `前のシーンからの切り替えを変える（今: ${describeTransition(project.scene_transition, project.scene_transition_seconds)}）`,
              open: false,
              onToggle: () => setOpen(true),
            },
          ]}
        />
      </div>
    );
  }
  return (
    <div className="vs-field" style={{ marginTop: 16, maxWidth: 420 }}>
      <label>前のシーンからの切り替え（書き出し）</label>
      <select
        className="vs-select"
        value={stillImage.scene_transition}
        onChange={(e) => save({ scene_transition: e.target.value as api.SceneTransitionChoice })}
      >
        <option value="project">
          作品の設定に従う（{describeTransition(project.scene_transition, project.scene_transition_seconds)}）
        </option>
        {(Object.keys(SCENE_TRANSITION_LABELS) as api.SceneTransition[]).map((kind) => (
          <option key={kind} value={kind}>{SCENE_TRANSITION_LABELS[kind]}</option>
        ))}
      </select>
      {stillImage.scene_transition === "fade" && (
        <div className="vs-row" style={{ gap: 8, marginTop: 6, alignItems: "center" }}>
          <TransitionSecondsInput
            value={stillImage.scene_transition_seconds ?? project.scene_transition_seconds}
            onCommit={(seconds) => save({ scene_transition_seconds: seconds })}
          />
          <span className="vs-muted">秒</span>
          {stillImage.scene_transition_seconds !== null && (
            <button
              className="vs-btn ghost"
              onClick={() => save({ scene_transition_seconds: null })}
            >
              作品の長さ（{project.scene_transition_seconds}秒）に戻す
            </button>
          )}
        </div>
      )}
      <div className="vs-muted">
        1本の動画に書き出すとき、前のシーンからこのシーンへ移るところにかけます。
        作品全体の設定は「書き出し」の画面で変えられます。
      </div>
    </div>
  );
}

/** シーンの動画がそろったか。カットがあり、どのカットにも動画がある。 */
function sceneComplete(stillImage: StillImage): boolean {
  return stillImage.shot_count > 0 && stillImage.shot_video_count === stillImage.shot_count;
}

const SCENE_FILTERS: FoldFilter<StillImage>[] = [
  { key: "all", label: "すべて", matches: () => true },
  { key: "unfinished", label: "未完成", matches: (item) => !sceneComplete(item) },
  { key: "complete", label: "完成", matches: sceneComplete },
];

/** シーンの行に出す状態。動画を生成中かどうかはカードが知らせてくる。 */
function SceneStatus({ stillImage, progress }: { stillImage: StillImage; progress?: number }) {
  if (progress !== undefined) {
    return <StatusPill tone="idle">動画を生成中 {Math.round(progress * 100)}%</StatusPill>;
  }
  if (!stillImage.has_image) return <StatusPill tone="warn">静止画が未合成</StatusPill>;
  if (stillImage.shot_count === 0) return <StatusPill tone="idle">カットなし</StatusPill>;
  return (
    <StatusPill tone={sceneComplete(stillImage) ? "ok" : "idle"}>
      動画 {stillImage.shot_video_count}/{stillImage.shot_count}
    </StatusPill>
  );
}

/**
 * 作った静止画を1つずつシーンにして、カットを足していく画面。
 *
 * 静止画の画面と同じく、1行に1シーンで並べ、開くのは1つだけにする。
 */
export function ScenesTab({ project }: { project: Project }) {
  const projectId = project.id;
  const [stillImages, setStillImages] = useState<StillImage[]>([]);
  // セリフの話す人を名前で選べるようにする。
  const [characters, setCharacters] = useState<api.Character[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fold = useFoldList({
    name: "scene",
    projectId,
    items: stillImages,
    loaded,
    filters: SCENE_FILTERS,
  });
  const [generating, reportVideoProgress] = useProgressByItem();

  const reload = useCallback(async () => {
    try {
      const [images, people] = await Promise.all([
        api.listStillImages(projectId),
        api.listCharacters(projectId),
      ]);
      setStillImages(images);
      setCharacters(people);
      setLoaded(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [projectId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return (
    <div>
      {error && <div className="vs-error">{error}</div>}
      <FoldToolbar
        title={`シーン（${stillImages.length}件）`}
        filterLabel="表示するシーン"
        filters={SCENE_FILTERS}
        items={stillImages}
        filterKey={fold.filterKey}
        onFilterChange={fold.setFilterKey}
      />
      <p className="vs-muted vs-fold-lead">
        静止画1枚が1つのシーンになります。動かしたい静止画にカットを足して、順番に動画を作ります。
        シーンを増やしたいときは「静止画」の画面で静止画を作ってください。
      </p>

      {loaded && stillImages.length === 0 && (
        <div className="vs-card">
          <div className="vs-muted">
            まだ静止画がありません。「静止画」の画面で1枚作るところから始めてください。
          </div>
        </div>
      )}
      {loaded && stillImages.length > 0 && fold.shownCount === 0 && (
        <p className="vs-muted">{fold.activeFilter.label}のシーンはありません。</p>
      )}

      <div className="vs-fold-list">
        {stillImages.map((stillImage, index) => {
          const names = characterNames(stillImage, characters);
          // 並びの先頭のシーンには前のシーンが無いので、切り替えも無い。
          const transition = index > 0 ? effectiveSceneTransition(stillImage, project) : null;
          const transitionMeta =
            transition?.kind === "fade" ? ` ／ 前のシーンから暗転 ${transition.seconds}秒` : "";
          return (
            <FoldRow
              key={stillImage.id}
              rowId={fold.rowId(stillImage.id)}
              open={stillImage.id === fold.openId}
              hidden={!fold.isShown(stillImage)}
              onToggle={() => fold.toggle(stillImage.id)}
              thumbnailSrc={stillImage.has_image ? api.stillImageSrc(stillImage) : null}
              title={`#${stillImage.ordinal} ${stillImage.name || "（無題）"}`}
              meta={`カット ${stillImage.shot_count}件 ／ 人物: ${names || "なし"}${transitionMeta}`}
              status={<SceneStatus stillImage={stillImage} progress={generating[stillImage.id]} />}
            >
              {fold.isMounted(stillImage.id) && (
                <SceneCutsCard
                  stillImage={stillImage}
                  project={project}
                  isFirstScene={index === 0}
                  onSceneChanged={reload}
                  people={stillImage.character_ids.flatMap((id) => {
                    const person = characters.find((character) => character.id === id);
                    return person ? [{ id: person.id, name: person.name }] : [];
                  })}
                  onShotsChanged={reload}
                  onVideoProgress={reportVideoProgress}
                />
              )}
            </FoldRow>
          );
        })}
      </div>
    </div>
  );
}


// ============================ 書き出し ============================

export const SCENE_TRANSITION_LABELS: Record<api.SceneTransition, string> = {
  none: "そのままつなぐ",
  fade: "暗転（フェードアウト・フェードイン）",
};

/** 切り替えの効果を短く言う（「作品の設定に従う」の選択肢と、シーンの行に出す）。 */
export function describeTransition(kind: api.SceneTransition, seconds: number): string {
  return kind === "fade" ? `暗転 ${seconds}秒` : "そのままつなぐ";
}

/** シーンが前のシーンから実際にどう切り替わるか（「作品の設定に従う」を解いたもの）。 */
export function effectiveSceneTransition(
  stillImage: StillImage,
  project: Project,
): { kind: api.SceneTransition; seconds: number } {
  const kind = stillImage.scene_transition === "project" ? project.scene_transition : stillImage.scene_transition;
  return { kind, seconds: stillImage.scene_transition_seconds ?? project.scene_transition_seconds };
}

/**
 * 暗転の秒数の欄。打っている途中の値では保存せず、欄を離れたときに範囲内なら保存する。
 * 範囲の外や空のまま離れたら、保存済みの値へ戻す。
 */
export function TransitionSecondsInput({
  value,
  onCommit,
}: {
  value: number;
  onCommit: (seconds: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <input
      className="vs-input"
      style={{ width: 88 }}
      type="number"
      min={api.SCENE_TRANSITION_SECONDS_MIN}
      max={api.SCENE_TRANSITION_SECONDS_MAX}
      step={0.1}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const seconds = Math.round(Number(text) * 10) / 10;
        const valid =
          text.trim() !== "" &&
          Number.isFinite(seconds) &&
          seconds >= api.SCENE_TRANSITION_SECONDS_MIN &&
          seconds <= api.SCENE_TRANSITION_SECONDS_MAX;
        if (!valid || seconds === value) {
          setText(String(value));
          return;
        }
        onCommit(seconds);
      }}
    />
  );
}
