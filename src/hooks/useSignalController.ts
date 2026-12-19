/**
 * useSignalController — drives the cycle state machine from wall-clock time.
 *
 * All timing logic lives in signalLogic.ts (pure and unit tested). This hook
 * only ticks it. At the end of each cycle the plan is rebuilt from the latest
 * arrival-flow demand; inside a cycle nothing changes, so a green is never
 * cut short or stretched. Pausing freezes the cycle; Reset starts over.
 */
import { useEffect, useRef, useState } from "react";

import {
  advanceController,
  describeController,
  startController,
  type ControllerState,
  type LaneId,
  type LaneSignalState,
  type SignalPlan,
  type SignalSettings,
} from "@/lib/signalLogic";

export type { LaneSignalState } from "@/lib/signalLogic";

export interface SignalControllerState {
  cycle: number;
  activeLane: LaneId | null;
  phase: "green" | "yellow" | "idle";
  secondsLeft: number;
  /** Seconds elapsed in the current cycle (drives the ribbon playhead). */
  cycleElapsed: number;
  laneStates: Record<LaneId, LaneSignalState>;
  plan: SignalPlan | null;
  order: LaneId[];
}

const TICK_MS = 200;
/** Cap per tick so a throttled background tab cannot fast-forward the cycle. */
const MAX_DT = 1;

const IDLE: SignalControllerState = {
  cycle: 0,
  activeLane: null,
  phase: "idle",
  secondsLeft: 0,
  cycleElapsed: 0,
  laneStates: { North: "red", East: "red", South: "red", West: "red" },
  plan: null,
  order: ["North", "East", "South", "West"],
};

export function useSignalController(
  demand: Record<LaneId, number>,
  settings: SignalSettings,
  running: boolean,
  resetToken: number,
): SignalControllerState {
  const [ctl, setCtl] = useState<ControllerState | null>(null);
  const ctlRef = useRef<ControllerState | null>(null);
  const demandRef = useRef(demand);
  demandRef.current = demand;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    ctlRef.current = null;
    setCtl(null);
  }, [resetToken]);

  useEffect(() => {
    if (!running) return;
    if (!ctlRef.current) {
      ctlRef.current = startController("adaptive", demandRef.current, settingsRef.current);
      setCtl(ctlRef.current);
    }
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(MAX_DT, (now - last) / 1000);
      last = now;
      if (!ctlRef.current) return;
      ctlRef.current = advanceController(
        ctlRef.current,
        dt,
        "adaptive",
        () => demandRef.current,
        settingsRef.current,
      );
      setCtl(ctlRef.current);
    }, TICK_MS);
    return () => clearInterval(id);
  }, [running]);

  if (!ctl) return IDLE;
  const view = describeController(ctl);
  return {
    cycle: ctl.cycle,
    activeLane: view.activeLane,
    phase: view.phase,
    secondsLeft: view.secondsLeft,
    cycleElapsed: ctl.cycleElapsed,
    laneStates: view.laneStates,
    plan: ctl.plan,
    order: ctl.order,
  };
}
