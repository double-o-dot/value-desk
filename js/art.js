// Hand-drawn doodles in ink + halftone. Patterns and the wobble filter live in index.html (#dots, #dots-lite, #wobble).
const wrap = (body, label) =>
  `<svg class="doodle" viewBox="0 0 140 110" role="img" aria-label="${label}"><g filter="url(#wobble)" fill="none" stroke="var(--ink)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`;

const ticks = (x, y) => `<path d="M${x} ${y}l-3-7M${x + 9} ${y - 3}l0-8M${x + 18} ${y}l3-7"/>`;
const squiggle = (x, y) => `<path d="M${x} ${y}c4-8 12-8 10 0s-9 9-4 12 9-2 11-6"/>`;

export const ART = {
  // Magnifying glass over a price tag
  watch: wrap(`
    <path d="M16 54 46 26l30 2 3 30-30 28z" fill="var(--paper-2)"/>
    <path d="M49 86 79 58l2 7-30 27z" fill="url(#dots)" stroke="none"/>
    <circle cx="66" cy="38" r="4"/>
    <path d="M38 60c2-6 10-6 10 0s-10 4-10 10 9 6 11 1M43 54v22" stroke-width="2.2"/>
    <circle cx="92" cy="60" r="20" fill="var(--paper-2)"/>
    <path d="M78 66a20 20 0 0 0 30 4 20 20 0 0 1-30-4z" fill="url(#dots)" stroke="none"/>
    <path d="M84 50c3-4 8-5 12-4" stroke-width="2"/>
    <path d="M106 75l18 19" stroke-width="8"/>
    ${ticks(98, 26)}${squiggle(14, 22)}`, 'Magnifying glass over a price tag'),

  // Coin stacks with a rising arrow
  dcf: wrap(`
    <path d="M22 92v-10M58 92v-10" />
    <path d="M22 82c0 4 36 4 36 0v10c0 4-36 4-36 0z" fill="url(#dots)"/>
    <path d="M22 72c0 4 36 4 36 0v10c0 4-36 4-36 0z" fill="var(--ink)"/>
    <path d="M22 62c0 4 36 4 36 0v10c0 4-36 4-36 0z" fill="var(--paper-2)"/>
    <ellipse cx="40" cy="62" rx="18" ry="4.5" fill="var(--paper-2)"/>
    <path d="M70 82c0 4 32 4 32 0v10c0 4-32 4-32 0z" fill="var(--paper-2)"/>
    <path d="M70 72c0 4 32 4 32 0v10c0 4-32 4-32 0z" fill="url(#dots)"/>
    <ellipse cx="86" cy="72" rx="16" ry="4" fill="var(--paper-2)"/>
    <path d="M14 46 40 34l18 8 34-26" stroke-width="3"/>
    <path d="M80 15h13v13" stroke-width="3"/>
    ${ticks(104, 34)}${squiggle(112, 56)}`, 'Stacked coins with a rising arrow'),

  // Clipboard with ticks and a pencil
  check: wrap(`
    <rect x="30" y="16" width="58" height="80" rx="6" fill="var(--paper-2)"/>
    <path d="M88 30v60c0 4-2 6-6 6H36" stroke="none" fill="url(#dots)" transform="translate(5 4)"/>
    <rect x="30" y="16" width="58" height="80" rx="6"/>
    <rect x="48" y="9" width="22" height="12" rx="3" fill="var(--ink)"/>
    <path d="M39 38l4 4 8-9M56 38h22M39 56l4 4 8-9M56 56h18"/>
    <rect x="39" y="70" width="11" height="11" rx="2"/><path d="M56 76h20"/>
    <path d="M98 34l16 6-22 52-8 4-1-9z" fill="var(--paper-2)"/>
    <path d="M85 96l-1-9 8 4z" fill="var(--ink)"/>
    <path d="M100 30l16 6" stroke-width="5"/>
    ${ticks(10, 30)}${squiggle(112, 92)}`, 'Clipboard with ticks and a pencil'),

  // Folded map with a dotted route
  tools: wrap(`
    <path d="M12 30 44 22 76 30 108 22v62l-32 8-32-8-32 8z" fill="var(--paper-2)"/>
    <path d="M44 22l32 8v62l-32-8z" fill="url(#dots-lite)" stroke="none"/>
    <path d="M12 30 44 22 76 30 108 22v62l-32 8-32-8-32 8zM44 22v62M76 30v62"/>
    <path d="M22 76c10-14 22-6 30-18s20-10 26-18 14-8 18-10" stroke-dasharray="1 7" stroke-width="3"/>
    <path d="M92 24l10 10M102 24 92 34" stroke-width="3.2"/>
    <circle cx="22" cy="76" r="3.5" fill="var(--ink)"/>
    ${ticks(112, 14)}${squiggle(118, 64)}`, 'Folded map with a dotted route'),

  // Key and padlock
  settings: wrap(`
    <path d="M30 52v-12a18 18 0 0 1 36 0v12" stroke-width="3"/>
    <rect x="22" y="52" width="52" height="42" rx="6" fill="var(--paper-2)"/>
    <path d="M22 76h52v12c0 3-3 6-6 6H28c-3 0-6-3-6-6z" fill="url(#dots)" stroke="none"/>
    <rect x="22" y="52" width="52" height="42" rx="6"/>
    <circle cx="48" cy="68" r="5" fill="var(--ink)"/><path d="M48 72v10" stroke-width="3.2"/>
    <circle cx="100" cy="44" r="12" fill="var(--paper-2)"/><circle cx="100" cy="44" r="4"/>
    <path d="M100 56v36M100 76h8M100 86h6"/>
    ${ticks(86, 18)}${squiggle(118, 94)}`, 'Padlock and key'),

  // Small empty-state doodle: an empty box
  empty: `<svg class="doodle sm" viewBox="0 0 100 80" aria-hidden="true"><g filter="url(#wobble)" fill="none" stroke="var(--ink)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M20 34l30-12 30 12-30 12z" fill="url(#dots-lite)"/><path d="M20 34v28l30 12 30-12V34M50 46v28"/>
    <path d="M20 34 8 24l30-10 12 8M80 34l12-10-30-10-12 8"/>${ticks(44, 10)}</g></svg>`,
};
