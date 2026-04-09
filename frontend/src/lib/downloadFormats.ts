import type { Asset, PhotoGroup } from "../types";

/** 与 backend media_kinds.VIDEO_EXTENSIONS 对齐（用于标注） */
const VIDEO_EXT_UPPER = new Set([
  "MP4",
  "MOV",
  "M4V",
  "WEBM",
  "MKV",
  "AVI",
  "MPG",
  "MPEG",
  "WMV",
  "FLV",
  "3GP",
  "3G2",
  "TS",
  "MTS",
  "M2TS",
  "MXF",
  "INSV",
  "LRF",
]);

/** 与 backend grouping.RAW_EXTENSIONS 对齐 */
const RAW_EXT_UPPER = new Set([
  "CR2",
  "CR3",
  "ARW",
  "SRF",
  "SR2",
  "MRW",
  "NEF",
  "NRW",
  "DNG",
  "ORF",
  "RAF",
  "RW2",
  "PEF",
  "3FR",
]);

export function normalizeExt(ext: string | undefined | null): string {
  if (!ext) return "";
  return ext.replace(/^\./, "").trim().toUpperCase();
}

/** 用于下载筛选、与后端 include_extensions 一致 */
export function labelForExtKey(key: string): string {
  const u = normalizeExt(key);
  if (!u) return "（无扩展名）";
  if (RAW_EXT_UPPER.has(u)) return `${u}（RAW）`;
  if (VIDEO_EXT_UPPER.has(u)) return `${u}（视频）`;
  return u;
}

/** 从资产列表收集去重、排序后的扩展名键 */
export function collectExtensionsFromAssets(assets: Asset[]): string[] {
  const s = new Set<string>();
  for (const a of assets) {
    const k = normalizeExt(a.ext);
    if (k) s.add(k);
  }
  return Array.from(s).sort((a, b) => a.localeCompare(b));
}

/** 从所选分组并集收集扩展名（format_tags 已为大写扩展名） */
export function collectExtensionsFromSelectedGroups(
  groups: PhotoGroup[],
  selectedGroupIds: Set<string>,
): string[] {
  const s = new Set<string>();
  for (const g of groups) {
    if (!selectedGroupIds.has(g.id)) continue;
    for (const t of g.format_tags ?? []) {
      const k = normalizeExt(t);
      if (k) s.add(k);
    }
  }
  return Array.from(s).sort((a, b) => a.localeCompare(b));
}
