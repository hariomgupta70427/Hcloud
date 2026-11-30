/**
 * Track B — static hero poster (Phase 1 rework round 3, 28 Nov 2026).
 *
 * The mobile hero visual and the loading fallback for the 3D scene: the
 * same composition as the rebuilt vault-door scene — a bank-vault door
 * (outer ring, inner disc, 6 spokes, pine hub) swung partway open on
 * its hinge, the dark interior with the file stack and a pine glow
 * behind it, a small waiting stack of files at its foot — as a flat
 * inline SVG. The dial ring is ticked like the 3D combination dial,
 * with a pine notch at 12 o'clock. Ink & Pine tokens only, no
 * gradients, no screenshot, nothing faked. Decorative, so it is
 * aria-hidden. Depth comes from opacity on the three audited fixed
 * fills (#57534E / #F3F0EB / #FFFFFF); the pine accent is the
 * var(--hc-accent-strong) token, as before.
 */
export function HeroPoster() {
    return (
        <svg
            data-testid="hero-poster"
            className="hero-poster"
            viewBox="0 0 640 660"
            width="640"
            height="660"
            aria-hidden="true"
            focusable="false"
        >
            {/* Paper plane — the desk the vault sits on. ROUND 8 (29 Nov
                2026, item b): the door is now 446 units, so the desk
                moves down under its foot (cy 545). */}
            <ellipse cx="345" cy="545" rx="255" ry="30" fill="var(--hc-surface-2)" />
            <rect x="115" y="530" width="460" height="10" rx="5" fill="var(--hc-border)" />
            {/* Dust motes — the particle field, flat. ROUND 8: repositioned
                outside the bigger door's disc (centre (345,236), r 223). */}
            <g className="hero-poster-motes" fill="var(--hc-text-3)" opacity="0.5">
                <circle cx="96" cy="120" r="3" />
                <circle cx="190" cy="60" r="2.5" />
                <circle cx="590" cy="130" r="3" />
                <circle cx="600" cy="200" r="2.5" />
                <circle cx="84" cy="240" r="2.5" />
                <circle cx="600" cy="330" r="3" />
                <circle cx="170" cy="45" r="2.5" />
                <circle cx="500" cy="620" r="2.5" />
            </g>
            {/* Back layer: two dim file cards standing on the desk,
                flanking the waiting stack. ROUND 8: moved out of the
                door's way — the old floating cards (x 104–196 / 458–542)
                are now fully behind the 446-unit door. Depth comes from
                opacity, not new fills: the theme audit pins this file's
                fixed fills to #57534E / #F3F0EB / #FFFFFF, so the cards
                reuse those at lower opacity. */}
            <g transform="rotate(-6 87 495)" opacity="0.75">
                <rect x="45" y="445" width="84" height="100" rx="10" fill="#57534E" />
                <rect x="57" y="461" width="60" height="5" rx="2.5" fill="#FFFFFF" opacity="0.6" />
                <rect x="57" y="475" width="60" height="5" rx="2.5" fill="#FFFFFF" opacity="0.6" />
            </g>
            <g transform="rotate(5 553 495)" opacity="0.75">
                <rect x="511" y="445" width="84" height="100" rx="10" fill="#F3F0EB" />
                <rect x="523" y="461" width="60" height="5" rx="2.5" fill="#FFFFFF" opacity="0.7" />
                <rect x="523" y="475" width="60" height="5" rx="2.5" fill="#FFFFFF" opacity="0.7" />
            </g>
            {/* Small cloud drifting above the vault, top-left corner
                (drawn before the door, so the door overlaps its lower
                edge if they meet — they no longer do). ROUND 8: moved
                out of the door's way. */}
            <g className="hero-poster-cloud" fill="#FFFFFF" stroke="var(--hc-border)" strokeWidth="1.5">
                <circle cx="60" cy="70" r="30" />
                <circle cx="96" cy="56" r="36" />
                <circle cx="132" cy="72" r="26" />
                <rect x="32" y="70" width="126" height="26" rx="13" fill="#FFFFFF" stroke="none" />
            </g>
            {/* Far cloud, smaller and dimmer, high and behind — top-right
                corner. ROUND 8: moved out of the door's way. */}
            <g className="hero-poster-cloud-far" fill="#FFFFFF" stroke="var(--hc-border)" strokeWidth="1.25" opacity="0.7">
                <circle cx="560" cy="60" r="16" />
                <circle cx="582" cy="52" r="20" />
                <circle cx="602" cy="62" r="14" />
                <rect x="546" y="60" width="68" height="14" rx="7" fill="#FFFFFF" stroke="none" />
            </g>
            {/* Vault interior: the dark recess behind the door. ROUND 8 —
                the recess grows with the door (r 228 at (345,246), just
                below the rotated door centre (345,236)) and shows as a
                dark crescent under the door's lower edge plus a thin rim
                at the sides. The 3D scene at rest shows a closed door
                too, so the poster is a faithful stand-in for frame 0. */}
            <circle cx="345" cy="246" r="228" fill="#57534E" opacity="0.3" />
            {/* The vault door, swung partway open on its left hinge:
                stone outer ring, cream face, 6 spokes, pine hub. The
                dial ring (ritual follow-up) is ticked like a combination
                dial — major ticks every 30°, minor every 15° — with a
                pine notch at 12 o'clock for the dial to turn under.
                Ticks + notch rotate with the door; only the three
                audited fixed fills are used.
                ROUND 8 (29 Nov 2026, item b) — the door is 446 units
                across (r 223, scale 2.124 on the r=105 authoring) and
                raised toward the 3D door's screen position: the
                composed door is ~530px on screen at (1416,387) vs the
                3D door's 529px at (1416,376) — the handover jump is
                now ~1px of size and ~11px up (was +155px, ~147px up).
                The viewBox grows to 640x660 to fit it (the old 420
                height cannot contain a 446 door + bolts). The centre
                is shifted right (translate 32 75, hinge (129,290)) so
                the rotated centre lands at (345,236). The bolts are
                shortened to ~15 units of protrusion (authored 7 past
                the ring) so the top bolt clears the viewBox top by
                ~2 units after the -14° hinge rotation. Corner checks:
                top bolt tip y≈2, bottom bolt y≈467, left bolt
                x≈115, right bolt x≈576 — all inside 640x660. */}
            {/* T1 mobile animation (30 Nov 2026): the door swings gently
                about its hinge inside this wrapper — the wrapper carries
                NO transform attribute, so the heroRound8 geometry test
                (which reads the rotate(-14) group below) is unaffected,
                and the swing is CSS-only inside the poster SVG, never
                on the banned .landing-hero-visual* chain. */}
            <g className="hero-poster-door">
            <g transform="rotate(-14 129 290)">
                <g transform="translate(32 75)">
                    <g transform="translate(320 215) scale(2.124) translate(-320 -215)">
                <circle cx="320" cy="215" r="105" fill="#57534E" />
                <circle cx="320" cy="215" r="92" fill="#F3F0EB" />
                <circle cx="320" cy="215" r="98" fill="none" stroke="#F3F0EB" strokeWidth="3" strokeDasharray="3 48.31" />
                <circle cx="320" cy="215" r="98" fill="none" stroke="#F3F0EB" strokeWidth="1.5" strokeDasharray="1.5 24.16" />
                <path d="M313 102 h14 l-7 12 z" fill="var(--hc-accent-strong)" />
                {/* Four pine bolts at the door's edge (visibility fix,
                    28 Nov 2026 — the 3D scene's bolts are pine locking
                    bars, extended at rest; the poster is frame 0, so it
                    shows them too, radial bars crossing the ring and
                    sticking out past it). Pine is the token, not a fixed
                    fill, so the theme audit is unaffected. ROUND 8: the
                    bolts are shortened to 7 authored units past the ring
                    (~15 after scaling) so the top bolt clears the
                    viewBox top after the hinge rotation. */}
                <g fill="var(--hc-accent-strong)">
                    <rect x="313" y="103" width="14" height="32" rx="4" />
                    <rect x="313" y="295" width="14" height="32" rx="4" />
                    <rect x="208" y="208" width="32" height="14" rx="4" />
                    <rect x="400" y="208" width="32" height="14" rx="4" />
                </g>
                <g fill="#57534E">
                    <rect x="316" y="120" width="8" height="190" rx="4" />
                    <rect x="316" y="120" width="8" height="190" rx="4" transform="rotate(60 320 215)" />
                    <rect x="316" y="120" width="8" height="190" rx="4" transform="rotate(120 320 215)" />
                </g>
                <circle cx="320" cy="215" r="24" fill="var(--hc-accent-strong)" />
                <circle cx="320" cy="215" r="8" fill="#FFFFFF" />
                    </g>
                </g>
            </g>
            </g>
            {/* Small waiting stack of files at the door's foot, standing
                on the desk. ROUND 8: moved down with the desk. */}
            <g>
                <rect x="150" y="512" width="132" height="30" rx="8" fill="#57534E" />
                <rect x="160" y="486" width="112" height="28" rx="8" fill="#F3F0EB" stroke="var(--hc-border)" strokeWidth="1.5" />
            </g>
        </svg>
    );
}
