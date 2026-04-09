import type { Asset, DownloadFormat, PhotoComment, PhotoGroup } from "./types";

const jsonHeaders = { "Content-Type": "application/json" };

async function handle<T>(r: Response): Promise<T> {
  if (r.status === 401) {
    throw new Error("UNAUTHORIZED");
  }
  if (!r.ok) {
    const t = await r.text();
    throw new Error(t || r.statusText);
  }
  return r.json() as Promise<T>;
}

export async function login(name: string): Promise<{ name: string }> {
  const r = await fetch("/api/auth/login", {
    method: "POST",
    headers: jsonHeaders,
    credentials: "include",
    body: JSON.stringify({ name }),
  });
  return handle(r);
}

export async function logout(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
}

export async function me(): Promise<{ name: string }> {
  const r = await fetch("/api/auth/me", { credentials: "include" });
  return handle(r);
}

export async function fetchGroups(): Promise<PhotoGroup[]> {
  const r = await fetch("/api/groups", { credentials: "include" });
  return handle(r);
}

export async function patchGroupRotation(
  groupId: string,
  displayRotation: number,
): Promise<PhotoGroup> {
  const r = await fetch(`/api/groups/${groupId}/rotation`, {
    method: "PATCH",
    headers: jsonHeaders,
    credentials: "include",
    body: JSON.stringify({ display_rotation: displayRotation }),
  });
  return handle(r);
}

export async function fetchGroupComments(groupId: string): Promise<PhotoComment[]> {
  const r = await fetch(`/api/groups/${groupId}/comments`, { credentials: "include" });
  return handle(r);
}

export async function postGroupComment(groupId: string, body: string): Promise<PhotoComment> {
  const r = await fetch(`/api/groups/${groupId}/comments`, {
    method: "POST",
    headers: jsonHeaders,
    credentials: "include",
    body: JSON.stringify({ body }),
  });
  return handle(r);
}

export async function deleteComment(commentId: string): Promise<void> {
  const r = await fetch(`/api/comments/${commentId}`, {
    method: "DELETE",
    credentials: "include",
  });
  await handle(r);
}

export async function fetchAsset(id: string): Promise<Asset> {
  const r = await fetch(`/api/assets/${id}`, { credentials: "include" });
  return handle(r);
}

export async function fetchAssets(): Promise<Asset[]> {
  const r = await fetch("/api/assets", { credentials: "include" });
  return handle(r);
}

export type UploadToken = {
  key: string;
  token: string;
  domain: string;
  bucket: string;
  upload_url: string;
  region: string;
};

export async function getUploadToken(
  filename: string,
  batchId: string,
  fileSize: number,
): Promise<UploadToken> {
  const r = await fetch("/api/upload/token", {
    method: "POST",
    headers: jsonHeaders,
    credentials: "include",
    body: JSON.stringify({ filename, batch_id: batchId, file_size: fileSize }),
  });
  return handle(r);
}

export async function uploadCheck(
  contentSha256: string,
  fileSize: number,
): Promise<{ duplicate: boolean; source_asset_id: string | null }> {
  const r = await fetch("/api/upload/check", {
    method: "POST",
    headers: jsonHeaders,
    credentials: "include",
    body: JSON.stringify({ content_sha256: contentSha256, file_size: fileSize }),
  });
  return handle(r);
}

export async function uploadClone(
  sourceAssetId: string,
  contentSha256: string,
  fileSize: number,
  filename: string,
  batchId: string,
): Promise<{ asset_id: string }> {
  const r = await fetch("/api/upload/clone", {
    method: "POST",
    headers: jsonHeaders,
    credentials: "include",
    body: JSON.stringify({
      source_asset_id: sourceAssetId,
      content_sha256: contentSha256,
      file_size: fileSize,
      filename,
      batch_id: batchId,
    }),
  });
  return handle(r);
}

export async function uploadComplete(
  key: string,
  filename: string,
  batchId: string,
  fileSize: number,
  mime: string | null,
  contentSha256: string,
): Promise<{ asset_id: string }> {
  const r = await fetch("/api/upload/complete", {
    method: "POST",
    headers: jsonHeaders,
    credentials: "include",
    body: JSON.stringify({
      key,
      filename,
      batch_id: batchId,
      file_size: fileSize,
      mime,
      content_sha256: contentSha256,
    }),
  });
  return handle(r);
}

export async function retryPreview(assetId: string): Promise<void> {
  const r = await fetch(`/api/assets/${assetId}/retry-preview`, {
    method: "POST",
    credentials: "include",
  });
  await handle(r);
}

export type DownloadZipOptions = {
  format?: DownloadFormat;
  /** 非空时仅打包这些扩展名（大写无点），与后端的 include_extensions 一致 */
  include_extensions?: string[];
};

export async function downloadZip(
  groupIds: string[],
  assetIds: string[],
  formatOrOpts: DownloadFormat | DownloadZipOptions = "all",
): Promise<Blob> {
  let format: DownloadFormat = "all";
  let include_extensions: string[] | undefined;
  if (typeof formatOrOpts === "string") {
    format = formatOrOpts;
  } else {
    format = formatOrOpts.format ?? "all";
    const inc = formatOrOpts.include_extensions?.map((x) => x.replace(/^\./, "").trim().toUpperCase()).filter(Boolean);
    if (inc && inc.length > 0) include_extensions = [...new Set(inc)];
  }
  const body: Record<string, unknown> = {
    group_ids: groupIds,
    asset_ids: assetIds,
    format,
  };
  if (include_extensions?.length) body.include_extensions = include_extensions;

  const r = await fetch("/api/download/zip", {
    method: "POST",
    headers: jsonHeaders,
    credentials: "include",
    body: JSON.stringify(body),
  });
  if (r.status === 401) throw new Error("UNAUTHORIZED");
  if (!r.ok) throw new Error(await r.text());
  return r.blob();
}

export async function deleteAsset(assetId: string): Promise<void> {
  const r = await fetch(`/api/assets/${assetId}`, {
    method: "DELETE",
    credentials: "include",
  });
  await handle(r);
}

export async function bulkDeleteAssets(groupIds: string[], assetIds: string[]): Promise<void> {
  const r = await fetch("/api/assets/bulk-delete", {
    method: "POST",
    headers: jsonHeaders,
    credentials: "include",
    body: JSON.stringify({ group_ids: groupIds, asset_ids: assetIds }),
  });
  await handle(r);
}
