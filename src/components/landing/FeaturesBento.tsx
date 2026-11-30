import { Cloud, Link2, Play, RefreshCw, ServerOff, ShieldAlert } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Reveal } from './reveal';
import './FeaturesBento.css';

/**
 * Features bento grid — Magic UI Bento Grid, restyled to Ink & Pine.
 * The default Magic UI styling (orange-to-violet gradient, neutral greys,
 * box shadows, tall fixed rows, a CTA link row) is NOT used: pine/ink
 * tokens only, flat cards, content-set height, no CTA — these cards link
 * nowhere. Exactly 6 cards, one restrained icon + one line + one sentence
 * each, single column on phones.
 *
 * Copy honesty rules (LANDING-RESEARCH.md §7): no invented counts, no
 * "unlimited" as HCloud's own promise, and the encryption card states
 * plainly what is and is not encrypted — the session-at-rest gap (audit
 * Critical #1, PIN encryption not built) is disclosed, never overclaimed.
 */
interface BentoFeature {
    icon: LucideIcon;
    title: string;
    body: string;
}

const FEATURES: BentoFeature[] = [
    {
        icon: Cloud,
        title: 'Your files, your own cloud',
        body: 'Files live in your own cloud storage — no per-file size limit: big files are split into 1 GiB parts and verified by content hash.',
    },
    {
        icon: ServerOff,
        title: 'No backend. No account.',
        body: 'There is no HCloud server and no HCloud account — you sign in with Telegram, and that is the whole setup.',
    },
    {
        icon: ShieldAlert,
        title: 'Honest about encryption',
        body: 'Files travel over an encrypted connection, and your session key can be locked with a PIN in Settings — but your files themselves are not end-to-end encrypted, and we do not claim they are.',
    },
    {
        icon: Play,
        title: 'Previews that play, seeks that work',
        body: 'Photos, video and audio open in place, and video seeks instantly with range streaming, even on multi-gigabyte files.',
    },
    {
        icon: Link2,
        title: 'Share links that expire',
        body: 'Public links cover files up to 100 MB, expire after 30 days, and you can revoke them at any time.',
    },
    {
        icon: RefreshCw,
        title: 'Synced across devices',
        body: 'Sign in on web, Android or Windows and the same files are there — every device stays in sync.',
    },
];

export function FeaturesBento() {
    return (
        <section id="features" className="hc-bento" aria-labelledby="features-heading">
            <Reveal>
                <p className="hc-section-eyebrow">Features</p>
                <h2 id="features-heading" className="hc-section-title">
                    Everything a drive should do. Nothing it shouldn’t.
                </h2>
                <p className="hc-section-lede">
                    Six things, stated plainly — including the one thing that isn’t finished yet.
                </p>
            </Reveal>
            <div className="hc-bento-grid">
                {FEATURES.map((feature) => {
                    const Icon = feature.icon;
                    return (
                        <article key={feature.title} className="hc-bento-card">
                            <span className="hc-bento-icon" aria-hidden="true">
                                <Icon size={18} strokeWidth={1.75} />
                            </span>
                            <h3 className="hc-bento-title">{feature.title}</h3>
                            <p className="hc-bento-body">{feature.body}</p>
                        </article>
                    );
                })}
            </div>
        </section>
    );
}
