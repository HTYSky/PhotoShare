import { useCallback, useEffect, useMemo, useState } from "react";
import type { PhotoGroup } from "../types";
import type { DownloadZipOptions } from "../api";
import { bulkDeleteAssets, downloadZip, fetchGroups } from "../api";
import { collectExtensionsFromSelectedGroups } from "../lib/downloadFormats";
import { DownloadExtPickerDialog } from "./DownloadExtPickerDialog";
import { Lightbox } from "./Lightbox";
import { PreviewGenerating } from "./PreviewGenerating";
import { IconTrash } from "./icons";
import { UploadQueue } from "./UploadQueue";

const BATCH_KEY = "photoshare_batch_id";
function baseName(name: string): string {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(0, i) : name;
}

/** 视频缩略图中央播放示意（不拦截点击，由外层 button 处理） */
function VideoThumbPlayOverlay() {
  return (
    <div
      className="pointer-events-none absolute inset-0 flex items-center justify-center"
      aria-hidden
    >
      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white shadow-lg ring-1 ring-white/30 backdrop-blur-[0.5px] sm:h-12 sm:w-12">
        <svg viewBox="0 0 24 24" className="ml-0.5 h-5 w-5 fill-current sm:h-6 sm:w-6">
          <path d="M8 5v14l11-7z" />
        </svg>
      </div>
    </div>
  );
}

type PreviewSortMode =
  | "date_asc"
  | "date_desc"
  | "name_asc"
  | "name_desc"
  | "uploader_asc"
  | "uploader_desc";

function shotOrUploadMs(g: PhotoGroup): number {
  const t = g.primary.captured_at || g.created_at;
  if (!t) return 0;
  const ms = Date.parse(t);
  return Number.isNaN(ms) ? 0 : ms;
}

function compareGroups(a: PhotoGroup, b: PhotoGroup, mode: PreviewSortMode): number {
  switch (mode) {
    case "date_asc":
      return shotOrUploadMs(a) - shotOrUploadMs(b);
    case "date_desc":
      return shotOrUploadMs(b) - shotOrUploadMs(a);
    case "name_asc":
      return a.stem_normalized.localeCompare(b.stem_normalized, "zh-CN");
    case "name_desc":
      return b.stem_normalized.localeCompare(a.stem_normalized, "zh-CN");
    case "uploader_asc":
      return a.uploader_name.localeCompare(b.uploader_name, "zh-CN");
    case "uploader_desc":
      return b.uploader_name.localeCompare(a.uploader_name, "zh-CN");
    default:
      return 0;
  }
}

function thumbRotation(deg: number | undefined): 0 | 90 | 180 | 270 {
  const x = Number(deg ?? 0);
  return [0, 90, 180, 270].includes(x) ? (x as 0 | 90 | 180 | 270) : 0;
}

function readOrCreateBatchId(): string {
  try {
    const s = sessionStorage.getItem(BATCH_KEY);
    if (s) return s;
  } catch {
    /* ignore */
  }
  const id = crypto.randomUUID();
  try {
    sessionStorage.setItem(BATCH_KEY, id);
  } catch {
    /* ignore */
  }
  return id;
}

export function PreviewMode({ userName }: { userName: string }) {
  const [groups, setGroups] = useState<PhotoGroup[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<PhotoGroup | null>(null);
  const [batchId, setBatchId] = useState(readOrCreateBatchId);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [downloadPickerOpen, setDownloadPickerOpen] = useState(false);
  const [downloadPickerExts, setDownloadPickerExts] = useState<string[]>([]);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [uploadRunning, setUploadRunning] = useState(false);
  const [sortMode, setSortMode] = useState<PreviewSortMode>("date_desc");
  const [filterUploader, setFilterUploader] = useState("");
  const [filterFormat, setFilterFormat] = useState("");
  const [filterDevice, setFilterDevice] = useState("");

  const load = useCallback(async () => {
    try {
      const g = await fetchGroups();
      setGroups(g);
      setErr(null);
    } catch (e) {
      setErr(String(e));
    }
  }, []);

  const runPreviewDownload = useCallback(async (opts: DownloadZipOptions) => {
    const groupIds = Array.from(selected);
    if (groupIds.length === 0) return;
    setDownloadBusy(true);
    try {
      const blob = await downloadZip(groupIds, [], opts);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "photoshare-preview-selected.zip";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(String(e));
    } finally {
      setDownloadBusy(false);
    }
  }, [selected]);

  useEffect(() => {
    void load();
  }, [load]);

  const needPoll = useMemo(
    () =>
      groups.some(
        (g) =>
          g.primary.preview_status === "pending" || g.primary.preview_status === "processing",
      ),
    [groups],
  );

  useEffect(() => {
    if (!needPoll) return;
    const id = window.setInterval(() => void load(), 2800);
    return () => clearInterval(id);
  }, [needPoll, load]);

  useEffect(() => {
    setOpen((prev) => {
      if (!prev) return prev;
      const g = groups.find((x) => x.id === prev.id);
      return g ?? prev;
    });
  }, [groups]);

  const uniqueUploaders = useMemo(() => {
    const s = new Set(groups.map((g) => g.uploader_name));
    return Array.from(s).sort((a, b) => a.localeCompare(b, "zh-CN"));
  }, [groups]);

  const formatTagOptions = useMemo(() => {
    const s = new Set<string>();
    for (const g of groups) {
      for (const t of g.format_tags ?? []) s.add(t.toUpperCase());
    }
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [groups]);

  const deviceTagOptions = useMemo(() => {
    const s = new Set<string>();
    let hasNoDevice = false;
    for (const g of groups) {
      const tags = g.device_tags ?? [];
      if (tags.length === 0) hasNoDevice = true;
      for (const t of tags) s.add(t);
    }
    const labels = Array.from(s).sort((a, b) => a.localeCompare(b, "zh-CN"));
    return { labels, hasNoDevice };
  }, [groups]);

  const displayGroups = useMemo(() => {
    let list = groups.slice();
    if (filterUploader) {
      list = list.filter((g) => g.uploader_name === filterUploader);
    }
    if (filterFormat) {
      const fu = filterFormat.toUpperCase();
      list = list.filter((g) => (g.format_tags ?? []).some((x) => x.toUpperCase() === fu));
    }
    if (filterDevice) {
      if (filterDevice === "__NONE__") {
        list = list.filter((g) => (g.device_tags ?? []).length === 0);
      } else {
        list = list.filter((g) => (g.device_tags ?? []).includes(filterDevice));
      }
    }
    list.sort((a, b) => compareGroups(a, b, sortMode));
    return list;
  }, [groups, sortMode, filterUploader, filterFormat, filterDevice]);

  useEffect(() => {
    if (!open) return;
    if (!displayGroups.some((g) => g.id === open.id)) setOpen(null);
  }, [open, displayGroups]);

  useEffect(() => {
    setSelected((prev) => {
      const ok = new Set(displayGroups.map((g) => g.id));
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (ok.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [displayGroups]);

  const openIndex = useMemo(
    () => (open ? displayGroups.findIndex((g) => g.id === open.id) : -1),
    [open, displayGroups],
  );

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-zinc-200 bg-white/70 p-4 dark:border-zinc-800 dark:bg-zinc-900/40">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm text-zinc-700 dark:text-zinc-300">上传原图（直传七牛 · 分片/断点）</p>
            <p className="text-xs text-zinc-500 dark:text-zinc-500">
              当前会话：{userName} · 批次 {batchId.slice(0, 8)}…
            </p>
          </div>
          <button
            type="button"
            title={uploadRunning ? "上传进行中，请等待完成后再切换批次" : "开始新的上传批次"}
            className={`self-start rounded-lg border border-zinc-300 px-3 py-2 text-xs text-zinc-600 hover:bg-zinc-100 dark:border-zinc-600 dark:text-zinc-400 dark:hover:bg-zinc-800 ${
              uploadRunning ? "opacity-70" : ""
            }`}
            onClick={() => {
              if (uploadRunning) {
                window.alert("请等待当前上传完成");
                return;
              }
              const id = crypto.randomUUID();
              try {
                sessionStorage.setItem(BATCH_KEY, id);
              } catch {
                /* ignore */
              }
              setBatchId(id);
            }}
          >
            新批次
          </button>
        </div>
        <UploadQueue
          batchId={batchId}
          onAllFinished={() => void load()}
          onRunningChange={setUploadRunning}
        />
      </div>
      {err && <p className="text-sm text-red-400">{err}</p>}
      <div className="flex flex-wrap items-end gap-x-2 gap-y-3 rounded-xl border border-zinc-200 bg-white/70 p-3 dark:border-zinc-800 dark:bg-zinc-900/40">
        <button
          type="button"
          className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
            selectMode
              ? "border-2 border-zinc-700 bg-zinc-800 text-white shadow-sm dark:border-zinc-400 dark:bg-zinc-200 dark:text-zinc-900"
              : "border-2 border-zinc-400 bg-white text-zinc-900 shadow-sm hover:bg-zinc-50 dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-50 dark:hover:bg-zinc-800"
          }`}
          onClick={() => {
            setSelectMode((v) => !v);
            if (selectMode) setSelected(new Set());
          }}
        >
          {selectMode ? "退出多选" : "多选"}
        </button>
        {selectMode && (
          <>
            <button
              type="button"
              disabled={displayGroups.length === 0}
              className="rounded-lg border-2 border-zinc-400 bg-white px-3 py-1.5 text-xs font-medium text-zinc-900 shadow-sm hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
              onClick={() => setSelected(new Set(displayGroups.map((g) => g.id)))}
            >
              全选
            </button>
            <button
              type="button"
              disabled={selected.size === 0}
              className="rounded-lg border border-zinc-400 bg-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-800 hover:bg-zinc-300 disabled:opacity-40 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              onClick={() => {
                const exts = collectExtensionsFromSelectedGroups(groups, selected);
                setDownloadPickerExts(exts);
                setDownloadPickerOpen(true);
              }}
            >
              下载已选({selected.size})
            </button>
            <button
              type="button"
              disabled={selected.size === 0}
              className="inline-flex items-center justify-center rounded-lg border border-red-700/50 px-2.5 py-1.5 text-xs text-red-300 disabled:opacity-40"
              onClick={async () => {
                if (!confirm(`确定删除已选 ${selected.size} 张照片吗？`)) return;
                await bulkDeleteAssets(Array.from(selected), []);
                setSelected(new Set());
                await load();
              }}
              title="删除已选"
              aria-label="删除已选"
            >
              <IconTrash className="h-4 w-4" />
            </button>
          </>
        )}
        <span
          className="mx-0.5 hidden h-6 w-px shrink-0 self-center bg-zinc-300 dark:bg-zinc-600 sm:block"
          aria-hidden
        />
        <label className="flex min-w-[7.5rem] flex-col gap-1">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">排序</span>
          <select
            className="rounded-lg border-2 border-zinc-300 bg-zinc-50 px-2 py-1.5 text-xs font-medium text-zinc-900 dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-100"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as PreviewSortMode)}
          >
            <option value="date_desc">日期（新→旧）</option>
            <option value="date_asc">日期（旧→新）</option>
            <option value="name_asc">文件名（A→Z）</option>
            <option value="name_desc">文件名（Z→A）</option>
            <option value="uploader_asc">上传者（A→Z）</option>
            <option value="uploader_desc">上传者（Z→A）</option>
          </select>
        </label>
        <label className="flex min-w-[7.5rem] flex-col gap-1">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">上传者</span>
          <select
            className="rounded-lg border-2 border-zinc-300 bg-zinc-50 px-2 py-1.5 text-xs font-medium text-zinc-900 dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-100"
            value={filterUploader}
            onChange={(e) => setFilterUploader(e.target.value)}
          >
            <option value="">全部</option>
            {uniqueUploaders.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-[7.5rem] flex-col gap-1">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">源文件格式</span>
          <select
            className="rounded-lg border-2 border-zinc-300 bg-zinc-50 px-2 py-1.5 text-xs font-medium text-zinc-900 dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-100"
            value={filterFormat}
            onChange={(e) => setFilterFormat(e.target.value)}
          >
            <option value="">全部</option>
            {formatTagOptions.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-[7.5rem] flex-col gap-1">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">拍摄设备</span>
          <select
            className="rounded-lg border-2 border-zinc-300 bg-zinc-50 px-2 py-1.5 text-xs font-medium text-zinc-900 dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-100"
            value={filterDevice}
            onChange={(e) => setFilterDevice(e.target.value)}
          >
            <option value="">全部</option>
            {deviceTagOptions.labels.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
            {deviceTagOptions.hasNoDevice ? (
              <option value="__NONE__">（无设备信息）</option>
            ) : null}
          </select>
        </label>
        <p className="min-w-0 shrink-0 pb-0.5 text-xs leading-5 text-zinc-500 dark:text-zinc-500 sm:ml-auto sm:pb-1.5">
          共 {displayGroups.length} 组
          {groups.length !== displayGroups.length ? `（已筛选，全部 ${groups.length} 组）` : ""}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
        {displayGroups.map((g) => {
          const a = g.primary;
          const rot = thumbRotation(g.display_rotation);
          const busy = a.preview_status === "pending" || a.preview_status === "processing";
          const failed = a.preview_status === "failed";
          return (
            <button
              type="button"
              key={g.id}
              className="group relative aspect-square overflow-hidden rounded-xl border border-zinc-200 bg-zinc-200 text-left transition hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-600"
              onClick={() => {
                if (selectMode) {
                  setSelected((prev) => {
                    const n = new Set(prev);
                    if (n.has(g.id)) n.delete(g.id);
                    else n.add(g.id);
                    return n;
                  });
                  return;
                }
                setOpen(g);
              }}
            >
              <div className="absolute inset-0 flex items-center justify-center bg-zinc-200 dark:bg-zinc-950">
                {busy ? (
                  <PreviewGenerating compact />
                ) : failed ? (
                  <span className="px-2 text-center text-xs text-amber-400">预览失败</span>
                ) : a.thumb_url ? (
                  <div
                    className="relative h-full w-full"
                    style={{ transform: rot ? `rotate(${rot}deg)` : undefined }}
                  >
                    <img src={a.thumb_url} alt="" className="h-full w-full object-cover" loading="lazy" />
                    {(a.media_type ?? "image") === "video" ? <VideoThumbPlayOverlay /> : null}
                  </div>
                ) : (
                  <span className="text-xs text-zinc-500 dark:text-zinc-500">无缩略图</span>
                )}
              </div>
              <div className="absolute right-2 top-2 flex max-w-[55%] flex-col items-end gap-1">
                {g.primary.media_type === "video" && (
                  <span className="rounded bg-emerald-950/90 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-emerald-100 ring-1 ring-emerald-400/40">
                    视频
                  </span>
                )}
                {g.has_live_photo_bundle && (
                  <span
                    className="rounded bg-cyan-950/90 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-cyan-100 ring-1 ring-cyan-400/40"
                    title="含静图与动态短片（如实况照片）"
                  >
                    实况
                  </span>
                )}
                {g.has_raw_member && (
                  <span className="rounded bg-zinc-950/85 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-white ring-1 ring-white/30">
                    RAW
                  </span>
                )}
              </div>
              {selectMode && (
                <span
                  className={`absolute left-2 top-2 rounded-full border px-1.5 py-0.5 text-[10px] ${
                    selected.has(g.id)
                      ? "border-zinc-400 bg-zinc-200/90 text-zinc-800 dark:border-zinc-500 dark:bg-zinc-700/80 dark:text-zinc-100"
                      : "border-zinc-500 bg-black/40 text-zinc-300"
                  }`}
                >
                  {selected.has(g.id) ? "已选" : "选择"}
                </span>
              )}
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-2 pt-8">
                <p className="truncate text-xs text-zinc-200">{baseName(a.original_filename)}</p>
                <p className="truncate text-[10px] text-zinc-400">{a.uploader_name}</p>
              </div>
            </button>
          );
        })}
      </div>
      {open && (
        <Lightbox
          key={open.id}
          group={open}
          currentUserName={userName}
          onClose={() => setOpen(null)}
          onRefresh={() => void load()}
          onPrev={openIndex > 0 ? () => setOpen(displayGroups[openIndex - 1]!) : undefined}
          onNext={
            openIndex >= 0 && openIndex < displayGroups.length - 1
              ? () => setOpen(displayGroups[openIndex + 1]!)
              : undefined
          }
        />
      )}
      <DownloadExtPickerDialog
        open={downloadPickerOpen}
        onClose={() => setDownloadPickerOpen(false)}
        extensions={downloadPickerExts}
        title="选择要下载的文件格式"
        busy={downloadBusy}
        onConfirmAll={async () => {
          setDownloadPickerOpen(false);
          await runPreviewDownload({ format: "all" });
        }}
        onConfirmExtensions={async (sel) => {
          setDownloadPickerOpen(false);
          await runPreviewDownload({ format: "all", include_extensions: sel });
        }}
      />
    </div>
  );
}
