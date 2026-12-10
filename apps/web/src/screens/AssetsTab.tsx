import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "../api";
import type { AssetKind } from "../api";
import { SectionHead } from "../SectionHead";
import { EditableName } from "../EditableName";
import { useLightbox } from "../Lightbox";
import { stillImageUsageItems, useDeletion } from "../useDeletion";
import { useJobRunner } from "../jobs";
import { Progress } from "../parts";

export function AssetsTab({
  projectId,
  kind,
  title,
  propsRevision = 0,
  onChanged,
}: {
  projectId: string;
  kind: AssetKind;
  title: string;
  /** 背景だけ: 小物の一覧が変わるたびに増える。別タブで小物を足したときに読み直す。 */
  propsRevision?: number;
  /** 一覧を読み直したとき（作成・生成・削除のあと）に知らせる。 */
  onChanged?: () => void;
}) {
  const [assets, setAssets] = useState<api.Asset[]>([]);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [prompts, setPrompts] = useState<Record<string, string>>({});
  // 背景だけ: バリエーションを作る欄（どの背景から作るか。null なら閉じている）。
  const [variationSource, setVariationSource] = useState<api.Asset | null>(null);
  const [variationKind, setVariationKind] = useState<api.BackgroundVariationKind>("prop");
  const [variationLabel, setVariationLabel] = useState("");
  const [variationInstruction, setVariationInstruction] = useState("");
  const [variationPropIds, setVariationPropIds] = useState<string[]>([]);
  const [propAssets, setPropAssets] = useState<api.Asset[]>([]);
  // 背景だけ: 開いているグループ（元の背景のID）。一覧には元の背景だけを並べ、
  // バリエーションはグループの画面で扱う。一覧に全部を広げると、グループが増えるほど
  // 縦に伸びて目当ての背景を探しにくい。
  const [openGroupId, setOpenGroupId] = useState<string | null>(null);
  // 画面を移ったら先頭から見せる。
  const screenRef = useRef<HTMLDivElement>(null);
  const gen = useJobRunner();
  const deletion = useDeletion(setError);
  const lightbox = useLightbox();

  // 例示は、どんな作品でも当てはまるものにする。
  // 背景と小物で同じ画面を使うので、その種類に合った例を出す。
  const isProp = kind === "prop-assets";
  const nameExample = isProp ? "例: 古い懐中時計" : "例: 夜の街角";
  const promptHint = isProp
    ? "形・素材・色・大きさが分かるように書きます"
    : "どんな場所か。時間帯や天気まで書くと安定します";

  const reload = useCallback(async () => {
    try {
      setAssets(await api.listAssets(projectId, kind));
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [projectId, kind, onChanged]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // 背景へ置く小物。背景の画面でだけ使う。「小物」のタブで変わったら読み直す。
  useEffect(() => {
    if (isProp) return;
    let alive = true;
    void (async () => {
      try {
        const found = await api.listAssets(projectId, "prop-assets");
        if (alive) setPropAssets(found);
      } catch {
        // 読めなくても、時間帯を変えるバリエーションは作れる。
        if (alive) setPropAssets([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [projectId, isProp, propsRevision]);

  async function guarded(fn: () => Promise<void>) {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const screenShown = useRef(false);
  useEffect(() => {
    // 最初に描いたときは送らない（タブを開いただけで画面が動かないように）。
    if (!screenShown.current) {
      screenShown.current = true;
      return;
    }
    screenRef.current?.scrollIntoView({ block: "start" });
  }, [openGroupId]);

  /** グループの画面を閉じて一覧へ戻る。作りかけのバリエーションの欄も閉じる。 */
  function closeGroup() {
    setVariationSource(null);
    setOpenGroupId(null);
  }

  function openVariation(asset: api.Asset) {
    setVariationSource(asset);
    setVariationKind("prop");
    setVariationLabel("");
    setVariationInstruction("");
    setVariationPropIds([]);
  }

  /** 背景をグループにまとめる。元の背景と、そこから作ったバリエーション。 */
  function assetGroups(): Array<{ base: api.Asset; variations: api.Asset[] }> {
    if (isProp) return assets.map((asset) => ({ base: asset, variations: [] }));
    const groups = assets
      .filter((asset) => !asset.base_asset_id)
      .map((base) => ({
        base,
        variations: assets
          .filter((asset) => asset.base_asset_id === base.id)
          // 作った順に並べる（名前や画像を変えても並びが入れ替わらないように）。
          .sort((left, right) => left.created_at.localeCompare(right.created_at)),
      }));
    // 元が見つからない派生も落とさない（それ自体を1つのグループとして出す）。
    const grouped = new Set(groups.flatMap((group) => [group.base, ...group.variations]));
    for (const asset of assets) {
      if (!grouped.has(asset)) groups.push({ base: asset, variations: [] });
    }
    return groups;
  }

  /** 画像のある背景・小物を、見えている並びのまま拡大する（前後へ送れる）。
   *  グループの画面ではそのグループの中だけ、小物は一覧全体を送る。 */
  function openAssetGallery(assetId: string) {
    const groups = assetGroups();
    const opened = groups.find((group) => group.base.id === openGroupId);
    const shown = (opened ? [opened] : groups)
      .flatMap((group) => [group.base, ...group.variations])
      .filter((asset) => asset.has_image);
    lightbox.openGallery(
      shown.map((asset) => ({
        src: api.assetImageSrc(kind, asset),
        caption: asset.name,
      })),
      shown.findIndex((asset) => asset.id === assetId),
    );
  }

  /** 背景・小物1件のカード。グループの画面でも小物の一覧でも同じものを使う。 */
  function renderAssetCard(asset: api.Asset) {
    // 欄に手を入れるまでは、今の画像を作ったときの文を出す（そのまま作り直したり、
    // 少し直して作り直したりできる）。
    const prompt = prompts[asset.id] ?? asset.input_prompt;
    // 生成するまでは、書き換えた文を捨てて今の画像を作ったときの文へ戻せる。
    const promptEdited = prompts[asset.id] !== undefined && prompts[asset.id] !== asset.input_prompt;
    return (
            <div key={asset.id} className="vs-card">
              <EditableName
                name={asset.name}
                onSave={async (newName) => {
                  await api.updateAsset(kind, asset.id, { name: newName });
                  await reload();
                }}
              />
              {asset.has_image ? (
                // 画像は長期キャッシュで配られるので、作り直したら別のURLにする
                // （idだけのURLでは、最初に作った1枚が出続ける）。
                <img
                  className="vs-thumb vs-zoomable vs-mt-8"
                  src={api.assetImageSrc(kind, asset)}
                  alt={asset.name}
                  onClick={() => openAssetGallery(asset.id)}
                />
              ) : (
                <div className="vs-thumb" style={{ display: "grid", placeItems: "center", marginTop: 8 }}>
                  <span className="vs-muted">画像なし</span>
                </div>
              )}
              <div className="vs-field vs-mt-10">
                <div className="vs-field-head">
                  <label htmlFor={`asset-prompt-${asset.id}`}>生成プロンプト</label>
                  <button
                    type="button"
                    className="vs-btn ghost vs-field-revert"
                    disabled={!promptEdited}
                    onClick={() =>
                      setPrompts((current) => {
                        const next = { ...current };
                        delete next[asset.id];
                        return next;
                      })
                    }
                  >
                    元に戻す
                  </button>
                </div>
                <textarea
                  id={`asset-prompt-${asset.id}`}
                  className="vs-textarea"
                  placeholder={promptHint}
                  value={prompt}
                  onChange={(e) => setPrompts((p) => ({ ...p, [asset.id]: e.target.value }))}
                />
              </div>
              <div className="vs-row">
                <button
                  className="vs-btn"
                  disabled={gen.running || !prompt.trim()}
                  onClick={() =>
                    void gen.run(
                      async () => {
                        const r = await api.generateAsset(kind, asset.id, { prompt: prompt.trim() });
                        return { job_id: r.job_id };
                      },
                      reload,
                      setError,
                      asset.id,
                    )
                  }
                >
                  {gen.activeKey === asset.id ? "生成中..." : "生成"}
                </button>
                <label className="vs-btn ghost">
                  画像を選択
                  <input
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void guarded(async () => {
                        await api.uploadAssetImage(kind, asset.id, file);
                        await reload();
                      });
                    }}
                  />
                </label>
                {!isProp && (
                  <button
                    className="vs-btn ghost"
                    disabled={gen.running || !asset.has_image}
                    onClick={() => openVariation(asset)}
                    title={
                      asset.has_image
                        ? "この背景に小物を置いた／時間帯を変えた背景を作ります"
                        : "先に画像を作るか選んでください"
                    }
                  >
                    ここから背景を作る
                  </button>
                )}
                <button
                  className="vs-btn danger"
                  onClick={() => void deletion.ask(async () => {
                    const preview = await api.getAssetDeletionPreview(kind, asset.id);
                    const followers = assets.filter((item) => item.base_asset_id === asset.id).length;
                    return {
                      title: `${title}「${preview.name}」を削除しますか？`,
                      lead: `${title}「${preview.name}」と、その画像を削除します。元には戻せません。`,
                      items: stillImageUsageItems(
                        preview.usage,
                        kind === "prop-assets" ? "この小物が外れます" : "この背景が外れます",
                      ),
                      note: followers
                        ? `この背景から作ったバリエーション${followers}件は消えずに残り、それぞれ1つの背景として一覧に並びます。`
                        : undefined,
                      perform: async () => {
                        await api.deleteAsset(kind, asset.id);
                        await reload();
                      },
                    };
                  })}
                >
                  削除
                </button>
              </div>
              {/* 進捗と中止は、その処理を始めたカードの中に出す。 */}
              {gen.activeKey === asset.id && (
                <Progress value={gen.progress} label={gen.message} runner={gen} setError={setError} />
              )}
              {gen.running && gen.activeKey !== asset.id && (
                <div className="vs-muted vs-block-reason">
                  他の生成が実行中です（GPUは1件ずつ使います）。終わるまでお待ちください。
                </div>
              )}
            </div>
    );
  }

  const groups = assetGroups();
  const openGroup = isProp ? null : groups.find((group) => group.base.id === openGroupId) ?? null;

  // 背景のグループの画面。元の背景と、そこから作ったバリエーションをまとめて扱う。
  if (openGroup) {
    const { base, variations } = openGroup;
    return (
      <div ref={screenRef} className="vs-asset-screen">
        {error && <div className="vs-error">{error}</div>}
        <div className="vs-card">
          {/* 名前の変更は各カードで行う（見出しと二重に置かない）。 */}
          <SectionHead
            back={{ label: "背景の一覧へ", onClick: closeGroup }}
            title={base.name}
            badges={<span className="vs-pill">バリエーション{variations.length}枚</span>}
          />
          <p className="vs-muted">
            元の背景から「ここから背景を作る」で、小物を置いた背景や時間帯・天気を変えた背景
            （バリエーション）を作れます。静止画では、このグループのどれか1枚を選びます。
            元の背景の名前を変えると、バリエーションの名前も合わせて変わります。
          </p>
          {variationSource && (
            <div className="vs-card">
              <SectionHead title={`「${variationSource.name}」から背景を作る`} />
              <p className="vs-muted">
                場所・構図・カメラの位置は元のまま、小物を置くか、時間帯・天気だけを変えます。
                出来上がりは同じグループの背景として並び、静止画ではどれか1枚を選びます。
              </p>
              <div className="vs-field">
                <label>何を変えるか</label>
                <div className="vs-row">
                  {(["prop", "time"] as const).map((value) => (
                    <label className="vs-choice" key={value}>
                      <input
                        type="radio"
                        name="background-variation-kind"
                        checked={variationKind === value}
                        onChange={() => {
                          setVariationKind(value);
                          if (value === "time") setVariationPropIds([]);
                        }}
                      />
                      <span>{value === "prop" ? "小物を置く" : "時間帯・天気を変える"}</span>
                    </label>
                  ))}
                </div>
                {variationKind === "time" && (
                  <span className="vs-muted">
                    時間帯を変えるときは、元の背景1枚だけを渡します（小物を一緒に渡すと
                    時間帯が変わりません）。
                  </span>
                )}
              </div>
              {variationKind === "prop" && (
                <div className="vs-field">
                  <label>置く小物（2つまで）</label>
                  <div className="vs-row">
                    {propAssets.length === 0 && (
                      <span className="vs-muted">
                        まだ小物がありません。「小物」タブで登録すると、ここで選べます。
                      </span>
                    )}
                    {propAssets.map((prop) => {
                      const picked = variationPropIds.includes(prop.id);
                      const full = !picked && variationPropIds.length >= 2;
                      return (
                        <label
                          key={prop.id}
                          className="vs-pill"
                          style={{ cursor: full ? "not-allowed" : "pointer", opacity: full ? 0.5 : undefined }}
                          title={full ? "小物は2つまでです" : undefined}
                        >
                          <input
                            type="checkbox"
                            checked={picked}
                            disabled={full}
                            onChange={() =>
                              setVariationPropIds((current) =>
                                current.includes(prop.id)
                                  ? current.filter((value) => value !== prop.id)
                                  : [...current, prop.id],
                              )
                            }
                          /> {prop.name}
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="vs-field">
                <label>{variationKind === "time" ? "どう変えるか" : "どこへ置くか（任意）"}</label>
                <input
                  className="vs-input"
                  value={variationInstruction}
                  placeholder={variationKind === "time" ? "例: 夕方にする" : "例: 手前の机の上に置く"}
                  onChange={(e) => setVariationInstruction(e.target.value)}
                />
              </div>
              <div className="vs-field">
                <label>元との違い（任意）</label>
                <input
                  className="vs-input"
                  style={{ maxWidth: 280 }}
                  value={variationLabel}
                  placeholder={variationKind === "time" ? "例: 夕方" : "例: 机に本"}
                  onChange={(e) => setVariationLabel(e.target.value)}
                />
                <span className="vs-muted">
                  名前の括弧書きになり、静止画で背景を選ぶときに見分けられます。空なら指示の先頭を使います。
                  名前は「{(openGroup?.base ?? variationSource).name}（{(variationLabel.trim() || variationInstruction.trim().slice(0, 30)) || "…"}）」になります。
                </span>
              </div>
              <div className="vs-row">
                <button
                  className="vs-btn"
                  disabled={
                    gen.running
                    || (variationKind === "time"
                      ? !variationInstruction.trim()
                      : variationPropIds.length === 0)
                  }
                  onClick={() =>
                    void gen.run(
                      async () => {
                        const result = await api.createBackgroundVariation(variationSource.id, {
                          kind: variationKind,
                          instruction: variationInstruction.trim(),
                          variant_label: variationLabel.trim(),
                          prop_asset_ids: variationPropIds,
                        });
                        setVariationSource(null);
                        return { job_id: result.job_id };
                      },
                      reload,
                      setError,
                      variationSource.id,
                    )
                  }
                >
                  背景を作る
                </button>
                <button className="vs-btn ghost" disabled={gen.running} onClick={() => setVariationSource(null)}>
                  やめる
                </button>
                <span className="vs-muted">
                  指示の反映を優先して作るので、1枚あたりの時間は最初の背景を作るときより
                  長くなります。
                </span>
              </div>
            </div>
          )}

          {/* 元の背景とバリエーションは横に並べて見比べる。元は先頭に置く。 */}
          <div className="vs-grid">
            {renderAssetCard(base)}
            {variations.map((variation) => renderAssetCard(variation))}
          </div>
          {variations.length === 0 && (
            <p className="vs-muted">バリエーションはまだありません。元の背景の「ここから背景を作る」で作れます。</p>
          )}
          <div className="vs-screen-footer">
            <button className="vs-btn" onClick={closeGroup}>
              閉じる
            </button>
          </div>
        </div>
        {deletion.dialog}
        {lightbox.node}
      </div>
    );
  }

  return (
    <div ref={screenRef} className="vs-asset-screen">
      {error && <div className="vs-error">{error}</div>}
      <div className="vs-card">
        <SectionHead title={`${title}を追加`} />
        <div className="vs-row">
          <input className="vs-input" style={{ maxWidth: 280 }} placeholder={`名前（${nameExample}）`} value={name} onChange={(e) => setName(e.target.value)} />
          <button
            className="vs-btn"
            disabled={!name.trim()}
            onClick={() =>
              void guarded(async () => {
                const created = await api.createAsset(projectId, kind, { name: name.trim() });
                setName("");
                await reload();
                // 背景は作ったらそのまま、その背景の画面で画像を作るところから始める。
                if (!isProp) setOpenGroupId(created.id);
              })
            }
          >
            追加
          </button>
        </div>
      </div>

      {isProp ? (
        <div className="vs-grid">{groups.map(({ base }) => renderAssetCard(base))}</div>
      ) : (
        <>
          {groups.length > 0 && (
            <p className="vs-muted vs-grid-lead">
              背景を選ぶと、その背景の画面で画像を作ったり、小物を置いた／時間帯を変えた
              バリエーションを足したりできます。
            </p>
          )}
          <div className="vs-grid">
            {groups.map(({ base, variations }) => {
              const members = [base, ...variations];
              const working = gen.activeKey !== null && members.some((asset) => asset.id === gen.activeKey);
              return (
                <button
                  key={base.id}
                  type="button"
                  className="vs-card vs-character-card"
                  onClick={() => setOpenGroupId(base.id)}
                >
                  <strong>{base.name}</strong>
                  {base.has_image ? (
                    <img
                      className="vs-thumb"
                      src={api.assetImageSrc(kind, base)}
                      alt={base.name}
                    />
                  ) : (
                    <div className="vs-thumb" style={{ display: "grid", placeItems: "center" }}>
                      <span className="vs-muted">画像なし</span>
                    </div>
                  )}
                  <span className="vs-row">
                    <span className={`vs-status ${variations.length ? "ok" : "idle"}`}>
                      バリエーション{variations.length}枚
                    </span>
                    {working && <span className="vs-status warn">生成中</span>}
                  </span>
                  <span className="vs-character-card-open">開く →</span>
                </button>
              );
            })}
          </div>
        </>
      )}
      {deletion.dialog}
      {lightbox.node}
    </div>
  );
}

// ============================ 登場人物 ============================

/** 一覧に出す代表写真を選び直し、一覧に出す範囲を決める。

    立ち絵には触れないので、何度変えても生成結果は変わらない。一覧には既定で
    写真の全体を出し、範囲を決めたときだけその範囲を出す。 */
