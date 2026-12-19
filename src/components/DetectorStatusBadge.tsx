/**
 * DetectorStatusBadge — shows the active detector ("Browser demo" / "ML API"),
 * the model name/version, and a green/red connection-health dot.
 */
import { cn } from "@/lib/utils";
import type { DetectorHealth, DetectorMode } from "@/lib/detectors";
import type { DetectorStatus } from "@/hooks/useDetector";

interface Props {
  mode: DetectorMode;
  status: DetectorStatus;
  health: DetectorHealth | null;
  mlApiAvailable: boolean;
  onOpenSettings: () => void;
}

export function DetectorStatusBadge({
  mode,
  status,
  health,
  mlApiAvailable,
  onOpenSettings,
}: Props) {
  const label =
    status === "loading"
      ? "Loading model…"
      : mode === "api"
        ? mlApiAvailable
          ? health?.ok === false
            ? "ML API unavailable"
            : "ML API"
          : "ML API (not configured)"
        : "Browser demo";

  const model = health?.model ?? (mode === "api" ? "unknown" : "coco-ssd");
  const version = health?.version ?? (mode === "api" ? "unknown" : "pretrained");
  const unavailable = mode === "api" && health?.ok === false;
  const ok = status === "ready" && (mode === "api" ? health?.ok === true : (health?.ok ?? true));

  return (
    <button
      type="button"
      onClick={onOpenSettings}
      title="Change detector in settings"
      className="flex items-center gap-2.5 rounded-md border border-input bg-card px-3 py-1.5 text-[13px] font-semibold text-foreground hover:border-ring"
    >
      <span
        aria-hidden
        className={cn(
          "signal-dot",
          status === "loading" && "animate-pulse bg-signal-yellow",
          ok && "bg-signal-green",
          (status === "error" || unavailable) && "bg-signal-red",
          status === "idle" && "bg-muted-foreground/40",
        )}
      />
      <span>{label}</span>
      <span className="font-normal text-muted-foreground">
        {model} {version}
      </span>
    </button>
  );
}
