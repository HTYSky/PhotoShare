/**
 * qiniu-js 的 QiniuError / QiniuRequestError 未继承原生 Error，
 * 直接 String(e) 会得到 "[object Object]"。
 */
export function formatUnknownError(e: unknown): string {
  if (e instanceof Error) {
    return e.message || e.name || "未知错误";
  }
  if (e !== null && typeof e === "object") {
    const o = e as Record<string, unknown>;
    const name = typeof o.name === "string" ? o.name : "";
    const msg = typeof o.message === "string" ? o.message : "";
    const code = typeof o.code === "number" ? o.code : null;
    const reqId = typeof o.reqId === "string" && o.reqId ? o.reqId : "";

    const parts: string[] = [];
    if (name) parts.push(name);
    if (msg) parts.push(msg);
    if (code !== null) parts.push(`HTTP ${code}`);
    if (reqId) parts.push(`reqId:${reqId}`);
    if (parts.length > 0) {
      return parts.join(" · ");
    }
    try {
      return JSON.stringify(e);
    } catch {
      return Object.prototype.toString.call(e);
    }
  }
  return String(e);
}
