import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Asset, PhotoComment, PhotoGroup } from "../types";
import {
  deleteAsset,
  deleteComment,
  downloadZip,
  fetchAsset,
  fetchGroupComments,
  patchGroupRotation,
  postGroupComment,
  retryPreview,
} from "../api";
import { normalizeExt } from "../lib/downloadFormats";
import { DownloadExtPickerDialog } from "./DownloadExtPickerDialog";
import { IconTrash, IconX } from "./icons";
import { PreviewGenerating } from "./PreviewGenerating";
import { LocationMiniMap } from "./LocationMiniMap";

function formatDurationSec(sec: unknown): string {
  if (typeof sec !== "number" || !Number.isFinite(sec) || sec < 0) return "—";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatPixelDimensions(ex: Record<string, unknown> | null): string {
  if (!ex) return "—";
  const w = exifValues(ex, ["ImageWidth", "ExifImageWidth", "PixelXDimension", "width"]);
  const h = exifValues(ex, ["ImageHeight", "ImageLength", "ExifImageHeight", "PixelYDimension", "height"]);
  if (w && h) return `${w}×${h}px`;
  return "—";
}

function formatFpsDisplay(v: unknown): string {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return "—";
  const s = v >= 100 ? v.toFixed(1) : Number.isInteger(v) ? String(v) : v.toFixed(3).replace(/\.?0+$/, "");
  return `${s} fps`;
}

function formatBitrateBps(bps: unknown): string {
  if (bps === undefined || bps === null) return "—";
  const n = typeof bps === "string" ? parseFloat(bps) : typeof bps === "number" ? bps : NaN;
  if (!Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)} Gbps`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)} Mbps`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)} kbps`;
  return `${n} bps`;
}

function formatVideoBitrateSummary(ex: Record<string, unknown>): string {
  const v = ex.video_bit_rate;
  const a = ex.audio_bit_rate;
  const f = ex.format_bit_rate;
  const parts: string[] = [];
  if (typeof v === "number" && v > 0) parts.push(`视频 ${formatBitrateBps(v)}`);
  if (typeof a === "number" && a > 0) parts.push(`音频 ${formatBitrateBps(a)}`);
  if (typeof f === "number" && f > 0) parts.push(`合计 ${formatBitrateBps(f)}`);
  return parts.length ? parts.join(" · ") : "—";
}

function IconCamera() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M3 8h4l2-2h6l2 2h4v11H3z" />
      <circle cx="12" cy="13" r="4" />
    </svg>
  );
}
function IconAperture() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="9" />
      <path d="M14.3 3.4 9 12h12M20.6 14.3 12 9v12M9.7 20.6 15 12H3M3.4 9.7 12 15V3" />
    </svg>
  );
}
function IconShutter() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3v9l7.8-4.5M4.2 7.5 12 12l-7.8 4.5M12 21v-9" />
    </svg>
  );
}
function IconIso() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M8 8v8M6 8h4M6 16h4M12 8h3a2 2 0 0 1 0 4h-3V8zM12 12h3a2 2 0 0 1 0 4h-3v-4z" />
    </svg>
  );
}
function IconFocal() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
      <circle cx="12" cy="12" r="9" />
    </svg>
  );
}
function IconLens() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="2" />
    </svg>
  );
}

/** 像素尺寸（画幅框线） */
function IconDimensions() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M4 9V6a2 2 0 0 1 2-2h3M4 15v3a2 2 0 0 0 2 2h3m8-14h3a2 2 0 0 1 2 2v3m0 8v3a2 2 0 0 1-2 2h-3" />
    </svg>
  );
}

/** 时长：时钟 */
function IconDuration() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l4 2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** 帧率（视频）：多帧胶片条 */
function IconVideoFps() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="6" width="5" height="12" rx="0.5" />
      <rect x="9.5" y="6" width="5" height="12" rx="0.5" />
      <rect x="16" y="6" width="5" height="12" rx="0.5" />
      <path d="M4 9h2M4 15h2M10.5 9h2M10.5 15h2M17 9h2M17 15h2" strokeWidth="1.5" />
    </svg>
  );
}

/** 码率：柱状表示数据量/吞吐 */
function IconDataBitrate() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M5 18V11M9 18V8M13 18V5M17 18v-7" strokeLinecap="round" />
    </svg>
  );
}

/** 视频编码：监视器内的播放三角 */
function IconVideoCodec() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M10 9.5v5l4.5-2.5L10 9.5z" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** 音频编码：扬声器声波 */
function IconAudioCodec() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M4 10v4l3 2V8l-3 2z" strokeLinejoin="round" />
      <path d="M14.5 9.5a4 4 0 0 1 0 5" strokeLinecap="round" />
      <path d="M17 7a7 7 0 0 1 0 10" strokeLinecap="round" />
    </svg>
  );
}

function baseName(name: string): string {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(0, i) : name;
}

/** 按容器与旋转角度计算缩放，使旋转后轴对齐包围盒完整落在可视区内 */
function LightboxPreviewImage({
  src,
  alt,
  rotation,
}: {
  src: string;
  alt: string;
  rotation: 0 | 90 | 180 | 270;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ cw: 0, ch: 0 });
  const [natural, setNatural] = useState<{ iw: number; ih: number } | null>(null);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const cr = entries[0]?.contentRect;
      if (!cr) return;
      setBox({ cw: cr.width, ch: cr.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    setNatural(null);
  }, [src]);

  const layout = useMemo(() => {
    if (!natural || box.cw <= 1 || box.ch <= 1) return null;
    const { iw, ih } = natural;
    const rw = rotation === 90 || rotation === 270 ? ih : iw;
    const rh = rotation === 90 || rotation === 270 ? iw : ih;
    const s = Math.min(box.cw / rw, box.ch / rh);
    return { w: iw * s, h: ih * s };
  }, [natural, box.cw, box.ch, rotation]);

  return (
    <div
      ref={wrapRef}
      className="relative flex h-full min-h-0 w-full min-w-0 flex-1 flex-col bg-zinc-900"
    >
      <div className="flex h-full min-h-0 w-full flex-1 items-center justify-center overflow-auto">
        <img
          src={src}
          alt={alt}
          className="max-w-none shrink-0 object-contain"
          style={
            layout
              ? {
                  width: layout.w,
                  height: layout.h,
                  transform: `rotate(${rotation}deg)`,
                }
              : { opacity: 0, width: 1, height: 1 }
          }
          onLoad={(e) => {
            const im = e.currentTarget;
            if (im.naturalWidth > 0 && im.naturalHeight > 0) {
              setNatural({ iw: im.naturalWidth, ih: im.naturalHeight });
            }
          }}
          draggable={false}
        />
      </div>
    </div>
  );
}

function exifValue(exif: Record<string, unknown> | null, key: string): string | null {
  if (!exif) return null;
  if (exif[key] !== undefined && exif[key] !== null) return String(exif[key]);
  for (const [k, v] of Object.entries(exif)) {
    if (k === key || k.endsWith(`:${key}`)) {
      if (v !== undefined && v !== null && String(v) !== "") return String(v);
    }
  }
  return null;
}

/** 依次尝试多个 Exif 键名（兼容 ExifTool / 内嵌缩略图等不同来源） */
function exifValues(exif: Record<string, unknown> | null, keys: string[]): string | null {
  for (const key of keys) {
    const v = exifValue(exif, key);
    if (v) return v;
  }
  return null;
}

/** 将数值光圈显示为 f/2.8 形式 */
function formatApertureForDisplay(raw: string | null): string {
  if (raw == null || raw === "" || raw === "—") return "—";
  const t = raw.trim();
  if (/^f\s*\/\s*\S+/i.test(t)) return t.replace(/^f\s*\/\s*/i, "f/");
  const n = parseFloat(t.replace(/^[=f/]+/i, "").trim());
  if (!Number.isNaN(n)) {
    const s = Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
    return `f/${s}`;
  }
  return t;
}

export function Lightbox({
  group,
  currentUserName,
  onClose,
  onRefresh,
  onPrev,
  onNext,
}: {
  group: PhotoGroup;
  /** 当前登录姓名，用于评论展示与删除自己的评论 */
  currentUserName: string;
  onClose: () => void;
  onRefresh: () => void;
  /** 上一张（列表顺序更早的） */
  onPrev?: () => void;
  /** 下一张 */
  onNext?: () => void;
}) {
  const [detail, setDetail] = useState<Asset | null>(null);
  /** 同组多资产（实况/动态：HEIC+MOV 等）时切换当前预览 */
  const [memberAssets, setMemberAssets] = useState<Asset[]>([]);
  const [activeAssetId, setActiveAssetId] = useState(() => group.primary_asset_id ?? group.primary.id);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState(false);
  const [showDownloadPicker, setShowDownloadPicker] = useState(false);
  const [comments, setComments] = useState<PhotoComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(true);
  const [commentDraft, setCommentDraft] = useState("");
  const [commentPosting, setCommentPosting] = useState(false);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (showDownloadPicker || busyAction) return;
      if (e.key === "ArrowLeft" && onPrev) {
        e.preventDefault();
        onPrev();
      } else if (e.key === "ArrowRight" && onNext) {
        e.preventDefault();
        onNext();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [showDownloadPicker, busyAction, onPrev, onNext]);

  const memberIdsKey = useMemo(
    () => [...(group.member_asset_ids ?? [])].sort().join(","),
    [group.member_asset_ids],
  );

  useEffect(() => {
    setActiveAssetId(group.primary_asset_id ?? group.primary.id);
  }, [group.id, group.primary_asset_id, group.primary.id]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const rawIds = group.member_asset_ids?.length
        ? [...new Set(group.member_asset_ids)]
        : [group.primary.id];
      try {
        const list = await Promise.all(rawIds.map((id) => fetchAsset(id)));
        if (!cancelled) {
          setMemberAssets(list);
          setDetail(list.find((x) => x.id === group.primary.id) ?? list[0] ?? null);
        }
      } catch {
        if (!cancelled) {
          setMemberAssets([group.primary]);
          setDetail(group.primary);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [group.id, group.primary.id, memberIdsKey]);

  useEffect(() => {
    let cancelled = false;
    setCommentsLoading(true);
    void fetchGroupComments(group.id)
      .then((list) => {
        if (!cancelled) setComments(list);
      })
      .catch(() => {
        if (!cancelled) setComments([]);
      })
      .finally(() => {
        if (!cancelled) setCommentsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [group.id]);

  const asset = useMemo(() => {
    const fromList = memberAssets.find((a) => a.id === activeAssetId);
    if (fromList) return fromList;
    if (detail?.id === activeAssetId) return detail;
    return group.primary;
  }, [memberAssets, activeAssetId, detail, group.primary]);

  const videoMembers = useMemo(
    () => memberAssets.filter((a) => (a.media_type ?? "image") === "video"),
    [memberAssets],
  );
  /** 静图 + 短片并存（实况 / 动态照片或 RAW+视频混组） */
  const showLiveSwitcher = useMemo(() => {
    if (memberAssets.length < 2 || videoMembers.length === 0) return false;
    return memberAssets.some((a) => (a.media_type ?? "image") !== "video");
  }, [memberAssets, videoMembers]);

  const primaryStillId = group.primary_asset_id ?? group.primary.id;
  const rotationRaw = Number(group.display_rotation ?? 0);
  const rotation: 0 | 90 | 180 | 270 = [0, 90, 180, 270].includes(rotationRaw)
    ? (rotationRaw as 0 | 90 | 180 | 270)
    : 0;
  const busy = asset.preview_status === "pending" || asset.preview_status === "processing";
  const hasLocation = asset.latitude != null && asset.longitude != null;
  const isVideo = (asset.media_type ?? "image") === "video";
  const metaRows = useMemo(() => {
    const ex = asset.exif_json;
    if (isVideo || (ex && (ex as Record<string, unknown>)._photoshare_media === "video")) {
      const ac = ex?.audio_codec as string | undefined;
      const exo = ex as Record<string, unknown> | null;
      return [
        {
          icon: <IconCamera />,
          label: "机型",
          value: exifValues(exo, ["Model", "CameraModelName"]) || "—",
        },
        {
          icon: <IconDimensions />,
          label: "尺寸",
          value: formatPixelDimensions(exo),
        },
        {
          icon: <IconDuration />,
          label: "时长",
          value: formatDurationSec(ex?.duration_seconds),
        },
        {
          icon: <IconVideoFps />,
          label: "帧率",
          value: formatFpsDisplay(exo?.fps),
        },
        {
          icon: <IconDataBitrate />,
          label: "码率",
          value: exo ? formatVideoBitrateSummary(exo) : "—",
        },
        {
          icon: <IconVideoCodec />,
          label: "视频",
          value: String(exo?.video_codec ?? "—"),
        },
        {
          icon: <IconAudioCodec />,
          label: "音频",
          value: ac ? String(ac) : "无",
        },
      ];
    }
    return [
      {
        icon: <IconCamera />,
        label: "相机",
        value: exifValues(asset.exif_json, ["Model", "CameraModelName"]) || "未知机型",
      },
      {
        icon: <IconLens />,
        label: "镜头",
        value: exifValues(asset.exif_json, ["LensModel", "Lens"]) || "未知镜头",
      },
      {
        icon: <IconAperture />,
        label: "光圈",
        value: formatApertureForDisplay(exifValues(asset.exif_json, ["FNumber", "Aperture", "ApertureValue"])),
      },
      {
        icon: <IconShutter />,
        label: "快门",
        value: exifValues(asset.exif_json, ["ExposureTime", "ShutterSpeed"]) || "—",
      },
      {
        icon: <IconIso />,
        label: "ISO",
        value: exifValues(asset.exif_json, ["ISO", "ISOSpeedRatings", "PhotographicSensitivity"]) || "—",
      },
      {
        icon: <IconFocal />,
        label: "焦距",
        value: exifValues(asset.exif_json, ["FocalLength", "FocalLengthIn35mmFormat"]) || "—",
      },
      {
        icon: <IconDimensions />,
        label: "尺寸",
        value: formatPixelDimensions(asset.exif_json),
      },
    ];
  }, [asset.exif_json, isVideo]);

  const downloadPickerExtensions = useMemo(() => {
    const tags = group.format_tags ?? [];
    const keys = tags.map((t) => normalizeExt(t)).filter(Boolean);
    if (keys.length) return Array.from(new Set(keys)).sort((a, b) => a.localeCompare(b));
    const one = normalizeExt(group.primary.ext);
    return one ? [one] : [];
  }, [group.format_tags, group.primary.ext]);

  async function runGroupDownload(opts: { include_extensions?: string[] }) {
    setBusyAction(true);
    try {
      const blob = await downloadZip(
        [group.id],
        [],
        opts.include_extensions && opts.include_extensions.length > 0
          ? { format: "all", include_extensions: opts.include_extensions }
          : { format: "all" },
      );
      const url = URL.createObjectURL(blob);
      const el = document.createElement("a");
      el.href = url;
      el.download = "photo-download.zip";
      el.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      window.alert(msg || "下载失败");
    } finally {
      setBusyAction(false);
    }
  }

  async function doRotate() {
    const next = ((rotation + 90) % 360) as 0 | 90 | 180 | 270;
    setBusyAction(true);
    try {
      await patchGroupRotation(group.id, next);
      onRefresh();
    } finally {
      setBusyAction(false);
    }
  }

  async function submitComment() {
    const t = commentDraft.trim();
    if (!t || commentPosting) return;
    setCommentPosting(true);
    try {
      const c = await postGroupComment(group.id, t);
      setComments((prev) => [...prev, c]);
      setCommentDraft("");
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    } finally {
      setCommentPosting(false);
    }
  }

  async function removeComment(id: string) {
    if (!confirm("确定删除这条评论？")) return;
    try {
      await deleteComment(id);
      setComments((prev) => prev.filter((x) => x.id !== id));
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    }
  }

  async function doDelete() {
    if (!confirm("确定删除这张照片吗？")) return;
    setBusyAction(true);
    try {
      await deleteAsset(asset.id);
      onRefresh();
      onClose();
    } finally {
      setBusyAction(false);
    }
  }

  /** 挂到 body，避免在 main 内 fixed 时整层低于 App header（z-50）导致顶栏漏出一条 */
  return createPortal(
    <>
      <div
        className="fixed inset-0 z-[200] flex min-h-[100dvh] w-full items-center justify-center bg-black/80 p-2 sm:p-3"
        role="dialog"
        aria-modal
        onClick={onClose}
      >
      <div
        className="flex h-[min(92vh,100dvh)] max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl md:flex-row"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative flex min-h-[min(42vh,45dvh)] flex-1 flex-col overflow-hidden bg-zinc-900 md:min-h-0 md:flex-[1_1_0%] md:rounded-l-2xl">
          {!busy && !loading && showLiveSwitcher ? (
            <div className="absolute left-2 top-2 z-20 flex max-w-[calc(100%-1rem)] flex-wrap gap-1.5 sm:left-3 sm:top-3">
              <button
                type="button"
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium shadow-md backdrop-blur-sm ${
                  activeAssetId === primaryStillId
                    ? "border-cyan-500/90 bg-cyan-950/90 text-cyan-50"
                    : "border-zinc-500/80 bg-black/55 text-zinc-100 hover:bg-zinc-800/90"
                }`}
                onClick={() => setActiveAssetId(primaryStillId)}
              >
                照片
              </button>
              {videoMembers.map((v, i) => (
                <button
                  key={v.id}
                  type="button"
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium shadow-md backdrop-blur-sm ${
                    activeAssetId === v.id
                      ? "border-emerald-500/90 bg-emerald-950/90 text-emerald-50"
                      : "border-zinc-500/80 bg-black/55 text-zinc-100 hover:bg-zinc-800/90"
                  }`}
                  onClick={() => setActiveAssetId(v.id)}
                >
                  {videoMembers.length > 1 ? `动态 ${i + 1}` : "动态"}
                </button>
              ))}
            </div>
          ) : null}
          {busy ? (
            <div className="flex min-h-[36vh] flex-1 items-center justify-center md:min-h-0">
              <PreviewGenerating />
            </div>
          ) : asset.preview_status === "failed" ? (
            <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-sm text-zinc-400">
              <p>预览失败</p>
              {asset.preview_error && (
                <p className="mt-2 font-mono text-xs text-zinc-500">{asset.preview_error}</p>
              )}
              <button
                type="button"
                className="mt-4 rounded-lg border border-zinc-600 px-3 py-1.5 text-xs hover:bg-zinc-800"
                onClick={async () => {
                  await retryPreview(asset.id);
                  onRefresh();
                }}
              >
                重试生成
              </button>
            </div>
          ) : asset.preview_url ? (
            isVideo ? (
              <div className="relative flex h-full min-h-0 w-full flex-1 items-center justify-center bg-black">
                <video
                  key={asset.preview_url}
                  src={asset.preview_url}
                  poster={asset.thumb_url ?? undefined}
                  controls
                  playsInline
                  autoPlay
                  muted
                  preload="auto"
                  className="max-h-full max-w-full object-contain"
                />
              </div>
            ) : (
              <LightboxPreviewImage
                src={asset.preview_url}
                alt={baseName(asset.original_filename)}
                rotation={rotation}
              />
            )
          ) : (
            <div className="flex flex-1 items-center justify-center p-4">
              <p className="text-sm text-zinc-500">暂无预览</p>
            </div>
          )}
        </div>
        <aside className="flex max-h-[42vh] w-full shrink-0 flex-col overflow-hidden border-t border-zinc-800 bg-zinc-900 md:max-h-none md:w-[340px] md:rounded-r-2xl md:border-l md:border-t-0">
          <div className="flex items-center justify-between gap-2 border-b border-zinc-800 px-4 py-3">
            <h2 className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-200">
              {baseName(asset.original_filename)}
            </h2>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={busyAction || busy || isVideo}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-zinc-500/70 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-50"
                onClick={() => void doRotate()}
                title={isVideo ? "视频不支持旋转展示" : "顺时针旋转 90°"}
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 12a9 9 0 1 1-3-6.7" />
                  <path d="M21 3v7h-7" />
                </svg>
              </button>
              <button
                type="button"
                disabled={busyAction}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-zinc-500/70 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-50"
                onClick={() => setShowDownloadPicker(true)}
                title="下载"
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M12 3v11" />
                  <path d="m7 11 5 5 5-5" />
                  <path d="M4 20h16" />
                </svg>
              </button>
              <button
                type="button"
                disabled={busyAction}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-red-700/50 text-red-300 hover:bg-red-950/30 disabled:opacity-50"
                onClick={() => void doDelete()}
                title="删除照片"
                aria-label="删除照片"
              >
                <IconTrash className="h-4 w-4" />
              </button>
              <button
                type="button"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                onClick={onClose}
                title="关闭"
                aria-label="关闭"
              >
                <IconX className="h-5 w-5" />
              </button>
            </div>
          </div>
          <div className="flex-1 space-y-4 overflow-y-auto p-4 text-sm">
            {(group.format_tags?.length ?? 0) > 0 && (
              <div>
                <p className="text-xs uppercase tracking-wide text-zinc-500">源文件格式</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(group.format_tags ?? []).map((t) => (
                    <span
                      key={t}
                      className="rounded border border-zinc-600 bg-zinc-800/80 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-zinc-300"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              </div>
            )}
            <div>
              <p className="text-xs uppercase tracking-wide text-zinc-500">上传者</p>
              <p className="mt-1 text-zinc-200">{asset.uploader_name}</p>
            </div>
            <div className="space-y-1.5">
              <p className="text-xs uppercase tracking-wide text-zinc-500">拍摄信息</p>
              {loading ? (
                <p className="mt-2 text-zinc-500">加载元数据…</p>
              ) : (
                <>
                  <div className="mt-1 space-y-1.5">
                    {metaRows.map((row, idx) => (
                      <div key={`${row.label}-${idx}`} className="flex items-center gap-2 text-xs">
                        <span className="text-zinc-500">{row.icon}</span>
                        <span className="w-11 shrink-0 text-zinc-500">{row.label}</span>
                        <span className="min-w-0 truncate font-mono text-zinc-300">{row.value}</span>
                      </div>
                    ))}
                  </div>
                  {Array.isArray((asset.exif_json as Record<string, unknown> | null)?.feature_tags) &&
                  ((asset.exif_json as { feature_tags?: string[] }).feature_tags?.length ?? 0) > 0 ? (
                    <div className="mt-3">
                      <p className="text-xs uppercase tracking-wide text-zinc-500">影片特性</p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {((asset.exif_json as { feature_tags: string[] }).feature_tags as string[]).map((t) => (
                          <span
                            key={t}
                            className="rounded border border-amber-600/35 bg-amber-950/25 px-1.5 py-0.5 text-[10px] text-amber-100/90"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  {!isVideo &&
                  (!asset.exif_json || Object.keys(asset.exif_json).length === 0) &&
                  !hasLocation ? (
                    <p className="mt-2 text-xs text-zinc-500">无可用 Exif</p>
                  ) : null}
                  {hasLocation ? (
                    <LocationMiniMap lat={asset.latitude!} lon={asset.longitude!} />
                  ) : null}
                </>
              )}
            </div>

            <div className="border-t border-zinc-800 pt-4">
              <p className="text-xs uppercase tracking-wide text-zinc-500">评论</p>
              {commentsLoading ? (
                <p className="mt-2 text-xs text-zinc-500">加载评论…</p>
              ) : comments.length === 0 ? (
                <p className="mt-2 text-xs text-zinc-500">暂无评论，在下方写第一条吧。</p>
              ) : (
                <ul className="mt-2 max-h-48 space-y-2 overflow-y-auto pr-1 text-xs">
                  {comments.map((c) => {
                    const mine = c.author_name.toLowerCase() === currentUserName.toLowerCase();
                    return (
                      <li
                        key={c.id}
                        className="rounded-lg border border-zinc-700/80 bg-zinc-950/50 px-2.5 py-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <span className="font-medium text-zinc-300">{c.author_name}</span>
                            <span className="ml-2 text-[10px] text-zinc-500">
                              {new Date(c.created_at).toLocaleString("zh-CN", {
                                month: "numeric",
                                day: "numeric",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                            <p className="mt-1 whitespace-pre-wrap break-words text-zinc-400">{c.body}</p>
                          </div>
                          {mine && (
                            <button
                              type="button"
                              className="inline-flex shrink-0 items-center justify-center rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-red-400"
                              onClick={() => void removeComment(c.id)}
                              title="删除评论"
                              aria-label="删除评论"
                            >
                              <IconTrash className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="mt-3 space-y-2">
                <textarea
                  value={commentDraft}
                  onChange={(e) => setCommentDraft(e.target.value)}
                  placeholder="写一条评论…"
                  rows={3}
                  maxLength={4000}
                  disabled={commentPosting || busyAction}
                  className="w-full resize-none rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none disabled:opacity-50"
                />
                <button
                  type="button"
                  disabled={commentPosting || busyAction || !commentDraft.trim()}
                  className="rounded-lg border border-zinc-600 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-40"
                  onClick={() => void submitComment()}
                >
                  {commentPosting ? "发送中…" : "发送"}
                </button>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
      <DownloadExtPickerDialog
        open={showDownloadPicker}
        onClose={() => setShowDownloadPicker(false)}
        extensions={downloadPickerExtensions}
        title="选择要下载的文件格式（当前分组）"
        busy={busyAction}
        onConfirmAll={async () => {
          setShowDownloadPicker(false);
          await runGroupDownload({});
        }}
        onConfirmExtensions={async (sel) => {
          setShowDownloadPicker(false);
          await runGroupDownload({ include_extensions: sel });
        }}
      />
    </>,
    document.body,
  );
}
