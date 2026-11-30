import { useState } from 'react';
import { MonitorSmartphone, Send, Smartphone } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Reveal } from './reveal';
import './HowItWorks.css';

/**
 * How it works — 3 steps with a Magic UI Animated Beam diagram, restyled
 * to Ink & Pine.
 *
 * The stock Magic UI beam animates a Motion gradient in orange-to-violet
 * and never stops, with no reduced-motion handling. None of that ships
 * here: the beam is a plain SVG — a muted track path plus a pine dash-flow overlay — driven by one CSS animation
 * on the accent token, and it renders as a static diagram when
 * `prefers-reduced-motion` is set. No `motion` import: this component
 * stays dependency-free so it works before/after Track B lands Motion.
 *
 * Layout: three nodes in a row on desktop (centre node larger, pine
 * tint), beams Phone → Telegram and Telegram → Devices on the upper arcs,
 * with a return leg on the lower arc to show sync going both ways.
 * On phones (<768px) the SVG is hidden and the same three steps stack
 * vertically with a plain pine line between them — beam geometry depends
 * on a measured relative container and breaks on narrow reflows, so it
 * is replaced, not squeezed.
 */
interface Step {
    icon: LucideIcon;
    title: string;
    body: string;
    centre?: boolean;
}

const STEPS: Step[] = [
    {
        icon: Smartphone,
        title: 'Sign in once',
        body: 'Sign in with a QR code or phone code. That is the only setup.',
    },
    {
        icon: Send,
        title: 'Your files live in your own cloud',
        body: 'Uploads go to your own private storage, only you can open.',
        centre: true,
    },
    {
        icon: MonitorSmartphone,
        title: 'Open them on web, Android or Windows — synced',
        body: 'The same files, on every device, kept in sync.',
    },
];

/* Node centres sit at 1/6, 1/2 and 5/6 of the diagram width, on the
   vertical centre of the 96px node row. */
const ARC_UP_LEFT = 'M 100 48 Q 200 8 300 48';
const ARC_UP_RIGHT = 'M 300 48 Q 400 8 500 48';
const ARC_RETURN = 'M 500 48 Q 300 88 100 48';

function BeamDiagram({ reducedMotion }: { reducedMotion: boolean }) {
    return (
        <div className="hc-beam" aria-hidden="true">
            <svg
                className="hc-beam-svg"
                viewBox="0 0 600 96"
                preserveAspectRatio="none"
                focusable="false"
            >
                <path className="hc-beam-track" d={ARC_UP_LEFT} />
                <path className="hc-beam-track" d={ARC_UP_RIGHT} />
                <path className="hc-beam-track" d={ARC_RETURN} />
                {!reducedMotion && (
                    <>
                        <path className="hc-beam-flow" d={ARC_UP_LEFT} />
                        <path className="hc-beam-flow" d={ARC_UP_RIGHT} />
                        <path className="hc-beam-flow hc-beam-flow-reverse" d={ARC_RETURN} />
                    </>
                )}
            </svg>
        </div>
    );
}

export function HowItWorks() {
    const [reducedMotion] = useState(
        () =>
            typeof window !== 'undefined' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    );
    return (
        <section id="how-it-works" className="hc-how" aria-labelledby="how-heading">
            <Reveal>
                <p className="hc-section-eyebrow">How it works</p>
                <h2 id="how-heading" className="hc-section-title">
                    Three steps, no setup
                </h2>
                <p className="hc-section-lede">
                    No account to create, no server to trust with your files.
                </p>
            </Reveal>
            <div className="hc-how-diagram">
                <BeamDiagram reducedMotion={reducedMotion} />
                <ol className="hc-steps">
                    {STEPS.map((step, index) => {
                        const Icon = step.icon;
                        return (
                            <li
                                key={step.title}
                                className={`hc-step${step.centre ? ' hc-step-centre' : ''}`}
                            >
                                <span className="hc-step-node" aria-hidden="true">
                                    <Icon size={step.centre ? 26 : 20} strokeWidth={1.75} />
                                </span>
                                <p className="hc-step-number" aria-hidden="true">
                                    {index + 1}
                                </p>
                                <h3 className="hc-step-title">{step.title}</h3>
                                <p className="hc-step-body">{step.body}</p>
                            </li>
                        );
                    })}
                </ol>
            </div>
        </section>
    );
}
