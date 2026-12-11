import { useCallback, useEffect, useState } from "react";
import * as api from "../api";
import type { Project, StillImage } from "../api";
import { StatusPill } from "../parts";
import { effectiveSceneTransition } from "./ScenesTab";

/** 1シーンぶん。静止画と、そこから作るカット。 */
interface FlowScene {
  stillImage: StillImage;
  shots: api.Shot[];
}

/** 秒を「1:05」の形で。 */
function formatTime(seconds: number): string {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** 秒を「5秒」「4.5秒」の形で。 */
function formatSeconds(seconds: number): string {
  return `${Math.round(seconds * 10) / 10}秒`;
}

// カットの幅は長さに比例させる（長いカットが長く見える）。短すぎ・長すぎは読めないので抑える。
const PX_PER_SECOND = 26;
const CUT_MIN_WIDTH = 116;
const CUT_MAX_WIDTH = 260;
// 縦に並べるときの高さは、横の幅を縮めて使う（1行に収まる情報が多いため）。
const VERTICAL_SCALE = 0.62;

type FlowLayout = "horizontal" | "vertical";
const LAYOUT_KEY = "chotto-sashie.flow-layout";

/** 前のカットから、このカットへどうつながるか。線の上に短く出す。 */
function joinLabel(shot: api.Shot): { text: string; tone: "flow" | "break" } {
  switch (shot.start_frame_source) {
    case "previous":
      return { text: "続き", tone: "flow" };
    case "still_image":
      return { text: "静止画から", tone: "break" };
    case "custom":
      return { text: "構図変更", tone: "break" };
    default:
      return { text: "", tone: "flow" };
  }
}

/** カットとカット、シーンとシーンの間の線。 */
function FlowJoin({ label, tone, wide }: { label: string; tone: "flow" | "break" | "scene"; wide?: boolean }) {
  return (
    <div className={`vs-flow-join ${tone} ${wide ? "wide" : ""}`} aria-hidden={label === ""}>
      <span className="vs-flow-join-label">{label}</span>
      <span className="vs-flow-join-line" />
    </div>
  );
}

/** カット1本。押すと、そのシーンを「シーン・カット」の画面で開く。 */
function FlowCut({
  shot,
  index,
  startSeconds,
  vertical,
  onOpen,
}: {
  shot: api.Shot;
  index: number;
  startSeconds: number;
  /** 縦に並べるときは、幅の代わりに高さを長さに合わせる。 */
  vertical: boolean;
  onOpen: () => void;
}) {
  const size = Math.min(CUT_MAX_WIDTH, Math.max(CUT_MIN_WIDTH, shot.total_seconds * PX_PER_SECOND));
  const motion = shot.motion_prompt.trim();
  return (
    <button
      type="button"
      id={`flow-cut-${shot.id}`}
      className={`vs-flow-cut ${shot.has_video ? "done" : ""}`}
      style={vertical ? { minHeight: size * VERTICAL_SCALE } : { width: size }}
      onClick={onOpen}
      title="このシーンを「シーン・カット」の画面で開く"
    >
      <span className="vs-flow-time">
        {formatTime(startSeconds)}〜{formatTime(startSeconds + shot.total_seconds)}
      </span>
      <span className="vs-flow-thumb">
        {shot.start_frame_source !== "none" ? (
          <img src={api.shotStartFrameSrc(shot)} alt={`カット${index + 1}の起点`} loading="lazy" />
        ) : (
          <span className="vs-muted">起点なし</span>
        )}
      </span>
      <span className="vs-flow-cut-head">
        <strong>カット{index + 1}</strong>
        <span className="vs-muted">{formatSeconds(shot.total_seconds)}</span>
        <StatusPill tone={shot.has_video ? "ok" : "idle"}>{shot.has_video ? "動画あり" : "未生成"}</StatusPill>
      </span>
      <span className={`vs-flow-motion ${motion ? "" : "vs-muted"}`}>
        {motion || "（動きの指示なし）"}
      </span>
      {shot.end_frame_source === "next_scene" && (
        <span className="vs-flow-badge land">次のシーンの静止画へ着地</span>
      )}
      {shot.end_frame_source === "custom" && <span className="vs-flow-badge">着地の絵あり</span>}
    </button>
  );
}

/**
 * 作品全体を1本の帯に縮めたもの。カットの長さの割合で区切り、シーンの境目に印を付ける。
 * 下の線が画面に収まらなくても、全体のどこまで出来ているかがひと目で分かる。押すとそのカットへ送る。
 */
function FlowStrip({ scenes, totalSeconds }: { scenes: FlowScene[]; totalSeconds: number }) {
  // 帯は画面の上に留める。縦に並べて下へ送っても、全体のどこを見ているかが分かる。
  return (
    <div className="vs-flow-strip" aria-label="作品全体の帯">
      {scenes.map((scene, sceneIndex) =>
        scene.shots.map((shot, index) => (
          <button
            key={shot.id}
            type="button"
            className={`vs-flow-strip-cut ${shot.has_video ? "done" : ""} ${index === 0 ? "scene-start" : ""}`}
            style={{ flexGrow: shot.total_seconds / totalSeconds }}
            title={`シーン${sceneIndex + 1} カット${index + 1}（${formatSeconds(shot.total_seconds)}・${shot.has_video ? "動画あり" : "未生成"}）`}
            onClick={() =>
              document
                .getElementById(`flow-cut-${shot.id}`)
                ?.scrollIntoView({ behavior: "smooth", inline: "center", block: "center" })
            }
          >
            {index === 0 && <span>シーン{sceneIndex + 1}</span>}
          </button>
        )),
      )}
    </div>
  );
}

/**
 * 作品の静止画とカットを、書き出しで並ぶ順に1本の線で並べる画面。
 *
 * 「シーン・カット」は1シーンずつ開いて作る画面で、作品全体の流れは見えない。ここでは
 * 静止画（シーンの起点）とカットを左から順に置き、カットの幅を長さに合わせて、どこで
 * 前のカットの続きが切れるか、シーンの間をどう切り替えるかを線の上に書く。
 * ここでは何も変えない。直したいところを押すと、そのシーンを開く。
 */
export function FlowTab({ project, onOpenScene }: { project: Project; onOpenScene: (stillImageId: string) => void }) {
  const [scenes, setScenes] = useState<FlowScene[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 横は長い作品を一望しやすく、縦は1カットの中身を読みやすい。選んだ並べ方は端末で覚える。
  const [layout, setLayout] = useState<FlowLayout>(() =>
    window.localStorage.getItem(LAYOUT_KEY) === "vertical" ? "vertical" : "horizontal",
  );
  const vertical = layout === "vertical";
  const chooseLayout = (next: FlowLayout) => {
    setLayout(next);
    window.localStorage.setItem(LAYOUT_KEY, next);
  };

  const reload = useCallback(async () => {
    try {
      const images = await api.listStillImages(project.id);
      const shots = await Promise.all(images.map((image) => api.listShots(image.id)));
      setScenes(images.map((stillImage, index) => ({ stillImage, shots: shots[index] })));
      setLoaded(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [project.id]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const allShots = scenes.flatMap((scene) => scene.shots);
  const totalSeconds = allShots.reduce((sum, shot) => sum + shot.total_seconds, 0);
  const videoCount = allShots.filter((shot) => shot.has_video).length;

  // 書き出しでの位置（暗転の重なりは入れない、カットの長さの合計）。
  let elapsed = 0;

  return (
    <div>
      {error && <div className="vs-error">{error}</div>}
      <div className="vs-fold-toolbar">
        <h2>全体の流れ</h2>
        {loaded && (
          <div className="vs-row vs-flow-summary">
            <span>シーン {scenes.length}</span>
            <span>カット {allShots.length}</span>
            <StatusPill tone={allShots.length > 0 && videoCount === allShots.length ? "ok" : "idle"}>
              動画 {videoCount}/{allShots.length}
            </StatusPill>
            <span>合計 約{formatTime(totalSeconds)}</span>
          </div>
        )}
        <div className="vs-row vs-fold-filters" role="group" aria-label="並べ方">
          {(
            [
              ["horizontal", "横に並べる"],
              ["vertical", "縦に並べる"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`vs-tab ${layout === key ? "active" : ""}`}
              aria-pressed={layout === key}
              onClick={() => chooseLayout(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <p className="vs-muted vs-fold-lead">
        静止画とカットを、書き出しで並ぶ順に{vertical ? "上から" : "左から"}並べています。カットの{vertical ? "高さ" : "幅"}は長さに合わせています。
        カットや静止画を押すと、そのシーンを「シーン・カット」の画面で開きます。
      </p>


      {loaded && scenes.length === 0 && (
        <div className="vs-card vs-muted">
          まだ静止画がありません。「静止画」の画面で1枚作るところから始めてください。
        </div>
      )}

      {scenes.length > 0 && (
        <div>
          {allShots.length > 0 && <FlowStrip scenes={scenes} totalSeconds={totalSeconds} />}
          <div className={`vs-flow-scroll ${vertical ? "vertical" : ""}`}>
            <div className="vs-flow-line">
              {scenes.map((scene, sceneIndex) => {
                const { stillImage, shots } = scene;
                const previous = sceneIndex > 0 ? scenes[sceneIndex - 1] : null;
                const landed = previous?.shots.at(-1)?.end_frame_source === "next_scene";
                const transition = sceneIndex > 0 ? effectiveSceneTransition(stillImage, project) : null;
                return (
                  <div className="vs-flow-scene" key={stillImage.id}>
                    {transition && (
                      <FlowJoin
                        tone="scene"
                        wide
                        label={transition.kind === "fade" ? `暗転 ${transition.seconds}秒` : landed ? "着地してつなぐ" : "そのまま"}
                      />
                    )}
                    <button
                      type="button"
                      className={`vs-flow-still ${landed ? "landed" : ""}`}
                      onClick={() => onOpenScene(stillImage.id)}
                      title="このシーンを「シーン・カット」の画面で開く"
                    >
                      <span className="vs-flow-scene-no">シーン{sceneIndex + 1}</span>
                      <span className="vs-flow-thumb still">
                        {stillImage.has_image ? (
                          <img src={api.stillImageSrc(stillImage)} alt={`静止画 #${stillImage.ordinal}`} loading="lazy" />
                        ) : (
                          <span className="vs-muted">未合成</span>
                        )}
                      </span>
                      <strong className="vs-flow-still-name">
                        #{stillImage.ordinal} {stillImage.name || "（無題）"}
                      </strong>
                      <span className="vs-muted vs-flow-still-meta">
                        {shots.length > 0
                          ? `カット ${shots.length}本・${formatSeconds(shots.reduce((sum, shot) => sum + shot.total_seconds, 0))}`
                          : "カットなし"}
                      </span>
                    </button>
                    {shots.length === 0 && (
                      <>
                        <FlowJoin tone="break" label="" />
                        <button type="button" className="vs-flow-empty" onClick={() => onOpenScene(stillImage.id)}>
                          カットなし
                          <span className="vs-muted">押してカットを足す</span>
                        </button>
                      </>
                    )}
                    {shots.map((shot, index) => {
                      const start = elapsed;
                      elapsed += shot.total_seconds;
                      const join = index === 0 ? { text: "", tone: "flow" as const } : joinLabel(shot);
                      return (
                        <div className="vs-flow-step" key={shot.id}>
                          <FlowJoin tone={join.tone} label={join.text} />
                          <FlowCut shot={shot} index={index} startSeconds={start} vertical={vertical} onOpen={() => onOpenScene(stillImage.id)} />
                        </div>
                      );
                    })}
                  </div>
                );
              })}
              <FlowJoin tone="scene" label="おわり" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
