import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/**
 * Track B — the shared `cn()` class-name util (LANDING-RESEARCH §3).
 *
 * Used by the copied shadcn/Radix primitives (accordion, tabs) instead of
 * the shadcn docs-site `cn` import.
 */
export function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs));
}
