"use client";
import { useTemplates } from "./templates/useTemplates.ts";
import { TemplateCard } from "./TemplateCard.tsx";
import { LogoMark, Wordmark } from "./Logo.tsx";
import { UserMenu } from "./auth/UserMenu.tsx";

/**
 * HomeView — the app's futuristic landing page. A two-column hero: copy + entry
 * points on the left, and an animated "how it works" illustration on the right
 * (raw story / PowerPoint → glowing AI core → animated slide deck). Below, a
 * three-step "how it works" strip with mini animated illustrations, then the
 * template showcase.
 *
 * Purely presentational — all actions are delegated to the parent via callbacks.
 */
export function HomeView({
  hasSavedDeck,
  savedTitle,
  onNewStory,
  onImportPptx,
  onContinue,
  onImportHtml,
  onDashboard,
  notice,
}: {
  /** A deck kept only in this browser (not yet in the account): offer to resume it. */
  hasSavedDeck: boolean;
  savedTitle?: string;
  onNewStory: () => void;
  onImportPptx: () => void;
  onContinue: () => void;
  onImportHtml: () => void;
  /** Opens the person's dashboard, where their saved presentations live (002-workspace). */
  onDashboard?: () => void;
  /** A one-off notice below the entry points (the carried-over browser deck, US6). */
  notice?: React.ReactNode;
}) {
  // Built-ins not hidden, then the templates admins published (005-admin-templates).
  const { templates } = useTemplates();
  return (
    <div className="sl-home">
      <div className="sl-home-ambient" aria-hidden>
        <i /><i /><i />
      </div>
      <div className="sl-home-grid" aria-hidden />

      <header className="sl-home-top">
        <div className="sl-home-brand">
          <LogoMark size={34} />
          <Wordmark />
        </div>
        <div className="sl-home-top-right">
          <span className="sl-home-tagline-top">Presentations, generated.</span>
          {onDashboard ? <button className="sm-nav-link" onClick={onDashboard}>My dashboard</button> : null}
          <UserMenu />
        </div>
      </header>

      <main className="sl-home-hero">
        <div className="sl-home-hero-copy">
          <p className="sl-home-eyebrow"><span className="sl-home-pulse" aria-hidden /> AI PRESENTATION STUDIO</p>
          <h1 className="sl-home-title">
            Any story into a <span className="sl-home-grad">polished presentation</span> in minutes.
          </h1>
          <p className="sl-home-sub">
            Describe your idea or drop in an old PowerPoint. StoryMotion refines the story with AI and
            builds a premium, animated, on-brand deck for any audience — executives, clients,
            teammates, or investors. No designer needed.
          </p>
        </div>

        {/* Animated "how it works" illustration: input → AI core → output deck */}
        <FlowIllustration />
      </main>

      <section className="sl-home-actions">
        <div className="sl-home-cards">
          <button className="sl-home-card sl-home-card-primary" onClick={onNewStory}>
            <span className="sl-home-card-icon">✨</span>
            <span className="sl-home-card-title">Start from an idea</span>
            <span className="sl-home-card-desc">Answer a few questions and generate an animated deck.</span>
          </button>

          <button className="sl-home-card" onClick={onImportPptx}>
            <span className="sl-home-card-icon">📥</span>
            <span className="sl-home-card-title">Import a PowerPoint or PDF</span>
            <span className="sl-home-card-desc">Upload a .pptx or .pdf: same content, now animated.</span>
          </button>

          <button className="sl-home-card" onClick={onImportHtml}>
            <span className="sl-home-card-icon">✎</span>
            <span className="sl-home-card-title">Open an exported deck</span>
            <span className="sl-home-card-desc">Open a StoryMotion .html or .pptx export to finish or edit it.</span>
          </button>
        </div>
        {hasSavedDeck ? (
          <button className="sl-home-resume" onClick={onContinue}>
            ↩ Resume your last deck{savedTitle ? ` “${savedTitle}”` : ""}
          </button>
        ) : null}
        {notice}
        {onDashboard ? (
          <button className="sl-home-resume" onClick={onDashboard}>
            📂 Your saved presentations are on your dashboard →
          </button>
        ) : null}
      </section>

      <section className="sl-home-how">
        <p className="sl-home-templates-label">How it works</p>
        <div className="sl-home-how-row">
          <HowStep n="1" title="Feed it your story" desc="Type an idea or drop a PowerPoint — no structure needed.">
            <ScreenInput />
          </HowStep>
          <span className="sl-home-how-arrow" aria-hidden>→</span>
          <HowStep n="2" title="AI refines & designs" desc="It structures the story, writes the slides and picks visuals.">
            <ScreenProcessing />
          </HowStep>
          <span className="sl-home-how-arrow" aria-hidden>→</span>
          <HowStep n="3" title="Get an animated deck" desc="Edit, present, or export a polished deck in one click.">
            <ScreenDeck />
          </HowStep>
        </div>
      </section>

      <section className="sl-home-templates">
        <p className="sl-home-templates-label">Templates</p>
        <div className="sl-template-grid sl-home-template-grid">
          {templates.map((t) => (
            <TemplateCard key={t.id} template={t} onChoose={onNewStory} />
          ))}
        </div>
      </section>
    </div>
  );
}

/** The hero illustration: a document + a .pptx flow through a glowing AI core into a deck. */
function FlowIllustration() {
  return (
    <div className="sl-flow" aria-hidden>
      {/* connecting energy beams behind the nodes */}
      <svg className="sl-flow-beams" viewBox="0 0 420 320" preserveAspectRatio="none">
        <defs>
          <linearGradient id="slBeam" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#28b7ff" stopOpacity="0" />
            <stop offset="0.5" stopColor="#28b7ff" stopOpacity="0.9" />
            <stop offset="1" stopColor="#9d7dff" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path className="sl-beam" d="M70,110 C150,110 150,160 205,160" />
        <path className="sl-beam sl-beam-2" d="M70,215 C150,215 150,160 205,160" />
        <path className="sl-beam sl-beam-3" d="M235,160 C300,160 300,160 360,160" />
      </svg>

      {/* input: story document */}
      <div className="sl-flow-node sl-flow-doc">
        <span className="sl-flow-badge">STORY</span>
        <i /><i /><i /><i />
      </div>
      {/* input: pptx */}
      <div className="sl-flow-node sl-flow-ppt">
        <span className="sl-flow-badge">.PPTX</span>
        <span className="sl-flow-ppt-mark">P</span>
      </div>

      {/* the AI core */}
      <div className="sl-flow-core">
        <span className="sl-flow-ring" />
        <span className="sl-flow-ring sl-flow-ring-2" />
        <span className="sl-flow-ring sl-flow-ring-3" />
        <span className="sl-flow-core-orb" />
        <span className="sl-flow-core-label">AI</span>
      </div>

      {/* output: animated slide deck */}
      <div className="sl-flow-deck">
        <span className="sl-flow-slide sl-flow-slide-3" />
        <span className="sl-flow-slide sl-flow-slide-2" />
        <span className="sl-flow-slide sl-flow-slide-1">
          <b />
          <i /><i />
          <em />
        </span>
      </div>

      {/* floating particles drifting toward the core */}
      <div className="sl-flow-particles">
        {Array.from({ length: 8 }).map((_, i) => <span key={i} style={{ "--p": i } as React.CSSProperties} />)}
      </div>
    </div>
  );
}

function HowStep({ n, title, desc, children }: { n: string; title: string; desc: string; children: React.ReactNode }) {
  return (
    <div className="sl-home-how-step">
      <div className="sl-screen">{children}</div>
      <div className="sl-home-how-text">
        <span className="sl-home-how-n">STEP {n}</span>
        <b>{title}</b>
        <p>{desc}</p>
      </div>
    </div>
  );
}

/* ===== animated mock-UI "screenshots" for the how-it-works steps ===== */

/** Step 1 — a text editor with the story typing itself in, line by line. */
function ScreenInput() {
  return (
    <div className="sl-screen-ui sl-screen-input" aria-hidden>
      <div className="sl-screen-bar"><i /><i /><i /><span>your story</span></div>
      <div className="sl-screen-body">
        <p className="sl-type sl-type-1">An internal tool that turns any</p>
        <p className="sl-type sl-type-2">project story into a polished,</p>
        <p className="sl-type sl-type-3">on-brand deck<span className="sl-caret" /></p>
        <div className="sl-screen-chip">📎 Or drop a .pptx</div>
      </div>
    </div>
  );
}

/** Step 2 — the AI reorganizing raw notes into structured, ordered slides. */
function ScreenProcessing() {
  return (
    <div className="sl-screen-ui sl-screen-proc" aria-hidden>
      <div className="sl-screen-bar"><i /><i /><i /><span>ai · organizing</span></div>
      <div className="sl-screen-body">
        <div className="sl-proc-scan" />
        <div className="sl-proc-list">
          <span style={{ "--i": 0 } as React.CSSProperties}><em />Hook</span>
          <span style={{ "--i": 1 } as React.CSSProperties}><em />Problem</span>
          <span style={{ "--i": 2 } as React.CSSProperties}><em />Solution</span>
          <span style={{ "--i": 3 } as React.CSSProperties}><em />Proof</span>
          <span style={{ "--i": 4 } as React.CSSProperties}><em />Ask</span>
        </div>
      </div>
    </div>
  );
}

/** Step 3 — a finished animated deck playing, with slides advancing. */
function ScreenDeck() {
  return (
    <div className="sl-screen-ui sl-screen-deck" aria-hidden>
      <div className="sl-screen-bar"><i /><i /><i /><span>present</span></div>
      <div className="sl-screen-body">
        <div className="sl-deck-stage">
          <span className="sl-deck-kicker" />
          <span className="sl-deck-title" />
          <span className="sl-deck-line" />
          <span className="sl-deck-orb" />
        </div>
        <div className="sl-deck-dots"><i /><i /><i /><i /></div>
      </div>
    </div>
  );
}

