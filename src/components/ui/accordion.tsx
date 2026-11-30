import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from 'react';
import * as AccordionPrimitive from '@radix-ui/react-accordion';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Track B — shadcn/ui Accordion, Radix variant (LANDING-RESEARCH §4).
 *
 * Hand-copied from the shadcn v4 Radix source and adapted (all 7
 * adaptations from the research note):
 *  1. `cn()` is the local util above, not the docs-site import.
 *  2. `ChevronDown` from lucide-react, rotating 180° when open.
 *  3. No `cn-*` theme classes — Ink & Pine tokens throughout.
 *  4. Tailwind 3 syntax (no Tailwind 4 `h-(--…)` forms).
 *  5. No class-variance-authority — variants inlined.
 *  6. Open/close animation via tailwindcss-animate's accordion keyframes
 *     (`data-[state=open]:animate-accordion-down` /
 *     `data-[state=closed]:animate-accordion-up`).
 *  7. FAQ usage: `type="single" collapsible`, one item open at a time.
 *
 * Replaces the dependency-free scaffold Track D left here so its FAQ
 * tests could run before `@radix-ui/react-accordion` was installed.
 * Same exported API, same semantics: triggers always render, content
 * renders only when its item is open, `aria-expanded` + `data-state`
 * on the trigger.
 */

const Accordion = AccordionPrimitive.Root;

const AccordionItem = forwardRef<
    ElementRef<typeof AccordionPrimitive.Item>,
    ComponentPropsWithoutRef<typeof AccordionPrimitive.Item>
>(({ className, ...props }, ref) => (
    <AccordionPrimitive.Item
        ref={ref}
        className={cn('border-b border-[var(--hc-border)]', className)}
        {...props}
    />
));
AccordionItem.displayName = 'AccordionItem';

const AccordionTrigger = forwardRef<
    ElementRef<typeof AccordionPrimitive.Trigger>,
    ComponentPropsWithoutRef<typeof AccordionPrimitive.Trigger>
>(({ className, children, ...props }, ref) => (
    <AccordionPrimitive.Header className="flex">
        <AccordionPrimitive.Trigger
            ref={ref}
            className={cn(
                'flex w-full items-center justify-between gap-4 py-4 text-left text-[15px] font-medium text-[var(--hc-text)] transition-colors hover:text-[var(--hc-accent)] [&[data-state=open]>svg]:rotate-180',
                className,
            )}
            {...props}
        >
            <span>{children}</span>
            <ChevronDown size={16} aria-hidden className="shrink-0 text-[var(--hc-text-3)] transition-transform duration-200" />
        </AccordionPrimitive.Trigger>
    </AccordionPrimitive.Header>
));
AccordionTrigger.displayName = 'AccordionTrigger';

const AccordionContent = forwardRef<
    ElementRef<typeof AccordionPrimitive.Content>,
    ComponentPropsWithoutRef<typeof AccordionPrimitive.Content>
>(({ className, children, ...props }, ref) => (
    <AccordionPrimitive.Content
        ref={ref}
        className="overflow-hidden text-sm text-[var(--hc-text-2)] data-[state=closed]:animate-accordion-up data-[state=open]:animate-accordion-down"
        {...props}
    >
        <div className={cn('pb-5', className)}>{children}</div>
    </AccordionPrimitive.Content>
));
AccordionContent.displayName = 'AccordionContent';

export { Accordion, AccordionItem, AccordionTrigger, AccordionContent };
