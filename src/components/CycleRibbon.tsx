/**
 * CycleRibbon — the split diagram.
 *
 * Traffic engineers describe a signal plan with a timing diagram: one row per
 * approach, time running left to right, green where that approach may go. This
 * draws two of them on one shared time scale, the adaptive plan the controller
 * is running and the equal-time baseline, so the difference between them is
 * the first thing you see. A playhead marks where the live cycle is.
 *
 * It is painted like road marking on asphalt: solid bars for green and
 * yellow, a dashed line for the time an approach waits on red.
 */
import { buildSegments, LANES, type LaneId, type SignalPlan } from "@/lib/signalLogic";

interface Props {
  adaptive: SignalPlan | null;
  fixed: SignalPlan;
  yellowTime: number;
  order: LaneId[];
  cycleElapsed: number;
  /** True once the controller has started at least once. */
  started: boolean;
}

const WIDTH = 1000;
const GUTTER = 78;
const PAD_RIGHT = 18;
const ROW_H = 20;
const ROW_GAP = 9;
const TITLE_H = 30;
const GROUP_GAP = 18;
const RULER_H = 26;

const GREEN = "#3fc985";
const AMBER = "#f2b90c";
const RED = "#e8695a";
const PAPER = "#f3f3ee";
const DIM = "#a9b0b4";

const GROUP_H = TITLE_H + LANES.length * (ROW_H + ROW_GAP);

function Group({
  title,
  note,
  plan,
  y,
  scale,
  yellowTime,
  order,
}: {
  title: string;
  note: string;
  plan: SignalPlan;
  y: number;
  scale: number;
  yellowTime: number;
  order: LaneId[];
}) {
  const segments = buildSegments(plan, yellowTime, order);
  const x = (t: number) => GUTTER + t * scale;
  return (
    <g transform={`translate(0 ${y})`}>
      <text x={0} y={14} fill={PAPER} fontSize={15} fontWeight={800}>
        {title}
      </text>
      <text x={GUTTER + 118} y={14} fill={DIM} fontSize={12.5}>
        {note}
      </text>
      {LANES.map((lane, i) => {
        const top = TITLE_H + i * (ROW_H + ROW_GAP);
        const green = segments.find((s) => s.lane === lane && s.phase === "green")!;
        const yellow = segments.find((s) => s.lane === lane && s.phase === "yellow")!;
        const gw = green.duration * scale;
        return (
          <g key={lane}>
            <text x={0} y={top + 15} fill={PAPER} fontSize={13.5} fontWeight={600}>
              {lane}
            </text>
            <line
              x1={x(0)}
              x2={x(plan.cycleLength)}
              y1={top + ROW_H / 2}
              y2={top + ROW_H / 2}
              stroke={RED}
              strokeOpacity={0.55}
              strokeWidth={2}
              strokeDasharray="9 7"
            />
            <rect x={x(green.start)} y={top} width={gw} height={ROW_H} rx={2} fill={GREEN} />
            <rect
              x={x(yellow.start)}
              y={top}
              width={yellow.duration * scale}
              height={ROW_H}
              rx={2}
              fill={AMBER}
            />
            {gw > 30 ? (
              <text
                x={x(green.start) + gw / 2}
                y={top + 14.5}
                textAnchor="middle"
                fill="#0d2a1d"
                fontSize={12.5}
                fontWeight={800}
              >
                {Math.round(green.duration)}s
              </text>
            ) : null}
          </g>
        );
      })}
    </g>
  );
}

export function CycleRibbon({ adaptive, fixed, yellowTime, order, cycleElapsed, started }: Props) {
  const live = adaptive ?? fixed;
  const longest = Math.max(live.cycleLength, fixed.cycleLength, 1);
  const scale = (WIDTH - GUTTER - PAD_RIGHT) / longest;
  const adaptiveY = 0;
  const fixedY = GROUP_H + GROUP_GAP;
  const height = fixedY + GROUP_H + RULER_H;
  const ticks: number[] = [];
  const step = longest > 150 ? 30 : 20;
  for (let t = 0; t <= longest; t += step) ticks.push(t);

  const label = `Green seconds per approach. ${started ? "Adaptive" : "Starting plan"}: ${LANES.map(
    (l) => `${l} ${Math.round(live.greens[l])}`,
  ).join(
    ", ",
  )}. Equal time: ${LANES.map((l) => `${l} ${Math.round(fixed.greens[l])}`).join(", ")}.`;

  return (
    <div className="overflow-x-auto rounded-md bg-asphalt p-4 sm:p-5">
      <div className="min-w-[680px]">
        <svg
          viewBox={`0 0 ${WIDTH} ${height}`}
          className="block w-full"
          role="img"
          aria-label={label}
        >
          <Group
            title={started ? "Adaptive" : "Starting plan"}
            note={
              started ? "this cycle, from measured flow" : "equal split until traffic is measured"
            }
            plan={live}
            y={adaptiveY}
            scale={scale}
            yellowTime={yellowTime}
            order={order}
          />
          <Group
            title="Equal time"
            note="baseline, same cycle length"
            plan={fixed}
            y={fixedY}
            scale={scale}
            yellowTime={yellowTime}
            order={order}
          />

          {/* time ruler */}
          <g transform={`translate(0 ${fixedY + GROUP_H})`}>
            <line
              x1={GUTTER}
              x2={GUTTER + longest * scale}
              y1={4}
              y2={4}
              stroke={DIM}
              strokeOpacity={0.5}
            />
            {ticks.map((t) => (
              <g key={t}>
                <line
                  x1={GUTTER + t * scale}
                  x2={GUTTER + t * scale}
                  y1={4}
                  y2={9}
                  stroke={DIM}
                  strokeOpacity={0.7}
                />
                <text x={GUTTER + t * scale} y={22} textAnchor="middle" fill={DIM} fontSize={12}>
                  {t}s
                </text>
              </g>
            ))}
          </g>

          {/* playhead on the live plan */}
          {started ? (
            <g
              transform={`translate(${GUTTER + Math.min(cycleElapsed, live.cycleLength) * scale} 0)`}
            >
              <line
                x1={0}
                x2={0}
                y1={TITLE_H - 6}
                y2={GROUP_H - 2}
                stroke={PAPER}
                strokeWidth={2.5}
              />
              <path
                d={`M -5 ${TITLE_H - 11} L 5 ${TITLE_H - 11} L 0 ${TITLE_H - 4} Z`}
                fill={PAPER}
              />
            </g>
          ) : null}
        </svg>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px] text-[#c9cfd2]">
        <span className="flex items-center gap-2">
          <span className="inline-block h-3 w-6 rounded-[2px]" style={{ background: GREEN }} />
          Green
        </span>
        <span className="flex items-center gap-2">
          <span className="inline-block h-3 w-6 rounded-[2px]" style={{ background: AMBER }} />
          Yellow
        </span>
        <span className="flex items-center gap-2">
          <span
            className="inline-block h-0 w-6 border-t-2 border-dashed"
            style={{ borderColor: RED }}
          />
          Waiting on red
        </span>
      </div>
    </div>
  );
}
