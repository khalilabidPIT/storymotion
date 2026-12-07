import { useId } from "react";

/**
 * StoryMotion mark: three slide cards fanned like a deck, with a motion trail
 * that draws itself across the front card and a glowing spark riding it.
 * Animation lives in editor.css (.sm-logo) plus one SMIL motion for the spark.
 */
export function LogoMark({ size = 28 }: { size?: number }) {
  const id = useId().replace(/:/g, "");
  const edge = `sm-edge-${id}`;
  const face = `sm-face-${id}`;
  const trail = `sm-trail-${id}`;
  const glow = `sm-glow-${id}`;
  return (
    <svg className="sm-logo" width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <defs>
        <linearGradient id={edge} x1="6" y1="18" x2="38" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#28b7ff" />
          <stop offset="1" stopColor="#9d7dff" />
        </linearGradient>
        <linearGradient id={face} x1="6" y1="18" x2="38" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#10284a" />
          <stop offset="1" stopColor="#1a1440" />
        </linearGradient>
        <radialGradient id={glow}>
          <stop offset="0" stopColor="#ffffff" />
          <stop offset=".35" stopColor="#7fe3ff" />
          <stop offset="1" stopColor="#28b7ff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g className="sm-card sm-card-back">
        <rect x="13" y="5" width="30" height="22" rx="5" fill="none" stroke="#9d7dff" strokeOpacity=".55" strokeWidth="1.6" />
      </g>
      <g className="sm-card sm-card-mid">
        <rect x="9.5" y="11.5" width="31" height="23" rx="5.5" fill="#0b1630" stroke="#5aa8ff" strokeOpacity=".75" strokeWidth="1.6" />
      </g>
      <g className="sm-card sm-card-front">
        <rect x="5" y="18" width="33" height="25" rx="6" fill={`url(#${face})`} stroke={`url(#${edge})`} strokeWidth="2" />
        <path id={trail} className="sm-trail" d="M11 36.5C17 36.5 17 30.5 21.5 30.5S26 24.5 32 24.5" pathLength={100} fill="none" stroke={`url(#${edge})`} strokeWidth="2.4" strokeLinecap="round" />
        <circle className="sm-spark" r="3.2" fill={`url(#${glow})`}>
          <animateMotion dur="3.2s" repeatCount="indefinite" calcMode="spline" keyTimes="0;0.45;1" keyPoints="0;1;1" keySplines=".16 1 .3 1;0 0 1 1">
            <mpath href={`#${trail}`} />
          </animateMotion>
        </circle>
      </g>
    </svg>
  );
}

/** "Story" + gradient "Motion"; the full name stays readable for screen readers and tests. */
export function Wordmark() {
  return (
    <b className="sm-wordmark" aria-label="StoryMotion">
      Story<em>Motion</em>
    </b>
  );
}
