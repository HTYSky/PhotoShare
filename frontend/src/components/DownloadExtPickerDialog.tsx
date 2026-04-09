import { useEffect, useMemo, useState } from "react";
import { labelForExtKey } from "../lib/downloadFormats";

type Props = {
  open: boolean;
  onClose: () => void;
  /** 规范化扩展名大写，如 CR3、MOV */
  extensions: string[];
  title?: string;
  busy?: boolean;
  /** 无扩展名信息时整包下载（不传 include_extensions） */
  onConfirmAll?: () => void;
  onConfirmExtensions: (selected: string[]) => void;
};

export function DownloadExtPickerDialog({
  open,
  onClose,
  extensions,
  title = "选择要下载的文件格式",
  busy = false,
  onConfirmAll,
  onConfirmExtensions,
}: Props) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const extKey = useMemo(() => [...extensions].sort().join("\0"), [extensions]);

  useEffect(() => {
    if (!open) return;
    setSelected(new Set(extensions));
  }, [open, extKey, extensions]);

  if (!open) return null;

  const toggle = (k: string) => {
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  };

  const allChecked = extensions.length > 0 && extensions.every((e) => selected.has(e));

  return (
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal
      aria-labelledby="download-ext-picker-title"
      onClick={onClose}
    >
      <div
        className="max-h-[min(80vh,520px)] w-full max-w-md overflow-hidden rounded-xl border border-zinc-600 bg-zinc-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="download-ext-picker-title" className="border-b border-zinc-700 px-4 py-3 text-sm font-medium text-zinc-100">
          {title}
        </h2>
        <div className="max-h-[min(50vh,360px)] overflow-y-auto px-4 py-3">
          {extensions.length === 0 ? (
            <p className="text-sm leading-relaxed text-zinc-400">
              当前选中项没有可用的扩展名信息，将按原文件打包全部相关文件。
            </p>
          ) : (
            <ul className="space-y-2">
              {extensions.map((k) => (
                <li key={k}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-zinc-700/80 bg-zinc-950/50 px-3 py-2 text-sm text-zinc-200 hover:bg-zinc-800/60">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-zinc-500 bg-zinc-900 text-cyan-600 focus:ring-cyan-500"
                      checked={selected.has(k)}
                      onChange={() => toggle(k)}
                      disabled={busy}
                    />
                    <span className="font-mono text-xs">{labelForExtKey(k)}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-700 px-4 py-3">
          {extensions.length > 0 ? (
            <button
              type="button"
              disabled={busy}
              className="text-xs text-zinc-500 underline-offset-2 hover:text-zinc-300 hover:underline disabled:opacity-40"
              onClick={() => setSelected(allChecked ? new Set() : new Set(extensions))}
            >
              {allChecked ? "全不选" : "全选"}
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              className="rounded-lg border border-zinc-600 px-3 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800 disabled:opacity-40"
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy || (extensions.length > 0 && selected.size === 0)}
              className="rounded-lg border border-cyan-700 bg-cyan-950/50 px-3 py-1.5 text-xs font-medium text-cyan-100 hover:bg-cyan-900/50 disabled:opacity-40"
              onClick={() => {
                if (extensions.length === 0) {
                  onConfirmAll?.();
                  return;
                }
                onConfirmExtensions(Array.from(selected));
              }}
            >
              {busy ? "打包中…" : "下载 ZIP"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
