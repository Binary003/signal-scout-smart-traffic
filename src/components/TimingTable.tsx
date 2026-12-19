/**
 * TimingTable — per-approach flow, the green time it was given this cycle, and
 * its current signal, plus the cycle number and actual cycle length.
 */
import { LANES, type LaneId, type SignalPlan } from "@/lib/signalLogic";
import type { LaneSignalState } from "@/hooks/useSignalController";
import { cn } from "@/lib/utils";

interface Props {
  /** Observed arrival flow per approach, PCU per minute. */
  flow: Record<LaneId, number | null>;
  plan: SignalPlan | null;
  laneStates: Record<LaneId, LaneSignalState>;
  phase: "green" | "yellow" | "idle";
  cycle: number;
  cycleLength: number;
}

const STATE_STYLE: Record<LaneSignalState, string> = {
  green: "bg-signal-green text-white",
  yellow: "bg-signal-yellow text-[#2b2100]",
  red: "bg-secondary text-muted-foreground",
};

export function TimingTable({ flow, plan, laneStates, phase, cycle, cycleLength }: Props) {
  return (
    <div className="panel p-4">
      <h3 className="text-[15px] font-extrabold">Timing plan</h3>
      <table className="mt-3 w-full text-sm">
        <thead>
          <tr className="text-left text-[13px] text-muted-foreground">
            <th className="pb-2 font-semibold">Approach</th>
            <th className="pb-2 font-semibold">Flow, PCU/min</th>
            <th className="pb-2 font-semibold">Green, s</th>
            <th className="pb-2 text-right font-semibold">Signal</th>
          </tr>
        </thead>
        <tbody>
          {LANES.map((lane) => (
            <tr key={lane} className="border-t border-border">
              <td className="py-2 font-semibold">{lane}</td>
              <td className="py-2 text-muted-foreground">
                {flow[lane] === null ? "—" : flow[lane]!.toFixed(1)}
              </td>
              <td className="py-2">{plan ? plan.greens[lane].toFixed(1) : "—"}</td>
              <td className="py-2 text-right">
                <span
                  className={cn(
                    "inline-block min-w-[4.5rem] rounded-sm px-2 py-0.5 text-center text-[13px] font-bold capitalize",
                    STATE_STYLE[laneStates[lane]],
                  )}
                >
                  {laneStates[lane]}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-border text-[13px] text-muted-foreground">
            <td className="pt-2" colSpan={2}>
              {phase === "idle" ? "Not started" : `Cycle ${cycle}`}
            </td>
            <td className="pt-2 text-right" colSpan={2}>
              {cycleLength > 0 ? `Cycle length ${cycleLength.toFixed(1)} s` : ""}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
