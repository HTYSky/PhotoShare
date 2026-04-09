export function PreviewGenerating({ compact }: { compact?: boolean }) {
  return (
    <div
      className={`flex flex-col items-center justify-center gap-2 ${compact ? "p-3" : "p-6"} text-center`}
    >
      <div
        className="rounded-full border-2 border-zinc-600 border-t-cyan-400 animate-spin"
        style={{ width: compact ? 22 : 28, height: compact ? 22 : 28 }}
        aria-hidden
      />
      <p className={`${compact ? "text-xs" : "text-sm"} text-zinc-400`}>正在生成预览</p>
      <div
        className={`h-0.5 rounded-full bg-zinc-800 overflow-hidden ${compact ? "w-20" : "w-28"}`}
      >
        <div
          className="h-full w-full animate-shimmer opacity-80"
          style={{
            background:
              "linear-gradient(90deg, transparent, rgba(161,161,170,0.35), transparent)",
            backgroundSize: "200% 100%",
          }}
        />
      </div>
    </div>
  );
}
