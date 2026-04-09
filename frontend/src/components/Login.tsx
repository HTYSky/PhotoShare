import { useState } from "react";
import { login } from "../api";

export function Login({ onDone }: { onDone: (name: string) => void }) {
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setLoading(true);
    try {
      const r = await login(name);
      onDone(r.name);
    } catch {
      setErr("无法登录：姓名不在白名单或网络错误");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-full w-full items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white/80 p-8 shadow-xl dark:border-zinc-800 dark:bg-zinc-900/60">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">居庸关的花开了！</h1>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-500">你是我们四个中的哪一位？</p>
        <form onSubmit={submit} className="mt-6 space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-500 dark:text-zinc-400">姓名</label>
            <input
              className="w-full rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-sm text-zinc-900 outline-none focus:border-cyan-600 focus:ring-1 focus:ring-cyan-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              required
            />
          </div>
          {err && <p className="text-sm text-red-400">{err}</p>}
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-cyan-600 py-2 text-sm font-medium text-zinc-950 hover:bg-cyan-500 disabled:opacity-50"
          >
            {loading ? "验证中…" : "进入"}
          </button>
        </form>
      </div>
    </div>
  );
}
