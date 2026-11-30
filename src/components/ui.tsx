import type { ButtonHTMLAttributes, ReactNode } from "react";

type Variant = "primary" | "ghost" | "soft";

export function Button({
  variant = "primary",
  className = "",
  loading,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  const styles: Record<Variant, string> = {
    primary:
      "bg-gradient-to-r from-rose-500 to-fuchsia-600 text-white shadow-lg shadow-rose-900/30 hover:brightness-110",
    soft: "bg-white/10 text-white hover:bg-white/15 border border-white/10",
    ghost: "text-white/70 hover:text-white hover:bg-white/5",
  };
  return (
    <button
      {...props}
      disabled={props.disabled || loading}
      className={`inline-flex h-12 items-center justify-center gap-2 rounded-2xl px-5 text-[15px] font-semibold transition active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-50 ${styles[variant]} ${className}`}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}

export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return <span className={`${className} animate-spin rounded-full border-2 border-current border-t-transparent`} />;
}

export function Notice({ tone = "error", children }: { tone?: "error" | "info"; children: ReactNode }) {
  const c = tone === "error" ? "border-rose-400/30 bg-rose-500/10 text-rose-100" : "border-white/10 bg-white/5 text-white/70";
  return <div role={tone === "error" ? "alert" : "status"} className={`rounded-2xl border px-4 py-3 text-sm ${c}`}>{children}</div>;
}

export function DemoBadge() {
  return (
    <span className="rounded-full border border-amber-300/30 bg-amber-300/10 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-amber-200">
      Demo
    </span>
  );
}
