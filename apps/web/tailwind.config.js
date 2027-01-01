/** @type {import('tailwindcss').Config} */
// FacetVault v3.0 Apple-native tokens (DESIGN.md). Radius tiers:
// 14 popover/calendar · 12 card/modal/inset · 8 button/input/menu-item ·
// full capsule/segmented/switch. Bare rounded/sm/md also resolve to 8px
// so no stray 2/4/6px corners survive (checkbox 5px is explicit).
const c = (v) => `rgb(var(${v}) / <alpha-value>)`;
export default { darkMode: 'class', content: ['./index.html','./src/**/*.{ts,tsx}'],
  theme: { extend: {
    colors: {
      canvas:c('--canvas-rgb'), bg:c('--canvas-rgb'), surface:c('--surface-rgb'),
      sidebar:c('--sidebar-rgb'), list:c('--list-rgb'), hover:c('--hover-rgb'),
      muted:c('--hover-rgb'), border:'var(--border)', divider:'var(--divider)',
      hairline:'var(--hairline)', text:c('--text-rgb'), sub:c('--sub-rgb'),
      faint:c('--faint-rgb'),
      primary:{ DEFAULT:c('--primary-rgb'), solid:c('--primary-solid-rgb') },
      danger:{ DEFAULT:c('--danger-rgb'), text:c('--danger-text-rgb') },
      ok:{ DEFAULT:c('--ok-rgb'), text:c('--ok-text-rgb') },
      warn:{ DEFAULT:c('--warn-rgb'), text:c('--warn-text-rgb') },
    },
    borderRadius: { DEFAULT:'8px', sm:'8px', md:'8px', lg:'8px', xl:'12px', '2xl':'12px', '3xl':'12px' },
    fontFamily: {
      sans:['"SF Pro Text"','-apple-system','BlinkMacSystemFont','"PingFang SC"','"Helvetica Neue"','sans-serif'],
      display:['"SF Pro Display"','-apple-system','BlinkMacSystemFont','"PingFang SC"','"Helvetica Neue"','sans-serif'],
      mono:['"SF Mono"','ui-monospace','Menlo','monospace'],
    },
  } }, plugins: [] };
