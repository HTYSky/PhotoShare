import { useCallback, useEffect, useMemo, useState } from "react";
import type { Asset, PhotoGroup } from "../types";
import type { DownloadZipOptions } from "../api";
import { bulkDeleteAssets, downloadZip, fetchAssets, fetchGroups } from "../api";
import { collectExtensionsFromAssets } from "../lib/downloadFormats";
import { DownloadExtPickerDialog } from "./DownloadExtPickerDialog";
import { IconTrash } from "./icons";

const PAGE_SIZE = 40;

function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

type FileSortMode =
  | "date_asc"
  | "date_desc"
  | "name_asc"
  | "name_desc"
  | "uploader_asc"
  | "uploader_desc"
  | "size_asc"
  | "size_desc";

/** 格式筛选：空=全部；__RAW__/ __NON_RAW__；否则为扩展名大写 */
type FormatFilterValue = "" | "__RAW__" | "__NON_RAW__" | string;

function assetDateMs(a: Asset): number {
  if (!a.captured_at) return 0;
  const ms = Date.parse(a.captured_at);
  return Number.isNaN(ms) ? 0 : ms;
}

function compareAssets(a: Asset, b: Asset, mode: FileSortMode): number {
  switch (mode) {
    case "date_asc":
      return assetDateMs(a) - assetDateMs(b);
    case "date_desc":
      return assetDateMs(b) - assetDateMs(a);
    case "name_asc":
      return a.original_filename.localeCompare(b.original_filename, "zh-CN");
    case "name_desc":
      return b.original_filename.localeCompare(a.original_filename, "zh-CN");
    case "uploader_asc":
      return a.uploader_name.localeCompare(b.uploader_name, "zh-CN");
    case "uploader_desc":
      return b.uploader_name.localeCompare(a.uploader_name, "zh-CN");
    case "size_asc":
      return a.file_size - b.file_size;
    case "size_desc":
      return b.file_size - a.file_size;
    default:
      return 0;
  }
}

function passesFormatFilter(a: Asset, filterFormat: FormatFilterValue): boolean {
  if (!filterFormat) return true;
  if (filterFormat === "__RAW__") return a.is_raw;
  if (filterFormat === "__NON_RAW__") return !a.is_raw;
  return (a.ext || "").toUpperCase() === filterFormat.toUpperCase();
}

/** 空=全部；__NONE__=无 EXIF 设备信息；否则为 capture_device 精确匹配 */
function passesDeviceFilter(a: Asset, filterDevice: string): boolean {
  if (!filterDevice) return true;
  if (filterDevice === "__NONE__") return !a.capture_device;
  return a.capture_device === filterDevice;
}

export function FileMode() {
  const [groups, setGroups] = useState<PhotoGroup[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [selectedAssets, setSelectedAssets] = useState<Set<string>>(new Set());
  const [downloadPickerOpen, setDownloadPickerOpen] = useState(false);
  const [downloadPickerExts, setDownloadPickerExts] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [sortMode, setSortMode] = useState<FileSortMode>("date_desc");
  const [filterUploader, setFilterUploader] = useState("");
  const [filterFormat, setFilterFormat] = useState<FormatFilterValue>("");
  const [filterDevice, setFilterDevice] = useState("");
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    const [g, a] = await Promise.all([fetchGroups(), fetchAssets()]);
    setGroups(g);
    setAssets(a);
  }, []);

  useEffect(() => {
    void load().catch((e) => setErr(String(e)));
  }, [load]);

  const groupById = useMemo(() => new Map(groups.map((x) => [x.id, x])), [groups]);

  const uniqueUploaders = useMemo(() => {
    const s = new Set(assets.map((a) => a.uploader_name));
    return Array.from(s).sort((x, y) => x.localeCompare(y, "zh-CN"));
  }, [assets]);

  const extOptions = useMemo(() => {
    const s = new Set<string>();
    for (const a of assets) {
      if (a.ext) s.add(a.ext.toUpperCase());
    }
    return Array.from(s).sort((x, y) => x.localeCompare(y));
  }, [assets]);

  const deviceOptions = useMemo(() => {
    const s = new Set<string>();
    let hasNoDevice = false;
    for (const a of assets) {
      const d = a.capture_device;
      if (d) s.add(d);
      else hasNoDevice = true;
    }
    const labels = Array.from(s).sort((x, y) => x.localeCompare(y, "zh-CN"));
    return { labels, hasNoDevice };
  }, [assets]);

  const displayAssets = useMemo(() => {
    let list = assets.slice();
    if (filterUploader) {
      list = list.filter((a) => a.uploader_name === filterUploader);
    }
    list = list.filter((a) => passesFormatFilter(a, filterFormat));
    list = list.filter((a) => passesDeviceFilter(a, filterDevice));
    list.sort((a, b) => compareAssets(a, b, sortMode));
    return list;
  }, [assets, sortMode, filterUploader, filterFormat, filterDevice]);

  useEffect(() => {
    setPage(1);
  }, [sortMode, filterUploader, filterFormat, filterDevice, assets.length]);

  const totalPages = Math.max(1, Math.ceil(displayAssets.length / PAGE_SIZE));

  useEffect(() => {
    setPage((p) => Math.min(Math.max(1, p), totalPages));
  }, [totalPages]);

  useEffect(() => {
    setSelectedAssets((prev) => {
      const valid = new Set(assets.map((a) => a.id));
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (valid.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [assets]);

  const safePage = Math.min(page, totalPages);
  const pageSlice = useMemo(() => {
    const p = Math.min(Math.max(1, page), totalPages);
    const start = (p - 1) * PAGE_SIZE;
    return displayAssets.slice(start, start + PAGE_SIZE);
  }, [displayAssets, page, totalPages]);

  function toggleAsset(id: string) {
    setSelectedAssets((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  function selectAllInDisplay() {
    setSelectedAssets(new Set(displayAssets.map((a) => a.id)));
  }

  const runFileDownload = useCallback(
    async (opts: DownloadZipOptions) => {
      const ids = Array.from(selectedAssets);
      if (ids.length === 0) return;
      setBusy(true);
      setErr(null);
      try {
        const blob = await downloadZip([], ids, opts);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "photoshare-download.zip";
        a.click();
        URL.revokeObjectURL(url);
      } catch (e) {
        setErr(String(e));
      } finally {
        setBusy(false);
      }
    },
    [selectedAssets],
  );

  const canDownload = selectedAssets.size > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 rounded-xl border border-zinc-200 bg-white/70 p-4 dark:border-zinc-800 dark:bg-zinc-900/40 sm:flex-row sm:items-end sm:justify-between">
        <button
          type="button"
          disabled={!canDownload || busy}
          onClick={() => {
            const picked = assets.filter((a) => selectedAssets.has(a.id));
            setDownloadPickerExts(collectExtensionsFromAssets(picked));
            setDownloadPickerOpen(true);
          }}
          className="rounded-lg border border-zinc-400 bg-zinc-200 px-4 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-300 disabled:opacity-40 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
        >
          {busy ? "打包中…" : "下载 ZIP"}
        </button>
        <button
          type="button"
          disabled={!canDownload || busy}
          onClick={() => {
            void (async () => {
              if (!confirm("确定删除已选中的照片吗？该操作不可恢复。")) return;
              setBusy(true);
              try {
                await bulkDeleteAssets([], Array.from(selectedAssets));
                setSelectedAssets(new Set());
                await load();
              } catch (e) {
                setErr(String(e));
              } finally {
                setBusy(false);
              }
            })();
          }}
          className="inline-flex items-center justify-center rounded-lg border border-red-700/60 px-3 py-2 text-sm text-red-300 hover:bg-red-950/20 disabled:opacity-40"
          title="删除已选"
          aria-label="删除已选"
        >
          <IconTrash className="h-5 w-5" />
        </button>
      </div>
      {err && <p className="text-sm text-red-400">{err}</p>}

      <section>
        <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
          <h3 className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-500">
            全部资产
          </h3>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
            <label className="flex min-w-[8rem] flex-col gap-1">
              <span className="text-xs text-zinc-500 dark:text-zinc-400">排序</span>
              <select
                className="rounded-lg border border-zinc-300 bg-zinc-50 px-2 py-1.5 text-xs font-medium text-zinc-900 dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-100"
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as FileSortMode)}
              >
                <option value="date_desc">日期（新→旧）</option>
                <option value="date_asc">日期（旧→新）</option>
                <option value="name_asc">文件名（A→Z）</option>
                <option value="name_desc">文件名（Z→A）</option>
                <option value="uploader_asc">上传者（A→Z）</option>
                <option value="uploader_desc">上传者（Z→A）</option>
                <option value="size_desc">大小（大→小）</option>
                <option value="size_asc">大小（小→大）</option>
              </select>
            </label>
            <label className="flex min-w-[8rem] flex-col gap-1">
              <span className="text-xs text-zinc-500 dark:text-zinc-400">上传者</span>
              <select
                className="rounded-lg border border-zinc-300 bg-zinc-50 px-2 py-1.5 text-xs font-medium text-zinc-900 dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-100"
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
            <label className="flex min-w-[8rem] flex-col gap-1">
              <span className="text-xs text-zinc-500 dark:text-zinc-400">类型 / 扩展名</span>
              <select
                className="rounded-lg border border-zinc-300 bg-zinc-50 px-2 py-1.5 text-xs font-medium text-zinc-900 dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-100"
                value={filterFormat}
                onChange={(e) => setFilterFormat(e.target.value as FormatFilterValue)}
              >
                <option value="">全部</option>
                <option value="__RAW__">仅 RAW</option>
                <option value="__NON_RAW__">非 RAW</option>
                {extOptions.map((ex) => (
                  <option key={ex} value={ex}>
                    .{ex}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-w-[8rem] flex-col gap-1">
              <span className="text-xs text-zinc-500 dark:text-zinc-400">拍摄设备</span>
              <select
                className="rounded-lg border border-zinc-300 bg-zinc-50 px-2 py-1.5 text-xs font-medium text-zinc-900 dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-100"
                value={filterDevice}
                onChange={(e) => setFilterDevice(e.target.value)}
              >
                <option value="">全部</option>
                {deviceOptions.labels.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
                {deviceOptions.hasNoDevice ? (
                  <option value="__NONE__">（无设备信息）</option>
                ) : null}
              </select>
            </label>
            <button
              type="button"
              disabled={displayAssets.length === 0}
              className="rounded-lg border-2 border-zinc-400 bg-white px-3 py-1.5 text-xs font-medium text-zinc-900 shadow-sm hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
              onClick={selectAllInDisplay}
            >
              全选{filterUploader || filterFormat || filterDevice ? "（当前筛选结果）" : "（全部文件）"}
            </button>
          </div>
        </div>
        <p className="mb-2 text-xs text-zinc-500 dark:text-zinc-500">
          共 {displayAssets.length} 个文件
          {assets.length !== displayAssets.length ? `（全部 ${assets.length} 个）` : ""}
          {displayAssets.length > 0 ? (
            <>
              ，第 {safePage} / {totalPages} 页
            </>
          ) : null}
        </p>
        <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-100 text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/50">
              <tr>
                <th className="w-10 p-3" />
                <th className="p-3">文件名</th>
                <th className="p-3">上传者</th>
                <th className="p-3">拍摄设备</th>
                <th className="p-3">类型</th>
                <th className="p-3">大小</th>
                <th className="p-3">分组</th>
              </tr>
            </thead>
            <tbody>
              {pageSlice.map((a) => {
                const gid = a.photo_group_id;
                const g = gid ? groupById.get(gid) : undefined;
                return (
                  <tr
                    key={a.id}
                    className="border-b border-zinc-200 hover:bg-zinc-100 dark:border-zinc-800/80 dark:hover:bg-zinc-900/40"
                  >
                    <td className="p-3">
                      <input
                        type="checkbox"
                        checked={selectedAssets.has(a.id)}
                        onChange={() => toggleAsset(a.id)}
                        className="h-4 w-4 rounded border-zinc-400 bg-white dark:border-zinc-600 dark:bg-zinc-950"
                      />
                    </td>
                    <td className="p-3 font-mono text-xs text-zinc-700 dark:text-zinc-200">
                      {a.original_filename}
                    </td>
                    <td className="p-3 text-zinc-500 dark:text-zinc-400">{a.uploader_name}</td>
                    <td className="max-w-[12rem] truncate p-3 text-xs text-zinc-500 dark:text-zinc-400" title={a.capture_device ?? ""}>
                      {a.capture_device ?? "—"}
                    </td>
                    <td className="p-3 text-zinc-500 dark:text-zinc-400">
                      {a.is_raw ? "RAW" : a.ext}
                    </td>
                    <td className="p-3 text-zinc-500">{fmtSize(a.file_size)}</td>
                    <td className="p-3 text-xs text-zinc-500">{g ? `${g.stem_normalized}` : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {totalPages > 1 && (
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-600 dark:text-zinc-300 dark:hover:bg-zinc-800"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              上一页
            </button>
            <span className="text-xs text-zinc-500">
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-600 dark:text-zinc-300 dark:hover:bg-zinc-800"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              下一页
            </button>
          </div>
        )}
      </section>
      <DownloadExtPickerDialog
        open={downloadPickerOpen}
        onClose={() => setDownloadPickerOpen(false)}
        extensions={downloadPickerExts}
        title="选择要下载的文件格式"
        busy={busy}
        onConfirmAll={async () => {
          setDownloadPickerOpen(false);
          await runFileDownload({ format: "all" });
        }}
        onConfirmExtensions={async (sel) => {
          setDownloadPickerOpen(false);
          await runFileDownload({ format: "all", include_extensions: sel });
        }}
      />
    </div>
  );
}
