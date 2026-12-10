import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "../api";
import { CharacterStudio } from "../CharacterStudio";
import { SectionHead } from "../SectionHead";
import { PortraitCropper } from "../PortraitCropper";
import { stillImageUsageItems, useDeletion } from "../useDeletion";

function PortraitPicker({
  character,
  onChanged,
}: {
  character: api.Character;
  onChanged: () => Promise<void> | void;
}) {
  const [options, setOptions] = useState<api.PortraitOption[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [cropping, setCropping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const portraitVersion = encodeURIComponent(character.portrait_version ?? character.id);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // 取り直している間も前の候補は出したままにする（開くたびに空へ戻さない）。
      setOptions(await api.listPortraitOptions(character.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [character.id]);

  // 開いている間は、この人物の状態が変わるたびに候補を取り直す。
  // 選べる写真は作業中に増える（人物候補や立ち絵を作る）ため、一度読んだきりに
  // すると、増えたはずの候補がいつまでも出てこない。
  useEffect(() => {
    if (!open) return;
    void load();
  }, [open, load, character.updated_at, character.figure_count, character.portrait_version]);

  async function apply(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
      await load();
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <details
      className="vs-collapse"
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary>代表写真を変える</summary>
      <div className="vs-detail-body">
        <p className="vs-muted">
          一覧に出す写真だけを変えます。合成に使う立ち絵はそのままです。
        </p>
        {error && <div className="vs-note warn">{error}</div>}
        {/* 読み込み中と「1枚も無い」を区別する。どちらも無表示だと、
            出てこないのが待ちなのか無いのか分からない。 */}
        {loading && options === null && (
          <div className="vs-muted">選べる写真を読み込んでいます…</div>
        )}
        {!loading && options !== null && options.length === 0 && (
          <div className="vs-muted">選べる写真がまだありません。手持ちの写真を使ってください。</div>
        )}
        {options !== null && options.length > 0 && (
          <div className="vs-portrait-options">
            {options.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`vs-portrait-option${option.selected ? " selected" : ""}`}
                disabled={busy}
                title={option.label}
                onClick={() => void apply(async () => {
                  await api.selectPortrait(character.id, option.id);
                  // 範囲は前の写真に合わせたもの。写真を変えたら決め直してもらう。
                  setCropping(false);
                })}
              >
                <img src={api.apiUrl(option.url)} alt={option.label} />
                <span>{option.label}</span>
              </button>
            ))}
          </div>
        )}
        <label className="vs-btn ghost vs-mt-10">
          手持ちの写真を使う
          <input
            type="file"
            accept="image/*"
            hidden
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.currentTarget.value = "";
              if (file) void apply(async () => {
                await api.uploadCharacterPortrait(character.id, file);
                setCropping(false);
              });
            }}
          />
        </label>

        <div className="vs-portrait-trim">
          {cropping ? (
            <>
              {!character.has_portrait_image && (
                <p className="vs-muted">
                  いま一覧に出ている立ち絵を代表写真にしてトリミングします。
                </p>
              )}
              <PortraitCropper
                src={`${api.characterPortraitSourceUrl(character.id)}?v=${portraitVersion}`}
                initial={character.portrait_crop ?? null}
                busy={busy}
                onSave={(crop) => void apply(async () => {
                  await api.setPortraitCrop(character.id, crop);
                  setCropping(false);
                })}
                onCancel={() => setCropping(false)}
              />
            </>
          ) : (
            <>
              {/* 選んだ写真が一覧でどう見えるかを、その場で出す（一覧と同じ枠・同じ画像）。 */}
              <span className="vs-muted">一覧での見え方</span>
              <img
                className={`vs-thumb face vs-portrait-preview${busy ? " busy" : ""}`}
                src={`${api.characterPortraitUrl(character.id)}?v=${portraitVersion}`}
                alt={`${character.name}の代表写真`}
              />
              <div className="vs-row">
                <button
                  type="button"
                  className="vs-btn ghost"
                  disabled={busy}
                  onClick={() => setCropping(true)}
                >
                  トリミングする
                </button>
                <button
                  type="button"
                  className="vs-btn ghost"
                  disabled={busy || !character.portrait_crop}
                  onClick={() => void apply(() => api.setPortraitCrop(character.id, null))}
                >
                  全体を表示
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </details>
  );
}

export function CharactersTab({ projectId, propsRevision }: { projectId: string; propsRevision: number }) {
  const [characters, setCharacters] = useState<api.Character[]>([]);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  // 開いている人物。開いている間はその人物の画面だけを出し、一覧は出さない。
  // 一覧の中で枠を広げると、人数が増えるほど縦に伸び、どこで作業が終わったのか分からない。
  const [openCharacterId, setOpenCharacterId] = useState<string | null>(null);
  // 一覧へ戻ったら一覧の先頭から見せる（人物の画面の下の方の位置のままにしない）。
  const listRef = useRef<HTMLDivElement>(null);
  const returnedToList = useRef(false);
  const deletion = useDeletion(setError);

  const reload = useCallback(async () => {
    try {
      setCharacters(await api.listCharacters(projectId));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [projectId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (openCharacterId !== null) {
      returnedToList.current = true;
      return;
    }
    if (!returnedToList.current) return;
    returnedToList.current = false;
    listRef.current?.scrollIntoView({ block: "start" });
  }, [openCharacterId]);

  async function guarded(fn: () => Promise<void>) {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const openCharacter = characters.find((character) => character.id === openCharacterId) ?? null;

  if (openCharacter) {
    return (
      <div>
        {error && <div className="vs-error">{error}</div>}
        <CharacterStudio
          key={openCharacter.id}
          character={openCharacter}
          onChanged={reload}
          onClose={() => setOpenCharacterId(null)}
          propsRevision={propsRevision}
          overviewExtras={(
            <>
              {Boolean(openCharacter.figure_count) && (
                <PortraitPicker character={openCharacter} onChanged={reload} />
              )}
              <div className="vs-row vs-mt-14">
                <button
                  className="vs-btn danger"
                  onClick={() => void deletion.ask(async () => {
                    const preview = await api.getCharacterDeletionPreview(openCharacter.id);
                    const items = stillImageUsageItems(preview.usage, "この人物が外れます");
                    if (preview.candidate_count) items.push(`人物候補 ${preview.candidate_count}枚`);
                    if (preview.figure_count) items.push(`立ち絵 ${preview.figure_count}枚`);
                    return {
                      title: `「${preview.name}」を削除しますか？`,
                      lead: `登場人物「${preview.name}」と、この人物のために作ったものをすべて削除します。元には戻せません。`,
                      items,
                      perform: async () => {
                        await api.deleteCharacter(openCharacter.id);
                        setOpenCharacterId(null);
                        await reload();
                      },
                    };
                  })}
                >
                  この人物を削除
                </button>
              </div>
            </>
          )}
        />
        {deletion.dialog}
      </div>
    );
  }

  return (
    <div ref={listRef} className="vs-character-list">
      {error && <div className="vs-error">{error}</div>}
      <div className="vs-card">
        <SectionHead title="登場人物を追加" />
        <div className="vs-row vs-mb-12">
          <input className="vs-input" style={{ maxWidth: 240 }} placeholder="名前" value={name} onChange={(e) => setName(e.target.value)} />
          <button
            className="vs-btn"
            disabled={!name.trim()}
            onClick={() => void guarded(async () => {
              const created = await api.createCharacter(projectId, { name: name.trim() });
              setName("");
              await reload();
              // 作ったらそのまま、その人物の画面でプロフィールから始める。
              setOpenCharacterId(created.id);
            })}
          >
            新規作成
          </button>
        </div>
      </div>

      {characters.length > 0 && (
        <p className="vs-muted vs-grid-lead">
          人物を選ぶと、その人物の画面で<strong>プロフィール → 人物候補 → 立ち絵</strong>の順に
          進めます。静止画の合成では、人物ごとに<strong>立ち絵</strong>を1枚使います。手持ちの
          全身画像があるなら、立ち絵の画面で登録するだけでも構いません。
        </p>
      )}
      <div className="vs-grid">
        {characters.map((character) => (
          <button
            key={character.id}
            type="button"
            className="vs-card vs-character-card"
            onClick={() => setOpenCharacterId(character.id)}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <strong>{character.name}</strong>
              {Boolean(character.figure_count) && (
                <span className="vs-pill model">立ち絵{character.figure_count}枚</span>
              )}
            </div>
            {character.figure_count ? (
              // 一覧は顔で見分ける。代表写真（顔が見える1枚）を出し、決めていなければ
              // 既定の立ち絵に落ちる。範囲を決めていればその範囲だけが返ってくる。
              <img
                className="vs-thumb face"
                src={`${api.characterPortraitUrl(character.id)}?v=${encodeURIComponent(character.portrait_version ?? character.id)}`}
                alt={character.name}
              />
            ) : (
              <div className="vs-thumb face" style={{ display: "grid", placeItems: "center" }}>
                <span className="vs-muted">立ち絵なし</span>
              </div>
            )}
            {/* この人物が静止画に出せる状態かどうかを、まず一言で出す。 */}
            <span className={`vs-status ${character.figure_count ? "ok" : "warn"}`}>
              {character.figure_count ? "静止画に出せます" : "立ち絵がまだありません"}
            </span>
            <span className="vs-character-card-open">開く →</span>
          </button>
        ))}
      </div>

      {deletion.dialog}
    </div>
  );
}

// ============================ 静止画 ============================
