/**
 * ReplayPanel — the evidence. Runs the arrivals detected in the clips through
 * equal-time and adaptive signals and shows both, with the spread across the
 * four possible start approaches, plus export of the record.
 *
 * It says "simulated" in the heading area on purpose: this is a counterfactual
 * on a simplified model, not a measurement of a real junction.
 */
import { Download } from "lucide-react";

import { MIN_ARRIVALS, MIN_HORIZON_SECONDS, type UseReplayResult } from "@/hooks/useReplay";
import type { MetricRanges, Range } from "@/lib/replay";
import { LANES } from "@/lib/signalLogic";
import { cn } from "@/lib/utils";

interface Props {
  replay: UseReplayResult;
  onDownloadJson: () => void;
  onDownloadCsv: () => void;
}

const fmt = (n: number, digits = 1) => n.toFixed(digits);

interface Row {
  key: keyof MetricRanges;
  label: string;
  unit: string;
  /** Which direction is an improvement. */
  better: "lower" | "higher";
}

const ROWS: Row[] = [
  { key: "meanDelay", label: "Average delay per vehicle", unit: "s", better: "lower" },
  { key: "p95Delay", label: "Delay for the slowest 5%", unit: "s", better: "lower" },
  { key: "maxDelay", label: "Longest single delay", unit: "s", better: "lower" },
  { key: "maxQueue", label: "Longest queue on one approach", unit: "PCU", better: "lower" },
  { key: "residual", label: "Still queued at the end", unit: "veh", better: "lower" },
  { key: "served", label: "Vehicles through the junction", unit: "veh", better: "higher" },
];

function spread(r: Range): string | null {
  return r.max - r.min >= 0.5 ? `${fmt(r.min, 0)} to ${fmt(r.max, 0)}` : null;
}

function change(fixed: Range, adaptive: Range, better: Row["better"]) {
  if (fixed.mean === 0) return { text: "no change", tone: "neutral" as const };
  const pct = ((adaptive.mean - fixed.mean) / fixed.mean) * 100;
  if (Math.abs(pct) < 1) return { text: "about the same", tone: "neutral" as const };
  const improved = better === "lower" ? pct < 0 : pct > 0;
  return {
    text: `${Math.abs(pct).toFixed(0)}% ${pct < 0 ? "lower" : "higher"}`,
    tone: improved ? ("good" as const) : ("bad" as const),
  };
}

export function ReplayPanel({ replay, onDownloadJson, onDownloadCsv }: Props) {
  const { status, horizon, arrivalCount, result } = replay;
  const canExport = arrivalCount > 0;
  const maxLane = result
    ? Math.max(1, ...LANES.flatMap((l) => [result.perLane[l].fixed, result.perLane[l].adaptive]))
    : 1;

  return (
    <div className="panel p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="text-lg font-extrabold">Same arrivals, two controllers</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            The vehicles detected in your clips are replayed through equal-time and adaptive
            signals. Both see identical traffic. The numbers are simulated on a simplified model,
            not measured at a real junction.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onDownloadJson}
            disabled={!canExport}
            className="inline-flex items-center gap-1.5 rounded-md border border-input bg-background px-3 py-1.5 text-[13px] font-semibold hover:border-ring disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5" aria-hidden /> Download record (JSON)
          </button>
          <button
            type="button"
            onClick={onDownloadCsv}
            disabled={!canExport}
            className="inline-flex items-center gap-1.5 rounded-md border border-input bg-background px-3 py-1.5 text-[13px] font-semibold hover:border-ring disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5" aria-hidden /> Download arrivals (CSV)
          </button>
        </div>
      </div>

      {status === "no-video" ? (
        <p className="mt-5 rounded-md bg-secondary px-4 py-3 text-sm">
          Add a video to at least one approach and press Start. The comparison builds up as the
          clips play.
        </p>
      ) : null}

      {status === "collecting" ? (
        <div className="mt-5 rounded-md bg-secondary px-4 py-3 text-sm">
          <p className="font-semibold">Analysing the first pass of each clip</p>
          <p className="mt-0.5 text-muted-foreground">
            {fmt(horizon, 0)} s analysed and {arrivalCount} vehicles counted so far. A comparison
            appears after {MIN_HORIZON_SECONDS} s and {MIN_ARRIVALS} vehicles.
          </p>
        </div>
      ) : null}

      {result ? (
        <>
          {horizon < 60 ? (
            <p className="mt-5 rounded-md border border-signal-yellow bg-[#fff6d6] px-4 py-2.5 text-sm text-[#4a3900]">
              Short recording ({fmt(horizon, 0)} s). Treat the difference as indicative only; let
              the clips play longer for a steadier result.
            </p>
          ) : null}

          <div className="mt-5 overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <caption className="sr-only">
                Simulated comparison of equal-time and adaptive signals over {fmt(horizon, 0)}{" "}
                seconds of detected arrivals
              </caption>
              <thead>
                <tr className="text-left text-[13px] text-muted-foreground">
                  <th scope="col" className="pb-2 font-semibold">
                    Measure
                  </th>
                  <th scope="col" className="pb-2 pr-4 text-right font-semibold">
                    Equal time
                  </th>
                  <th scope="col" className="pb-2 pr-4 text-right font-semibold">
                    Adaptive
                  </th>
                  <th scope="col" className="pb-2 font-semibold">
                    Adaptive vs equal time
                  </th>
                </tr>
              </thead>
              <tbody>
                {ROWS.map((row) => {
                  const f = result.fixed[row.key];
                  const a = result.adaptive[row.key];
                  const c = change(f, a, row.better);
                  const digits = row.unit === "veh" ? 0 : 1;
                  return (
                    <tr key={row.key} className="border-t border-border">
                      <th scope="row" className="py-2 pr-3 text-left font-semibold">
                        {row.label}
                      </th>
                      <td className="py-2 pr-4 text-right">
                        {fmt(f.mean, digits)}{" "}
                        <span className="text-xs text-muted-foreground">{row.unit}</span>
                        {spread(f) ? (
                          <span className="block text-xs text-muted-foreground">{spread(f)}</span>
                        ) : null}
                      </td>
                      <td className="py-2 pr-4 text-right font-semibold">
                        {fmt(a.mean, digits)}{" "}
                        <span className="text-xs font-normal text-muted-foreground">
                          {row.unit}
                        </span>
                        {spread(a) ? (
                          <span className="block text-xs font-normal text-muted-foreground">
                            {spread(a)}
                          </span>
                        ) : null}
                      </td>
                      <td
                        className={cn(
                          "py-2 font-semibold",
                          c.tone === "good" && "text-good",
                          c.tone === "bad" && "text-bad",
                          c.tone === "neutral" && "text-muted-foreground",
                        )}
                      >
                        {c.text}
                        {c.tone === "good" ? " (better)" : c.tone === "bad" ? " (worse)" : ""}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Averages over all four possible starting approaches; smaller grey figures give the range
            across them. {result.arrivals} vehicles over {fmt(result.horizon, 0)} s.
          </p>

          <h3 className="mt-6 text-[15px] font-extrabold">Average delay by approach</h3>
          <ul className="mt-2 grid gap-3 sm:grid-cols-2">
            {LANES.map((lane) => {
              const { fixed, adaptive } = result.perLane[lane];
              return (
                <li key={lane} className="text-sm">
                  <div className="flex justify-between font-semibold">
                    <span>{lane}</span>
                    <span className="text-muted-foreground">
                      {fmt(fixed, 0)} s equal, {fmt(adaptive, 0)} s adaptive
                    </span>
                  </div>
                  <div className="mt-1 space-y-1" aria-hidden>
                    <div
                      className="h-2 rounded-sm bg-[#8b949a]"
                      style={{ width: `${(fixed / maxLane) * 100}%` }}
                    />
                    <div
                      className="h-2 rounded-sm bg-primary"
                      style={{ width: `${(adaptive / maxLane) * 100}%` }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">
            Grey bars are equal time, green bars are adaptive. If one approach gets much worse, the
            adaptive plan is trading its delay for the others.
          </p>
        </>
      ) : null}

      <p className="mt-5 border-t border-border pt-3 text-xs text-muted-foreground">
        The CSV loads in <code>ml-service/scripts/evaluate.py --counts-csv</code>, which gives an
        independent second run of the comparison with a different simulator. If the two disagree,
        report both.
      </p>
    </div>
  );
}
