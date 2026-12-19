/**
 * MethodNotes — what the numbers mean and where they stop meaning anything.
 * Shown on the page rather than buried in a README, because a reader looking
 * at a result should not have to go hunting for its caveats. The replay
 * assumptions come from experiment.ts so the page and the exported record
 * always say the same thing.
 */
import { REPLAY_ASSUMPTIONS } from "@/lib/experiment";
import { PCU_WEIGHTS } from "@/lib/demand";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="group border-t border-border py-3 first:border-t-0">
      <summary className="cursor-pointer list-none text-[15px] font-bold marker:hidden [&::-webkit-details-marker]:hidden">
        <span className="mr-2 inline-block w-3 text-muted-foreground group-open:rotate-90">▸</span>
        {title}
      </summary>
      <div className="mt-2 space-y-2 pl-5 text-sm leading-relaxed text-foreground/90">
        {children}
      </div>
    </details>
  );
}

export function MethodNotes() {
  const weights = Object.entries(PCU_WEIGHTS)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");
  return (
    <section className="panel p-4 sm:p-5" aria-labelledby="method-heading">
      <h2 id="method-heading" className="text-lg font-extrabold">
        How this works, and what it cannot tell you
      </h2>
      <div className="mt-2">
        <Section title="How demand is measured">
          <p>
            Frames are sampled from each clip and passed to the detector (COCO-SSD in the browser,
            or the configured YOLOv8 model through the ML API). The bundled defaults are
            COCO-pretrained, not fine-tuned on local traffic; a custom API checkpoint must be
            documented separately.
          </p>
          <p>
            A custom tracker links detections from one sampled frame to the next, so a vehicle
            counts once as an arrival instead of once per frame. A vehicle that stays put for about
            a second is reported as standing in view, not as a traffic queue. Demand is the arrival
            flow over the trailing window, weighted by vehicle size in passenger car units (
            {weights}).
          </p>
          <p>
            Queue estimates require a lane-specific region of interest, stop-line segment, upstream
            direction, and distance threshold. The app does not yet have a UI for this
            configuration, so its queue estimates remain unavailable. When configured, only stopped
            vehicles on the upstream side, inside that region and within the configured distance of
            the stop line contribute.
          </p>
        </Section>
        <Section title="How green time is split">
          <p>
            Every approach gets the minimum green. The rest of the cycle is shared in proportion to
            flow, with no approach above the maximum. Approaches are served once per cycle in a
            fixed order with a yellow after each green. The plan is rebuilt only when a cycle ends,
            so a green is never cut short. One PCU of prior per approach keeps the first cycles from
            swinging on a handful of vehicles.
          </p>
          <p>
            Flow is used rather than the queue at cycle start because the queue is biased: the
            approach served longest ago always has the longest queue. A version built on queues lost
            to equal-time signals on balanced traffic in this project’s own tests, so it was
            dropped.
          </p>
        </Section>
        <Section title="What the replay assumes">
          <ul className="list-disc space-y-1 pl-5">
            {REPLAY_ASSUMPTIONS.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </Section>
        <Section title="What this is not">
          <p>
            It does not control physical signals, and nothing here is suitable for doing so: there
            are no pedestrian phases, no all-red clearance, no conflict monitor and no fail-safe
            behaviour. The custom tracker is not ByteTrack, and the replay is a simplified
            simulation, not SUMO. Results come from short clips at one viewpoint and have not been
            validated in the field. The replay compares the two timing rules on the same detected
            arrivals; it does not predict real-world waiting time.
          </p>
        </Section>
      </div>
    </section>
  );
}
