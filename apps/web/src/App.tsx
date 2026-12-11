import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as api from "./api";
import type { Project } from "./api";
import { EngineStatus } from "./EngineStatus";
import { SettingsDialog } from "./SettingsDialog";
import { SectionHead } from "./SectionHead";
import { useDeletion } from "./useDeletion";
import { useMissingModelNote, useRememberedSetting } from "./preferences";
import { AssetsTab } from "./screens/AssetsTab";
import { CharactersTab } from "./screens/CharactersTab";
import { ExportTab } from "./screens/ExportTab";
import { FlowTab } from "./screens/FlowTab";
import { rememberOpenFoldItem } from "./fold";
import { ScenesTab } from "./screens/ScenesTab";
import { SetupPanel } from "./screens/SetupPanel";
import { StillImagesTab } from "./screens/StillImagesTab";

// 最後に開いていた作品。次に起動したときも同じ作品から続けられるようにする。
const LAST_PROJECT_KEY = "chotto-sashie.last-project";

type Tab = "project" | "materials" | "stillImages" | "scenes" | "flow" | "export";

// 作業の並び。サイドバーのメニューと本文はこの一覧を共有する。
const WORK_SECTIONS: { key: Tab; label: string; videoOnly?: boolean }[] = [
  // 作品を選ぶ・作るところが出発点。ここで選んだ作品に対して以降の作業が続く。
  { key: "project", label: "作品" },
  // 登場人物・背景・小物は順番に作るものではないので1つにまとめ、中のタブで行き来する。
  { key: "materials", label: "素材作成" },
  // ここまでが挿絵づくりと動画づくりで共通。静止画が挿絵としての完成品になる。
  { key: "stillImages", label: "静止画" },
  // ここから先は動画を作る作品だけで使う。
  { key: "scenes", label: "シーン・カット", videoOnly: true },
  // 1シーンずつ作る画面では作品全体が見えないので、静止画とカットを1本の線で並べて見渡す。
  { key: "flow", label: "全体の流れ", videoOnly: true },
  { key: "export", label: "書き出し", videoOnly: true },
];

type MaterialTab = "characters" | "backgrounds" | "props";

const MATERIAL_TABS: { key: MaterialTab; label: string }[] = [
  { key: "characters", label: "登場人物" },
  { key: "backgrounds", label: "背景" },
  { key: "props", label: "小物" },
];

/**
 * 素材作成: 登場人物・背景・小物をタブで行き来しながら作る。
 *
 * 3つとも常に描いたままにし、見えているタブだけを切り替える。描き直すと、入力中の欄と
 * 進み具合の表示が消え、背景の生成を始めてから人物へ移る、といった並行の作業ができない
 * （生成そのものはGPUの順番待ちに入り、1件ずつ処理される）。
 */
function MaterialsWorkspace({ projectId, hidden }: { projectId: string; hidden: boolean }) {
  const [materialTab, setMaterialTab] = useState<MaterialTab>("characters");
  // 小物は、背景のバリエーションと立ち絵の変更で選ぶ材料になる。
  // 別タブを描いたままにするので、小物が変わったことを知らせて読み直してもらう。
  const [propsRevision, setPropsRevision] = useState(0);
  const bumpPropsRevision = useCallback(() => setPropsRevision((value) => value + 1), []);

  return (
    <div hidden={hidden}>
      {/* 下へ送っても切り替えられるよう、タブは上に留めておく。 */}
      <div className="vs-tabs vs-sticky-tabs" role="tablist" aria-label="作る素材">
        {MATERIAL_TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            id={`material-tab-${item.key}`}
            aria-selected={materialTab === item.key}
            aria-controls={`material-panel-${item.key}`}
            className={`vs-tab ${materialTab === item.key ? "active" : ""}`}
            onClick={() => setMaterialTab(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id="material-panel-characters"
        aria-labelledby="material-tab-characters"
        hidden={materialTab !== "characters"}
      >
        <CharactersTab projectId={projectId} propsRevision={propsRevision} />
      </div>
      <div
        role="tabpanel"
        id="material-panel-backgrounds"
        aria-labelledby="material-tab-backgrounds"
        hidden={materialTab !== "backgrounds"}
      >
        <AssetsTab
          projectId={projectId}
          kind="background-assets"
          title="背景"
          propsRevision={propsRevision}
        />
      </div>
      <div
        role="tabpanel"
        id="material-panel-props"
        aria-labelledby="material-tab-props"
        hidden={materialTab !== "props"}
      >
        <AssetsTab projectId={projectId} kind="prop-assets" title="小物" onChanged={bumpPropsRevision} />
      </div>
    </div>
  );
}

function ProjectWorkspace({
  project,
  tab,
  onProjectChanged,
  onNavigate,
}: {
  project: Project;
  tab: Tab;
  /** 別の作業の画面へ移る（全体の流れから、押したシーンを開くとき）。 */
  onNavigate: (tab: Tab) => void;
  /** 作業の画面で作品の設定を変えたとき。 */
  onProjectChanged: (updated: Project) => void;
}) {
  return (
    <div>
      {/* 素材作成は、ほかの画面を開いている間も描いたままにする。静止画を見に行って
          戻っても、生成の進み具合と入力中の内容がそのまま残る。 */}
      <MaterialsWorkspace projectId={project.id} hidden={tab !== "materials"} />
      {tab === "stillImages" && <StillImagesTab projectId={project.id} projectName={project.name} />}
      {tab === "scenes" && <ScenesTab project={project} />}
      {tab === "flow" && (
        <FlowTab
          project={project}
          onOpenScene={(stillImageId) => {
            // 「シーン・カット」は開いていたシーンを覚えている。そこへ書いてから移ると、そのシーンが開く。
            rememberOpenFoldItem("scene", project.id, stillImageId);
            onNavigate("scenes");
          }}
        />
      )}
      {tab === "export" && <ExportTab project={project} onProjectChanged={onProjectChanged} />}
    </div>
  );
}

// ============================ ルート ============================

/** デスクトップ版が起動時に知らせてきた事情（ポートの取り合いなど）。 */
const startupError =
  (window as unknown as { __CHOTTO_SASHIE_STARTUP_ERROR__?: string }).__CHOTTO_SASHIE_STARTUP_ERROR__ ??
  null;

export function App() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [selected, setSelected] = useState<Project | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 初回セットアップが未完了ならウィザードを出す。完了後は制作画面のみ。
  const [setupCompleted, setSetupCompleted] = useState<boolean | null>(null);
  // 完了印はあるのに、この端末では設定どおりに動かせない事情。ウィザードへ戻す理由として出す。
  const [environmentGap, setEnvironmentGap] = useState<string | null>(null);
  // 動画も作る設定か。挿絵だけなら、シーン・カットと書き出しのメニューを出さない。
  const [videoEnabled, setVideoEnabled] = useState(true);
  const deletion = useDeletion(setError);
  // 下の欄で編集中の作品名と画風。選び直すたびにその作品の値へ戻す。
  // 新しい作品のときは空から始め、同じ欄をそのまま作成に使う。
  const [name, setName] = useState("");
  const [style, setStyle] = useState("");
  // 動画の作り方。新しい作品は、この端末で前に選んだ作り方（おすすめ設定を含む）から始める。
  const [rememberedEngine, setRememberedEngine] = useRememberedSetting("video_engine");
  const [engineDraft, setEngineDraft] = useState<api.VideoEngine | null>(null);
  const videoEngine = engineDraft ?? selected?.video_engine ?? rememberedEngine;
  const engineNote = useMissingModelNote(
    "video_engine",
    Object.fromEntries(api.VIDEO_ENGINES.map((option) => [option.id, option.label])),
    videoEngine,
  );
  // 新しいカットの長さ（秒）。打っている途中の値も持てるよう文字で持つ。
  const [shotSeconds, setShotSeconds] = useState("5");
  const shotSecondsValue = Number(shotSeconds);
  const shotSecondsValid =
    shotSeconds.trim() !== "" &&
    Number.isFinite(shotSecondsValue) &&
    shotSecondsValue > 0 &&
    shotSecondsValue <= api.SHOT_DURATION_SECONDS_MAX;
  const [saving, setSaving] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // どの作業を開いているか。サイドバーのメニューと本文で共有する。
  // どの作品を扱うかを決めてから作業へ入る流れなので、最初は「作品」を開く。
  const [tab, setTab] = useState<Tab>("project");

  const refreshSetupState = useCallback(async () => {
    try {
      const config = await api.getSetupConfig();
      setVideoEnabled(config.video_enabled ?? true);
      if (!config.setup_completed) {
        setSetupCompleted(false);
        setEnvironmentGap(null);
        return;
      }
      // 完了印は「どこかで一度ウィザードを終えた」という記録でしかない。保存先を
      // 別の環境から引き継ぐと、この端末に無いComfyUIを指したまま完了扱いになり、
      // 生成しようとして初めて壊れていることが分かる。専用ComfyUIを使う設定なら、
      // 実体がこの端末にあるかまで見てから本編へ入れる。
      if (config.mode === "existing_comfyui") {
        setSetupCompleted(true);
        setEnvironmentGap(null);
        return;
      }
      const comfyui = await api.getComfyuiStatus();
      setSetupCompleted(comfyui.provisioned);
      setEnvironmentGap(
        comfyui.provisioned
          ? null
          : "保存先にあった設定を読み込みましたが、この端末には専用ComfyUIがありません。" +
            "内容を確かめて、「ComfyUI本体の準備」から用意してください。",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSetupCompleted(false);
    }
  }, []);

  const reload = useCallback(async () => {
    try {
      const list = await api.listProjects();
      setProjects(list);
      // 前回開いていた作品があればそれを開く（毎回選び直させない）。
      setSelected((current) => {
        if (current) return list.find((item) => item.id === current.id) ?? list[0] ?? null;
        const remembered = window.localStorage.getItem(LAST_PROJECT_KEY);
        return list.find((item) => item.id === remembered) ?? list[0] ?? null;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  /** 下の欄の内容を保存する。既存の作品なら更新、新しい作品なら作成して選ぶ。 */
  const saveProject = useCallback(async () => {
    const trimmedName = name.trim();
    if (!trimmedName || !shotSecondsValid) return;
    setSaving(true);
    try {
      const videoSettings = { video_engine: videoEngine, shot_duration_seconds: shotSecondsValue };
      // 選んだ作り方は次に作る作品の初期値にもする（必要なモデルの確認もこの値で行う）。
      if (videoEngine !== rememberedEngine) setRememberedEngine(videoEngine);
      if (selected) {
        const updated = await api.updateProject(selected.id, {
          name: trimmedName,
          illustration_style: style.trim(),
          ...videoSettings,
        });
        setProjects((list) => list.map((p) => (p.id === updated.id ? updated : p)));
        setSelected(updated);
        // 保存した値（前後の空白を除いたもの）を欄に出し直す。
        setName(updated.name);
        setStyle(updated.illustration_style);
        setEngineDraft(null);
        setShotSeconds(String(updated.shot_duration_seconds));
      } else {
        const created = await api.createProject({
          name: trimmedName,
          illustration_style: style.trim(),
          ...videoSettings,
        });
        setProjects(await api.listProjects());
        setSelected(created);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }, [
    name,
    selected,
    style,
    videoEngine,
    rememberedEngine,
    setRememberedEngine,
    shotSecondsValue,
    shotSecondsValid,
  ]);

  useEffect(() => {
    void refreshSetupState();
  }, [refreshSetupState]);

  useEffect(() => {
    if (setupCompleted) void reload();
  }, [setupCompleted, reload]);

  // 欄へ読み込んだ作品。同じ作品のほかの設定（書き出しの切り替え効果など）が変わった
  // だけなら、編集中の作品名と画風を保存済みの値へ戻さない。
  const loadedProjectId = useRef<string | null>(null);
  useEffect(() => {
    if (selected) window.localStorage.setItem(LAST_PROJECT_KEY, selected.id);
    const id = selected?.id ?? null;
    if (id === loadedProjectId.current) return;
    loadedProjectId.current = id;
    setName(selected?.name ?? "");
    setStyle(selected?.illustration_style ?? "");
    setEngineDraft(null);
    setShotSeconds(String(selected?.shot_duration_seconds ?? 5));
  }, [selected]);

  /** 作業の画面で変えた作品の設定を、一覧と選択中の作品へ反映する。 */
  const applyProjectChange = useCallback((updated: Project) => {
    setProjects((list) => list.map((p) => (p.id === updated.id ? updated : p)));
    setSelected(updated);
  }, []);

  // 作品が無ければ、まず作品を作るところから始めてもらう。
  useEffect(() => {
    if (setupCompleted && selected === null) setTab("project");
  }, [setupCompleted, selected]);

  // 出さないことにした画面を開いたままにしない（設定を変えた直後など）。
  const sections = useMemo(
    () => WORK_SECTIONS.filter((section) => videoEnabled || !section.videoOnly),
    [videoEnabled],
  );
  useEffect(() => {
    if (!sections.some((section) => section.key === tab)) setTab("stillImages");
  }, [sections, tab]);

  if (setupCompleted === null) {
    return (
      <div className="vs-shell">
        <div className="vs-muted">読み込んでいます...</div>
      </div>
    );
  }

  if (!setupCompleted) {
    return (
      <div className="vs-shell">
        <div className="vs-head">
          <div>
            <h1>ちょっと挿絵のセットアップ</h1>
            <p className="vs-tagline">物語の挿絵と、その先の数秒を。ぜんぶ、このPCの中だけで。</p>
          </div>
        </div>
        <p className="vs-muted vs-mb-18">
          上から順に進めれば準備が整います。
        </p>
        {environmentGap && (
          <div className="vs-note warn vs-mb-14">
            <strong>この端末での準備が残っています</strong>
            <div>{environmentGap}</div>
          </div>
        )}
        {error && <div className="vs-error">{error}</div>}
        <SetupPanel wizard onCompleted={refreshSetupState} />
      </div>
    );
  }

  return (
    <div className="vs-app">
      {/* 作業の行き先と、いまの生成エンジンの状態を左端にまとめる。 */}
      <aside className="vs-sidebar">
        <div className="vs-brand">ちょっと挿絵</div>
        <nav aria-label="アプリ内メニュー">
          {sections.map((section, index) => (
            <button
              key={section.key}
              type="button"
              className={`vs-nav-item ${tab === section.key ? "active" : ""}`}
              // 作品が無いときでも「作品」へは行ける（そこで作るため）。
              disabled={!selected && section.key !== "project"}
              onClick={() => setTab(section.key)}
            >
              <span>{String(index + 1).padStart(2, "0")}</span>
              {section.label}
            </button>
          ))}
        </nav>
        <EngineStatus />
        <button className="vs-btn ghost vs-sidebar-settings" onClick={() => setSettingsOpen(true)}>
          ⚙️ 設定を確認・変更
        </button>
        <p className="vs-privacy-note">画像と設定は、このPCの中で処理されます。</p>
      </aside>

      <main className="vs-main">
      {/* アプリ名は左端に出ているので、ここでは繰り返さず作品名から始める。 */}

      {/* 起動時に別のAPIと取り違えた等、アプリ本体が知らせたい事情。 */}
      {startupError && <div className="vs-error">{startupError}</div>}
      {error && <div className="vs-error">{error}</div>}

      {(
        <div>
          {/* どの作品を扱っているかは常に見えるようにし、編集は「作品」画面へ集約する。 */}
          <div className="vs-project-context">
            <span className="vs-muted">作品</span>
            <strong>{selected?.name ?? "（新しい作品）"}</strong>
            {selected && (
              <span className="vs-muted">画風: {selected.illustration_style || "未設定"}</span>
            )}
            {tab !== "project" && (
              <button className="vs-btn ghost" onClick={() => setTab("project")}>
                作品を切り替える・設定
              </button>
            )}
          </div>

          {tab === "project" && (
          <div className="vs-card vs-project-bar">
            <SectionHead title="作品" />
            <p className="vs-muted">
              作品を選ぶと、その作品の登場人物・背景・小物を作り、組み合わせて静止画にできます。
              {videoEnabled && "作った静止画は、シーンとしてカットを足せば動画にできます。"}
            </p>

            {/* 作品を選ぶ。1件でも隠さない（切り替えられることが分かるようにする）。
                最後の1枠は必ず「＋ 新しい作品」で、既存の作品と見た目で区別する。 */}
            <div className="vs-project-list">
              {projects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`vs-project-item ${selected?.id === p.id ? "selected" : ""}`}
                  onClick={() => setSelected(p)}
                >
                  <strong>{p.name}</strong>
                  <span className="vs-muted">{p.illustration_style || "画風は未設定"}</span>
                  {selected?.id === p.id && <span className="vs-status ok">選択中</span>}
                </button>
              ))}
              {/* 何も選んでいない状態＝新しい作品を入力中。別の印は持たない。 */}
              <button
                type="button"
                className={`vs-project-item add ${selected ? "" : "selected"}`}
                onClick={() => setSelected(null)}
              >
                <strong>＋ 新しい作品</strong>
                <span className="vs-muted">名前と画風を決めて作ります</span>
                {!selected && <span className="vs-status ok">入力中</span>}
              </button>
            </div>

            {/* 下の欄は、いま選んでいる枠のもの。既存なら更新、新しい作品なら作成。 */}
            <div className="vs-project-settings">
              <h3>{selected ? `選択中の作品「${selected.name}」` : "新しい作品"}</h3>
              <div className="vs-field">
                <label>作品名</label>
                <input
                  className="vs-input"
                  placeholder="作品名"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="vs-field vs-project-style">
                <label>この作品全体の画風</label>
                <span className="vs-muted">
                  人物・背景・小物・静止画に共通する画風です。変えると、次に作るものから反映されます。
                </span>
                <input
                  className="vs-input"
                  value={style}
                  onChange={(e) => setStyle(e.target.value)}
                  placeholder="例: 落ち着いた色合いのイラスト、やわらかな光、繊細な描き込み"
                />
              </div>
              {/* 動画の作り方は1つの作品の中ではまず変えないので、作品で決めておく。
                  カットごとに変えたいときは、カットの設定の奥で変えられる。 */}
              {videoEnabled && (
                <div className="vs-project-video">
                  <div className="vs-field">
                    <label>動画の作り方</label>
                    <select
                      className="vs-select"
                      value={videoEngine}
                      onChange={(e) => setEngineDraft(e.target.value as api.VideoEngine)}
                    >
                      {api.VIDEO_ENGINES.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <span className="vs-muted">
                      {`${api.VIDEO_ENGINES.find((option) => option.id === videoEngine)?.note}。この作品のカットはこの作り方で作ります。`}
                    </span>
                    {engineNote && <div className="vs-note warn">{engineNote}</div>}
                  </div>
                  <div className="vs-field">
                    <label>新しいカットの長さ（秒）</label>
                    <input
                      className="vs-input vs-input-seconds"
                      type="number"
                      min={0.5}
                      max={api.SHOT_DURATION_SECONDS_MAX}
                      step={0.5}
                      value={shotSeconds}
                      onChange={(e) => setShotSeconds(e.target.value)}
                    />
                    <span className="vs-muted">
                      カットを追加したときの長さです。カットごとに変えられます。
                    </span>
                    {!shotSecondsValid && (
                      <div className="vs-warn vs-block-reason">
                        0より大きく、{api.SHOT_DURATION_SECONDS_MAX}秒以下で入れてください。
                      </div>
                    )}
                  </div>
                </div>
              )}
              <div className="vs-row vs-project-actions">
                <button
                  className="vs-btn"
                  disabled={saving || !name.trim() || !shotSecondsValid}
                  onClick={() => void saveProject()}
                >
                  {saving ? "保存中..." : selected ? "この内容で更新" : "この内容で作成"}
                </button>
                {selected && (
                  <button
                    className="vs-btn danger"
                    onClick={() => void deletion.ask(async () => {
                      const preview = await api.getProjectDeletionPreview(selected.id);
                      const items: string[] = [];
                      if (preview.character_count) items.push(`登場人物 ${preview.character_count}人`);
                      if (preview.background_count) items.push(`背景 ${preview.background_count}件`);
                      if (preview.prop_count) items.push(`小物 ${preview.prop_count}件`);
                      if (preview.still_image_count) items.push(`静止画 ${preview.still_image_count}件`);
                      if (preview.shot_count) items.push(`カット ${preview.shot_count}件`);
                      if (preview.video_count) {
                        items.push(`生成済みの動画 ${preview.video_count}件`);
                      }
                      return {
                        title: `作品「${preview.name}」を削除しますか？`,
                        lead: `「${preview.name}」と、その中で作ったものをすべて削除します。元には戻せません。`,
                        items,
                        // 何が残るのかを言っておく。成果物まで消えると思うと消せなくなる。
                        note:
                          "「名前を付けて保存」で取り出した画像・動画は残ります。"
                          + "削除するのはこのアプリの保存領域だけで、既存のComfyUIや参照中のモデルフォルダには触れません。",
                        perform: async () => {
                          await api.deleteProject(selected.id);
                          const list = await api.listProjects();
                          setProjects(list);
                          setSelected(list[0] ?? null);
                        },
                      };
                    })}
                  >
                    この作品を削除
                  </button>
                )}
              </div>
            </div>

            {/* 制作へ進む口。新しい作品は、作成するまで押せない。 */}
            <div className="vs-project-start">
              <button className="vs-btn" disabled={!selected} onClick={() => setTab("materials")}>
                この作品の制作を始める →
              </button>
              {!selected && (
                <span className="vs-muted">
                  先に「この内容で作成」を押すと、この作品の制作へ進めます。
                </span>
              )}
            </div>
          </div>
          )}


          {/* 作品を開いている間は、「作品」画面にいても作業の画面を描いたままにする
              （素材作成の進み具合を残すため）。作品を切り替えたら作り直す。 */}
          {selected ? (
            <ProjectWorkspace
              key={selected.id}
              project={selected}
              tab={tab}
              onProjectChanged={applyProjectChange}
              onNavigate={setTab}
            />
          ) : (
            tab !== "project" && (
              <div className="vs-card vs-muted">まず「作品」で作品を作成してください。</div>
            )
          )}
        </div>
      )}
      </main>
      {deletion.dialog}
      {settingsOpen && (
        <SettingsDialog
          onClose={() => setSettingsOpen(false)}
          onReconfigure={async () => {
            setSettingsOpen(false);
            await refreshSetupState();
          }}
        />
      )}
    </div>
  );
}
