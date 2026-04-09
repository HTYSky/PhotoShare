import { useEffect, useState } from "react";
import { logout, me } from "./api";
import { FileMode } from "./components/FileMode";
import { Login } from "./components/Login";
import { PreviewMode } from "./components/PreviewMode";

type Mode = "preview" | "files";
type Theme = "auto" | "light" | "dark";
const COPYRIGHT_NAMES = ["黄天一", "钟钧儒", "王煜琦", "徐婧涵"];

function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.classList.remove("light", "dark");
  if (theme === "auto") {
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    root.classList.add(prefersDark ? "dark" : "light");
  } else {
    root.classList.add(theme);
  }
}

export default function App() {
  const [user, setUser] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);
  const [mode, setMode] = useState<Mode>("preview");
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem("photoshare_theme");
    return saved === "light" || saved === "dark" || saved === "auto" ? saved : "auto";
  });

  useEffect(() => {
    me()
      .then((r) => setUser(r.name))
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);
  useEffect(() => {
    applyTheme(theme);
    localStorage.setItem("photoshare_theme", theme);
    if (theme !== "auto") return;
    const m = window.matchMedia("(prefers-color-scheme: dark)");
    const fn = () => applyTheme("auto");
    m.addEventListener("change", fn);
    return () => m.removeEventListener("change", fn);
  }, [theme]);

  async function handleLogout() {
    await logout();
    setUser(null);
  }

  if (checking) {
    return (
      <div className="flex h-full items-center justify-center bg-zinc-100 text-sm text-zinc-500 dark:bg-zinc-950 dark:text-zinc-500">
        加载中…
      </div>
    );
  }

  if (!user) {
    return (
      <div className="h-full overflow-y-auto overscroll-contain bg-zinc-100 dark:bg-zinc-950">
        <Login onDone={(n) => setUser(n)} />
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-0 flex flex-col overflow-hidden bg-zinc-100 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <header className="relative z-50 shrink-0 border-b border-zinc-200 bg-zinc-100/95 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-lg font-semibold tracking-tight">居庸关的花开了！</h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-500">欢迎{user}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-zinc-300 p-0.5 dark:border-zinc-800">
              <button
                type="button"
                className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                  mode === "preview"
                    ? "bg-zinc-200 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100"
                    : "text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300"
                }`}
                onClick={() => setMode("preview")}
              >
                预览
              </button>
              <button
                type="button"
                className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                  mode === "files"
                    ? "bg-zinc-200 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100"
                    : "text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300"
                }`}
                onClick={() => setMode("files")}
              >
                文件管理
              </button>
            </div>
            <select
              value={theme}
              onChange={(e) => setTheme(e.target.value as Theme)}
              className="rounded-lg border border-zinc-300 bg-zinc-50 px-2 py-1.5 text-xs text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
              title="主题模式"
            >
              <option value="auto">自动</option>
              <option value="light">浅色</option>
              <option value="dark">深色</option>
            </select>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs text-zinc-600 hover:bg-zinc-200 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-900"
            >
              退出
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto min-h-0 w-full max-w-6xl flex-1 overflow-y-auto overscroll-contain px-4 py-8">
        {mode === "preview" ? <PreviewMode userName={user} /> : <FileMode />}
      </main>
      <footer className="relative z-50 shrink-0 border-t border-zinc-200 bg-zinc-100/95 px-4 py-4 text-center text-xs text-zinc-500 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95 dark:text-zinc-500">
        © {new Date().getFullYear()} {COPYRIGHT_NAMES.join(" / ")}
      </footer>
    </div>
  );
}
