"use client";

import { useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";
import { cn } from "../lib/utils";

type Theme = "dark" | "light";
const themeEvent = "faceless-theme-change";
function subscribe(callback: () => void) { window.addEventListener(themeEvent, callback); window.addEventListener("storage", callback); return () => { window.removeEventListener(themeEvent, callback); window.removeEventListener("storage", callback); }; }
function getTheme(): Theme { return document.documentElement.dataset.theme === "light" ? "light" : "dark"; }

export function ThemeToggle({ showLabel = false, className }: { showLabel?: boolean; className?: string }) {
  const theme = useSyncExternalStore(subscribe, getTheme, () => "light");
  function toggle() {
    const next: Theme = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    window.localStorage.setItem("faceless-theme", next);
    window.dispatchEvent(new Event(themeEvent));
  }
  const nextLabel = theme === "dark" ? "Use light theme" : "Use dark theme";
  return <button type="button" onClick={toggle} aria-label={nextLabel} title={nextLabel} className={cn("inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 text-xs font-medium text-[var(--muted)] transition hover:border-[var(--border-strong)] hover:text-[var(--foreground)]", className)}>
    {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}{showLabel && <span>{theme === "dark" ? "Light theme" : "Dark theme"}</span>}
  </button>;
}
