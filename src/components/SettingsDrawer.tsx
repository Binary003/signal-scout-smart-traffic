/**
 * SettingsDrawer — right-side sheet with signal timing parameters, detection
 * settings and the detector mode selector ("Browser demo" / "ML API").
 */
import * as Dialog from "@radix-ui/react-dialog";
import { Settings, X } from "lucide-react";

import type { AppSettings } from "@/lib/settings";
import { sanitizeSettings } from "@/lib/settings";
import type { DetectorMode } from "@/lib/detectors";
import { cn } from "@/lib/utils";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: AppSettings;
  onChange: (settings: AppSettings) => void;
  mode: DetectorMode;
  onModeChange: (mode: DetectorMode) => void;
  mlApiAvailable: boolean;
}

function NumberField({
  label,
  hint,
  value,
  suffix,
  step = 1,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number;
  suffix: string;
  step?: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-4">
      <span className="text-sm">
        {label}
        {hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}
      </span>
      <span className="flex items-center gap-1.5">
        <input
          type="number"
          value={value}
          step={step}
          min="0"
          onChange={(e) => onChange(Number(e.target.value))}
          className="w-20 rounded-md border border-input bg-background px-2 py-1 text-right text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <span className="w-8 text-xs text-muted-foreground">{suffix}</span>
      </span>
    </label>
  );
}

function SliderField({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="flex items-center justify-between text-sm">
        {label}
        <span className="text-xs tabular-nums text-muted-foreground">{format(value)}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-secondary accent-[var(--color-primary)]"
      />
    </label>
  );
}

export function SettingsDrawer({
  open,
  onOpenChange,
  settings,
  onChange,
  mode,
  onModeChange,
  mlApiAvailable,
}: Props) {
  const set = (patch: Partial<AppSettings>) =>
    onChange(sanitizeSettings({ ...settings, ...patch }));

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          className="flex items-center gap-2 rounded-md border border-input bg-card px-3 py-1.5 text-[13px] font-semibold text-foreground hover:border-ring"
        >
          <Settings className="h-3.5 w-3.5" />
          Settings
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-foreground/35 data-[state=open]:animate-in data-[state=open]:fade-in" />
        <Dialog.Content className="fixed right-0 top-0 z-50 flex h-full w-full max-w-sm flex-col gap-5 overflow-y-auto border-l border-border bg-card p-6 data-[state=open]:animate-in data-[state=open]:slide-in-from-right">
          <div className="flex items-center justify-between">
            <Dialog.Title className="text-lg font-extrabold">Settings</Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close settings"
                className="rounded-md p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
          </div>
          <Dialog.Description className="sr-only">
            Signal timing, detection, traffic model and detector mode.
          </Dialog.Description>

          <section className="flex flex-col gap-3.5">
            <h4 className="text-[15px] font-extrabold">Signal timing</h4>
            <NumberField
              label="Total cycle time"
              hint="Greens plus four yellow intervals"
              value={settings.cycleTime}
              suffix="s"
              onChange={(v) => set({ cycleTime: v })}
            />
            <NumberField
              label="Minimum green"
              value={settings.minGreen}
              suffix="s"
              onChange={(v) => set({ minGreen: v })}
            />
            <NumberField
              label="Maximum green"
              value={settings.maxGreen}
              suffix="s"
              onChange={(v) => set({ maxGreen: v })}
            />
            <NumberField
              label="Yellow time"
              value={settings.yellowTime}
              suffix="s"
              onChange={(v) => set({ yellowTime: v })}
            />
            <p className="text-xs text-muted-foreground">
              Changes apply from the next cycle, never mid-phase.
            </p>
          </section>

          <section className="flex flex-col gap-3.5 border-t border-border pt-4">
            <h4 className="text-[15px] font-extrabold">Traffic model</h4>
            <NumberField
              label="Flow window"
              hint="Recent traffic the controller averages"
              value={settings.rateWindow}
              suffix="s"
              onChange={(v) => set({ rateWindow: v })}
            />
            <NumberField
              label="Discharge time per PCU"
              hint="Replay only. About 2 s is typical."
              value={settings.headway}
              suffix="s"
              step={0.5}
              onChange={(v) => set({ headway: v })}
            />
            <NumberField
              label="Start-up lost time"
              hint="Replay only. Green lost at each start."
              value={settings.startupLoss}
              suffix="s"
              step={0.5}
              onChange={(v) => set({ startupLoss: v })}
            />
          </section>

          <section className="flex flex-col gap-3.5 border-t border-border pt-4">
            <h4 className="text-[15px] font-extrabold">Detection</h4>
            <SliderField
              label="Confidence threshold"
              value={settings.confidenceThreshold}
              min={0.05}
              max={0.9}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => set({ confidenceThreshold: v })}
            />
            <SliderField
              label="Detection rate"
              value={settings.detectionFps}
              min={0.5}
              max={5}
              step={0.5}
              format={(v) => `${v} fps / lane`}
              onChange={(v) => set({ detectionFps: v })}
            />
          </section>

          <section className="flex flex-col gap-2.5 border-t border-border pt-4">
            <h4 className="text-[15px] font-extrabold">Detector</h4>
            {(
              [
                {
                  value: "browser",
                  label: "Browser demo",
                  hint: "COCO-SSD, pretrained, runs in this browser",
                },
                {
                  value: "api",
                  label: "ML API",
                  hint: "YOLOv8n through the FastAPI service. Default weights are COCO-pretrained.",
                },
              ] as const
            ).map((option) => {
              const disabled = option.value === "api" && !mlApiAvailable;
              return (
                <button
                  key={option.value}
                  type="button"
                  disabled={disabled}
                  onClick={() => onModeChange(option.value)}
                  className={cn(
                    "flex flex-col items-start gap-0.5 rounded-md border px-3.5 py-2.5 text-left transition-colors",
                    mode === option.value
                      ? "border-primary bg-secondary"
                      : "border-border bg-background hover:border-ring/50",
                    disabled && "cursor-not-allowed opacity-50 hover:border-border",
                  )}
                >
                  <span className="text-sm font-medium">{option.label}</span>
                  <span className="text-xs text-muted-foreground">
                    {disabled ? "Set VITE_ML_API_URL to enable" : option.hint}
                  </span>
                </button>
              );
            })}
          </section>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
