import { useCallback, useEffect, useState } from "react";
import * as api from "../api";
import type { Project } from "../api";
import { SectionHead } from "../SectionHead";
import { formatBytes, safeFileName } from "../format";
import { SCENE_TRANSITION_LABELS, TransitionSecondsInput } from "./ScenesTab";
import { ExtraToggles } from "../parts";

export function ExportTab({
  project,
  onProjectChanged,
}: {
  project: Project;
  onProjectChanged: (updated: Project) => void;
}) {
  const projectId = project.id;
  const projectName = project.name;
  const [status, setStatus] = useState<api.ExportStatus | null>(null);
  const [result, setResult] = useState<{ shot_count: number; audio_included: boolean; fps: number } | null>(null);
  const [busy, setBusy] = useState(false);
  // 保存は中身を受け取ってから行うので、その間を出す。
  const [saving, setSaving] = useState(false);
  // 保存し終えたことは画面で伝える。黙って終わると、保存できたのか分からない。
  const [saved, setSaved] = useState<string | null>(null);
  // 書き出し済みの動画。作り直すまで残るので、開き直しても取り出せる。
  const [exported, setExported] = useState<api.ProjectExportStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 既定はカット動画のfpsに合わせる（null）。前回の値は覚えない——覚えると、作り方の
  // 違う作品へ前の作品の値が持ち越され、コマの間引き・水増しが起きる（H3で作ったカットを、
  // 別の作品で選んだ16fpsのまま書き出すなど）。
  const [fps, setFps] = useState<number | null>(null);
  // フレームレートは普段カットに合わせたままでよいので、小さなボタンから開く。
  const [fpsOpen, setFpsOpen] = useState(false);
  const cutFps = exported?.cut_fps ?? [];
  // fps を変えているとき・カットの fps が分かれているときは、欄を開いたままにする。
  const fpsShown = fpsOpen || fps !== null || cutFps.length > 1;

  const reloadStatus = useCallback(async () => {
    try {
      setStatus(await api.getExportStatus());
      setExported(await api.getProjectExport(projectId));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [projectId]);

  useEffect(() => {
    void reloadStatus();
  }, [reloadStatus]);

  /** シーンの切り替えの設定を作品に保存する。書き出しのたびに、保存した設定で暗転をかける。 */
  const saveTransition = (input: Parameters<typeof api.updateProject>[1]) =>
    void (async () => {
      setError(null);
      try {
        onProjectChanged(await api.updateProject(projectId, input));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();

  /** 書き出した動画を保存する。名前は後から見て分かる形にし、保存先は選べるようにする。 */
  const saveExported = () =>
    void (async () => {
      setSaving(true);
      setError(null);
      setSaved(null);
      const name = safeFileName([projectName, "全カット"], "mp4");
      try {
        const outcome = await api.saveFile(
          api.exportDownloadUrl(projectId),
          name,
          api.exportSaveAsPath(projectId),
        );
        if (outcome === "saved") setSaved(name);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setSaving(false);
      }
    })();

  return (
    <div>
      {error && <div className="vs-error">{error}</div>}
      <div className="vs-card">
        <SectionHead title="1本の動画に書き出し" />
        <p className="vs-muted">全カットを物語順につなぎ、1本のmp4として書き出します。</p>
        {/* 作り方を混ぜると大きさが違う（Wan 2.2 は1280x720、MiniMax H3 は1344x768）。
            絵を切り落とさず、余白で揃えることを先に伝える。混ぜていない作品には関係ないので、
            カットの fps が分かれているとき（＝作り方が混ざっているとき）だけ出す。 */}
        {cutFps.length > 1 && (
          <p className="vs-muted">
            大きさの違うカットが混ざるとき（Wan 2.2 と MiniMax H3 を混ぜたときなど）は、
            いちばん大きいカットに合わせて拡大し、縦横比の違う分は上下か左右に黒い帯を付けます。絵は切れません。
            音声の無いカット（Wan 2.2）の間は無音になります。
          </p>
        )}
        {status?.ffmpeg_available && <div className="vs-ok">書き出せます</div>}
        {/* 押せないままにせず、どこへ行けば揃うかを出す（用意はセットアップで行う）。 */}
        {status && !status.ffmpeg_available && (
          <div className="vs-note warn">
            <strong>1本につなぐには準備が要ります</strong>
            <div>{status.hint}</div>
            <div className="vs-muted vs-mt-4">
              つながなくても、カット1本ずつなら「シーン・カット」の画面から保存できます。
            </div>
            <button
              className="vs-btn ghost vs-mt-8"
              onClick={() => void reloadStatus()}
            >
              もう一度確認する
            </button>
          </div>
        )}
        <div className="vs-field" style={{ marginTop: 12, maxWidth: 360 }}>
          <label>シーンの切り替え</label>
          <select
            className="vs-select"
            value={project.scene_transition}
            onChange={(e) => saveTransition({ scene_transition: e.target.value as api.SceneTransition })}
          >
            {(Object.keys(SCENE_TRANSITION_LABELS) as api.SceneTransition[]).map((kind) => (
              <option key={kind} value={kind}>{SCENE_TRANSITION_LABELS[kind]}</option>
            ))}
          </select>
          <div className="vs-muted">
            シーンが変わるところだけにかけます。シーンごとに変えるときは「シーン・カット」の画面で選べます。
          </div>
        </div>
        {/* 暗転の長さは、シーンの切り替えか始まり・終わりに暗転をかけるときだけ意味がある。
            始まり・終わりの暗転は切り替えと別に効くので、常に出す。 */}
        {(project.scene_transition === "fade" || project.scene_transition_edges) && (
          <div className="vs-field vs-mt-12">
            <label>暗転の長さ（秒）</label>
            <TransitionSecondsInput
              value={project.scene_transition_seconds}
              onCommit={(seconds) => saveTransition({ scene_transition_seconds: seconds })}
            />
            <div className="vs-muted">
              暗くなるまでと、明るくなるまでのそれぞれの長さです（{api.SCENE_TRANSITION_SECONDS_MIN}〜
              {api.SCENE_TRANSITION_SECONDS_MAX}秒）。長さを決めていないシーンは、この長さになります。
            </div>
          </div>
        )}
        <label style={{ cursor: "pointer", display: "block", marginTop: 8 }}>
          <input
            type="checkbox"
            checked={project.scene_transition_edges}
            onChange={(e) => saveTransition({ scene_transition_edges: e.target.checked })}
          />{" "}
          動画の始まりと終わりも暗転にする
        </label>
        {fpsShown ? (
          <div className="vs-field" style={{ marginTop: 12, maxWidth: 220 }}>
            <label>フレームレート（fps）</label>
            <select
              className="vs-select"
              value={fps ?? ""}
              onChange={(e) => setFps(e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">
                {cutFps.length
                  ? `カットに合わせる（${cutFps[cutFps.length - 1]} fps）`
                  : "カットに合わせる"}
              </option>
              {[12, 16, 24, 30].map((value) => (
                <option key={value} value={value}>{value} fps</option>
              ))}
            </select>
            {/* 元のカットと違うfpsで書き出すと、コマの間引き・水増しが起きる。 */}
            {cutFps.length > 1 ? (
              <div className="vs-muted">
                カットによってfpsが違います（{cutFps.join("・")} fps）。合わせるときは高いほうに揃えます。
              </div>
            ) : (
              <div className="vs-muted">
                カットと違う値にすると、コマが間引かれたり水増しされたりします。
              </div>
            )}
          </div>
        ) : (
          // 普段はカットに合わせたままでよいので、小さなボタンから開く。
          <ExtraToggles
            items={[{ key: "fps", label: "フレームレートを変える", open: false, onToggle: () => setFpsOpen(true) }]}
          />
        )}
        {/* 動画の無いカットは飛ばして繋ぐ。書き出す前に、どのカットが抜けるかを出す。 */}
        {exported && exported.missing_shots.length > 0 && (
          <div className="vs-note warn vs-mt-12">
            <strong>動画の無いカットが{exported.missing_shots.length}件あります</strong>
            <div>このまま書き出すと、これらのカットを飛ばしてつなぎます。</div>
            <ul className="vs-missing-shots">
              {exported.missing_shots.map((missing) => (
                <li key={`${missing.still_image_id}-${missing.shot_ordinal}`}>
                  {`シーン #${missing.still_image_ordinal}「${missing.still_image_name || "無題"}」のカット #${missing.shot_ordinal}`}
                </li>
              ))}
            </ul>
            <div className="vs-muted">
              「シーン・カット」の画面で、そのシーンの「未生成のカットを順に作る」から作れます。
            </div>
          </div>
        )}
        <div className="vs-row vs-mt-12">
          <button
            className="vs-btn"
            disabled={busy || !status?.ffmpeg_available}
            onClick={() => void (async () => {
              setBusy(true);
              setError(null);
              setSaved(null);
              try {
                const r = await api.exportProject(projectId, fps === null ? {} : { fps });
                setResult({ shot_count: r.shot_count, audio_included: r.audio_included, fps: r.fps });
                setExported(await api.getProjectExport(projectId));
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              } finally {
                setBusy(false);
              }
            })()}
          >
            {busy ? "書き出し中..." : exported?.exists ? "書き出し直す" : "書き出す"}
          </button>
          {/* 書き出した動画はアプリの中に残るので、画面を開き直しても取り出せる
              （「さっき押したかどうか」で消さない）。 */}
          {exported?.exists && (
            <button className="vs-btn ghost" disabled={saving} onClick={saveExported}>
              {saving ? "保存しています..." : "名前を付けて保存"}
            </button>
          )}
        </div>
        {exported?.exists && !result && (
          <div className="vs-muted vs-mt-8">
            書き出した動画があります（{formatBytes(exported.size_bytes)}）。
            シーンの切り替えを変えたときは、書き出し直してください。
          </div>
        )}
        {/* 書き出したあとに作り直したカットがあれば、書き出した動画はもう古い。 */}
        {exported?.exists && exported.outdated && (
          <div className="vs-warn vs-block-reason">
            書き出したあとに作り直したカットがあります。反映するには書き出し直してください。
          </div>
        )}
        {/* 音声付き（MiniMax H3）のカットが1本でもあれば音が入る。 */}
        {result && (
          <div className="vs-muted vs-mt-8">
            {result.shot_count}カットを{result.fps} fps・
            {result.audio_included
              ? "音声付きで書き出しました。"
              : "音声なしで書き出しました（音声付きのカットがありません）。"}
          </div>
        )}
        {saved && <p className="vs-ok vs-mt-8">「{saved}」を保存しました。</p>}
      </div>

    </div>
  );
}

// ============================ 作品 ============================
