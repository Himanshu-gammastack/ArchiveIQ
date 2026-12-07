
"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/components/theme-provider";

export default function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();

  return (
    <button
      onClick={toggleTheme}
      type="button"
      aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
      title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
      className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--app-text)] transition hover:opacity-80"
    >
      {theme === "dark" ? (
        <>
          <Sun size={17} />
          <span>Light mode</span>
        </>
      ) : (
        <>
          <Moon size={17} />
          <span>Dark mode</span>
        </>
      )}
    </button>
  );
}
