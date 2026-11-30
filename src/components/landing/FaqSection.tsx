import { Reveal } from '@/components/landing/reveal';
import {
    Accordion,
    AccordionContent,
    AccordionItem,
    AccordionTrigger,
} from '@/components/ui/accordion';

/**
 * FAQ — shadcn Accordion, Radix variant (LANDING-RESEARCH.md §4, all 7
 * adaptations applied in the shared `src/components/ui/accordion.tsx`:
 * local cn(), lucide ChevronDown, Ink & Pine tokens instead of the v4
 * `cn-*` theme layer, Tailwind 3 syntax, plain `data-[state=active]:`
 * classes, inlined variants instead of class-variance-authority, and
 * tailwindcss-animate's accordion keyframes).
 *
 * `type="single" collapsible`: one answer open at a time. The copy is the
 * point of this file — the encryption answer is deliberately honest:
 * files travel over MTProto but are NOT end-to-end encrypted, and the
 * session key is encrypted at rest only when a PIN is set in Settings.
 * Never soften that into a privacy claim.
 */

export interface FaqItem {
    id: string;
    question: string;
    answer: string;
}

export const FAQ_ITEMS: FaqItem[] = [
    {
        id: 'really-free',
        question: 'Is it really free?',
        answer: 'Yes. HCloud is free — every feature, on every platform. There is no paid tier, no account to create, no ads and no analytics. Your files live in your own storage, so there is no storage bill from us either.',
    },
    {
        id: 'where-stored',
        question: 'Where are my files stored?',
        answer: 'In your own cloud storage. HCloud runs no servers of its own: your files are stored in your account, and HCloud reads them back for you.',
    },
    {
        id: 'is-it-private',
        question: 'Is it private?',
        answer: 'Partly — and here is the honest version. Files travel between your device and your storage over MTProto, an encrypted protocol, and your session key stays on this device only. But your files are not end-to-end encrypted: your storage provider stores them as it stores any file you send, and holds the keys. You can lock the session on this device with a PIN, set in Settings: the session key is encrypted at rest (AES-256-GCM, PBKDF2 600,000 iterations). A reload asks for the PIN, a wrong PIN stays locked, and if you lose the PIN you sign in again with the QR code.',
    },
    {
        id: 'telegram-account',
        question: 'Do I need a Telegram account?',
        answer: 'Yes. You sign in with Telegram — your Telegram account is the sign-in. There is no HCloud account, no password and no sign-up form. Scan the QR code or enter the code Telegram sends you and you are in. If you do not have Telegram yet, you will need to create a free Telegram account first.',
    },
    {
        id: 'telegram-down',
        question: 'What if the service goes down?',
        answer: 'Your files stay in your storage, so nothing is lost — but HCloud cannot reach them while the service is unreachable. You can still browse your file list from the offline index on your device; downloads, uploads and playback wait until it is back.',
    },
    {
        id: 'how-big',
        question: 'How big can files be?',
        answer: 'There is no per-file size limit. HCloud splits every file into 1 GiB parts — each one verified by content hash — so multi-gigabyte files work, including video you can seek through. Public share links are smaller: up to 100 MB per file, and they expire after 30 days unless you revoke them sooner.',
    },
];

export function FaqSection() {
    return (
        <section id="faq" className="mx-auto w-full max-w-3xl px-6 py-20">
            <Reveal>
                <p className="font-mono text-xs uppercase tracking-widest text-[var(--hc-text-3)]">
                    Questions
                </p>
                <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[var(--hc-text)] sm:text-4xl">
                    Frequently asked questions
                </h2>
            </Reveal>
            <Accordion type="single" collapsible className="mt-8">
                {FAQ_ITEMS.map((item) => (
                    <AccordionItem key={item.id} value={item.id}>
                        <AccordionTrigger>{item.question}</AccordionTrigger>
                        <AccordionContent>
                            <p className="text-[15px] leading-relaxed text-[var(--hc-text-2)]">
                                {item.answer}
                            </p>
                        </AccordionContent>
                    </AccordionItem>
                ))}
            </Accordion>
        </section>
    );
}
