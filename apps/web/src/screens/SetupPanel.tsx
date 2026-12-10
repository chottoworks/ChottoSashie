import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "../api";
import { HardwarePanel } from "../HardwarePanel";
import { LocationSettings } from "../LocationSettings";
import { SectionHead } from "../SectionHead";
import { formatBytes } from "../format";
import { usePreferences } from "../preferences";
import { useJobRunner } from "../jobs";
import { Progress, StatusPill, SubStep } from "../parts";

export function SetupPanel({
  wizard = false,
  onCompleted,
}: {
  wizard?: boolean;
  onCompleted?: () => void | Promise<void>;
}) {
  const [config, setConfig] = useState<api.SetupConfig | null>(null);
  const [status, setStatus] = useState<api.SetupStatus | null>(null);
  const [requirements, setRequirements] = useState<api.RequirementsReport | null>(null);
  const [runtime, setRuntime] = useState<api.ManagedRuntimeStatus | null>(null);
  const [plan, setPlan] = useState<api.ModelPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 必要環境の確認だけは、押した場所のすぐ下に結果と対処を出したいので分けて持つ。
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [planBusy, setPlanBusy] = useState(false);

  const [comfyui, setComfyui] = useState<api.ComfyUIStatus | null>(null);
  // 動作要件の判定は、この端末を調べた結果から取る（HardwarePanel が渡してくる）。
  const [hardware, setHardware] = useState<api.HardwareReport | null>(null);
  const [acceptBelowMinimum, setAcceptBelowMinimum] = useState(false);
  // 利用条件に同意したまとまり（例: minimax_h3）。
  const [acceptedLicenses, setAcceptedLicenses] = useState<Record<string, boolean>>({});
  const { preferences, reload: reloadPreferences } = usePreferences();
  // 何も無い環境から始める人が多いので、既定はアプリが一式を用意する方にする。
  const [mode, setMode] = useState<api.SetupMode>("managed_dedicated");
  // 既存のComfyUIを選んだときの初めの値は、ComfyUIの既定の番号。
  const [baseUrl, setBaseUrl] = useState("http://127.0.0.1:8188");
  const [port, setPort] = useState(8199);
  const [externalRoots, setExternalRoots] = useState("");
  const [comfyPath, setComfyPath] = useState("");
  const [pythonPath, setPythonPath] = useState("");
  // 不足モデルの取得先。空文字は共有フォルダ。
  const [downloadRoot, setDownloadRoot] = useState("");
  // 既定は共有フォルダのComfyUIを使う。既存インストールの流用は明示的な選択にする。
  const [reuseExisting, setReuseExisting] = useState(false);
  // 動画も作るか。切ると、シーン・カット・書き出しの画面と、動画用モデルの取得が省かれる。
  const [videoEnabled, setVideoEnabled] = useState(true);

  const download = useJobRunner();
  const provision = useJobRunner();
  // 足りない道具（書き出しに使うしくみなど）をアプリが用意する処理。
  const tooling = useJobRunner();
  // 用意の失敗は、押したボタンの隣に出す。画面上端のエラー欄だけだと、
  // ここから300行以上離れていて見えず、「押しても何も起きない」に見える。
  const [toolError, setToolError] = useState<{ id: string; message: string } | null>(null);

  const reload = useCallback(async () => {
    try {
      const c = await api.getSetupConfig();
      setConfig(c);
      // まだ接続方式を保存していないうちは、記録上のモードは仮の値なので出さない。
      const effectiveMode = c.configured ? c.mode : "managed_dedicated";
      setMode(effectiveMode);
      if (c.base_url) setBaseUrl(c.base_url);
      setPort(c.port);
      setExternalRoots(c.external_model_roots.join("\n"));
      setDownloadRoot(c.model_download_root ?? "");
      setVideoEnabled(c.video_enabled ?? true);
      setStatus(await api.getSetupStatus());
      const comfy = await api.getComfyuiStatus();
      setComfyui(comfy);
      // 共有フォルダの本体は設定に書かず、アプリが自分で見つける。ここで扱うのは
      // 利用者が指定した「既存インストールの流用」だけ。
      const borrowed = Boolean(c.comfyui_path) && comfy.source === "existing";
      setReuseExisting(borrowed);
      setComfyPath(borrowed ? c.comfyui_path : "");
      setPythonPath(borrowed ? c.python_path : "");
      // すでに動いていることもあるので、起動状態は画面を開いた時点で読んでおく
      // （押す必要のない「起動」を残さない）。
      setRuntime(await api.getRuntimeStatus());
      // 専用環境モードのときは、確認前でも不足量が分かるように取得計画を読んでおく。
      setPlan(effectiveMode === "existing_comfyui" ? null : await api.getModelPlan());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function guarded(fn: () => Promise<void>) {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function save() {
    setError(null);
    try {
      await api.putSetupConfig({
        mode,
        base_url: baseUrl,
        port,
        // 流用を選んでいないときは空にする。共有フォルダの本体はアプリが自分で
        // 見つけるため、場所を書き写しておく必要はない。
        comfyui_path: reuseExisting ? comfyPath.trim() : "",
        python_path: reuseExisting ? pythonPath.trim() : "",
        external_model_roots: externalRoots
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        // 既存フォルダへ書き足すのは、この画面で明示的に選んだときだけ。
        model_download_root: mode === "managed_external_models" ? downloadRoot.trim() : "",
        video_enabled: videoEnabled,
      });
      // 設定が変わると充足状況も変わるため、確認結果はいったん捨てる。
      setRequirements(null);
      setCheckError(null);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  /** 必要環境の確認。接続できないときは対処へ誘導したいので、結果をこの場に出す。 */
  const checkRequirements = useCallback(async () => {
    setChecking(true);
    setCheckError(null);
    try {
      setRequirements(await api.getRequirements());
    } catch (e) {
      setRequirements(null);
      setCheckError(e instanceof Error ? e.message : String(e));
    } finally {
      setChecking(false);
    }
  }, []);

  // 確認はComfyUIに聞いて行うので、聞ける状態になったら自動で始める（押させない）。
  // 既存のComfyUIをそのまま使う設定では、設定を保存した（読み込んだ）時点で聞く。
  // 専用ComfyUIでは、起動して応答するようになった時点で聞く——止まっている間に聞いても
  // 「接続できません」になるだけで、何が足りないのかは分からない。
  // 設定を保存し直したとき（接続先や「動画も作るか」が変わる）も、聞き直す。
  const engineReachable = runtime?.reachable === true;
  const savedMode = config?.configured ? config.mode : null;
  const canCheckNow =
    savedMode === "existing_comfyui" || (savedMode !== null && engineReachable);
  const checkKey = canCheckNow
    ? `${config?.resolved_base_url}|${config?.updated_at ?? ""}`
    : null;
  useEffect(() => {
    if (checkKey !== null) void checkRequirements();
  }, [checkKey, checkRequirements]);

  /** モデルを取り終えたら、結果を新しくする（専用ComfyUIが動いているときだけ聞ける）。 */
  const recheckIfReachable = useCallback(async () => {
    const current = await api.getRuntimeStatus().catch(() => null);
    if (current) setRuntime(current);
    if (current?.reachable) await checkRequirements();
  }, [checkRequirements]);

  // 起動を押しても、応答するまでは state が "starting" のまま。誰も見に行かないと
  // 進捗が出ないまま止まったように見える。起動が済んだあとも、アプリの外で止められた
  // ことに気づけるよう追い続ける（読み込み中は短く、それ以外は控えめに）。
  // この画面を閉じれば止まるので、制作中は動かない。
  const runtimeStarting = runtime?.state === "starting";
  // 押した瞬間に表示が変わらないと、効いたのかどうか分からない。応答を待たずに
  // 切り替えるため、要求を出している間だけ覚えておく。
  const [runtimeAction, setRuntimeAction] = useState<"start" | "stop" | null>(null);
  useEffect(() => {
    if (mode === "existing_comfyui") return;
    const timer = window.setInterval(
      () => {
        void api.getRuntimeStatus().then(setRuntime).catch(() => undefined);
      },
      runtimeStarting ? 2000 : 10000,
    );
    return () => window.clearInterval(timer);
  }, [mode, runtimeStarting]);

  // 使うモデルが変わる設定（動画の作り方・人物候補の生成モデル）が変わると、
  // 既定で取得するものと確かめるものも変わる。おすすめの適用や切り替えのあとに読み直す。
  const modelSettingsKey = `${preferences.video_engine}/${preferences.candidate_precision}`;
  const firstModelSettings = useRef(true);
  useEffect(() => {
    if (firstModelSettings.current) {
      firstModelSettings.current = false;
      return;
    }
    if (mode === "existing_comfyui") return;
    void api.getModelPlan().then(setPlan).catch(() => undefined);
    void recheckIfReachable();
    // 設定が変わったときだけ読み直す（mode や関数の作り直しでは読まない）。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelSettingsKey]);

  const runDownload = (request: api.ModelDownloadRequest) =>
    void download.run(
      async () => {
        const job = await api.startModelDownload(request);
        return { job_id: job.id };
      },
      async () => {
        setPlan(await api.getModelPlan());
        await recheckIfReachable();
      },
      setError,
    );

  /** 使う設定を、同じ項目のほかの選択肢へ切り替える（利用条件に同意しない人のため）。 */
  const switchSetting = (group: api.ModelPlanGroup) =>
    void guarded(async () => {
      await api.putPreferences({ [group.setting_key]: group.setting_value } as Partial<api.Preferences>);
      await reloadPreferences();
    });

  const renderLicenseNotice = (id: string, alternatives: api.ModelPlanGroup[]) => {
    const notice = licenseNotice(id);
    if (!notice) return null;
    return (
      <div key={id} className="vs-note warn">
        <strong>{notice.title_ja}</strong>
        <ul className="vs-license-points">
          {notice.points_ja.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
        <div className="vs-muted">{notice.note_ja}</div>
        <div>
          <a href={notice.url} target="_blank" rel="noreferrer">
            {notice.license_name}（原文）
          </a>
        </div>
        <label className="vs-accept">
          <input
            type="checkbox"
            checked={acceptedLicenses[id] === true}
            onChange={(e) => setAcceptedLicenses((current) => ({ ...current, [id]: e.target.checked }))}
          />
          {notice.consent_ja}
        </label>
        {alternatives.length > 0 && (
          <div className="vs-row">
            <span className="vs-muted">同意しない場合は、ほかの選択肢で作れます。</span>
            {alternatives.map((other) => (
              <button
                key={other.id}
                className="vs-btn ghost"
                disabled={download.running}
                onClick={() => switchSetting(other)}
              >
                {other.display_name}を使う
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  const refreshPlan = useCallback(async () => {
    setPlanBusy(true);
    try {
      await guarded(async () => setPlan(await api.getModelPlan()));
    } finally {
      setPlanBusy(false);
    }
  }, []);

  // ComfyUIの取得・展開。不足ノードの説明のそばと、対処手順の両方から呼ぶ。
  // 入れ替えの前に生成エンジンは停止されるので、起動状態も読み直す
  // （「起動中」の表示が残ったままにならないように）。
  const startProvision = () =>
    void provision.run(
      async () => {
        const job = await api.provisionComfyui();
        return { job_id: job.id };
      },
      async () => {
        setComfyui(await api.getComfyuiStatus());
        setRuntime(await api.getRuntimeStatus());
      },
      setError,
    );

  // ComfyUIの外で動く道具を用意する。終わったら確認をやり直し、揃ったことを画面へ出す。
  const startToolProvision = (toolId: string) =>
    void tooling.run(
      async () => {
        const job = await api.provisionTool(toolId);
        return { job_id: job.id };
      },
      checkRequirements,
      (value) => setToolError(value === null ? null : { id: toolId, message: value }),
      toolId,
    );

  const isManaged = mode !== "existing_comfyui";

  const comfyReady = !isManaged || comfyui?.provisioned === true;
  // 入っているComfyUIが古いと、新しいモデルのノードが無く「不足ノード」になる。
  const comfyOutdated = comfyui?.update_available === true;
  // ComfyUI本体はアプリの持ち物。借用中でなければ準備・更新できる。
  const comfySource = comfyui?.source ?? "";
  const canProvision = comfyui?.provisioned !== true || comfyui?.can_update === true;
  // 任意の機能（MiniMax H3）の取得は、必須が揃ったあとでも辿り着けるようにする。
  const optionalPending =
    requirements?.capabilities.some((cap) => cap.optional && !cap.ready) === true;
  // 今の設定で使わないモデル（ほかの選択肢のもの）は、必須の準備状況と混ぜない。
  const requiredComponents = plan?.components.filter((c) => !c.optional) ?? [];
  const missingModels = requiredComponents.filter((c) => !api.isModelReady(c.state));
  const readyModels = requiredComponents.filter((c) => api.isModelReady(c.state));
  const groupComponents = (id: string) => plan?.components.filter((c) => c.group === id) ?? [];
  const groupReady = (id: string) => groupComponents(id).every((c) => api.isModelReady(c.state));
  const groupMissingBytes = (id: string) =>
    groupComponents(id).reduce((sum, c) => sum + (api.isModelReady(c.state) ? 0 : c.download_bytes), 0);
  const visibleGroups = (plan?.groups ?? []).filter((group) => groupComponents(group.id).length > 0);
  const defaultGroups = visibleGroups.filter((group) => group.default);
  const extraGroups = visibleGroups.filter((group) => !group.default);
  const modelsReady = plan !== null && plan.required_download_bytes === 0;
  const allModelsReady = plan !== null && plan.all_download_bytes === 0;
  const requirementsReady = requirements?.ready === true;
  const canComplete = Boolean(config?.configured) && requirementsReady;

  // 手順の番号は、その手順に固定で持たせる。描画のたびに並び順で振り直すと、
  // 判定材料が遅れて届いた手順が現れた瞬間に、同じ番号が別の作業を指してしまう。
  const showComfyStep = isManaged;
  // 利用条件に制限があるまとまりは、取得を押す前に条件を読ませる。取得済みなら聞かない。
  const licenseNotice = (id: string) =>
    groupReady(id) ? undefined : plan?.license_notices?.[id];
  const licensesAccepted = (ids: string[]) =>
    ids.every((id) => !licenseNotice(id) || acceptedLicenses[id] === true);
  // 判定できなかったときは満たしていない扱いにしない（当てずっぽうで止めない）。
  const belowMinimum =
    hardware?.recommendation.requirements.known === true
    && !hardware.recommendation.requirements.meets_minimum;
  const showModelStep = isManaged;
  // 用意することが残っているか。この段の見出しと、対処一覧の表示条件に同じものを使う。
  const preparationPending = !requirementsReady || comfyOutdated || optionalPending;

  let stepNumber = 1;
  // 保存先はいちばん最初に決める。あとから変えられるが、作品を作り始めてからだと
  // 移す手間がかかる。デスクトップ版でだけ選べる（ブラウザでは変えられない）。
  const locationStep = api.isDesktop() ? stepNumber++ : 0;
  const purposeStep = stepNumber++;
  // この端末に何ができるかは、モデルの取得や生成方法を決める前に知っておきたい。
  const hardwareStep = stepNumber++;
  const configStep = stepNumber++;
  // 環境を作る段と、作った環境を確かめる段は分ける。同じ段に混ぜると、まだ本体が
  // 無い時点の「確認する」が何を意味するのか分からなくなる。
  // 確かめるにはComfyUIが動いている必要があるので、用意の最後の手順として同じ段に置く。
  const prepareStep = stepNumber++;
  const doneStep = stepNumber++;

  /** 「動画も作る」の切り替え。設定を保存する前でも選べるよう、その場で記録する。 */
  const changeVideoEnabled = async (next: boolean) => {
    setVideoEnabled(next);
    setError(null);
    try {
      // 接続方式をまだ保存していない段階では書き込む行が無いので何も起きない。
      // そのときは接続方式の保存時に、この選択が一緒に書き込まれる。
      await api.putVideoEnabled(next);
      await reload();
      if (onCompleted) await onCompleted();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div>
      {error && <div className="vs-error">{error}</div>}

      {locationStep > 0 && (
        <div className="vs-card">
          <SectionHead step={locationStep} title="作品の保存先を決める" />
          <p className="vs-muted">
            このままで構いません。別のドライブへ置きたいときに変えます。
          </p>
          {/* ComfyUIとモデルの置き場所はここでは決めない。ComfyUIをどう使うかを
              決める前に置き場所だけ先に聞いても答えようがない（既存のものを使うなら
              関係が無い）。専用ComfyUIを選んだときの詳細設定で変えられる。 */}
          <LocationSettings section="data" />
        </div>
      )}

      <div className="vs-card">
        <SectionHead
          step={purposeStep}
          title="何を作りますか"
          actions={
            <>
              <StatusPill tone="ok">{videoEnabled ? "挿絵と動画" : "挿絵だけ"}</StatusPill>
            </>
          }
        />
        <p className="vs-muted">
          どちらでも、作品・登場人物・背景・小物から静止画を作るところまでは同じです。
          動画を作る場合だけ、その静止画を動かす「シーン・カット」と「書き出し」が増えます。
          あとから変えられます。
        </p>
        <div className="vs-mode-cards">
          <button
            type="button"
            className={`vs-mode-card ${videoEnabled ? "" : "active"}`}
            onClick={() => void changeVideoEnabled(false)}
          >
            <strong>挿絵だけ作る</strong>
            <span className="vs-muted">
              静止画までで完成します。動画用のモデル（数十GB）は取得しません。
            </span>
          </button>
          <button
            type="button"
            className={`vs-mode-card ${videoEnabled ? "active" : ""}`}
            onClick={() => void changeVideoEnabled(true)}
          >
            <strong>挿絵と動画を作る</strong>
            <span className="vs-muted">
              作った静止画を動かしてカットにし、1本の動画に書き出せます。
            </span>
          </button>
        </div>
      </div>

      <div className="vs-card">
        <SectionHead step={hardwareStep} title="この端末に合う設定を見る" />
        <p className="vs-muted">
          GPUのVRAMと世代、メモリの量で、動かせるモデルと生成方法、1枚あたりの待ち時間が変わります。
          調べた構成と、その構成で勧められる設定を出します。動画の作り方と人物候補の生成モデルは、
          選んでいなければこのおすすめを既定にし、モデルもおすすめに合わせて取得します。
        </p>
        <HardwarePanel videoEnabled={videoEnabled} onReport={setHardware} />
      </div>

      <div className="vs-card">
          <SectionHead
            step={configStep}
            title="ComfyUIの使い方を決める"
            actions={
              <>
                <StatusPill tone={config?.configured ? "ok" : "warn"}>
                  {config?.configured ? "保存済み" : "未保存"}
                </StatusPill>
              </>
            }
          />
          <p className="vs-muted">ComfyUIをどう使うかを選びます。設定後は各生成が自動的にこの接続先を使います。</p>
          <div className="vs-field">
            <label>モード</label>
            <select className="vs-select" value={mode} onChange={(e) => setMode(e.target.value as api.SetupMode)}>
              <option value="managed_dedicated">完全に専用の環境（モデルもアプリ管理）</option>
              <option value="managed_external_models">専用ComfyUIを起動し、既存モデルを参照する</option>
              <option value="existing_comfyui">既存のComfyUIをそのまま使う</option>
            </select>
          </div>
          {!isManaged && (
            <div className="vs-field">
              <label>接続先のアドレス</label>
              <input className="vs-input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
              <span className="vs-muted">
                ComfyUIの既定は 8188 番です（ComfyUI Desktop は 8000 番）。起動時に表示されるアドレスを入れてください。
              </span>
            </div>
          )}
          {isManaged && mode === "managed_external_models" && (
            <>
              <div className="vs-field">
                <label>既存モデルフォルダ（1行に1つ・読み取り専用で参照します）</label>
                <textarea
                  className="vs-textarea"
                  value={externalRoots}
                  onChange={(e) => setExternalRoots(e.target.value)}
                  placeholder={"例: C:\\ComfyUI\\models"}
                />
              </div>
              <div className="vs-field">
                <label>不足モデルの保存先</label>
                <select
                  className="vs-select"
                  value={downloadRoot}
                  onChange={(e) => setDownloadRoot(e.target.value)}
                >
                  <option value="">アプリの共有フォルダ（既存フォルダは変更しません）</option>
                  {externalRoots
                    .split("\n")
                    .map((s) => s.trim())
                    .filter(Boolean)
                    .map((root) => (
                      <option key={root} value={root}>
                        {root} に追加する
                      </option>
                    ))}
                </select>
                <p className="vs-muted">
                  {downloadRoot
                    ? "選んだ既存フォルダへ不足分を書き足します（種別のフォルダ名は既存の並びに合わせます）。同名のファイルがある場合は上書きしません。"
                    : "既存フォルダは読み取りのままにし、不足分は共有フォルダへ取得します。"}
                </p>
              </div>
            </>
          )}
          {isManaged && !reuseExisting && (
            <p className="vs-muted">
              アプリ専用のComfyUI（Python同梱）を用意して使います。既存のComfyUIには一切触れません。
            </p>
          )}
          {isManaged && (
            <details className="vs-collapse" open={reuseExisting}>
              <summary>詳細設定（上級者向け）</summary>
              <div className="vs-field vs-mt-10">
                <label>起動ポート</label>
                <input
                  className="vs-input"
                  type="number"
                  value={port}
                  onChange={(e) => setPort(Number(e.target.value))}
                />
              </div>
              <label style={{ cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={reuseExisting}
                  onChange={(e) => setReuseExisting(e.target.checked)}
                />{" "}
                既存のComfyUI本体を流用する
              </label>
              {reuseExisting && (
                <>
                  <p className="vs-muted">
                    既存インストールは<strong>読み取り専用で借用</strong>します。入出力・一時ファイル・キャッシュ・
                    モデル参照設定はすべてアプリ専用領域へ隔離して起動します。
                  </p>
                  <div className="vs-field">
                    <label>既存ComfyUIフォルダ（main.pyのある場所）</label>
                    <input
                      className="vs-input"
                      placeholder={"例: C:\\AI\\ComfyUI"}
                      value={comfyPath}
                      onChange={(e) => setComfyPath(e.target.value)}
                    />
                  </div>
                  <div className="vs-field">
                    <label>既存ComfyUI用のPython</label>
                    <input
                      className="vs-input"
                      placeholder={"例: C:\\AI\\PythonEnv\\Scripts\\python.exe"}
                      value={pythonPath}
                      onChange={(e) => setPythonPath(e.target.value)}
                    />
                  </div>
                </>
              )}
              {/* 既定はアプリの共有置き場。分けたい人だけがここで変える。
                  置き場所を変えられるのはデスクトップ版だけ。 */}
              {api.isDesktop() && <LocationSettings section="shared" />}
            </details>
          )}
          <div className="vs-row">
            <button className="vs-btn" onClick={() => void save()}>
              この内容で保存
            </button>
            {status && <span className="vs-muted">{status.message}</span>}
          </div>
      </div>

      <div className="vs-card">
        <SectionHead
          step={prepareStep}
          title="ComfyUI環境を用意"
          actions={
            <>
              {!config?.configured ? (
                <StatusPill tone="idle">設定待ち</StatusPill>
              ) : (
                <StatusPill tone={preparationPending ? "warn" : "ok"}>
                  {preparationPending ? "用意することがあります" : "用意できています"}
                </StatusPill>
              )}
            </>
          }
        />
        <p className="vs-muted">
          生成に使うComfyUI本体とモデルを用意し、必要なノードとモデルが揃っているかを確かめます。
        </p>
        {!config?.configured && (
          <span className="vs-warn">先に接続設定を保存してください</span>
        )}
        {/* 保存前は対処のしようがないので出さない（まず設定を保存してもらう）。
            揃ったあとも手順は消さない。消すとこの段が見出しだけになり、何が済んだのか
            も、入れ替えややり直しをどこからするのかも分からなくなる。済んだ手順は
            SubStep側が畳む。 */}
        {config?.configured && (
          <div className="vs-remedy">
            <div className="vs-remedy-head">
              <strong>{requirementsReady ? "追加でできること" : "不足への対処"}</strong>
              <span className="vs-muted">
                {requirementsReady
                  ? "制作は始められます。ここは使いたい機能を足すための場所です。"
                  : "上から順に進めると、この画面のまま環境が揃います。"}
              </span>
            </div>
            <div className="vs-substeps">
              {isManaged ? (
                <>
                  {showComfyStep && (
                  <SubStep
                    index={1}
                    title="ComfyUI本体の準備"
                    done={comfyReady && !comfyOutdated}
                    doneLabel={
                      comfyui?.source === "shared"
                        ? "準備済み（共有フォルダ）"
                        : comfyui?.source === "existing"
                          ? "準備済み（指定した既存ComfyUI）"
                          : "準備済み"
                    }
                  >
                    <p className="vs-muted">
                      ComfyUI本体(Python同梱)をアプリが取得・展開します。利用者側の準備は不要です。
                      置き場所はアプリの共有フォルダです。
                    </p>
                    {comfyui?.shared_root && (
                      <p className="vs-muted">共有フォルダ: {comfyui.shared_root}</p>
                    )}
                    {comfyOutdated && (
                      <div className="vs-note warn">
                        入っているComfyUIが古いため（{comfyui?.installed_version} →{" "}
                        {comfyui?.target_version}）、新しいモデルのノードがありません。
                        入れ替えると解消します。作った作品や取得済みのモデルはそのまま残ります。
                      </div>
                    )}
                    <div className="vs-row">
                      <button
                        className="vs-btn"
                        disabled={provision.running || !canProvision}
                        onClick={startProvision}
                      >
                        {provision.running
                          ? "準備中..."
                          : comfyui?.provisioned !== true
                            ? "ComfyUI環境を準備"
                            : comfyOutdated
                              ? "最新版に入れ替える"
                              : "準備し直す"}
                      </button>
                      {comfyui && canProvision && (
                        <span className="vs-muted">{comfyui.target_version} を取得します</span>
                      )}
                      {comfyui && !canProvision && (
                        <span className="vs-muted">
                          指定した既存のComfyUIを使っています（アプリは書き換えません）
                        </span>
                      )}
                    </div>
                    {provision.running && <Progress value={provision.progress} label={provision.message} runner={provision} setError={setError} />}
                  </SubStep>
                  )}

                  {showModelStep && (
                  <SubStep
                    index={2}
                    title="モデルの取得"
                    done={modelsReady}
                    doneLabel={allModelsReady ? "すべて取得済み" : "今の設定で使うものは取得済み"}
                  >
                    <p className="vs-muted">
                      この端末へのおすすめ（設定を選んでいれば、その設定）で使うモデルを取得します。
                      ほかの設定で使うモデルは、下の「ほかの設定で使うモデル」から追加で取得できます。
                    </p>
                    {/* 数十GBを取ったあとで「実用にならない」と気づくのは遅い。
                        止めはしないが、承知したことを一度確かめる。 */}
                    {belowMinimum && !modelsReady && (
                      <div className="vs-note warn">
                        <strong>この端末は動作要件を満たしていません</strong>
                        <div>{hardware?.recommendation.requirements.message}</div>
                        <label className="vs-accept">
                          <input
                            type="checkbox"
                            checked={acceptBelowMinimum}
                            onChange={(e) => setAcceptBelowMinimum(e.target.checked)}
                          />
                          待ち時間が長くなることを承知のうえで進める
                        </label>
                      </div>
                    )}
                    {/* 既定で取得するまとまりに利用条件の制限があるときは、取得を押す前に読ませる。
                        同意しない人のために、同じ設定のほかの選択肢へ切り替えられるようにする。 */}
                    {defaultGroups.map((group) =>
                      renderLicenseNotice(
                        group.id,
                        extraGroups.filter((other) => other.setting_key === group.setting_key),
                      ),
                    )}
                    <div className="vs-row">
                      <button
                        className="vs-btn"
                        disabled={
                          download.running
                          || modelsReady
                          || plan === null
                          || (belowMinimum && !acceptBelowMinimum)
                          || !licensesAccepted(defaultGroups.map((group) => group.id))
                        }
                        onClick={() => runDownload({})}
                      >
                        {modelsReady
                          ? "取得の必要はありません"
                          : download.running
                            ? "取得中..."
                            : plan
                              ? `不足分を取得（${formatBytes(plan.required_download_bytes)}）`
                              : "不足分を取得"}
                      </button>
                      <button className="vs-btn ghost" disabled={planBusy} onClick={() => void refreshPlan()}>
                        {planBusy ? "確認中..." : "取得状況を再確認"}
                      </button>
                    </div>
                    {download.running && <Progress value={download.progress} label={download.message} runner={download} setError={setError} />}

                    {plan && (
                      <>
                        <div className={`vs-banner ${modelsReady ? "ok" : "warn"}`}>
                          {modelsReady ? (
                            <>
                              <strong>✓ 今の設定で使うモデルはすべて揃っています</strong>
                              <span>
                                {requiredComponents.length}件・合計{" "}
                                {formatBytes(requiredComponents.reduce((sum, c) => sum + c.expected_bytes, 0))}
                                。追加のダウンロードはありません。
                              </span>
                            </>
                          ) : (
                            <>
                              <strong>{missingModels.length}件が不足しています</strong>
                              <span>
                                必要ダウンロード {formatBytes(plan.required_download_bytes)}
                                {plan.free_bytes !== null && ` ／ 保存先の空き ${formatBytes(plan.free_bytes)}`}
                              </span>
                            </>
                          )}
                        </div>
                        {!plan.enough_space && (
                          <div className="vs-note warn">保存先の空き容量が足りません。{plan.message}</div>
                        )}
                        <p className="vs-muted">保存先: {plan.download_label}</p>
                        {mode === "managed_external_models" && (
                          <p className="vs-muted">
                            参照フォルダで見つかったモデルファイル: {plan.external_candidate_files} 件
                            {plan.external_candidate_files === 0
                              && "（modelsフォルダそのものを指定しているか確認してください）"}
                          </p>
                        )}
                        {missingModels.length > 0 && (
                          <details className="vs-collapse" open>
                            <summary>
                              不足しているモデル（{missingModels.length}件・
                              {formatBytes(missingModels.reduce((sum, c) => sum + c.download_bytes, 0))}）
                            </summary>
                            <div className="vs-model-list">
                              {missingModels.map((c) => (
                                <div key={c.id} className="vs-model-row">
                                  <span>{c.display_name}</span>
                                  <b>
                                    {formatBytes(c.expected_bytes)}・{api.modelStateLabel(c.state)}
                                    {c.license && `・${c.license}`}
                                  </b>
                                </div>
                              ))}
                            </div>
                          </details>
                        )}
                        {readyModels.length > 0 && (
                          <details className="vs-collapse">
                            <summary>準備済みのモデル（{readyModels.length}件）</summary>
                            <div className="vs-model-list">
                              {readyModels.map((c) => (
                                <div key={c.id} className="vs-model-row done">
                                  <span>✓ {c.display_name}</span>
                                  <b>
                                    {formatBytes(c.expected_bytes)}・{api.modelStateLabel(c.state)}
                                    {c.license && `・${c.license}`}
                                  </b>
                                </div>
                              ))}
                            </div>
                          </details>
                        )}
                        {/* 今の設定で使わないモデルは、必須の準備と分けて「使いたい人だけ」取得できるようにする。 */}
                        {extraGroups.length > 0 && (
                          <div className="vs-collapse">
                            <strong>ほかの設定で使うモデル（任意）</strong>
                            <p className="vs-muted">
                              今の設定では使いません。各画面でこの設定を選ぶときに取得してください。
                              取得していない設定を選んで生成すると、モデルが見つからずに止まります。
                            </p>
                            {extraGroups.map((group) => {
                              const components = groupComponents(group.id);
                              const ready = groupReady(group.id);
                              const bytes = groupMissingBytes(group.id);
                              return (
                                <details key={group.id} className="vs-collapse" open={!ready && Boolean(licenseNotice(group.id))}>
                                  <summary>
                                    {group.display_name}
                                    {ready ? "：取得済み" : `：未取得・${formatBytes(bytes)}`}
                                  </summary>
                                  {group.description && <p className="vs-muted">{group.description}</p>}
                                  {renderLicenseNotice(group.id, [])}
                                  <div className="vs-row">
                                    <button
                                      className="vs-btn ghost"
                                      disabled={
                                        download.running
                                        || ready
                                        || plan === null
                                        || !licensesAccepted([group.id])
                                      }
                                      onClick={() => runDownload({ groups: [group.id] })}
                                    >
                                      {ready
                                        ? "取得済み"
                                        : download.running
                                          ? "取得中..."
                                          : `取得する（${formatBytes(bytes)}）`}
                                    </button>
                                  </div>
                                  <div className="vs-model-list">
                                    {components.map((c) => (
                                      <div
                                        key={c.id}
                                        className={`vs-model-row ${api.isModelReady(c.state) ? "done" : ""}`}
                                      >
                                        <span>
                                          {api.isModelReady(c.state) ? "✓ " : ""}
                                          {c.display_name}
                                        </span>
                                        <b>
                                          {formatBytes(c.expected_bytes)}・{api.modelStateLabel(c.state)}
                                          {c.license && `・${c.license}`}
                                        </b>
                                      </div>
                                    ))}
                                  </div>
                                </details>
                              );
                            })}
                            {/* おすすめに関わらず、どの設定でも使えるようにしておきたい人向け。 */}
                            <div className="vs-row">
                              <button
                                className="vs-btn ghost"
                                disabled={
                                  download.running
                                  || allModelsReady
                                  || (belowMinimum && !acceptBelowMinimum)
                                  || !licensesAccepted(plan.groups.map((group) => group.id))
                                }
                                onClick={() => runDownload({ all: true })}
                              >
                                {allModelsReady
                                  ? "すべて取得済み"
                                  : `おすすめに関わらず、すべて取得（${formatBytes(plan.all_download_bytes)}）`}
                              </button>
                            </div>
                            {!allModelsReady && !licensesAccepted(plan.groups.map((group) => group.id)) && (
                              <p className="vs-muted">
                                すべて取得するには、利用条件のあるモデルの条件を読んで同意してください。
                              </p>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </SubStep>
                  )}

                  <SubStep
                    index={3}
                    title="専用ComfyUIの起動"
                    done={runtime?.reachable === true}
                    doneLabel="起動済み"
                    todoLabel={runtimeStarting ? "起動しています…" : "要対応"}
                  >
                    <p className="vs-muted">
                      生成のために、アプリが専用ComfyUIを起動します。初回は読み込みに1分ほどかかることがあります。
                      起動できたら、続けて下の「ノードとモデルの確認」が自動で始まります。
                    </p>
                    <div className="vs-row">
                      <button
                        className="vs-btn"
                        disabled={!comfyReady || runtimeStarting || runtimeAction !== null}
                        onClick={() => {
                          setRuntimeAction("start");
                          void guarded(async () => {
                            setRuntime(await api.startRuntime());
                          }).finally(() => setRuntimeAction(null));
                        }}
                      >
                        {runtimeAction === "start" || runtimeStarting ? "起動しています…" : "起動"}
                      </button>
                      <button
                        className="vs-btn ghost"
                        disabled={runtimeAction !== null}
                        onClick={() => {
                          setRuntimeAction("stop");
                          void guarded(async () => setRuntime(await api.stopRuntime()))
                            .finally(() => setRuntimeAction(null));
                        }}
                      >
                        {runtimeAction === "stop" ? "停止しています…" : "停止"}
                      </button>
                      {runtime && <span className="vs-muted">{runtime.message}</span>}
                    </div>
                  </SubStep>

                  <SubStep
                    index={4}
                    title="ノードとモデルの確認"
                    done={requirementsReady}
                    doneLabel={optionalPending ? "必須は揃っています" : "すべて揃っています"}
                    todoLabel={
                      checking
                        ? "確認しています…"
                        : requirements
                          ? "不足があります"
                          : checkError
                            ? "接続できません"
                            : "未確認"
                    }
                    keepOpen={optionalPending}
                  >
                    <p className="vs-muted">
                      接続先のComfyUI（{config?.resolved_base_url || "未設定"}）に、使う機能のノードとモデルが
                      揃っているかを確かめます。
                    </p>
                    {/* 確かめる前は、いつ始まるのかを書く（押すものは無い）。 */}
                    {!requirements && !checkError && !checking && isManaged && (
                      <div className="vs-muted">専用ComfyUIを起動すると、自動で確かめます。</div>
                    )}
                    {checking && <div className="vs-muted">確かめています…</div>}
                    {checkError && (
                      <div className="vs-note warn">
                        <strong>ComfyUIへ接続できませんでした。</strong>
                        <div>{checkError}</div>
                        <div>
                          {isManaged
                            ? "上の「専用ComfyUIの起動」で起動してください。起動できたら、自動で確かめ直します。"
                            : "既存のComfyUIを起動し、上の接続先が正しいか確かめてから「もう一度確認する」を押してください。"}
                        </div>
                      </div>
                    )}

                    {requirements && (
                      <div className="vs-capabilities">
                        {requirements.capabilities.map((cap) => {
                          const lacking = cap.models.filter((m) => !m.present);
                          return (
                            <details key={cap.id} className={`vs-substep ${cap.ready ? "done" : ""}`} open={!cap.ready}>
                              <summary>
                                <span className="vs-substep-index">{cap.ready ? "✓" : "!"}</span>
                                <strong>{cap.display_name}</strong>
                                <StatusPill tone={cap.ready ? "ok" : cap.optional ? "idle" : "warn"}>
                                  {cap.ready ? "OK" : cap.optional ? "任意（未導入）" : "要対応"}
                                </StatusPill>
                              </summary>
                              <div className="vs-substep-body">
                                {cap.ready && (
                                  <div className="vs-ok">
                                    {cap.tools.length > 0 && cap.models.length === 0 && cap.missing_nodes.length === 0
                                      ? "必要なものは揃っています。"
                                      : "必要なノードとモデルは揃っています。"}
                                  </div>
                                )}
                                {!cap.ready && cap.optional && (
                                  <div className="vs-muted">
                                    この機能を使わないなら、揃っていなくても構いません（セットアップは完了できます）。
                                  </div>
                                )}
                                {cap.missing_nodes.length > 0 && (
                                  <div className="vs-lack">
                                    <strong>不足ノード（{cap.missing_nodes.length}件）</strong>
                                    <div className="vs-muted">{cap.missing_nodes.join(", ")}</div>
                                    {/* 直し方を書くだけにせず、その場で直せるようにする。
                                        共有フォルダの本体はここから入れ替えられる。 */}
                                    {canProvision ? (
                                      <>
                                        <div className="vs-muted">
                                          ComfyUI本体が古いか、必要な機能が入っていません。
                                          {comfyui?.installed_version
                                            && `（いま ${comfyui.installed_version} ／ 必要 ${comfyui.target_version}）`}
                                        </div>
                                        <div className="vs-row vs-mt-8">
                                          <button className="vs-btn" disabled={provision.running} onClick={startProvision}>
                                            {provision.running
                                              ? "準備中..."
                                              : comfyOutdated
                                                ? `最新版（${comfyui?.target_version}）に入れ替える`
                                                : "ComfyUI環境を準備し直す"}
                                          </button>
                                          <span className="vs-muted">
                                            アプリが用意したComfyUIなので、ここから入れ替えられます。
                                            作った作品も、取得済みのモデルもそのまま残ります。
                                          </span>
                                        </div>
                                        {provision.running && (
                                          <Progress
                                            value={provision.progress}
                                            label={provision.message}
                                            runner={provision}
                                            setError={setError}
                                          />
                                        )}
                                      </>
                                    ) : comfySource === "existing" ? (
                                      <div className="vs-muted">
                                        ComfyUI本体が古いか、必要な機能が入っていません。
                                        {comfyui?.installed_version
                                          && `（いま ${comfyui.installed_version} ／ 必要 ${comfyui.target_version}）`}
                                        指定した既存のComfyUIはアプリが書き換えないため、更新はご自身で行ってください。
                                      </div>
                                    ) : (
                                      <div className="vs-muted">
                                        ComfyUI本体が古いか、必要な機能が入っていません。
                                        上の「ComfyUI本体の準備」から用意すると解消できます。
                                      </div>
                                    )}
                                  </div>
                                )}
                                {/* ComfyUIの外で動くものも、同じ場所で揃えられるようにする。 */}
                                {cap.tools.filter((tool) => !tool.present).map((tool) => (
                                  <div key={tool.id} className="vs-lack">
                                    <strong>足りないもの</strong>
                                    <div className="vs-model-list">
                                      <div className="vs-model-row">
                                        <span>{tool.display_name}</span>
                                        <b>未導入</b>
                                      </div>
                                    </div>
                                    {tool.hint && <div className="vs-muted">{tool.hint}</div>}
                                    {tool.can_install && (
                                      <>
                                        <div className="vs-row vs-mt-8">
                                          <button
                                            className="vs-btn"
                                            disabled={tooling.running}
                                            onClick={() => startToolProvision(tool.id)}
                                          >
                                            {tooling.activeKey === tool.id ? "用意しています..." : "用意する"}
                                          </button>
                                          <span className="vs-muted">
                                            約{formatBytes(tool.install_size_bytes)}を取得します。1回で済みます。
                                          </span>
                                        </div>
                                        {/* 外部の配布物を入れるので、何をどこから取るのかを押す前に出す。 */}
                                        {tool.source && (
                                          <div className="vs-muted vs-mt-4">
                                            取得元: {tool.source}
                                            {tool.license && `（${tool.license}）`}
                                          </div>
                                        )}
                                        {tooling.activeKey === tool.id && (
                                          <Progress
                                            value={tooling.progress}
                                            label={tooling.message}
                                            runner={tooling}
                                            setError={setError}
                                          />
                                        )}
                                        {toolError?.id === tool.id && (
                                          <div className="vs-error vs-mt-8">
                                            {toolError.message}
                                          </div>
                                        )}
                                      </>
                                    )}
                                  </div>
                                ))}
                                {lacking.length > 0 && (
                                  <div className="vs-lack">
                                    <strong>不足モデル（{lacking.length}件）</strong>
                                    <div className="vs-model-list">
                                      {lacking.map((m) => (
                                        <div key={m.file} className="vs-model-row">
                                          <span>{m.display_name}</span>
                                          <b>{m.reason === "loader_missing" ? "ローダー未導入で確認不可" : "未導入"}</b>
                                        </div>
                                      ))}
                                    </div>
                                    <div className="vs-muted">
                                      {isManaged
                                        ? "上の「モデルの取得」で入手できます。"
                                        : "既存ComfyUIのmodelsフォルダへ配置してください。"}
                                    </div>
                                  </div>
                                )}
                              </div>
                            </details>
                          );
                        })}
                      </div>
                    )}
                    {/* 自動では気づけない変化（手でモデルを置いた、ComfyUIを起動し直した、など）の
                        あとに使う。一度確かめたあとだけ出す。 */}
                    {(requirements || checkError) && (
                      <div className="vs-row vs-mt-10">
                        <button
                          className="vs-btn ghost"
                          disabled={checking}
                          onClick={() => void checkRequirements()}
                        >
                          {checking ? "確認中..." : "もう一度確認する"}
                        </button>
                        <span className="vs-muted">
                          {isManaged
                            ? "モデルやノードを手で足したあとなどに押すと、結果を新しくします。"
                            : "モデルを置いた、ComfyUIを起動し直した、などのあとに押すと、結果を新しくします。"}
                        </span>
                      </div>
                    )}
                  </SubStep>
                </>
              ) : (
                <>
                <SubStep
                  index={1}
                  title="既存ComfyUIへモデルとノードを導入"
                  done={false}
                  todoLabel="手動"
                >
                  <p className="vs-muted">
                    「既存のComfyUIをそのまま使う」モードでは、アプリは既存のComfyUIの設定・ノード・モデルを変更しません
                    （生成した画像・動画は、そのComfyUIの出力フォルダにも保存されます。アプリはそこを片付けません）。
                    不足しているモデルは既存ComfyUIのmodelsフォルダへ配置し、不足ノードはComfyUIの更新や
                    カスタムノードの導入で解消してください。アプリにモデルを管理させたい場合は、上の
                    モードを「専用ComfyUIを起動し、既存モデルを参照する」に変更すると自動取得できます。
                  </p>
                </SubStep>

                  <SubStep
                    index={2}
                    title="ノードとモデルの確認"
                    done={requirementsReady}
                    doneLabel={optionalPending ? "必須は揃っています" : "すべて揃っています"}
                    todoLabel={
                      checking
                        ? "確認しています…"
                        : requirements
                          ? "不足があります"
                          : checkError
                            ? "接続できません"
                            : "未確認"
                    }
                    keepOpen={optionalPending}
                  >
                    <p className="vs-muted">
                      接続先のComfyUI（{config?.resolved_base_url || "未設定"}）に、使う機能のノードとモデルが
                      揃っているかを確かめます。
                    </p>
                    {/* 確かめる前は、いつ始まるのかを書く（押すものは無い）。 */}
                    {!requirements && !checkError && !checking && isManaged && (
                      <div className="vs-muted">専用ComfyUIを起動すると、自動で確かめます。</div>
                    )}
                    {checking && <div className="vs-muted">確かめています…</div>}
                    {checkError && (
                      <div className="vs-note warn">
                        <strong>ComfyUIへ接続できませんでした。</strong>
                        <div>{checkError}</div>
                        <div>
                          {isManaged
                            ? "上の「専用ComfyUIの起動」で起動してください。起動できたら、自動で確かめ直します。"
                            : "既存のComfyUIを起動し、上の接続先が正しいか確かめてから「もう一度確認する」を押してください。"}
                        </div>
                      </div>
                    )}

                    {requirements && (
                      <div className="vs-capabilities">
                        {requirements.capabilities.map((cap) => {
                          const lacking = cap.models.filter((m) => !m.present);
                          return (
                            <details key={cap.id} className={`vs-substep ${cap.ready ? "done" : ""}`} open={!cap.ready}>
                              <summary>
                                <span className="vs-substep-index">{cap.ready ? "✓" : "!"}</span>
                                <strong>{cap.display_name}</strong>
                                <StatusPill tone={cap.ready ? "ok" : cap.optional ? "idle" : "warn"}>
                                  {cap.ready ? "OK" : cap.optional ? "任意（未導入）" : "要対応"}
                                </StatusPill>
                              </summary>
                              <div className="vs-substep-body">
                                {cap.ready && (
                                  <div className="vs-ok">
                                    {cap.tools.length > 0 && cap.models.length === 0 && cap.missing_nodes.length === 0
                                      ? "必要なものは揃っています。"
                                      : "必要なノードとモデルは揃っています。"}
                                  </div>
                                )}
                                {!cap.ready && cap.optional && (
                                  <div className="vs-muted">
                                    この機能を使わないなら、揃っていなくても構いません（セットアップは完了できます）。
                                  </div>
                                )}
                                {cap.missing_nodes.length > 0 && (
                                  <div className="vs-lack">
                                    <strong>不足ノード（{cap.missing_nodes.length}件）</strong>
                                    <div className="vs-muted">{cap.missing_nodes.join(", ")}</div>
                                    {/* 直し方を書くだけにせず、その場で直せるようにする。
                                        共有フォルダの本体はここから入れ替えられる。 */}
                                    {canProvision ? (
                                      <>
                                        <div className="vs-muted">
                                          ComfyUI本体が古いか、必要な機能が入っていません。
                                          {comfyui?.installed_version
                                            && `（いま ${comfyui.installed_version} ／ 必要 ${comfyui.target_version}）`}
                                        </div>
                                        <div className="vs-row vs-mt-8">
                                          <button className="vs-btn" disabled={provision.running} onClick={startProvision}>
                                            {provision.running
                                              ? "準備中..."
                                              : comfyOutdated
                                                ? `最新版（${comfyui?.target_version}）に入れ替える`
                                                : "ComfyUI環境を準備し直す"}
                                          </button>
                                          <span className="vs-muted">
                                            アプリが用意したComfyUIなので、ここから入れ替えられます。
                                            作った作品も、取得済みのモデルもそのまま残ります。
                                          </span>
                                        </div>
                                        {provision.running && (
                                          <Progress
                                            value={provision.progress}
                                            label={provision.message}
                                            runner={provision}
                                            setError={setError}
                                          />
                                        )}
                                      </>
                                    ) : comfySource === "existing" ? (
                                      <div className="vs-muted">
                                        ComfyUI本体が古いか、必要な機能が入っていません。
                                        {comfyui?.installed_version
                                          && `（いま ${comfyui.installed_version} ／ 必要 ${comfyui.target_version}）`}
                                        指定した既存のComfyUIはアプリが書き換えないため、更新はご自身で行ってください。
                                      </div>
                                    ) : (
                                      <div className="vs-muted">
                                        ComfyUI本体が古いか、必要な機能が入っていません。
                                        上の「ComfyUI本体の準備」から用意すると解消できます。
                                      </div>
                                    )}
                                  </div>
                                )}
                                {/* ComfyUIの外で動くものも、同じ場所で揃えられるようにする。 */}
                                {cap.tools.filter((tool) => !tool.present).map((tool) => (
                                  <div key={tool.id} className="vs-lack">
                                    <strong>足りないもの</strong>
                                    <div className="vs-model-list">
                                      <div className="vs-model-row">
                                        <span>{tool.display_name}</span>
                                        <b>未導入</b>
                                      </div>
                                    </div>
                                    {tool.hint && <div className="vs-muted">{tool.hint}</div>}
                                    {tool.can_install && (
                                      <>
                                        <div className="vs-row vs-mt-8">
                                          <button
                                            className="vs-btn"
                                            disabled={tooling.running}
                                            onClick={() => startToolProvision(tool.id)}
                                          >
                                            {tooling.activeKey === tool.id ? "用意しています..." : "用意する"}
                                          </button>
                                          <span className="vs-muted">
                                            約{formatBytes(tool.install_size_bytes)}を取得します。1回で済みます。
                                          </span>
                                        </div>
                                        {/* 外部の配布物を入れるので、何をどこから取るのかを押す前に出す。 */}
                                        {tool.source && (
                                          <div className="vs-muted vs-mt-4">
                                            取得元: {tool.source}
                                            {tool.license && `（${tool.license}）`}
                                          </div>
                                        )}
                                        {tooling.activeKey === tool.id && (
                                          <Progress
                                            value={tooling.progress}
                                            label={tooling.message}
                                            runner={tooling}
                                            setError={setError}
                                          />
                                        )}
                                        {toolError?.id === tool.id && (
                                          <div className="vs-error vs-mt-8">
                                            {toolError.message}
                                          </div>
                                        )}
                                      </>
                                    )}
                                  </div>
                                ))}
                                {lacking.length > 0 && (
                                  <div className="vs-lack">
                                    <strong>不足モデル（{lacking.length}件）</strong>
                                    <div className="vs-model-list">
                                      {lacking.map((m) => (
                                        <div key={m.file} className="vs-model-row">
                                          <span>{m.display_name}</span>
                                          <b>{m.reason === "loader_missing" ? "ローダー未導入で確認不可" : "未導入"}</b>
                                        </div>
                                      ))}
                                    </div>
                                    <div className="vs-muted">
                                      {isManaged
                                        ? "上の「モデルの取得」で入手できます。"
                                        : "既存ComfyUIのmodelsフォルダへ配置してください。"}
                                    </div>
                                  </div>
                                )}
                              </div>
                            </details>
                          );
                        })}
                      </div>
                    )}
                    {/* 自動では気づけない変化（手でモデルを置いた、ComfyUIを起動し直した、など）の
                        あとに使う。一度確かめたあとだけ出す。 */}
                    {(requirements || checkError) && (
                      <div className="vs-row vs-mt-10">
                        <button
                          className="vs-btn ghost"
                          disabled={checking}
                          onClick={() => void checkRequirements()}
                        >
                          {checking ? "確認中..." : "もう一度確認する"}
                        </button>
                        <span className="vs-muted">
                          {isManaged
                            ? "モデルやノードを手で足したあとなどに押すと、結果を新しくします。"
                            : "モデルを置いた、ComfyUIを起動し直した、などのあとに押すと、結果を新しくします。"}
                        </span>
                      </div>
                    )}
                  </SubStep>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {wizard && (
        <div className="vs-card">
          <SectionHead
            step={doneStep}
            title="セットアップの完了"
            actions={
              <>
                <StatusPill tone={canComplete ? "ok" : "idle"}>
                  {canComplete ? "完了できます" : "まだ完了できません"}
                </StatusPill>
              </>
            }
          />
          <p className="vs-muted">
            完了するとこの画面は表示されなくなり、制作画面から使えます。設定はあとから「設定を確認・変更」で見直せます。
          </p>
          <ul className="vs-check">
            <li className={config?.configured ? "done" : ""}>
              {config?.configured ? "✓" : "—"} 接続設定を保存する
            </li>
            <li className={requirementsReady ? "done" : ""}>
              {requirementsReady ? "✓" : "—"} 「ノードとモデルの確認」で必要なものが揃っている
            </li>
          </ul>
          <div className="vs-row vs-mt-12">
            <button
              className="vs-btn"
              disabled={!canComplete}
              onClick={() => void guarded(async () => {
                await api.completeSetup();
                await onCompleted?.();
              })}
            >
              セットアップを完了して制作を始める
            </button>
          </div>
          {!canComplete && (
            <p className="vs-muted vs-mt-8">
              必要環境が揃うまで完了できません（上のチェックが両方✓になると押せます）。
            </p>
          )}
          {config?.configured && !requirementsReady && (
            <button
              className="vs-btn link"
              onClick={() => void guarded(async () => {
                await api.completeSetup();
                await onCompleted?.();
              })}
            >
              確認せずに完了する（上級者向け・生成時に失敗することがあります）
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ============================ 素材（背景・小物） ============================
