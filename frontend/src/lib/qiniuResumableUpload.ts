import { upload } from "qiniu-js";
import { region } from "qiniu-js";
import type { QiniuError } from "qiniu-js";
import type { UploadProgress } from "qiniu-js/esm/upload/base";
import type { UploadToken } from "../api";

const REGION_MAP: Record<string, (typeof region)[keyof typeof region]> = {
  z0: region.z0,
  z1: region.z1,
  z2: region.z2,
  na0: region.na0,
  as0: region.as0,
  "cn-east-2": region.cnEast2,
};

function mapRegion(r: string): (typeof region)[keyof typeof region] {
  return REGION_MAP[r] ?? region.z0;
}

export type UploadProgressInfo = {
  percent: number;
  loaded: number;
  total: number;
  speedBytesPerSec: number;
};

/**
 * 七牛 JS SDK 分片上传，支持断点续传（SDK 使用本地存储记录进度）。
 */
export function uploadFileResumable(
  file: File,
  tok: UploadToken,
  onProgress?: (p: UploadProgressInfo) => void,
): Promise<void> {
  const reg = mapRegion(tok.region || "z0");
  let uphost: string[] | undefined;
  let upprotocol: "https" | "http" | undefined;
  try {
    const u = new URL(tok.upload_url);
    if (u.hostname) {
      uphost = [u.hostname];
      upprotocol = u.protocol === "http:" ? "http" : "https";
    }
  } catch {
    // ignore invalid url and fallback to region mapping
  }
  const observable = upload(
    file,
    tok.key,
    tok.token,
    {
      fname: file.name,
      mimeType: file.type || undefined,
    },
    {
      region: reg,
      useCdnDomain: true,
      forceDirect: false,
      chunkSize: 8,
      concurrentRequestLimit: 6,
      retryCount: 4,
      uphost,
      upprotocol,
    },
  );

  /**
   * 单连接速率：用 ≥80ms 的滑动窗口算平均，避免相邻两次回调间隔过短时 delta/dt 爆炸（仅作参考，总速度应以 UploadQueue 会话累计为准）。
   */
  let winStartT = performance.now();
  let winStartLoaded = 0;

  return new Promise((resolve, reject) => {
    observable.subscribe({
      next(res: UploadProgress) {
        const loaded = res.total.loaded;
        const total = res.total.size;
        const percent = res.total.percent;
        const now = performance.now();
        const winMs = now - winStartT;
        let speedBytesPerSec = 0;
        if (winMs >= 80 || loaded >= total) {
          const dtSec = Math.max(0.08, winMs / 1000);
          const delta = Math.max(0, loaded - winStartLoaded);
          speedBytesPerSec = Math.min(delta / dtSec, 80 * 1024 * 1024);
          winStartT = now;
          winStartLoaded = loaded;
        }
        onProgress?.({
          percent,
          loaded,
          total,
          speedBytesPerSec,
        });
      },
      error(err: QiniuError) {
        reject(err);
      },
      complete() {
        resolve();
      },
    });
  });
}
