import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getUploadToken,
  uploadCheck,
  uploadClone,
  uploadComplete,
} from "../api";
import { formatUnknownError } from "../lib/formatUnknownError";
import { hashFileSha256 } from "../lib/hashFile";
import { uploadFileResumable } from "../lib/qiniuResumableUpload";
import { IconUpload } from "./icons";

/**
 * macOS Safari 文件框：仅靠 image/* 无法匹配 CR3 等 RAW（系统 UTI 非泛型 image），须显式列出扩展名，
 * 否则在「自定义格式」下会呈灰色不可选。
 */
const FILE_INPUT_ACCEPT = [
  "image/*",
  "video/*",
  // 手机实况 / 动态照片：静图多为 HEIC/JPG，配套短片为 MOV/MP4；显式列出利于 iOS/WebKit 可选中
  ".heic",
  ".heif",
  ".heics",
  ".hif",
  ".jpg",
  ".jpeg",
  ".jpe",
  ".jfif",
  ".pjpeg",
  ".png",
  ".dng",
  // 常见相机 RAW（与 image/* 并列，供 WebKit 正确放行）
  ".cr2",
  ".cr3",
  ".crw",
  ".nef",
  ".nrw",
  ".arw",
  ".sr2",
  ".srf",
  ".raf",
  ".orf",
  ".rw2",
  ".pef",
  ".x3f",
  ".3fr",
  ".fff",
  ".mef",
  ".mos",
  ".mrw",
  ".erf",
  ".kdc",
  ".dcr",
  ".bay",
  ".raw",
  ".rwl",
  ".srw",
  ".iiq",
  ".mov",
  ".mp4",
  ".m4v",
  ".mkv",
  ".webm",
  ".mts",
  ".m2ts",
  ".insv",
  ".3gp",
  ".3g2",
].join(",");

export type RowStatus =
  | { phase: "queued" }
  | { phase: "hashing"; pct: number }
  | { phase: "checking" }
  | { phase: "skipped" }
  | { phase: "uploading"; pct: number }
  | { phase: "completing" }
  | { phase: "done" }
  | { phase: "error"; message: string };

export type UploadRow = {
  id: string;
  name: string;
  size: number;
  status: RowStatus;
};

function rowId(f: File): string {
  return `${f.name}\0${f.size}\0${f.lastModified}`;
}

function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function fmtSpeed(bps: number): string {
  if (!bps || !Number.isFinite(bps)) return "—";
  if (bps < 1024) return `${bps.toFixed(0)} B/s`;
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(1)} KB/s`;
  return `${(bps / 1024 / 1024).toFixed(1)} MB/s`;
}

function phaseLabel(s: RowStatus): string {
  switch (s.phase) {
    case "queued":
      return "排队";
    case "hashing":
      return "校验哈希";
    case "checking":
      return "查重";
    case "skipped":
      return "已跳过（库中已有）";
    case "uploading":
      return "上传";
    case "completing":
      return "登记";
    case "done":
      return "完成";
    case "error":
      return "失败";
    default:
      return "";
  }
}

/** 固定并发数的工作池 */
async function runPool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      await fn(items[idx]!);
    }
  }
  const n = Math.min(limit, Math.max(1, items.length));
  await Promise.all(Array.from({ length: n }, () => worker()));
}

export function UploadQueue({
  batchId,
  onAllFinished,
  onRunningChange,
}: {
  batchId: string;
  onAllFinished: () => void;
  /** 上传队列是否正在执行（含哈希、上传、登记） */
  onRunningChange?: (running: boolean) => void;
}) {
  const [rows, setRows] = useState<UploadRow[]>([]);
  const [running, setRunning] = useState(false);
  const uploadConcurrency = Math.min(8, Math.max(4, (navigator.hardwareConcurrency || 6) - 2));

  useEffect(() => {
    onRunningChange?.(running);
  }, [running, onRunningChange]);

  /** 按实际上传字节累计，仅用「全会话总字节 / 时间」估算吞吐，不用单文件瞬时速度（后者在分片回调过密时会严重偏大） */
  const sessionBytesRef = useRef(0);
  const lastLoadedByIdRef = useRef<Map<string, number>>(new Map());
  const speedMarkRef = useRef({ t: performance.now(), bytes: 0 });
  const [totalBps, setTotalBps] = useState(0);

  /** 至少经过 MIN_WINDOW_MS 才更新一次，避免用极短 dt 算出虚高速率 */
  const MIN_SPEED_WINDOW_MS = 450;

  const flushAggregateSpeed = useCallback(() => {
    const now = performance.now();
    const mark = speedMarkRef.current;
    if (now - mark.t < MIN_SPEED_WINDOW_MS) return;

    const dt = (now - mark.t) / 1000;
    const db = sessionBytesRef.current - mark.bytes;
    if (dt <= 0) return;

    const bps = Math.max(0, db / dt);
    mark.t = now;
    mark.bytes = sessionBytesRef.current;
    setTotalBps(bps);
  }, []);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => flushAggregateSpeed(), 250);
    return () => clearInterval(id);
  }, [running, flushAggregateSpeed]);

  const updateRow = useCallback((id: string, status: RowStatus) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
  }, []);

  const processOne = useCallback(
    async (file: File, id: string) => {
      try {
        updateRow(id, { phase: "hashing", pct: 0 });
        const hash = await hashFileSha256(file, (loaded, total) => {
          updateRow(id, { phase: "hashing", pct: Math.round((loaded / total) * 100) });
        });

        updateRow(id, { phase: "checking" });
        const chk = await uploadCheck(hash, file.size);
        if (chk.duplicate && chk.source_asset_id) {
          await uploadClone(chk.source_asset_id, hash, file.size, file.name, batchId);
          updateRow(id, { phase: "skipped" });
          return;
        }

        updateRow(id, { phase: "uploading", pct: 0 });
        const tok = await getUploadToken(file.name, batchId, file.size);
        await uploadFileResumable(file, tok, (p) => {
          const prev = lastLoadedByIdRef.current.get(id) ?? 0;
          const d = p.loaded - prev;
          if (d > 0 && d <= file.size + 1) {
            // 首个上传字节前可能经历长时间哈希；不把这段时间算进总速度分母
            if (sessionBytesRef.current === 0) {
              speedMarkRef.current = { t: performance.now(), bytes: 0 };
            }
            sessionBytesRef.current += d;
          }
          lastLoadedByIdRef.current.set(id, p.loaded);
          updateRow(id, { phase: "uploading", pct: p.percent });
          flushAggregateSpeed();
        });

        updateRow(id, { phase: "completing" });
        await uploadComplete(tok.key, file.name, batchId, file.size, file.type || null, hash);
        updateRow(id, { phase: "done" });
      } catch (e) {
        updateRow(id, {
          phase: "error",
          message: formatUnknownError(e),
        });
      }
    },
    [batchId, updateRow],
  );

  const start = useCallback(
    async (fileList: File[]) => {
      if (!fileList.length) return;
      sessionBytesRef.current = 0;
      lastLoadedByIdRef.current.clear();
      speedMarkRef.current = { t: performance.now(), bytes: 0 };
      setTotalBps(0);
      const list = fileList.map((f) => ({
        id: rowId(f),
        name: f.name,
        size: f.size,
        status: { phase: "queued" as const },
      }));
      setRows(list);
      setRunning(true);
      const fileByRow = new Map(list.map((r, j) => [r.id, fileList[j]!]));
      await runPool(list, uploadConcurrency, (row) => processOne(fileByRow.get(row.id)!, row.id));
      setRunning(false);
      setTotalBps(0);
      onAllFinished();
    },
    [onAllFinished, processOne, uploadConcurrency],
  );

  const progressSummary = useMemo(() => {
    const done = rows.filter(
      (r) => r.status.phase === "done" || r.status.phase === "skipped",
    ).length;
    return { total: rows.length, done };
  }, [rows]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-zinc-300 bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-800 shadow-sm transition hover:bg-zinc-200 disabled:opacity-40 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700">
          <input
            type="file"
            multiple
            accept={FILE_INPUT_ACCEPT}
            className="hidden"
            disabled={running}
            onChange={(e) => {
              const fs = e.target.files;
              if (fs?.length) void start(Array.from(fs));
              e.target.value = "";
            }}
          />
          <IconUpload className="h-4 w-4 shrink-0" />
          {running ? `上传中 ${progressSummary.done}/${progressSummary.total}…` : "上传照片 / 视频"}
        </label>
        <div className="flex items-center gap-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-500">并行 {uploadConcurrency} 路 · 哈希去重 · 分片断点续传（七牛 SDK）</p>
          <p className="w-[130px] text-right font-mono tabular-nums text-xs text-zinc-500 dark:text-zinc-400">
            总速度 {fmtSpeed(totalBps)}
          </p>
        </div>
      </div>

      {rows.length > 0 && (
        <div className="max-h-72 overflow-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-zinc-100/95 text-zinc-500 dark:bg-zinc-900/95">
              <tr>
                <th className="p-2 font-medium">文件</th>
                <th className="p-2 font-medium">阶段</th>
                <th className="p-2 font-medium">进度</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-zinc-200 dark:border-zinc-800/80">
                  <td className="p-2 font-mono text-zinc-700 dark:text-zinc-300">
                    <div className="max-w-[200px] truncate" title={r.name}>
                      {r.name}
                    </div>
                    <div className="text-[10px] text-zinc-500 dark:text-zinc-500">{fmtSize(r.size)}</div>
                  </td>
                  <td className="p-2 text-zinc-500 dark:text-zinc-400">{phaseLabel(r.status)}</td>
                  <td className="p-2 text-zinc-700 dark:text-zinc-300">
                    {r.status.phase === "hashing" && `${r.status.pct}%`}
                    {r.status.phase === "uploading" && `${r.status.pct.toFixed(1)}%`}
                    {(r.status.phase === "done" || r.status.phase === "skipped") && "100%"}
                    {r.status.phase === "error" && (
                      <span className="text-red-400" title={r.status.message}>
                        {r.status.message.slice(0, 40)}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
