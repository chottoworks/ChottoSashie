import { useEffect, useRef, useState } from "react";
import * as api from "../api";
import type { StillImage } from "../api";
import { useLightbox } from "../Lightbox";
import { safeFileName } from "../format";
import { useDeletion } from "../useDeletion";
import { useJobRunner } from "../jobs";
import { ExtraToggles, Progress, type ExtraToggle } from "../parts";

/** 尺の表示（小数点以下1桁まで、末尾の0は落とす）。 */
function formatSeconds(seconds: number): string {
  return `${Number(seconds.toFixed(1))}秒`;
}

/** この静止画に写っている人物（セリフの話す人の候補）。 */
export type ScenePerson = { id: string; name: string };

// 話す人の選択肢で、ナレーションを表す値（人物のidと重ならない）。
const NARRATION_SPEAKER = "__narration__";

/** セリフ・ナレーションの行。行ごとに話す人を選ぶ。
 *
 * 話す人を決めずに1つの欄へ書く形だと、二人いる場面でどちらが話すかがモデル任せになる。
 * 行の並びはまるごと保存し直す（並びの順がそのまま話す順になる）。
 */
function SpeechLinesEditor({
  lines,
  people,
  disabled,
  onSave,
}: {
  lines: api.ShotSpeechLineRead[];
  people: ScenePerson[];
  disabled: boolean;
  onSave: (lines: api.ShotSpeechLine[]) => Promise<void>;
}) {
  // 言葉は手元で書き、フォーカスが外れたときだけ保存する。
  const [texts, setTexts] = useState<string[]>(lines.map((line) => line.text));
  const saved = JSON.stringify(lines.map((line) => line.text));
  useEffect(() => {
    setTexts(JSON.parse(saved) as string[]);
  }, [saved]);

  // 書きかけの言葉を失わないよう、保存は常に手元の言葉で組み立てる。
  const current = (): api.ShotSpeechLine[] =>
    lines.map((line, index) => ({
      speaker_character_id: line.speaker_character_id,
      narration: line.narration,
      text: texts[index] ?? line.text,
    }));
  const speakerOf = (value: string): Pick<api.ShotSpeechLine, "speaker_character_id" | "narration"> =>
    value === NARRATION_SPEAKER
      ? { speaker_character_id: null, narration: true }
      : { speaker_character_id: value, narration: false };

  return (
    <div className="vs-speech-lines">
      {lines.map((line, index) => {
        const missing = !line.narration && !line.speaker_present;
        return (
          <div key={index} className="vs-speech-line">
            <div className="vs-row" style={{ gap: 6, alignItems: "flex-start" }}>
              <select
                className="vs-select"
                style={{ width: 150 }}
                disabled={disabled}
                aria-label="話す人"
                value={line.narration ? NARRATION_SPEAKER : missing ? "" : line.speaker_character_id ?? ""}
                onChange={(e) => {
                  const next = current();
                  next[index] = { ...next[index], ...speakerOf(e.target.value) };
                  void onSave(next);
                }}
              >
                {missing && (
                  <option value="" disabled>
                    話す人を選ぶ
                  </option>
                )}
                {people.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
                <option value={NARRATION_SPEAKER}>ナレーション</option>
              </select>
              <input
                className="vs-input"
                style={{ flex: 1 }}
                disabled={disabled}
                aria-label="セリフ"
                value={texts[index] ?? ""}
                placeholder={line.narration ? "例: その日は朝から雨だった" : "例: 行こう"}
                onChange={(e) => {
                  const next = [...texts];
                  next[index] = e.target.value;
                  setTexts(next);
                }}
                onBlur={() => {
                  if ((texts[index] ?? "") === line.text) return;
                  void onSave(current());
                }}
              />
              <button
                className="vs-btn ghost"
                disabled={disabled}
                onClick={() => void onSave(current().filter((_, i) => i !== index))}
              >
                削除
              </button>
            </div>
            {missing && (
              <div className="vs-warn vs-block-reason">
                話す人がこの静止画にいません。話す人を選び直してください。
              </div>
            )}
            {!line.narration && line.speaker_present && !line.speaker_description && (
              <div className="vs-muted">
                この人物を見分ける手がかりがありません。静止画の画面で配置（左・右など）を書くと、生成に使う文でこの人を名指しできます。
              </div>
            )}
          </div>
        );
      })}
      <button
        className="vs-btn ghost"
        disabled={disabled}
        onClick={() => {
          // 前の行と違う人を既定にする（掛け合いは交互に話すことが多い）。
          const previous = lines[lines.length - 1]?.speaker_character_id;
          const speaker = people.find((person) => person.id !== previous) ?? people[0];
          void onSave([
            ...current(),
            speaker
              ? { speaker_character_id: speaker.id, narration: false, text: "" }
              : { speaker_character_id: null, narration: true, text: "" },
          ]);
        }}
      >
        セリフを足す
      </button>
    </div>
  );
}

/** カット1件の編集と生成。起点・構図・動き・音・ビートをこの中に集める。
 *
 * 出来上がり（起点の1枚と動画）を上に横並びで置き、設定は折りたたむ。カットは何本も
 * 並ぶので、開いたままだと隣のカットと見比べられない。
 */
export function ShotCard({
  shot,
  sceneBatchRunning,
  stillImage,
  projectName,
  reload,
  runner,
  setError,
  lightbox,
  deletion,
  justAdded,
  people,
}: {
  shot: api.Shot;
  /** このシーンの未生成カットを順に作っている最中か（進み具合はシーンの側に出る）。 */
  sceneBatchRunning: boolean;
  stillImage: StillImage;
  projectName: string;
  reload: () => Promise<void>;
  runner: ReturnType<typeof useJobRunner>;
  setError: (value: string | null) => void;
  lightbox: ReturnType<typeof useLightbox>;
  deletion: ReturnType<typeof useDeletion>;
  /** 追加したばかりのカット。動きの指示の欄へ移って、そのまま書き始められるようにする。 */
  justAdded: boolean;
  /** この静止画に写っている人物（セリフの話す人の候補）。 */
  people: ScenePerson[];
}) {
  // 入力中の値は手元に持ち、フォーカスが外れたときだけ保存する。
  const [fields, setFields] = useState<api.ShotFields>({
    motion_prompt: shot.motion_prompt,
    ambience_prompt: shot.ambience_prompt,
    music_prompt: shot.music_prompt,
    composition_prompt: shot.composition_prompt,
    note: shot.note,
  });
  const [beatDraft, setBeatDraft] = useState({ duration_seconds: 3, motion_prompt: "" });
  // 設定の開閉。出来上がったカットは畳んでおき、まだのカットは開いておく。
  // 開閉を手元で持つのは、作り直しの最中に勝手に閉じてしまわないようにするため。
  const [settingsOpen, setSettingsOpen] = useState(!shot.has_video);
  // 保存は中身を受け取ってから行うので、その間を出す。
  const [saving, setSaving] = useState(false);
  // 保存し終えたことは画面で伝える。黙って終わると、保存できたのか分からない。
  const [saved, setSaved] = useState<string | null>(null);
  // 用意できた「生成に使う文」。用意できていないものは出さない。
  const [prompt, setPrompt] = useState<api.ShotPromptState | null>(null);
  // 直接書き直している最中の文（区間ごと）。
  const [drafts, setDrafts] = useState<string[]>([]);
  // 作り方は作品の設定に従う（このカットだけ変えていればそれ）。
  const engine = shot.engine;
  const audio = engine === "minimax_h3";
  const busy = runner.running;
  const mine = runner.activeKey === shot.id;
  // 文を直接書き直している間は、その文のもとになる指示を変えさせない。
  const locked = shot.prompt_edit_mode;
  const motionRef = useRef<HTMLTextAreaElement>(null);
  // カットの指示の保存は順に送る。ビートを足すとカット全体の動きはビートへ移るので、
  // 書いた直後に足すときは、その保存を済ませてから足す（追い越すと、移した後に書き戻される）。
  const pendingSave = useRef<Promise<void>>(Promise.resolve());

  // カット全体の動きは、ビートを足すとサーバー側でビートへ移る。手元の値も合わせる。
  useEffect(() => {
    setFields((current) => ({ ...current, motion_prompt: shot.motion_prompt }));
  }, [shot.motion_prompt]);

  // 追加した直後だけ。読み込み直しでは移さない（書いている途中の欄から飛ばさない）。
  useEffect(() => {
    if (!justAdded) return;
    motionRef.current?.scrollIntoView({ block: "center" });
    motionRef.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await api.getShotPrompt(shot.id, engine);
        if (cancelled) return;
        setPrompt(result);
        setDrafts(result.segments.map((segment) => segment.prompt));
      } catch {
        // 文の表示は補助なので、取れなくても操作は止めない。
        if (!cancelled) setPrompt(null);
      }
    })();
    return () => {
      cancelled = true;
    };
    // ビートや話す人を変えても、カット自体の更新時刻は変わらない。文が古くなったかで読み直す。
  }, [shot.id, shot.updated_at, shot.prompt_is_stale, engine]);

  const save = (patch: api.ShotFields) => {
    pendingSave.current = pendingSave.current.then(async () => {
      try {
        await api.updateShot(shot.id, patch);
        await reload();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    });
  };

  const saveBeatLines = async (beatId: string, lines: api.ShotSpeechLine[]) => {
    try {
      await api.updateShotBeat(beatId, { speech_lines: lines });
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  /** 生成に使う文だけを先に用意する（動画は作らない）。 */
  const preparePrompt = () =>
    void runner.run(
      async () => {
        await pendingSave.current;
        const r = await api.prepareShotPrompt(shot.id, engine);
        return { job_id: r.job_id };
      },
      reload,
      setError,
      shot.id,
    );

  const setEditMode = (enabled: boolean) =>
    void (async () => {
      try {
        const state = await api.setShotPromptEditMode(shot.id, engine, enabled);
        setPrompt(state);
        setDrafts(state.segments.map((segment) => segment.prompt));
        await reload();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();

  const saveDrafts = (next: string[]) =>
    void (async () => {
      try {
        const state = await api.writeShotPrompt(shot.id, engine, next);
        setPrompt(state);
        await reload();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();

  // 起点がどこから来るかは、押す前に分かるようにしておく（黙って静止画へ戻さない）。
  const START_FRAME_LABELS: Record<api.StartFrameSource, string> = {
    custom: "構図を変えて作った1枚",
    previous: "前のカットの最終フレーム",
    still_image: "このシーンの静止画",
    none: "まだありません",
  };
  const startFrameLabel = START_FRAME_LABELS[shot.start_frame_source];
  const startFrameUrl = api.shotStartFrameSrc(shot);
  // 着地の絵も、どの1枚へ向かうのかを押す前に見せる。着地を固定できるのは音声付きの作り方だけ。
  const END_FRAME_LABELS: Record<api.EndFrameSource, string> = {
    custom: "構図を変えて作った1枚",
    next_scene: "次のシーンの静止画",
    none: "",
  };
  const endFrameLabel = END_FRAME_LABELS[shot.end_frame_source];
  const endFrameUrl = api.shotEndFrameSrc(shot);
  // 着地の指定があるのに絵を用意できないときは、着地なしの動画を作らせない。
  const endFrameBlockedReason = audio ? shot.end_frame_blocked_reason : "";
  const videoUrl = api.shotVideoSrc(shot);

  // たまにしか使わない指定（起点・着地の絵、ビート、生成に使う文、コメント、作り方）は、
  // 小さなボタンを押したときだけ開く。使っている指定は、押さなくても開いたままにする
  // （指定が効いているのに見えない、ということを起こさない）。
  const [extraOpen, setExtraOpen] = useState<Partial<Record<ShotExtra, boolean>>>({});
  const extraInUse: Record<ShotExtra, boolean> = {
    frames:
      shot.has_custom_start_frame ||
      shot.composition_prompt.trim() !== "" ||
      (audio && (shot.has_custom_end_frame || shot.land_on_next_scene)),
    beats: shot.beats.length > 0,
    prompt: locked,
    note: false,
    engine: Boolean(shot.video_engine),
  };
  const showExtra = (key: ShotExtra) => extraInUse[key] || Boolean(extraOpen[key]);
  const extraToggles: ExtraToggle[] = (
    [
      ["frames", audio ? "起点・着地の絵を変える" : "起点の構図を変える"],
      ["beats", "ビートで時間を分ける"],
      ["prompt", "生成に使う文を見る"],
      ["note", shot.note.trim() ? "コメントを直す" : "コメントを書く"],
      ["engine", "このカットだけ作り方を変える"],
    ] as const
  )
    .filter(([key]) => !extraInUse[key])
    .map(([key, label]) => ({
      key,
      label,
      open: Boolean(extraOpen[key]),
      onToggle: () => setExtraOpen((current) => ({ ...current, [key]: !current[key] })),
    }));

  return (
    <div className="vs-list-item vs-mt-10">
      <div className="vs-row" style={{ justifyContent: "space-between" }}>
        <strong>カット #{shot.ordinal}</strong>
        <div className="vs-row">
          <span className="vs-pill">{formatSeconds(shot.total_seconds)}</span>
          {/* 作品と違う作り方にしたカットだけ、見出しで分かるようにする。 */}
          {shot.video_engine && (
            <span className="vs-pill">{engineLabel(shot.video_engine)}</span>
          )}
          <span className="vs-pill">{shot.has_video ? "動画あり" : "未生成"}</span>
          {/* このカット1本だけを使いたいこともある。作ったままの形で保存できるようにする。 */}
          {shot.has_video && (
            <button
              className="vs-btn ghost"
              disabled={saving}
              onClick={() => void (async () => {
                setSaving(true);
                setError(null);
                setSaved(null);
                const name = safeFileName(
                  [
                    projectName,
                    stillImage.name || `静止画${stillImage.ordinal}`,
                    `カット${shot.ordinal.toString().padStart(2, "0")}`,
                  ],
                  shot.video_format,
                );
                try {
                  const outcome = await api.saveFile(
                    videoUrl,
                    name,
                    api.shotVideoSaveAsPath(shot.id),
                  );
                  if (outcome === "saved") setSaved(name);
                } catch (e) {
                  setError(e instanceof Error ? e.message : String(e));
                } finally {
                  setSaving(false);
                }
              })()}
            >
              {saving ? "保存しています..." : "保存"}
            </button>
          )}
          <button
            className="vs-btn danger"
            onClick={() => void deletion.ask(async () => {
              const preview = await api.getShotDeletionPreview(shot.id);
              const items: string[] = [];
              if (preview.has_video) items.push("生成済みの動画");
              if (preview.beat_video_count) items.push(`ビートの区間動画 ${preview.beat_video_count}件`);
              return {
                title: `カット #${preview.ordinal} を削除しますか？`,
                lead: "このカットを削除します。元には戻せません。",
                items,
                perform: async () => {
                  await api.deleteShot(shot.id);
                  await reload();
                },
              };
            })}
          >
            削除
          </button>
        </div>
      </div>

      {/* --- 出来上がり: 起点の1枚と、そこから作った動画を並べて見比べる --- */}
      <div className="vs-shot-frames">
        {shot.start_frame_source === "none" ? (
          <div className="vs-still-image empty">
            <span className="vs-muted">起点になる画像がまだありません</span>
          </div>
        ) : (
          <button
            className="vs-still-image"
            onClick={() => lightbox.open(
              startFrameUrl,
              `カット #${shot.ordinal} の起点（${startFrameLabel}）`,
            )}
          >
            <img src={startFrameUrl} alt="このカットの起点" />
            <span className="vs-muted">起点：{startFrameLabel}</span>
          </button>
        )}
        {audio && shot.end_frame_source !== "none" && (
          <button
            className="vs-still-image"
            onClick={() => lightbox.open(
              endFrameUrl,
              `カット #${shot.ordinal} の着地の絵（${endFrameLabel}）`,
            )}
          >
            <img src={endFrameUrl} alt="このカットの着地の絵" />
            <span className="vs-muted">着地：{endFrameLabel}</span>
          </button>
        )}
        {shot.has_video ? (
          <button
            className="vs-still-image"
            onClick={() => lightbox.open(
              videoUrl,
              `カット #${shot.ordinal} の動画`,
              shot.video_format === "mp4" ? "video" : "image",
            )}
          >
            {shot.video_format === "mp4" ? (
              <video src={videoUrl} muted loop autoPlay playsInline />
            ) : (
              <img src={videoUrl} alt="生成した動画" />
            )}
            <span className="vs-muted">
              {shot.video_format === "mp4" ? "このカットの動画（音あり）" : "このカットの動画"}
            </span>
          </button>
        ) : (
          <div className="vs-still-image empty">
            <span className="vs-muted">まだ動画はありません</span>
          </div>
        )}
      </div>
      {saved && <p className="vs-ok vs-block-reason">「{saved}」を保存しました。</p>}
      {/* 覚え書きは、設定を畳んだままでも読めるようにここへ出す（カットを見比べるときの手がかり）。 */}
      {shot.note.trim() && <p className="vs-shot-note">{shot.note}</p>}
      {shot.ordinal > 1 && shot.start_frame_source === "still_image" && (
        <div className="vs-warn vs-block-reason">
          前のカットがまだ生成されていないため、このシーンの静止画から始まります。
          続きから始めたい場合は、先に前のカットを生成してください。
        </div>
      )}
      {/* 次のカットへ繋げられるかは、作った直後に分かるようにしておく。 */}
      {shot.has_video && !shot.has_last_frame && (
        <div className="vs-warn vs-block-reason">
          最終フレームを取り出せませんでした。次のカットはこの続きから始められません。
        </div>
      )}

      {/* --- 設定: 作り終わったカットは畳んでおき、複数カットを並べて見られるようにする --- */}
      <details
        className="vs-collapse"
        open={settingsOpen}
        onToggle={(e) => setSettingsOpen(e.currentTarget.open)}
      >
        <summary>
          このカットの設定
          {locked && <span className="vs-pill">文を書き直し中</span>}
        </summary>

        {locked && (
          <div className="vs-note warn">
            <strong>生成に使う文を直接書き直しています</strong>
            この間、下の指示は変えられません。指示から作り直したいときは、書き直しをやめてください。
          </div>
        )}

        {/* --- 指示（ビートが無いときはカット全体の指示を使う） --- */}
        {shot.beats.length === 0 && (
          <>
            <div className="vs-field">
              <label>長さ（秒）</label>
              <ShotSecondsInput
                value={shot.duration_seconds}
                disabled={locked}
                onCommit={(seconds) => save({ duration_seconds: seconds })}
              />
            </div>
            <div className="vs-field">
              <label>動き・カメラワークの指示</label>
              <textarea
                ref={motionRef}
                className="vs-textarea"
                disabled={locked}
                value={fields.motion_prompt ?? ""}
                placeholder="例: ゆっくり振り返る。カメラは顔へゆっくり寄る"
                onChange={(e) => setFields({ ...fields, motion_prompt: e.target.value })}
                onBlur={() => save({ motion_prompt: fields.motion_prompt ?? "" })}
              />
            </div>
            {audio && (
              <div className="vs-field">
                <label>セリフ・ナレーション</label>
                <SpeechLinesEditor
                  lines={shot.speech_lines}
                  people={people}
                  disabled={locked}
                  onSave={async (lines) => save({ speech_lines: lines })}
                />
                <div className="vs-muted">
                  ここに書いた言葉だけが、上から順に読み上げられます。行が無ければ声は入りません。
                </div>
              </div>
            )}
          </>
        )}
        {audio && (
          <div className="vs-field">
            <label>環境音・効果音</label>
            <input
              className="vs-input"
              disabled={locked}
              value={fields.ambience_prompt ?? ""}
              placeholder="例: 雨音と遠くの雷"
              onChange={(e) => setFields({ ...fields, ambience_prompt: e.target.value })}
              onBlur={() => save({ ambience_prompt: fields.ambience_prompt ?? "" })}
            />
            <label>音楽（画面の外で鳴るBGM）</label>
            <input
              className="vs-input"
              disabled={locked}
              value={fields.music_prompt ?? ""}
              placeholder="例: 静かなピアノ（空なら音楽なし）"
              onChange={(e) => setFields({ ...fields, music_prompt: e.target.value })}
              onBlur={() => save({ music_prompt: fields.music_prompt ?? "" })}
            />
          </div>
        )}


        {/* ビートはあるときだけ、指示の欄の代わりに出す（足すのは下の小さなボタンから）。 */}
        {showExtra("beats") && (
          <>
            {/* --- ビート（カット内の時間割り） --- */}
            <div className="vs-field">
              <label>カット内の時間割り（ビート）</label>
              {shot.beats.length === 0 ? (
                <div className="vs-muted">
                  ビートを足すと、1つのカットの中で動きとセリフを時間ごとに分けられます。
                </div>
              ) : (
                shot.beats.map((beat) => (
                  <div key={beat.id} className="vs-row" style={{ alignItems: "flex-start", gap: 8, marginTop: 6 }}>
                    <span className="vs-pill">{formatSeconds(beat.start_seconds)}〜</span>
                    <input
                      className="vs-input"
                      style={{ width: 72 }}
                      type="number"
                      min={0.5}
                      step={0.5}
                      disabled={locked}
                      defaultValue={beat.duration_seconds}
                      onBlur={(e) => void (async () => {
                        const value = Number(e.target.value);
                        if (!Number.isFinite(value) || value <= 0 || value === beat.duration_seconds) return;
                        try {
                          await api.updateShotBeat(beat.id, { duration_seconds: value });
                          await reload();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : String(err));
                        }
                      })()}
                    />
                    <div style={{ flex: 1 }}>
                      <input
                        className="vs-input"
                        disabled={locked}
                        defaultValue={beat.motion_prompt}
                        placeholder="この区間の動き・カメラワーク"
                        onBlur={(e) => void (async () => {
                          if (e.target.value === beat.motion_prompt) return;
                          try {
                            await api.updateShotBeat(beat.id, { motion_prompt: e.target.value });
                            await reload();
                          } catch (err) {
                            setError(err instanceof Error ? err.message : String(err));
                          }
                        })()}
                      />
                      {audio && (
                        <div className="vs-mt-4">
                          <SpeechLinesEditor
                            lines={beat.speech_lines}
                            people={people}
                            disabled={locked}
                            onSave={(lines) => saveBeatLines(beat.id, lines)}
                          />
                        </div>
                      )}
                      {beat.has_segment_video && (
                        <button
                          className="vs-shot-video"
                          onClick={() => lightbox.open(
                            api.shotBeatVideoSrc(shot, beat.id),
                            `カット #${shot.ordinal} のビート #${beat.ordinal}`,
                            beat.segment_video_format === "mp4" ? "video" : "image",
                          )}
                        >
                          {beat.segment_video_format === "mp4" ? (
                            <video src={api.shotBeatVideoSrc(shot, beat.id)} muted loop autoPlay playsInline />
                          ) : (
                            <img src={api.shotBeatVideoSrc(shot, beat.id)} alt="この区間の動画" />
                          )}
                          <span className="vs-muted">この区間（クリックで拡大）</span>
                        </button>
                      )}
                    </div>
                    <button
                      className="vs-btn danger"
                      disabled={busy || locked}
                      onClick={() => void (async () => {
                        try {
                          await api.deleteShotBeat(beat.id);
                          await reload();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : String(err));
                        }
                      })()}
                    >
                      削除
                    </button>
                  </div>
                ))
              )}
              <div className="vs-row" style={{ marginTop: 8, alignItems: "flex-start", gap: 8 }}>
                <input
                  className="vs-input"
                  style={{ width: 72 }}
                  type="number"
                  min={0.5}
                  step={0.5}
                  disabled={locked}
                  value={beatDraft.duration_seconds}
                  onChange={(e) => setBeatDraft({ ...beatDraft, duration_seconds: Number(e.target.value) })}
                />
                <input
                  className="vs-input"
                  style={{ flex: 1 }}
                  disabled={locked}
                  value={beatDraft.motion_prompt}
                  placeholder="足すビートの動き・カメラワーク"
                  onChange={(e) => setBeatDraft({ ...beatDraft, motion_prompt: e.target.value })}
                />
                <button
                  className="vs-btn ghost"
                  disabled={busy || locked}
                  onClick={() => void (async () => {
                    try {
                      await pendingSave.current;
                      await api.createShotBeat(shot.id, beatDraft);
                      setBeatDraft({ duration_seconds: 3, motion_prompt: "" });
                      await reload();
                    } catch (err) {
                      setError(err instanceof Error ? err.message : String(err));
                    }
                  })()}
                >
                  ビートを足す
                </button>
              </div>
            </div>

            {shot.beats.length > 1 && (
              <div className="vs-field">
                <label>ビートの作り方</label>
                <select
                  className="vs-select"
                  disabled={locked}
                  value={shot.timeline_mode}
                  onChange={(e) => save({ timeline_mode: e.target.value as api.TimelineMode })}
                >
                  <option value="single">まとめて1回で作る（速い・時間の割り振りはモデル任せ）</option>
                  <option value="split">ビートごとに分けて作る（時間どおり・ビートの数だけ時間がかかる）</option>
                </select>
              </div>
            )}

          </>
        )}

        {/* --- たまにしか使わない指定は小さなボタンにまとめ、押したときと使っているときだけ開く --- */}
        <ExtraToggles items={extraToggles} />
        {showExtra("frames") && (
          <div className="vs-extra-panel">
            {/* --- 起点と構図 --- */}
            <div className="vs-field">
              <label>起点の構図</label>
              <input
                className="vs-input"
                value={fields.composition_prompt ?? ""}
                placeholder="例: バストアップにする、背後から見た構図にする"
                onChange={(e) => setFields({ ...fields, composition_prompt: e.target.value })}
                onBlur={() => save({ composition_prompt: fields.composition_prompt ?? "" })}
              />
              <div className="vs-muted">
                最初の1枚を、この指示で作り直します（書いただけでは使われません）。カットの中のカメラの動きは、動き・カメラワークの指示に書いてください。
              </div>
              <div className="vs-row">
                <button
                  className="vs-btn ghost"
                  disabled={busy || !(fields.composition_prompt ?? "").trim()}
                  onClick={() =>
                    void runner.run(
                      async () => {
                        await api.updateShot(shot.id, { composition_prompt: fields.composition_prompt ?? "" });
                        const r = await api.composeShotFrame(shot.id, { target: "start" });
                        return { job_id: r.job_id };
                      },
                      reload,
                      setError,
                      shot.id,
                    )
                  }
                >
                  起点を作り直す
                </button>
                {shot.has_custom_start_frame && (
                  <button
                    className="vs-btn ghost"
                    disabled={busy}
                    onClick={() => void (async () => {
                      try {
                        await api.clearShotFrame(shot.id, "start");
                        await reload();
                      } catch (e) {
                        setError(e instanceof Error ? e.message : String(e));
                      }
                    })()}
                  >
                    外して続きに戻す
                  </button>
                )}
                {audio && (
                  <button
                    className="vs-btn ghost"
                    disabled={
                      busy || shot.land_on_next_scene || !(fields.composition_prompt ?? "").trim()
                    }
                    onClick={() =>
                      void runner.run(
                        async () => {
                          const r = await api.composeShotFrame(shot.id, {
                            target: "end",
                            composition_prompt: fields.composition_prompt ?? "",
                          });
                          return { job_id: r.job_id };
                        },
                        reload,
                        setError,
                        shot.id,
                      )
                    }
                  >
                    {shot.has_custom_end_frame ? "着地の絵を作り直す" : "着地の絵にする"}
                  </button>
                )}
              </div>
              {shot.has_custom_end_frame && audio && (
                <div className="vs-row">
                  <span className="vs-muted">終わりの構図を固定しています。</span>
                  <button
                    className="vs-btn ghost"
                    disabled={busy}
                    onClick={() => void (async () => {
                      try {
                        await api.clearShotFrame(shot.id, "end");
                        await reload();
                      } catch (e) {
                        setError(e instanceof Error ? e.message : String(e));
                      }
                    })()}
                  >
                    着地の絵を外す
                  </button>
                </div>
              )}
            </div>

            {/* --- 次のシーンへの着地: 着地を固定できる作り方（音声付き）のときだけ出す --- */}
            {audio && (
              <div className="vs-field">
                <label>次のシーンへの着地</label>
                <label style={{ cursor: "pointer", display: "block" }}>
                  <input
                    type="checkbox"
                    checked={shot.land_on_next_scene}
                    // 外すのはいつでもできる。指定できるのは、着地の絵が1つに決まるときだけ。
                    disabled={
                      busy ||
                      (!shot.land_on_next_scene && (!shot.is_last_in_scene || shot.has_custom_end_frame))
                    }
                    onChange={(e) => save({ land_on_next_scene: e.target.checked })}
                  />{" "}
                  次のシーンの静止画を着地の絵にする
                </label>
                <div className="vs-muted">
                  このカットの動画を、次のシーンの静止画で終わるように作ります。次のシーンはその静止画から始まります。指定できるのは、シーンの最後のカットです。
                </div>
                {!shot.land_on_next_scene && shot.is_last_in_scene && shot.has_custom_end_frame && (
                  <div className="vs-muted">
                    構図を変えて作った着地の絵があるあいだは指定できません。先に「着地の絵を外す」を押してください。
                  </div>
                )}
                {shot.land_on_next_scene && shot.end_frame_blocked_reason && (
                  <div className="vs-warn vs-block-reason">{shot.end_frame_blocked_reason}</div>
                )}
              </div>
            )}
          </div>
        )}
        {showExtra("prompt") && (
          <div className="vs-extra-panel">
            <ShotPromptPanel
              shot={shot}
              prompt={prompt}
              drafts={drafts}
              setDrafts={setDrafts}
              busy={busy}
              onPrepare={preparePrompt}
              onSetEditMode={setEditMode}
              onSaveDrafts={saveDrafts}
            />
          </div>
        )}
        {showExtra("note") && (
          <div className="vs-extra-panel">
            <div className="vs-field">
              <label>コメント</label>
              <textarea
                className="vs-textarea"
                value={fields.note ?? ""}
                placeholder="例: あとで撮り直す"
                onChange={(e) => setFields({ ...fields, note: e.target.value })}
                onBlur={() => save({ note: fields.note ?? "" })}
              />
              <div className="vs-muted">
                自分用の覚え書きです。カットの一覧にそのまま出ます。生成の内容には影響しません。
              </div>
            </div>
          </div>
        )}
        {showExtra("engine") && (
          <div className="vs-extra-panel">
            <ShotEngineOverride
              shot={shot}
              disabled={busy || locked}
              onChange={(value) => save({ video_engine: value })}
            />
          </div>
        )}
        {/* 作る・作り直すは設定の一番下に置く。指示を確かめてから押す流れにするため
            （出来上がったカットでは畳まれているので、開かないと押せない）。 */}
        <button
          className="vs-btn vs-mt-8"
          disabled={busy || !shot.can_generate_video || !!endFrameBlockedReason}
          onClick={() =>
            void runner.run(
              async () => {
                await pendingSave.current;
                const r = await api.generateShotVideo(shot.id, {
                  continue_from_previous: true,
                  engine,
                });
                return { job_id: r.job_id };
              },
              reload,
              setError,
              shot.id,
            )
          }
        >
          {mine ? "生成中..." : shot.has_video ? "動画を作り直す" : "動画を生成"}
        </button>
        {/* 押せない理由は必ずボタンのそばに出す（押して409で気づく形にしない）。 */}
        {!shot.can_generate_video && (
          <div className="vs-warn vs-block-reason">{shot.video_blocked_reason}</div>
        )}
        {shot.can_generate_video && endFrameBlockedReason && (
          <div className="vs-warn vs-block-reason">{endFrameBlockedReason}</div>
        )}
      </details>

      {/* 進捗と中止は、畳んでも見えるように折りたたみの外へ出す。 */}
      {mine && <Progress value={runner.progress} label={runner.message} runner={runner} setError={setError} />}
      {busy && !mine && !sceneBatchRunning && (
        <div className="vs-muted vs-block-reason">
          他の生成が実行中です（GPUは1件ずつ使います）。終わるまでお待ちください。
        </div>
      )}
    </div>
  );
}

/**
 * このカットの生成に使う文。
 *
 * 用意できた文だけを出す。作りかけの文を見せると、画面に出ている文と実際に送られる文が
 * 食い違い、直したつもりの内容が結果に出ない。文は「文を作る」か「動画を生成」で作る。
 */
function ShotPromptPanel({
  shot,
  prompt,
  drafts,
  setDrafts,
  busy,
  onPrepare,
  onSetEditMode,
  onSaveDrafts,
}: {
  shot: api.Shot;
  prompt: api.ShotPromptState | null;
  drafts: string[];
  setDrafts: (value: string[]) => void;
  busy: boolean;
  onPrepare: () => void;
  onSetEditMode: (enabled: boolean) => void;
  onSaveDrafts: (segments: string[]) => void;
}) {
  const multiple = (prompt?.segments.length ?? 0) > 1;

  if (prompt?.edit_mode) {
    return (
      <div className="vs-field">
        <label>生成に使う文（直接書き直し中）</label>
        <div className="vs-muted">
          ここに書いた文がそのまま使われます。上の指示から作り直したいときは、書き直しをやめてください。
        </div>
        {prompt.segments.map((segment, index) => (
          <div key={segment.label} className="vs-mt-8">
            {multiple && (
              <div className="vs-muted">
                {segment.label}（{formatSeconds(segment.seconds)}）
              </div>
            )}
            <textarea
              className="vs-textarea"
              rows={8}
              value={drafts[index] ?? ""}
              onChange={(e) => setDrafts(drafts.map((text, i) => (i === index ? e.target.value : text)))}
              onBlur={() => {
                if (drafts[index] !== segment.prompt) onSaveDrafts(drafts);
              }}
            />
          </div>
        ))}
        <div className="vs-row vs-mt-8">
          <button className="vs-btn ghost" disabled={busy} onClick={() => onSetEditMode(false)}>
            書き直しをやめる（指示から作った文に戻す）
          </button>
        </div>
      </div>
    );
  }

  if (prompt?.ready) {
    return (
      <div className="vs-field">
        <label>生成に使う文</label>
        <div className="vs-muted">
          {shot.has_video
            ? "この動画を作ったときに使った文です。"
            : "動画を生成すると、この文が使われます。"}
        </div>
        {prompt.segments.map((segment) => (
          <div key={segment.label} className="vs-mt-8">
            {multiple && (
              <div className="vs-muted">
                {segment.label}（{formatSeconds(segment.seconds)}）
              </div>
            )}
            <pre className="vs-prompt-preview">{segment.prompt}</pre>
          </div>
        ))}
        <div className="vs-row vs-mt-8">
          <button className="vs-btn ghost" disabled={busy} onClick={onPrepare}>
            指示から作り直す
          </button>
          <button className="vs-btn ghost" disabled={busy} onClick={() => onSetEditMode(true)}>
            この文を直接書き直す
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="vs-field">
      <label>生成に使う文</label>
      <div className="vs-muted">
        {prompt?.stale
          ? "指示を変えたので、この文は作り直します。動画を生成すれば自動で作り直しますが、先に作って中身を確かめることもできます。"
          : "動画を生成すると、上の指示から文を作って使います。先に作って、中身を確かめておくこともできます。"}
      </div>
      <div className="vs-row vs-mt-8">
        <button className="vs-btn ghost" disabled={busy} onClick={onPrepare}>
          生成に使う文を作る
        </button>
      </div>
    </div>
  );
}

function engineLabel(engine: api.VideoEngine): string {
  return api.VIDEO_ENGINES.find((option) => option.id === engine)?.label ?? engine;
}

/**
 * このカットだけ作り方を変える欄。
 *
 * 1つの作品の中で作り方を変えることはまれなので、普段は出さない（小さなボタンから開く）。
 */
function ShotEngineOverride({
  shot,
  disabled,
  onChange,
}: {
  shot: api.Shot;
  disabled: boolean;
  onChange: (value: api.VideoEngine | "") => void;
}) {
  return (
    <div className="vs-field vs-shot-engine">
      <label>このカットだけ作り方を変える</label>
      <select
        className="vs-select"
        disabled={disabled}
        value={shot.video_engine}
        onChange={(e) => onChange(e.target.value as api.VideoEngine | "")}
      >
        <option value="">作品の設定に従う</option>
        {api.VIDEO_ENGINES.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
      {shot.video_engine === "wan22" && (
        <div className="vs-muted">
          Wan 2.2 のカットは音声を作りません。1本に書き出すと、このカットの間は無音になります。
        </div>
      )}
    </div>
  );
}

/** カットの設定のうち、たまにしか使わない指定。 */
type ShotExtra = "frames" | "beats" | "prompt" | "note" | "engine";

/**
 * カットの長さの欄。打っている途中の値では保存せず、欄を離れたときに範囲内なら保存する。
 * 範囲の外や空のまま離れたら、保存済みの値へ戻す。
 */
function ShotSecondsInput({
  value,
  disabled,
  onCommit,
}: {
  value: number;
  disabled: boolean;
  onCommit: (seconds: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <input
      className="vs-input vs-input-seconds"
      type="number"
      min={0.5}
      max={api.SHOT_DURATION_SECONDS_MAX}
      step={0.5}
      disabled={disabled}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const seconds = Math.round(Number(text) * 10) / 10;
        const valid =
          text.trim() !== "" &&
          Number.isFinite(seconds) &&
          seconds > 0 &&
          seconds <= api.SHOT_DURATION_SECONDS_MAX;
        if (!valid || seconds === value) {
          setText(String(value));
          return;
        }
        onCommit(seconds);
      }}
    />
  );
}
