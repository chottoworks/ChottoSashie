import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "./api";

export function useJobRunner() {
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState("");
  // 実行中のジョブが途中で書く結果（順に作る処理の「何件済んだか」など）。
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  // 中止できるように、実行中のジョブIDを持つ。
  const [jobId, setJobId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  // どのカード（素材・カット）の処理かを覚えて、進捗と中止をその場に出す。
  const [activeKey, setActiveKey] = useState<string | null>(null);
  // 開始と見張り直しが重なっても、追うのは1件だけにする（状態の更新は次の描画まで見えない）。
  const tracking = useRef(false);

  const track = useCallback(
    async (
      start: () => Promise<string>,
      onDone: () => void | Promise<void>,
      setError: (value: string | null) => void,
      key: string | null,
      initialMessage: string,
    ) => {
      if (tracking.current) return;
      tracking.current = true;
      setActiveKey(key);
      setRunning(true);
      setProgress(0);
      setMessage(initialMessage);
      setResult(null);
      setError(null);
      try {
        const job_id = await start();
        setJobId(job_id);
        const job = await api.pollJob(job_id, (j) => {
          setProgress(j.progress);
          setResult(j.result ?? null);
          // 順番待ちの間は、ジョブにまだ言葉が無い。待っていることをその場で分かるようにする。
          setMessage(j.state === "queued" ? "順番待ちです。ComfyUIの準備と前の処理が終わると始まります" : j.message ?? "");
        });
        // 中止は利用者の操作なので、失敗としては扱わない。
        if (job.state === "cancelled") {
          await onDone();
          return;
        }
        if (job.state !== "completed") {
          throw new Error(job.message ?? "処理に失敗しました");
        }
        await onDone();
      } catch (error) {
        setError(error instanceof Error ? error.message : String(error));
      } finally {
        tracking.current = false;
        setRunning(false);
        setCancelling(false);
        setJobId(null);
        setActiveKey(null);
      }
    },
    [],
  );

  const run = useCallback(
    (
      start: () => Promise<{ job_id: string }>,
      onDone: () => void | Promise<void>,
      setError: (value: string | null) => void,
      key: string | null = null,
    ) => track(async () => (await start()).job_id, onDone, setError, key, "開始しています"),
    [track],
  );

  /**
   * すでに始まっている処理を追い直す。
   *
   * 進み具合はこの部品が持っているので、画面を移ると消える。処理そのものはAPIの中で
   * 続いている（順番待ちなら、前の処理が終わってから始まる）ので、開き直したときに
   * ジョブを見つけて追い直し、進捗と中止をその場へ戻す。
   */
  const attach = useCallback(
    (
      jobId: string,
      onDone: () => void | Promise<void>,
      setError: (value: string | null) => void,
      key: string | null = null,
    ) => track(async () => jobId, onDone, setError, key, "状態を確かめています"),
    [track],
  );

  const cancel = useCallback(
    async (setError: (value: string | null) => void) => {
      if (!jobId || cancelling) return;
      setCancelling(true);
      try {
        await api.cancelJob(jobId);
      } catch (error) {
        setError(error instanceof Error ? error.message : String(error));
        setCancelling(false);
      }
    },
    [cancelling, jobId],
  );

  return { running, progress, message, result, run, attach, cancel, cancelling, jobId, activeKey };
}

/** 記録に残っている処理と、その処理の進捗を出す場所（カードのキー）。 */
type ResumeCandidate = { jobId: string | null; key: string | null };

/**
 * 開いたときに一度だけ、記録に残っている処理のうち終わっていないものを追い直す。
 *
 * `candidates` は記録を読み終えるまで null にしておく（読む前の空と、処理が無いことを
 * 取り違えない）。追い直すのは最初に見つかった1件だけ（1つの部品が追うのは1件）。
 */
export function useResumeJob(
  candidates: ResumeCandidate[] | null,
  attach: (jobId: string, key: string | null) => void,
  setError: (value: string | null) => void,
) {
  const checked = useRef(false);
  useEffect(() => {
    if (checked.current || candidates === null) return;
    checked.current = true;
    const started = candidates.filter((item): item is { jobId: string; key: string | null } => Boolean(item.jobId));
    if (started.length === 0) return;
    void (async () => {
      try {
        const jobs = await Promise.all(started.map(({ jobId }) => api.getJob(jobId)));
        const index = jobs.findIndex((job) => !api.isJobFinished(job));
        if (index >= 0) attach(started[index].jobId, started[index].key);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [candidates, attach, setError]);
}

/** 進み具合の記録（合成中・生成中の1件ごとの割合）。中身のカードが知らせてくる。 */
export function useProgressByItem() {
  const [progressById, setProgressById] = useState<Record<string, number>>({});
  const report = useCallback((id: string, progress: number | null) => {
    setProgressById((current) => {
      if (progress === null) {
        if (!(id in current)) return current;
        const rest = { ...current };
        delete rest[id];
        return rest;
      }
      return current[id] === progress ? current : { ...current, [id]: progress };
    });
  }, []);
  return [progressById, report] as const;
}
