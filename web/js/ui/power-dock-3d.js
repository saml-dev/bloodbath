/**
 * POLIS 3D Studio — Tactile Bottom Power Dock
 * Pure ES module, zero external dependencies.
 * Exports POWER_SPECS and createPowerDock3D(containerEl, { onSelectPower }).
 */

const STYLE_ID = 'polis-power-dock-3d-styles';

const TEAMS = [
  {
    id: 0,
    name: 'Red',
    fullName: 'Crimson',
    color: '#ef4444',
    light: '#ff7a7a',
    dark: '#b91c1c',
    deep: '#7f1d1d',
    glow: 'rgba(239, 68, 68, 0.52)',
  },
  {
    id: 1,
    name: 'Blue',
    fullName: 'Azure',
    color: '#3b82f6',
    light: '#7db4ff',
    dark: '#1d4ed8',
    deep: '#1e3a8a',
    glow: 'rgba(59, 130, 246, 0.52)',
  },
  {
    id: 2,
    name: 'Gold',
    fullName: 'Gold',
    color: '#f59e0b',
    light: '#ffd066',
    dark: '#b45309',
    deep: '#78350f',
    glow: 'rgba(245, 158, 11, 0.56)',
  },
  {
    id: 3,
    name: 'Green',
    fullName: 'Emerald',
    color: '#10b981',
    light: '#5eead4',
    dark: '#047857',
    deep: '#064e3b',
    glow: 'rgba(16, 185, 129, 0.52)',
  },
];

// Clean, bold, multi-tone custom SVG icons designed for chunky mobile-game clarity.
const ICONS = {
  orbit: `
    <svg viewBox="0 0 40 40" aria-hidden="true" class="pd3d-svg">
      <defs>
        <linearGradient id="pd3d-g-orbit" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#e0f2fe"/>
          <stop offset="100%" stop-color="#60a5fa"/>
        </linearGradient>
      </defs>
      <ellipse cx="20" cy="23.5" rx="14.5" ry="6.2" fill="none" stroke="rgba(15,23,42,0.35)" stroke-width="4" stroke-linecap="round" stroke-dasharray="28 11 10 11"/>
      <ellipse cx="20" cy="22.5" rx="14.5" ry="6.2" fill="none" stroke="url(#pd3d-g-orbit)" stroke-width="2.9" stroke-linecap="round" stroke-dasharray="28 11 10 11"/>
      <path d="M27.8 27.9l4.2-1.1-1.9 4.1z" fill="#bae6fd" stroke="#0f172a" stroke-width="1.2" stroke-linejoin="round"/>
      <rect x="11.5" y="12.5" width="17" height="12" rx="3.4" fill="#f8fafc" stroke="#1e293b" stroke-width="2"/>
      <path d="M16.2 12.5l1.4-2.6h4.8l1.4 2.6z" fill="#e2e8f0" stroke="#1e293b" stroke-width="1.8" stroke-linejoin="round"/>
      <circle cx="20" cy="18.6" r="4.1" fill="#0ea5e9" stroke="#1e293b" stroke-width="1.8"/>
      <circle cx="18.7" cy="17.3" r="1.25" fill="#e0f2fe"/>
      <circle cx="25.2" cy="15.2" r="1.1" fill="#fb7185"/>
    </svg>
  `,
  reinforce: `
    <svg viewBox="0 0 40 40" aria-hidden="true" class="pd3d-svg">
      <path d="M20 4.5l12.2 4.6v10.2c0 8.1-5.2 13.7-12.2 16.4-7-2.7-12.2-8.3-12.2-16.4V9.1L20 4.5z"
            fill="var(--pd3d-team-color, #ef4444)" stroke="#1e293b" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M20 7.2l9.4 3.5v8.3c0 6.2-3.9 10.6-9.4 13V7.2z" fill="rgba(255,255,255,0.22)"/>
      <path d="M20 4.5l12.2 4.6v10.2c0 8.1-5.2 13.7-12.2 16.4-7-2.7-12.2-8.3-12.2-16.4V9.1L20 4.5z"
            fill="none" stroke="rgba(255,255,255,0.45)" stroke-width="1.1" stroke-linejoin="round" transform="translate(0 0.8) scale(0.92)" transform-origin="20 20"/>
      <!-- Center & flanking troop silhouettes -->
      <circle cx="14.2" cy="17.2" r="2.1" fill="#fff7ed" stroke="#1e293b" stroke-width="1.1"/>
      <path d="M11 23.4c.2-2.2 1.6-3.4 3.2-3.4s3 1.2 3.2 3.4z" fill="#fff7ed" stroke="#1e293b" stroke-width="1.1" stroke-linejoin="round"/>
      <circle cx="25.8" cy="17.2" r="2.1" fill="#fff7ed" stroke="#1e293b" stroke-width="1.1"/>
      <path d="M22.6 23.4c.2-2.2 1.6-3.4 3.2-3.4s3 1.2 3.2 3.4z" fill="#fff7ed" stroke="#1e293b" stroke-width="1.1" stroke-linejoin="round"/>
      <circle cx="20" cy="15.2" r="2.8" fill="#ffffff" stroke="#1e293b" stroke-width="1.4"/>
      <path d="M15.4 25c.3-3.1 2.2-4.8 4.6-4.8s4.3 1.7 4.6 4.8z" fill="#ffffff" stroke="#1e293b" stroke-width="1.4" stroke-linejoin="round"/>
      <!-- Plus badge -->
      <circle cx="30.5" cy="10.2" r="5.5" fill="#fef08a" stroke="#1e293b" stroke-width="1.8"/>
      <path d="M30.5 7.4v5.6M27.7 10.2h5.6" stroke="#1e293b" stroke-width="2" stroke-linecap="round"/>
    </svg>
  `,
  berserk: `
    <svg viewBox="0 0 40 40" aria-hidden="true" class="pd3d-svg">
      <defs>
        <linearGradient id="pd3d-g-bolt" x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0%" stop-color="#fef9c3"/>
          <stop offset="52%" stop-color="#facc15"/>
          <stop offset="100%" stop-color="#f97316"/>
        </linearGradient>
      </defs>
      <circle cx="20" cy="20" r="13.5" fill="var(--pd3d-team-color, #ef4444)" opacity="0.26"/>
      <path d="M7.5 16l3.2 1.2M32.5 16l-3.2 1.2M8.5 24.5l3-1.4M31.5 24.5l-3-1.4"
            stroke="var(--pd3d-team-light, #fca5a5)" stroke-width="2.1" stroke-linecap="round"/>
      <path d="M23.5 3.8L9.6 22.2h8.6L16 36.2l14.6-19h-8.9z"
            fill="url(#pd3d-g-bolt)" stroke="#1e293b" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M21.8 7.5L13.2 19.8h5.7l-1 9.1 8.8-11.2h-5.8z"
            fill="rgba(255,255,255,0.42)"/>
    </svg>
  `,
  meteor: `
    <svg viewBox="0 0 40 40" aria-hidden="true" class="pd3d-svg">
      <defs>
        <linearGradient id="pd3d-g-tail" x1="1" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fef08a"/>
          <stop offset="45%" stop-color="#fb923c"/>
          <stop offset="100%" stop-color="#dc2626"/>
        </linearGradient>
        <radialGradient id="pd3d-g-rock" cx="38%" cy="35%" r="65%">
          <stop offset="0%" stop-color="#94a3b8"/>
          <stop offset="55%" stop-color="#475569"/>
          <stop offset="100%" stop-color="#1e293b"/>
        </radialGradient>
      </defs>
      <path d="M35.5 4.5C28 6.5 22 9.2 16 14.2c-2.8 2.3-4.6 5.4-5.2 9.2l7.4 7.4c3.8-.6 6.9-2.4 9.2-5.2C32.4 19.6 34.4 12.8 35.5 4.5z"
            fill="url(#pd3d-g-tail)" stroke="#1e293b" stroke-width="2" stroke-linejoin="round"/>
      <path d="M31.5 8.5c-4.4 1.6-8.4 3.9-11.6 7.1l4.8 4.8c3.2-3.2 5.2-7.1 6.8-11.9z"
            fill="#fef08a" opacity="0.82"/>
      <circle cx="15.8" cy="24.2" r="9.4" fill="url(#pd3d-g-rock)" stroke="#1e293b" stroke-width="2.2"/>
      <circle cx="12.6" cy="21.8" r="2.2" fill="#334155"/>
      <circle cx="18.6" cy="27.2" r="1.9" fill="#f97316"/>
      <circle cx="19.8" cy="21.5" r="1.3" fill="#fde047"/>
      <path d="M10.4 27.6c1.2 2.2 3.4 3.6 5.8 3.6" fill="none" stroke="#fb923c" stroke-width="1.8" stroke-linecap="round"/>
    </svg>
  `,
  freeze: `
    <svg viewBox="0 0 40 40" aria-hidden="true" class="pd3d-svg">
      <defs>
        <linearGradient id="pd3d-g-ice-l" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#f0f9ff"/>
          <stop offset="100%" stop-color="#38bdf8"/>
        </linearGradient>
        <linearGradient id="pd3d-g-ice-d" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#38bdf8"/>
          <stop offset="100%" stop-color="#0284c7"/>
        </linearGradient>
      </defs>
      <!-- Side crystal spires -->
      <path d="M10.8 14.5l4.2 5.6-2.4 13.4H8.6L6.4 22.8z"
            fill="url(#pd3d-g-ice-d)" stroke="#1e293b" stroke-width="1.9" stroke-linejoin="round"/>
      <path d="M29.2 13.2l4.4 8.2-2.2 12.1h-4l-2.4-13.2z"
            fill="url(#pd3d-g-ice-d)" stroke="#1e293b" stroke-width="1.9" stroke-linejoin="round"/>
      <!-- Main crystal spire -->
      <path d="M20 4.2l7.6 10.6-3.1 19.2h-9L12.4 14.8z"
            fill="url(#pd3d-g-ice-l)" stroke="#1e293b" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M20 4.2l7.6 10.6-3.1 19.2H20z" fill="url(#pd3d-g-ice-d)" opacity="0.62"/>
      <path d="M20 4.2l-3.4 12.4 3.4 17.4" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M12.4 14.8L20 17.6l7.6-2.8" fill="none" stroke="rgba(255,255,255,0.68)" stroke-width="1.4" stroke-linejoin="round"/>
      <!-- Sparkle -->
      <path d="M20 9.2v4.4M17.8 11.4h4.4" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round"/>
    </svg>
  `,
  vortex: `
    <svg viewBox="0 0 40 40" aria-hidden="true" class="pd3d-svg">
      <defs>
        <linearGradient id="pd3d-g-wind" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#f8fafc"/>
          <stop offset="55%" stop-color="#cbd5e1"/>
          <stop offset="100%" stop-color="#64748b"/>
        </linearGradient>
      </defs>
      <ellipse cx="20" cy="10.2" rx="13.5" ry="4.4" fill="url(#pd3d-g-wind)" stroke="#1e293b" stroke-width="2.1"/>
      <path d="M7.8 11.5c1.8 4.4 7.1 6.2 12.2 6.2 5.4 0 10.8-1.9 12.1-6.2" fill="none" stroke="#1e293b" stroke-width="2" stroke-linecap="round"/>
      <path d="M10.5 16.2c2.2 4.2 6.5 5.4 10.2 5.4 4.1 0 7.6-1.2 9.4-4.2" fill="url(#pd3d-g-wind)" stroke="#1e293b" stroke-width="2.1" stroke-linecap="round"/>
      <path d="M13.5 21.8c1.9 3.6 4.6 4.5 7.2 4.5 3.1 0 5.7-1.1 6.8-3.6" fill="url(#pd3d-g-wind)" stroke="#1e293b" stroke-width="2.1" stroke-linecap="round"/>
      <path d="M16.2 27.2c1.1 2.4 2.7 3.2 4.3 3.2 2 0 3.3-.9 3.9-2.8" fill="none" stroke="#1e293b" stroke-width="2.1" stroke-linecap="round"/>
      <path d="M21 30.8c.3 2.5-1.1 4.4-3.3 5.2" fill="none" stroke="#e2e8f0" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M21 30.8c.3 2.5-1.1 4.4-3.3 5.2" fill="none" stroke="#1e293b" stroke-width="1.3" stroke-linecap="round"/>
      <ellipse cx="18.2" cy="10" rx="6.2" ry="1.6" fill="rgba(255,255,255,0.68)"/>
      <circle cx="8.2" cy="21" r="1.4" fill="#99f6e4" stroke="#1e293b" stroke-width="1"/>
      <circle cx="32.2" cy="24.2" r="1.2" fill="#e2e8f0" stroke="#1e293b" stroke-width="1"/>
    </svg>
  `,
  firestorm: `
    <svg viewBox="0 0 40 40" aria-hidden="true" class="pd3d-svg">
      <defs>
        <linearGradient id="pd3d-g-flame" x1="0.5" y1="0" x2="0.5" y2="1">
          <stop offset="0%" stop-color="#fef08a"/>
          <stop offset="42%" stop-color="#fb923c"/>
          <stop offset="100%" stop-color="#dc2626"/>
        </linearGradient>
        <linearGradient id="pd3d-g-core" x1="0.5" y1="0" x2="0.5" y2="1">
          <stop offset="0%" stop-color="#ffffff"/>
          <stop offset="55%" stop-color="#fef08a"/>
          <stop offset="100%" stop-color="#f97316"/>
        </linearGradient>
      </defs>
      <path d="M21.4 4.2c1.6 4.7-.2 8.2-2.6 10.6-.4-2.1-1.3-3.8-2.9-5.2-2.5 3.8-7 7.8-7 14.2 0 6.5 4.8 11.4 11.1 11.4 6.5 0 11.2-4.8 11.2-11.2 0-5.2-2.5-8.9-5-12.1 0 2-.8 3.6-2.1 4.6.4-4.7-.3-8.8-2.7-12.3z"
            fill="url(#pd3d-g-flame)" stroke="#1e293b" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M20.2 17.6c2.6 2.9 4.5 5.4 4.5 8.5 0 3.1-2.1 5.4-4.9 5.4s-4.8-2.2-4.8-5.1c0-2.6 1.7-4.5 3.3-6 .2 1.1.7 2 1.5 2.5.1-1.9.1-3.6.4-5.3z"
            fill="url(#pd3d-g-core)" stroke="#ea580c" stroke-width="1.2" stroke-linejoin="round"/>
      <circle cx="11.5" cy="9.5" r="1.4" fill="#fde047" stroke="#1e293b" stroke-width="0.9"/>
      <circle cx="30.8" cy="11.2" r="1.2" fill="#fb923c" stroke="#1e293b" stroke-width="0.9"/>
    </svg>
  `,
  blackhole: `
    <svg viewBox="0 0 40 40" aria-hidden="true" class="pd3d-svg">
      <defs>
        <linearGradient id="pd3d-disk" x1="0" y1="0" x2="1" y2=".5">
          <stop stop-color="#6336ed"/><stop offset=".38" stop-color="#df9bff"/>
          <stop offset=".62" stop-color="#fff4e6"/><stop offset="1" stop-color="#fa2055"/>
        </linearGradient>
      </defs>
      <g transform="rotate(-23 20 20)" stroke="#1e1738" stroke-linejoin="round">
        <ellipse cx="20" cy="20" rx="18" ry="6" stroke-width="2" fill="#812bf0"/>
        <circle cx="20" cy="20" r="12" stroke-width="2" fill="url(#pd3d-disk)"/>
        <circle cx="20" cy="20" r="9" fill="#0e0927" stroke="#5d21b6" stroke-width="1.4"/>
        <path d="M2 20Q4 30 20 29T38 20Q34 23 20 23T2 20Z" fill="url(#pd3d-disk)" stroke-width="1.7"/>
        <path d="M12 17Q16 8 24 12M7 24Q16 28 27 25" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>
      </g>
      <path d="m33 5 1.2 2.8L37 9l-2.8 1.2L33 13l-1.2-2.8L29 9l2.8-1.2Z" fill="#fff4ff" stroke="#521e91" stroke-width="1.2"/>
    </svg>
  `,
  deathray: `
    <svg viewBox="0 0 40 40" aria-hidden="true" class="pd3d-svg">
      <defs>
        <linearGradient id="pd3d-ray" x1=".5" y1="0" x2=".5" y2="1">
          <stop stop-color="#e80e68"/><stop offset=".62" stop-color="#ff3648"/><stop offset="1" stop-color="#ffb817"/>
        </linearGradient>
      </defs>
      <ellipse cx="18" cy="31" rx="14.8" ry="4.6" fill="#fe5245" stroke="#30142d" stroke-width="2"/>
      <path d="M20 4h10l-9 20 11-7-6 9 10 1-15 5H9L4 20l9 5Z" fill="url(#pd3d-ray)" stroke="#30142d" stroke-width="2" stroke-linejoin="round"/>
      <path d="M22 5h5l-9 23 8-3-8 6-7-2 4-1Z" fill="#fff7bb"/>
      <path d="M16 30 24 6" stroke="#fff" stroke-width="2" stroke-linecap="round"/>
      <path d="m10 15 1.5 4M34 11l-3 3M12 6l2 3" stroke="#be123c" stroke-width="2.2" stroke-linecap="round"/>
    </svg>
  `,
  party: `
    <svg viewBox="0 0 40 40" aria-hidden="true" class="pd3d-svg">
      <defs>
        <linearGradient id="pd3d-g-tiki" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#c27a3e"/>
          <stop offset="100%" stop-color="#7c3f18"/>
        </linearGradient>
      </defs>
      <!-- Tropical feather plumes -->
      <path d="M12 12c-3-4-2-7 2-7 2 0 4 3 4 6z" fill="#10b981" stroke="#1e293b" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="M20 11c-2-5 0-8 3-7 2 .8 2 4 1 7z" fill="#facc15" stroke="#1e293b" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="M28 12c3-4 2-7-2-7-2 0-4 3-4 6z" fill="#f43f5e" stroke="#1e293b" stroke-width="1.8" stroke-linejoin="round"/>
      <!-- Carved wooden Tiki face -->
      <rect x="11" y="11" width="18" height="24" rx="4" fill="url(#pd3d-g-tiki)" stroke="#1e293b" stroke-width="2.1"/>
      <rect x="12" y="13.5" width="16" height="3.2" fill="#f59e0b"/>
      <!-- Glowing golden Tiki eyes -->
      <circle cx="16.2" cy="20.2" r="2.3" fill="#fef08a" stroke="#1e293b" stroke-width="1.4"/>
      <circle cx="23.8" cy="20.2" r="2.3" fill="#fef08a" stroke="#1e293b" stroke-width="1.4"/>
      <!-- Big happy grinning Tiki mouth -->
      <rect x="14.5" y="26.5" width="11" height="5" rx="2" fill="#1e293b"/>
      <path d="M16.5 27.5v3M20 27.5v3M23.5 27.5v3" stroke="#fffbeb" stroke-width="1.8" stroke-linecap="round"/>
    </svg>
  `,
};

export const POWER_SPECS = Object.freeze([
  Object.freeze({
    id: 7,
    key: '1',
    slug: 'party',
    label: 'Party',
    shortLabel: 'Party',
    accent: '#ec4899',
    accentLight: '#f9a8d4',
    accentDark: '#be185d',
    accentGlow: 'rgba(236, 72, 153, 0.54)',
    teamColored: false,
    iconSvg: ICONS.party,
  }),
  Object.freeze({
    id: 2,
    key: '2',
    slug: 'berserk',
    label: 'Zap',
    shortLabel: 'Zap',
    accent: '#f59e0b',
    accentLight: '#fde68a',
    accentDark: '#b45309',
    accentGlow: 'rgba(245, 158, 11, 0.54)',
    teamColored: false,
    iconSvg: ICONS.berserk,
  }),
  Object.freeze({
    id: 3,
    key: '3',
    slug: 'meteor',
    label: 'Meteor',
    shortLabel: 'Meteor',
    accent: '#f97316',
    accentLight: '#fdba74',
    accentDark: '#c2410c',
    accentGlow: 'rgba(249, 115, 22, 0.54)',
    teamColored: false,
    iconSvg: ICONS.meteor,
  }),
  Object.freeze({
    id: 4,
    key: '4',
    slug: 'freeze',
    label: 'Freeze',
    shortLabel: 'Freeze',
    accent: '#06b6d4',
    accentLight: '#a5f3fc',
    accentDark: '#0e7490',
    accentGlow: 'rgba(6, 182, 212, 0.52)',
    teamColored: false,
    iconSvg: ICONS.freeze,
  }),
  Object.freeze({
    id: 5,
    key: '5',
    slug: 'vortex',
    label: 'Tornado',
    shortLabel: 'Tornado',
    accent: '#14b8a6',
    accentLight: '#99f6e4',
    accentDark: '#0f766e',
    accentGlow: 'rgba(20, 184, 166, 0.5)',
    teamColored: false,
    iconSvg: ICONS.vortex,
  }),
  Object.freeze({
    id: 6,
    key: '6',
    slug: 'firestorm',
    label: 'Fire',
    shortLabel: 'Fire',
    accent: '#ef4444',
    accentLight: '#fca5a5',
    accentDark: '#b91c1c',
    accentGlow: 'rgba(239, 68, 68, 0.54)',
    teamColored: false,
    iconSvg: ICONS.firestorm,
  }),
  Object.freeze({
    id: 9, key: '7', slug: 'blackhole', label: 'Void', shortLabel: 'Void',
    accent: '#823ce0', accentLight: '#d8afff', accentDark: '#42147d',
    accentGlow: 'rgba(131, 54, 245, 0.56)', teamColored: false, iconSvg: ICONS.blackhole,
  }),
  Object.freeze({
    id: 10, key: '8', slug: 'deathray', label: 'Beam', shortLabel: 'Beam',
    accent: '#f51c5b', accentLight: '#ffa7bd', accentDark: '#ae0b38',
    accentGlow: 'rgba(247, 23, 85, 0.52)', teamColored: false, iconSvg: ICONS.deathray,
  }),
]);

function injectStyles() {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_ID)) return;

  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .pd3d-dock {
      --pd3d-team-color: #ef4444;
      --pd3d-team-light: #ff7a7a;
      --pd3d-team-dark: #b91c1c;
      --pd3d-team-deep: #7f1d1d;
      --pd3d-team-glow: rgba(239, 68, 68, 0.52);

      position: relative;
      display: inline-flex;
      align-items: flex-end;
      justify-content: center;
      gap: 7px;
      padding: 8px 10px 10px;
      border-radius: 22px;
      background: linear-gradient(180deg, rgba(255, 252, 245, 0.88) 0%, rgba(234, 240, 248, 0.84) 100%);
      border: 2px solid rgba(255, 255, 255, 0.92);
      box-shadow:
        0 6px 0 rgba(30, 41, 59, 0.24),
        0 14px 28px rgba(15, 23, 42, 0.30),
        inset 0 2px 0 rgba(255, 255, 255, 0.96),
        inset 0 -3px 0 rgba(148, 163, 184, 0.28);
      backdrop-filter: blur(14px) saturate(1.35);
      -webkit-backdrop-filter: blur(14px) saturate(1.35);
      font-family: ui-rounded, 'SF Pro Rounded', 'Nunito', 'Fredoka', system-ui, -apple-system, sans-serif;
      user-select: none;
      -webkit-user-select: none;
      pointer-events: auto;
      max-width: calc(100vw - 16px);
      box-sizing: border-box;
    }

    .pd3d-divider {
      width: 2px;
      height: 44px;
      margin: 0 1px 10px;
      border-radius: 999px;
      background: linear-gradient(180deg, rgba(100, 116, 139, 0.08), rgba(100, 116, 139, 0.32), rgba(100, 116, 139, 0.08));
      flex: 0 0 auto;
    }

    .pd3d-btn {
      --btn-accent: #0ea5e9;
      --btn-light: #7dd3fc;
      --btn-dark: #0369a1;
      --btn-glow: rgba(14, 165, 233, 0.5);

      position: relative;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-start;
      gap: 3px;
      width: 68px;
      min-width: 58px;
      padding: 6px 4px 6px;
      border: 2px solid rgba(30, 41, 59, 0.18);
      border-radius: 16px;
      background: linear-gradient(180deg, #ffffff 0%, #eef2f7 100%);
      color: #1e293b;
      cursor: pointer;
      outline: none;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      box-shadow:
        0 4px 0 #cbd5e1,
        0 6px 12px rgba(15, 23, 42, 0.14),
        inset 0 2px 0 rgba(255, 255, 255, 0.95);
      transform: translateY(0) scale(1);
      transition:
        transform 220ms cubic-bezier(0.34, 1.56, 0.64, 1),
        box-shadow 180ms cubic-bezier(0.34, 1.56, 0.64, 1),
        background 180ms ease,
        border-color 180ms ease;
    }

    .pd3d-btn.is-team-colored {
      --btn-accent: var(--pd3d-team-color);
      --btn-light: var(--pd3d-team-light);
      --btn-dark: var(--pd3d-team-dark);
      --btn-glow: var(--pd3d-team-glow);
    }

    .pd3d-btn::before {
      content: '';
      position: absolute;
      inset: 2px 3px auto 3px;
      height: 44%;
      border-radius: 12px 12px 8px 8px;
      background: linear-gradient(180deg, rgba(255, 255, 255, 0.72) 0%, rgba(255, 255, 255, 0.04) 100%);
      pointer-events: none;
      opacity: 0.9;
    }

    .pd3d-btn:hover {
      transform: translateY(-3px) scale(1.035);
      border-color: rgba(30, 41, 59, 0.30);
      box-shadow:
        0 6px 0 #cbd5e1,
        0 10px 18px rgba(15, 23, 42, 0.2),
        inset 0 2px 0 rgba(255, 255, 255, 1);
    }

    .pd3d-btn:active {
      transform: translateY(3px) scale(0.95);
      transition-duration: 70ms;
      box-shadow:
        0 1px 0 #94a3b8,
        0 2px 6px rgba(15, 23, 42, 0.22),
        inset 0 2px 4px rgba(15, 23, 42, 0.14);
    }

    .pd3d-btn:focus-visible {
      outline: 3px solid var(--btn-accent);
      outline-offset: 2px;
    }

    .pd3d-btn.is-active {
      background: linear-gradient(180deg, var(--btn-light) 0%, var(--btn-accent) 46%, var(--btn-dark) 100%);
      border-color: #1e293b;
      color: #ffffff;
      transform: translateY(-7px) scale(1.06);
      box-shadow:
        0 6px 0 rgba(15, 23, 42, 0.58),
        0 14px 24px var(--btn-glow),
        0 0 0 2px rgba(255, 255, 255, 0.72),
        inset 0 2px 0 rgba(255, 255, 255, 0.65);
    }

    .pd3d-btn.is-active:hover {
      transform: translateY(-8px) scale(1.08);
    }

    .pd3d-btn.is-active:active {
      transform: translateY(-1px) scale(0.98);
      box-shadow:
        0 2px 0 rgba(15, 23, 42, 0.62),
        0 6px 14px var(--btn-glow),
        inset 0 2px 4px rgba(15, 23, 42, 0.24);
    }

    .pd3d-btn.is-team-colored:not(.is-active) .pd3d-sub {
      background: color-mix(in srgb, var(--pd3d-team-color) 16%, #ffffff);
      color: var(--pd3d-team-dark);
      border-color: color-mix(in srgb, var(--pd3d-team-color) 38%, transparent);
    }

    .pd3d-btn.is-active.is-team-colored .pd3d-sub {
      background: rgba(15, 23, 42, 0.26);
      color: #ffffff;
      border-color: rgba(255, 255, 255, 0.45);
    }

    .pd3d-icon-wrap {
      position: relative;
      width: 38px;
      height: 38px;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
      filter: drop-shadow(0 2px 1.5px rgba(15, 23, 42, 0.22));
      transition: transform 240ms cubic-bezier(0.34, 1.56, 0.64, 1);
    }

    .pd3d-btn:hover .pd3d-icon-wrap {
      transform: scale(1.08) rotate(-3deg);
    }

    .pd3d-btn.is-active .pd3d-icon-wrap {
      transform: scale(1.12);
      filter: drop-shadow(0 3px 3px rgba(15, 23, 42, 0.36));
    }

    .pd3d-svg {
      width: 100%;
      height: 100%;
      display: block;
      overflow: visible;
    }

    .pd3d-label {
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.01em;
      line-height: 1.05;
      white-space: nowrap;
      text-shadow: 0 1px 0 rgba(255, 255, 255, 0.7);
      pointer-events: none;
    }

    .pd3d-btn.is-active .pd3d-label {
      text-shadow: 0 1.5px 0 rgba(15, 23, 42, 0.42);
    }

    .pd3d-sub {
      font-size: 9px;
      font-weight: 800;
      letter-spacing: 0.01em;
      line-height: 1;
      padding: 2px 5px;
      border-radius: 999px;
      border: 1px solid rgba(100, 116, 139, 0.2);
      background: rgba(148, 163, 184, 0.16);
      color: #475569;
      white-space: nowrap;
      pointer-events: none;
    }

    .pd3d-btn.is-active .pd3d-sub {
      background: rgba(15, 23, 42, 0.24);
      border-color: rgba(255, 255, 255, 0.38);
      color: #ffffff;
    }

    .pd3d-key {
      position: absolute;
      top: -5px;
      left: -4px;
      min-width: 18px;
      height: 18px;
      padding: 0 4px;
      border-radius: 999px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 10px;
      font-weight: 900;
      line-height: 1;
      color: #1e293b;
      background: #ffffff;
      border: 1.8px solid rgba(30, 41, 59, 0.28);
      box-shadow: 0 2px 0 rgba(15, 23, 42, 0.2);
      pointer-events: none;
      box-sizing: border-box;
    }

    .pd3d-btn.is-active .pd3d-key {
      background: #fef08a;
      color: #1e293b;
      border-color: #1e293b;
    }

    .pd3d-ring {
      position: absolute;
      inset: -3px;
      border-radius: 19px;
      border: 3px solid var(--btn-light);
      opacity: 0;
      pointer-events: none;
    }

    .pd3d-btn.is-pulsing {
      animation: pd3d-pop 380ms cubic-bezier(0.34, 1.56, 0.64, 1);
    }

    .pd3d-btn.is-pulsing .pd3d-ring {
      animation: pd3d-ring-burst 420ms ease-out;
    }

    @keyframes pd3d-pop {
      0% { transform: translateY(-2px) scale(0.92); }
      40% { transform: translateY(-13px) scale(1.16); }
      72% { transform: translateY(-5px) scale(1.02); }
      100% { transform: translateY(-7px) scale(1.06); }
    }

    .pd3d-btn:not(.is-active).is-pulsing {
      animation: pd3d-pop-idle 340ms cubic-bezier(0.34, 1.56, 0.64, 1);
    }

    @keyframes pd3d-pop-idle {
      0% { transform: translateY(1px) scale(0.93); }
      45% { transform: translateY(-6px) scale(1.1); }
      100% { transform: translateY(0) scale(1); }
    }

    @keyframes pd3d-ring-burst {
      0% { opacity: 0.9; transform: scale(0.94); }
      100% { opacity: 0; transform: scale(1.26); }
    }

    @media (pointer: coarse) {
      .pd3d-key {
        display: none;
      }
    }

    @media (max-width: 679px) {
      .pd3d-dock {
        width: 100%;
        gap: 5px;
        padding: 6px 7px 8px;
        border-radius: 18px;
      }

      .pd3d-btn {
        width: auto;
        min-width: 0;
        flex: 1 1 0;
        padding: 5px 4px 6px;
        border-radius: 13px;
      }

      .pd3d-icon-wrap {
        width: 30px;
        height: 30px;
      }

      .pd3d-label {
        font-size: 10px;
      }

      .pd3d-sub,
      .pd3d-key {
        display: none;
      }

      .pd3d-divider {
        height: 32px;
        margin: 0 1px 6px;
      }

      .pd3d-btn.is-active {
        transform: translateY(-4px) scale(1.04);
      }
    }

    @media (max-width: 560px) {
      .pd3d-dock {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        align-items: stretch;
        width: min(100%, 392px);
        gap: 9px 6px;
        padding: 7px 7px 9px;
        border-radius: 20px;
      }

      .pd3d-divider {
        display: none;
      }

      .pd3d-btn {
        width: 100%;
        min-width: 0;
        padding: 5px 2px 5px;
        border-radius: 13px;
        gap: 2px;
        box-shadow:
          0 3px 0 #cbd5e1,
          0 4px 8px rgba(15, 23, 42, 0.14),
          inset 0 2px 0 rgba(255, 255, 255, 0.95);
      }

      .pd3d-icon-wrap {
        width: 28px;
        height: 28px;
      }

      .pd3d-label {
        font-size: 10.5px;
      }

      .pd3d-btn.is-active,
      .pd3d-btn.is-active:hover {
        transform: translateY(-2px) scale(1.03);
        box-shadow:
          0 3px 0 rgba(15, 23, 42, 0.58),
          0 8px 16px var(--btn-glow),
          0 0 0 2px rgba(255, 255, 255, 0.72),
          inset 0 2px 0 rgba(255, 255, 255, 0.65);
      }

      .pd3d-btn:hover {
        transform: none;
      }

      .pd3d-btn.is-pulsing,
      .pd3d-btn:not(.is-active).is-pulsing {
        animation: pd3d-press 320ms ease-out;
      }
      @keyframes pd3d-press {
        0% { transform: translateY(2px) scale(.94); }
        45% { transform: translateY(-3px) scale(1.04); }
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .pd3d-btn,
      .pd3d-icon-wrap,
      .pd3d-btn.is-pulsing,
      .pd3d-btn.is-pulsing .pd3d-ring {
        transition: none !important;
        animation: none !important;
      }
    }
  `;
  document.head.appendChild(style);
}

function normalizePowerId(powerId) {
  const num = Number(powerId);
  if (Number.isInteger(num) && POWER_SPECS.some((p) => p.id === num)) {
    return num;
  }
  const bySlug = POWER_SPECS.find((p) => p.slug === powerId || p.key === String(powerId));
  return bySlug ? bySlug.id : 3;
}

function normalizeTeamIndex(k) {
  const num = Number(k);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(TEAMS.length - 1, Math.trunc(num)));
}

function isEditableTarget(target) {
  if (!target || typeof target !== 'object') return false;
  const tag = target.tagName ? target.tagName.toLowerCase() : '';
  return tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target.isContentEditable);
}

/**
 * Mounts the chunky 3D-styled power dock into containerEl.
 * @param {HTMLElement} containerEl
 * @param {{ onSelectPower?: (powerId: number) => void }} [options]
 */
export function createPowerDock3D(containerEl, { onSelectPower } = {}) {
  if (!containerEl || typeof document === 'undefined') {
    return {
      setSelectedTeam() {},
      setActivePower() {},
      getActivePower() { return 0; },
      pulseButton() {},
      destroy() {},
    };
  }

  injectStyles();

  let selectedTeam = 0;
  let activePower = 3;
  const buttons = new Map();

  const dock = document.createElement('div');
  dock.className = 'pd3d-dock';
  dock.setAttribute('role', 'toolbar');
  dock.setAttribute('aria-label', 'Island powers');

  for (const spec of POWER_SPECS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pd3d-btn${spec.teamColored ? ' is-team-colored' : ''}`;
    btn.dataset.powerId = String(spec.id);
    btn.setAttribute('aria-label', `${spec.label} (${spec.key})`);
    btn.setAttribute('aria-pressed', 'false');

    if (!spec.teamColored) {
      btn.style.setProperty('--btn-accent', spec.accent);
      btn.style.setProperty('--btn-light', spec.accentLight);
      btn.style.setProperty('--btn-dark', spec.accentDark);
      btn.style.setProperty('--btn-glow', spec.accentGlow);
    }

    const ring = document.createElement('span');
    ring.className = 'pd3d-ring';
    ring.setAttribute('aria-hidden', 'true');

    const keyBadge = document.createElement('span');
    keyBadge.className = 'pd3d-key';
    keyBadge.textContent = spec.key;
    keyBadge.setAttribute('aria-hidden', 'true');

    const iconWrap = document.createElement('span');
    iconWrap.className = 'pd3d-icon-wrap';
    iconWrap.innerHTML = spec.iconSvg;

    const label = document.createElement('span');
    label.className = 'pd3d-label';
    label.textContent = spec.shortLabel;

    btn.append(ring, keyBadge, iconWrap, label);
    btn.addEventListener('click', () => {
      setActivePower(spec.id);
      pulseButton(spec.id);
      if (typeof onSelectPower === 'function') {
        onSelectPower(spec.id);
      }
    });

    buttons.set(spec.id, btn);
    dock.appendChild(btn);
  }

  containerEl.innerHTML = '';
  containerEl.appendChild(dock);

  function setSelectedTeam(k) {
    selectedTeam = normalizeTeamIndex(k);
    const team = TEAMS[selectedTeam];
    dock.style.setProperty('--pd3d-team-color', team.color);
    dock.style.setProperty('--pd3d-team-light', team.light);
    dock.style.setProperty('--pd3d-team-dark', team.dark);
    dock.style.setProperty('--pd3d-team-deep', team.deep);
    dock.style.setProperty('--pd3d-team-glow', team.glow);
  }

  function setActivePower(powerId) {
    const id = normalizePowerId(powerId);
    activePower = id;
    for (const [btnId, btn] of buttons.entries()) {
      const isActive = btnId === id;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    }
    return activePower;
  }

  function getActivePower() {
    return activePower;
  }

  const pulseAnimations = new Map();
  const reducedMotionQuery = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
  function pulseButton(powerId) {
    if (reducedMotionQuery?.matches) return;
    const id = normalizePowerId(powerId);
    const btn = buttons.get(id);
    if (!btn) return;
    // Additive WAAPI spring composes cleanly atop .is-active / :hover transforms
    // across all breakpoints with ZERO synchronous layout reflow and ZERO end-snap!
    if (typeof btn.animate === 'function') {
      const prev = pulseAnimations.get(id);
      if (prev) prev.cancel();
      const anim = btn.animate(
        [
          { transform: 'translateY(4px) scale(0.90)' },
          { transform: 'translateY(-4px) scale(1.07)', offset: 0.45 },
          { transform: 'translateY(0) scale(1)' },
        ],
        { duration: 340, easing: 'cubic-bezier(0.22, 1.6, 0.36, 1)', composite: 'add' },
      );
      pulseAnimations.set(id, anim);
      return;
    }
    btn.classList.remove('is-pulsing');
    requestAnimationFrame(() => btn.classList.add('is-pulsing'));
  }

  function onKeyDown(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (isEditableTarget(e.target)) return;
    if (containerEl.classList.contains('is-replay-watching') || containerEl.classList.contains('is-hidden-for-replay')) return;
    const spec = POWER_SPECS.find((p) => p.key === e.key);
    if (!spec) return;
    e.preventDefault();
    setActivePower(spec.id);
    pulseButton(spec.id);
    if (typeof onSelectPower === 'function') {
      onSelectPower(spec.id);
    }
  }

  window.addEventListener('keydown', onKeyDown);

  setActivePower(3);

  function destroy() {
    window.removeEventListener('keydown', onKeyDown);
    if (dock.parentNode === containerEl) {
      containerEl.removeChild(dock);
    }
  }

  return {
    setSelectedTeam,
    setActivePower,
    getActivePower,
    pulseButton,
    destroy,
  };
}
