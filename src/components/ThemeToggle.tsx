import { useEffect, useState } from "react";

type Scheme = "light" | "dark";

function getSystemScheme(): Scheme {
  if (typeof window === "undefined" || !window.matchMedia) return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function getStoredOverride(): Scheme | null {
  try {
    const val = localStorage.getItem("color-scheme");
    return val === "light" || val === "dark" ? val : null;
  } catch {
    return null;
  }
}

function applyMetaContent(content: "light dark" | Scheme) {
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute("content", content);
  }
}

export function ThemeToggle() {
  const [override, setOverride] = useState<Scheme | null>(() =>
    getStoredOverride()
  );
  const [systemScheme, setSystemScheme] = useState<Scheme>(() =>
    getSystemScheme()
  );

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onMediaChange = () => setSystemScheme(getSystemScheme());
    mq.addEventListener("change", onMediaChange);

    const onStorage = (e: StorageEvent) => {
      if (e.key === "color-scheme") {
        const next =
          e.newValue === "light" || e.newValue === "dark" ? e.newValue : null;
        setOverride(next);
        applyMetaContent(next ?? "light dark");
      }
    };
    window.addEventListener("storage", onStorage);

    return () => {
      mq.removeEventListener("change", onMediaChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const rendered: Scheme = override ?? systemScheme;
  const target: Scheme = rendered === "dark" ? "light" : "dark";

  function handleToggle() {
    if (target === systemScheme) {
      try {
        localStorage.removeItem("color-scheme");
      } catch {
        // Ignore storage errors
      }
      setOverride(null);
      applyMetaContent("light dark");
    } else {
      try {
        localStorage.setItem("color-scheme", target);
      } catch {
        // Ignore storage errors
      }
      setOverride(target);
      applyMetaContent(target);
    }
  }

  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      onClick={handleToggle}
      aria-label={`Switch to ${target} theme`}
      title={`Current theme: ${rendered}${override ? "" : " (system)"}. Switch to ${target}.`}
    >
      {rendered === "dark" ? "Light theme" : "Dark theme"}
    </button>
  );
}
