import { createContext, useContext, useEffect, useMemo, useState } from "react";

// "system" follows the operating system; the choice is remembered per browser.
const ThemeContext = createContext(null);
const STORAGE_KEY = "litebooks-theme";
const media = () => window.matchMedia("(prefers-color-scheme: dark)");

function resolve(choice) {
  return choice === "system" ? (media().matches ? "dark" : "light") : choice;
}

export function ThemeProvider({ children }) {
  const [choice, setChoice] = useState(() => localStorage.getItem(STORAGE_KEY) || "system");
  const [resolved, setResolved] = useState(() => resolve(choice));

  useEffect(() => {
    const apply = () => {
      const next = resolve(choice);
      setResolved(next);
      document.documentElement.classList.toggle("dark", next === "dark");
    };
    apply();
    if (choice !== "system") return undefined;
    const query = media();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, [choice]);

  const value = useMemo(() => ({
    theme: choice,
    resolvedTheme: resolved,
    setTheme: (next) => { localStorage.setItem(STORAGE_KEY, next); setChoice(next); },
  }), [choice, resolved]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
