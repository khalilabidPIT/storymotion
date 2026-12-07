"use client";
import { LABELS, REASONS } from "../auth/AccessLogDialog.tsx";
import { relativeWhen, type PersonDetail } from "./api.ts";

/** Labels for usage events and activity calls (`<kind>_<outcome>`). */
const ACTIVITY_LABELS: Record<string, string> = {
  deck_created: "Created a presentation",
  deck_imported: "Imported a presentation",
  deck_generated: "Saved a generated presentation",
  deck_duplicated: "Duplicated a presentation",
  deck_deleted: "Deleted a presentation",
  deck_restored: "Restored a deleted presentation",
  version_restored: "Restored an earlier version",
  deck_purged: "A deleted presentation was removed for good",
  deck_succeeded: "Generated a presentation",
  deck_failed: "Generation failed",
  deck_abandoned: "Generation cancelled",
  slide_succeeded: "Generated a slide",
  slide_failed: "Slide generation failed",
  slide_abandoned: "Slide generation cancelled",
  edit_succeeded: "Edited a slide with AI",
  edit_failed: "AI slide edit failed",
  edit_abandoned: "AI slide edit cancelled",
  interview_succeeded: "Refined an idea",
  interview_failed: "Idea refinement failed",
  interview_abandoned: "Idea refinement cancelled",
  export_succeeded: "Exported to PowerPoint",
  export_failed: "PowerPoint export failed",
  export_abandoned: "PowerPoint export cancelled",
};

export const activityLabel = (type: string) => ACTIVITY_LABELS[type] || LABELS[type] || type.replace(/_/g, " ");

/** Last seen, saved presentations, generations in the period, recent activity (US3). No content. */
export function PersonActivity({ detail, now }: { detail: PersonDetail; now?: number }) {
  return (
    <section className="sm-person-section" aria-labelledby="sm-person-activity">
      <h3 id="sm-person-activity">Activity</h3>
      <dl className="sm-person-facts">
        <div><dt>Last seen</dt><dd>{relativeWhen(detail.person.lastSeenAt, now)}</dd></div>
        <div><dt>Saved presentations</dt><dd>{detail.person.presentations}</dd></div>
        <div><dt>Generated in the last {detail.days} days</dt><dd>{detail.generated}</dd></div>
      </dl>
      {detail.recent.length ? (
        <ul className="sm-person-recent">
          {detail.recent.map((item, i) => (
            <li key={`${item.at}-${i}`}>
              <span className={item.outcome === "refused" || item.type.endsWith("_failed") ? "sm-person-bad" : ""}>{activityLabel(item.type)}</span>
              {item.outcome === "refused" ? <span className="sm-log-sub">{item.reason ? REASONS[item.reason] || item.reason : "Refused"}</span> : null}
              <time className="sm-log-sub" dateTime={item.at} title={new Date(item.at).toLocaleString()}>{relativeWhen(item.at, now)}</time>
            </li>
          ))}
        </ul>
      ) : (
        <p className="sm-log-sub">No activity yet.</p>
      )}
    </section>
  );
}
