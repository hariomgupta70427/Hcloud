import { LogoMark } from '@/components/Brand';
import { Reveal } from './reveal';
import './Showcase.css';

/**
 * Product showcase — real app screenshots in a browser frame.
 *
 * REALITY CHECK (28 Nov 2026, LANDING-RESEARCH.md §8): no real screenshots
 * of the current live app exist anywhere in the workspace. The search
 * covered every *.png / *.jpg / *.jpeg / *.webp under hcloud-live/ and
 * hcloud-platform/ plus a workspace-wide *screenshot* / *capture* search.
 * The only images found were app icons, splash art, logo rounds, and
 * Oct 2026 captures of the old Unified Virtual Drive prototype — none of
 * them is the current app UI, so none of them is used here.
 *
 * Until the signed-in browser pass delivers real shots, this section
 * renders an honest placeholder panel. It must NOT pretend to be a
 * screenshot and must NOT show fake file names, fake sizes, or a fake
 * storage meter.
 *
 * THE SWAP (for the coordinator / browser pass):
 *   Full spec, exact enhancement prompts, QA checklist and the required
 *   test update: `docs/showcase-enhancement-runbook.md` (T2, 30 Nov 2026).
 *   Drop-in spec: `public/shots/README.md`.
 *   1. Capture the 5 shots below against the live app at
 *      https://hcloud.pages.dev (or a local build of the same commit),
 *      in a signed-in session, with the demo account's real files.
 *      Do NOT stage fake file names, fake sizes, or a fake storage meter.
 *      Light theme, desktop 1440px wide, except where noted:
 *        - Home / Recents            -> public/shots/home.png
 *        - Files list view           -> public/shots/files-list.png
 *        - Files grid view           -> public/shots/files-grid.png
 *        - Media player open on a video, seek bar visible
 *                                     -> public/shots/player.png
 *        - Share dialog / public-link state
 *                                     -> public/shots/share-dialog.png
 *      (Optional 6th: mobile viewport 390px Home shot
 *       -> public/shots/home-mobile.png — add it to the array if taken.)
 *      Save the raw captures as `<name>-raw.png` alongside the enhanced
 *      files, so provenance survives.
 *   1b. Enhance each shot per the runbook §2 (caption band ONLY — the
 *      app UI in the capture must stay pixel-identical; no purple, no
 *      gradients, no reworded file names/sizes/dates). Do NOT use the
 *      mobile harness renders in hcloud-viewer-evidence/ or
 *      hcloud-responsive-evidence/ as shots: they are seeded demo data
 *      at phone widths in dark theme, not signed-in desktop captures.
 *   2. Drop the PNGs into `public/shots/` in this repo.
 *   3. Fill in the SHOWCASE_SHOTS array below (one entry per shot, in
 *      the order above; exact snippet in the runbook §3). That is the
 *      whole change: the component renders a browser frame per shot as
 *      soon as the array is non-empty, and the placeholder disappears.
 *      Filling the array ALSO requires updating the two placeholder
 *      tests in landing-sections.test.tsx — a test change, so get the
 *      parent's explicit approval first (runbook §3).
 */
export interface ShowcaseShot {
    /** Public path of the PNG, e.g. '/shots/home.png'. */
    src: string;
    /** Alt text describing what the shot shows. */
    alt: string;
    /** Short caption shown under the frame, e.g. 'Home'. */
    caption: string;
}

/**
 * The 5 shots the research note specifies. Empty until the browser pass
 * delivers real PNGs — see the swap instructions above. Intentionally a
 * mutable export (not frozen) so the swap is a one-line fill and tests
 * can configure shots without a build.
 */
export const SHOWCASE_SHOTS: ShowcaseShot[] = [];

function BrowserFrame({ children, url }: { children: React.ReactNode; url: string }) {
    return (
        <div className="hc-shot-frame">
            <div className="hc-shot-chrome" aria-hidden="true">
                <span className="hc-shot-dot" />
                <span className="hc-shot-dot" />
                <span className="hc-shot-dot" />
                <span className="hc-shot-url">{url}</span>
            </div>
            {children}
        </div>
    );
}

export function Showcase() {
    return (
        <section id="showcase" className="hc-showcase" aria-labelledby="showcase-heading">
            <Reveal>
                <p className="hc-section-eyebrow">Product showcase</p>
                <h2 id="showcase-heading" className="hc-section-title">
                    The real app, not a render
                </h2>
                <p className="hc-section-lede">
                    Screenshots of the live app, taken from a signed-in session. No mock-ups, no
                    staged files.
                </p>
            </Reveal>
            {SHOWCASE_SHOTS.length === 0 ? (
                <Reveal>
                    <BrowserFrame url="hcloud.pages.dev">
                        <div className="hc-shot-placeholder">
                            <LogoMark size={56} />
                            <p className="hc-shot-placeholder-title">Screenshots are on their way</p>
                            <p className="hc-shot-placeholder-body">
                                Real screenshots of the live app will appear here once they are
                                captured in a signed-in browser pass. This panel is a placeholder —
                                not a screenshot.
                            </p>
                            <div className="hc-shot-placeholder-tiles" aria-hidden="true">
                                <span />
                                <span />
                                <span />
                            </div>
                        </div>
                    </BrowserFrame>
                </Reveal>
            ) : (
                <div className="hc-shots">
                    {SHOWCASE_SHOTS.map((shot) => (
                        <Reveal key={shot.src}>
                            <figure className="hc-shot">
                                <BrowserFrame url="hcloud.pages.dev">
                                    <img
                                        className="hc-shot-img"
                                        src={shot.src}
                                        alt={shot.alt}
                                        loading="lazy"
                                    />
                                </BrowserFrame>
                                <figcaption className="hc-shot-caption">{shot.caption}</figcaption>
                            </figure>
                        </Reveal>
                    ))}
                </div>
            )}
        </section>
    );
}
