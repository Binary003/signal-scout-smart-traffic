/**
 * IntersectionSimulator — top-down four-way junction drawn as SVG, with a
 * red/amber/green signal head per approach and a countdown for the active lane.
 */
import { LANES, type LaneId } from "@/lib/signalLogic";
import type { LaneSignalState } from "@/hooks/useSignalController";
import { cn } from "@/lib/utils";

interface Props {
  laneStates: Record<LaneId, LaneSignalState>;
  activeLane: LaneId | null;
  phase: "green" | "yellow" | "idle";
  secondsLeft: number;
  running: boolean;
}

/** Signal head position (approach side) and label position for each lane. */
const HEADS: Record<LaneId, { x: number; y: number; label: string }> = {
  North: { x: 300, y: 118, label: "N" },
  East: { x: 382, y: 300, label: "E" },
  South: { x: 180, y: 382, label: "S" },
  West: { x: 118, y: 180, label: "W" },
};

function SignalHead({ state }: { state: LaneSignalState }) {
  const off = "oklch(0.88 0.01 250)";
  return (
    <g>
      <circle cx="0" cy="-16" r="9" fill={state === "red" ? "var(--color-signal-red)" : off} />
      <circle cx="0" cy="0" r="9" fill={state === "yellow" ? "var(--color-signal-yellow)" : off} />
      <circle cx="0" cy="16" r="9" fill={state === "green" ? "var(--color-signal-green)" : off} />
    </g>
  );
}

export function IntersectionSimulator({
  laneStates,
  activeLane,
  phase,
  secondsLeft,
  running,
}: Props) {
  return (
    <div className="panel flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-[15px] font-extrabold">Junction</h3>
        {running && activeLane ? (
          <span className="text-[13px] text-muted-foreground">
            {activeLane}{" "}
            <span
              className={cn(
                "font-bold",
                phase === "green" && "text-good",
                phase === "yellow" && "text-[#8a6400]",
              )}
            >
              {phase}
            </span>
            , {secondsLeft} s left
          </span>
        ) : (
          <span className="text-[13px] text-muted-foreground">Stopped</span>
        )}
      </div>

      <svg
        viewBox="0 0 500 500"
        className="mx-auto w-full max-w-[420px]"
        role="img"
        aria-label="Four-way intersection simulation"
      >
        {/* Grass / surroundings */}
        <rect x="0" y="0" width="500" height="500" fill="oklch(0.955 0.012 150)" rx="18" />
        {/* Roads */}
        <rect x="140" y="0" width="220" height="500" fill="oklch(0.32 0.02 255)" />
        <rect x="0" y="140" width="500" height="220" fill="oklch(0.32 0.02 255)" />
        {/* Lane markings */}
        <line
          x1="250"
          y1="0"
          x2="250"
          y2="140"
          stroke="oklch(0.95 0.005 250)"
          strokeWidth="3"
          strokeDasharray="18 14"
        />
        <line
          x1="250"
          y1="360"
          x2="250"
          y2="500"
          stroke="oklch(0.95 0.005 250)"
          strokeWidth="3"
          strokeDasharray="18 14"
        />
        <line
          x1="0"
          y1="250"
          x2="140"
          y2="250"
          stroke="oklch(0.95 0.005 250)"
          strokeWidth="3"
          strokeDasharray="18 14"
        />
        <line
          x1="360"
          y1="250"
          x2="500"
          y2="250"
          stroke="oklch(0.95 0.005 250)"
          strokeWidth="3"
          strokeDasharray="18 14"
        />
        {/* Stop lines */}
        <line x1="140" y1="138" x2="250" y2="138" stroke="oklch(0.98 0.002 250)" strokeWidth="5" />
        <line x1="362" y1="250" x2="362" y2="360" stroke="oklch(0.98 0.002 250)" strokeWidth="5" />
        <line x1="250" y1="362" x2="360" y2="362" stroke="oklch(0.98 0.002 250)" strokeWidth="5" />
        <line x1="138" y1="140" x2="138" y2="250" stroke="oklch(0.98 0.002 250)" strokeWidth="5" />
        {/* Junction box */}
        <rect
          x="150"
          y="150"
          width="200"
          height="200"
          fill="none"
          stroke="oklch(0.95 0.005 250 / 0.4)"
          strokeWidth="2"
          strokeDasharray="8 8"
        />

        {/* Signal heads, rotated so each faces its approach */}
        {LANES.map((lane) => {
          const head = HEADS[lane];
          const rotation: Record<LaneId, number> = { North: 180, East: 90, South: 0, West: 270 };
          return (
            <g key={lane} transform={`translate(${head.x} ${head.y}) rotate(${rotation[lane]})`}>
              <rect
                x="-13"
                y="-28"
                width="26"
                height="56"
                rx="8"
                fill="oklch(0.22 0.02 255)"
                stroke="oklch(0.98 0.002 250)"
                strokeWidth="2"
              />
              <SignalHead state={laneStates[lane]} />
            </g>
          );
        })}

        {/* Approach labels */}
        {LANES.map((lane) => {
          const head = HEADS[lane];
          return (
            <text
              key={lane}
              x={head.x}
              y={head.y}
              dy={lane === "North" ? 42 : lane === "South" ? -34 : 4}
              dx={lane === "East" ? -40 : lane === "West" ? 40 : 0}
              textAnchor="middle"
              fontSize="15"
              fontWeight="600"
              fill="oklch(0.98 0.002 250)"
            >
              {head.label}
            </text>
          );
        })}

        {/* Active-lane countdown in the middle */}
        {running && activeLane ? (
          <text
            x="250"
            y="258"
            textAnchor="middle"
            fontSize="52"
            fontWeight="700"
            fill="oklch(0.98 0.002 250)"
          >
            {secondsLeft}
          </text>
        ) : (
          <text
            x="250"
            y="258"
            textAnchor="middle"
            fontSize="20"
            fontWeight="600"
            fill="oklch(0.98 0.002 250 / 0.6)"
          >
            idle
          </text>
        )}
      </svg>
    </div>
  );
}
