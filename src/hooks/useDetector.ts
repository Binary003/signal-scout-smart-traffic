/**
 * useDetector — loads the active detector implementation (the ONLY way
 * components touch the detection layer) and tracks its health.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import {
  getDetector,
  isMlApiConfigured,
  type DetectorHealth,
  type DetectorMode,
  type VehicleDetector,
} from "@/lib/detectors";

export type DetectorStatus = "idle" | "loading" | "ready" | "error";

export interface UseDetectorResult {
  detector: VehicleDetector | null;
  status: DetectorStatus;
  error: string | null;
  health: DetectorHealth | null;
  /** Whether the "ML API" option should be selectable in settings. */
  mlApiAvailable: boolean;
}

const HEALTH_POLL_MS = 30_000;

export function useDetector(mode: DetectorMode): UseDetectorResult {
  const [detector, setDetector] = useState<VehicleDetector | null>(null);
  const [status, setStatus] = useState<DetectorStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [health, setHealth] = useState<DetectorHealth | null>(null);
  const detectorRef = useRef<VehicleDetector | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setStatus("loading");
      setError(null);
      setHealth(null);
      setDetector(null);
      detectorRef.current = null;
      try {
        const impl = await getDetector(mode);
        await impl.init();
        if (cancelled) return;
        detectorRef.current = impl;
        setDetector(impl);
        setStatus("ready");
        setHealth(await impl.health());
      } catch (err) {
        if (cancelled) return;
        setStatus("error");
        setError(err instanceof Error ? err.message : "Could not start the vehicle detector");
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [mode]);

  // Periodic health poll so the badge dot reflects the backend connection.
  useEffect(() => {
    if (mode !== "api" || !detectorRef.current) return;
    let cancelled = false;
    const id = setInterval(() => {
      void detectorRef.current
        ?.health()
        .then((h) => {
          if (!cancelled) setHealth(h);
        })
        .catch(() => {
          if (!cancelled) setHealth({ ok: false, model: "unknown", version: "unknown" });
        });
    }, HEALTH_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [mode, detector]);

  const refreshHealth = useCallback(async () => {
    if (!detectorRef.current) return;
    setHealth(await detectorRef.current.health());
  }, []);

  return {
    detector,
    status,
    error,
    health,
    mlApiAvailable: isMlApiConfigured(),
  };
}
