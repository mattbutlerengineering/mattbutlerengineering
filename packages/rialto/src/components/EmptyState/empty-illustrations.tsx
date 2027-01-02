import type { ReactElement, ReactNode } from "react";
import type { EmptyIllustrationId } from "./empty-illustration-ids";
import styles from "./empty-illustrations.module.css";

function Scene({ children }: { children: ReactNode }): ReactElement {
  return (
    <svg
      className={styles.art}
      viewBox="0 0 160 120"
      aria-hidden="true"
      focusable="false"
      data-empty-illustration=""
    >
      <rect className={styles.recessed} x="8" y="86" width="144" height="18" rx="4" />
      {children}
    </svg>
  );
}

const ILLUSTRATIONS: Record<EmptyIllustrationId, () => ReactElement> = {
  reservations: () => (
    <Scene>
      <rect className={styles.paper} x="38" y="28" width="84" height="58" rx="4" />
      <rect className={styles.tinted} x="38" y="28" width="84" height="14" rx="4" />
      <circle className={styles.ink} cx="50" cy="35" r="2.2" />
      <circle className={styles.ink} cx="60" cy="35" r="2.2" />
      <rect className={styles.matte} x="48" y="52" width="28" height="6" rx="1" />
      <rect className={styles.matte} x="48" y="64" width="44" height="6" rx="1" />
      <g className={styles.bob}>
        <rect className={styles.velvet} x="96" y="50" width="16" height="22" rx="2" />
        <rect className={styles.glow} x="100" y="54" width="8" height="6" rx="1" />
      </g>
    </Scene>
  ),
  waitlist: () => (
    <Scene>
      <rect className={styles.paper} x="46" y="24" width="28" height="62" rx="3" />
      <rect className={styles.paper} x="78" y="32" width="28" height="54" rx="3" />
      <circle className={styles.ink} cx="60" cy="40" r="6" />
      <circle className={styles.secondary} cx="92" cy="48" r="6" />
      <rect className={styles.matte} x="52" y="52" width="16" height="4" rx="1" />
      <rect className={styles.matte} x="84" y="60" width="16" height="4" rx="1" />
      <g className={styles.sway}>
        <circle className={styles.velvet} cx="118" cy="38" r="10" />
        <path className={styles.stroke} d="M118 38v-6M118 38h5" />
      </g>
    </Scene>
  ),
  guests: () => (
    <Scene>
      <circle className={styles.paper} cx="62" cy="46" r="16" />
      <circle className={styles.tinted} cx="98" cy="50" r="14" />
      <path className={styles.ink} d="M42 86c2-16 12-24 20-24s18 8 20 24z" />
      <path className={styles.secondary} d="M82 86c2-14 10-20 16-20s14 6 16 20z" />
      <circle className={styles.glow} cx="118" cy="34" r="5" />
    </Scene>
  ),
  timeline: () => (
    <Scene>
      <rect className={styles.paper} x="28" y="34" width="104" height="48" rx="4" />
      <path className={styles.stroke} d="M40 58h80" />
      <circle className={styles.velvet} cx="52" cy="58" r="5" />
      <circle className={styles.matte} cx="80" cy="58" r="5" />
      <circle className={styles.matte} cx="108" cy="58" r="5" />
      <g className={styles.bob}>
        <rect className={styles.tinted} x="70" y="40" width="20" height="10" rx="2" />
      </g>
    </Scene>
  ),
  activity: () => (
    <Scene>
      <rect className={styles.paper} x="44" y="22" width="72" height="64" rx="4" />
      <circle className={styles.velvet} cx="58" cy="40" r="4" />
      <rect className={styles.matte} x="68" y="37" width="36" height="6" rx="1" />
      <circle className={styles.secondary} cx="58" cy="58" r="4" />
      <rect className={styles.matte} x="68" y="55" width="28" height="6" rx="1" />
      <circle className={styles.muted} cx="58" cy="76" r="4" />
      <rect className={styles.matte} x="68" y="73" width="32" height="6" rx="1" />
    </Scene>
  ),
  "availability-schedules": () => (
    <Scene>
      <rect className={styles.paper} x="36" y="26" width="88" height="60" rx="4" />
      <rect className={styles.tinted} x="36" y="26" width="88" height="12" />
      {[0, 1, 2, 3, 4, 5, 6].map((day) => (
        <rect
          key={day}
          className={day === 5 ? styles.velvet : styles.matte}
          x={44 + day * 11}
          y="50"
          width="8"
          height="24"
          rx="1"
        />
      ))}
    </Scene>
  ),
  "availability-exceptions": () => (
    <Scene>
      <rect className={styles.paper} x="40" y="24" width="80" height="62" rx="4" />
      <rect className={styles.tinted} x="40" y="24" width="80" height="14" rx="4" />
      <rect className={styles.matte} x="50" y="48" width="18" height="14" rx="2" />
      <rect className={styles.matte} x="72" y="48" width="18" height="14" rx="2" />
      <rect className={styles.velvet} x="94" y="48" width="18" height="14" rx="2" />
      <path className={styles.stroke} d="M98 70h16" />
    </Scene>
  ),
  "availability-blocks": () => (
    <Scene>
      <rect className={styles.paper} x="34" y="40" width="40" height="36" rx="3" />
      <rect className={styles.tinted} x="86" y="40" width="40" height="36" rx="3" />
      <rect className={styles.velvet} x="58" y="28" width="44" height="18" rx="3" />
      <path className={styles.stroke} d="M70 37h20" />
    </Scene>
  ),
  menus: () => (
    <Scene>
      <path className={styles.paper} d="M48 24h50l14 14v50H48z" />
      <path className={styles.tinted} d="M98 24v14h14" />
      <rect className={styles.matte} x="58" y="50" width="36" height="4" rx="1" />
      <rect className={styles.matte} x="58" y="60" width="28" height="4" rx="1" />
      <rect className={styles.velvet} x="58" y="70" width="32" height="4" rx="1" />
    </Scene>
  ),
  events: () => (
    <Scene>
      <rect className={styles.paper} x="42" y="30" width="76" height="52" rx="4" />
      <path className={styles.velvet} d="M42 30h76v12H42z" />
      <circle className={styles.glow} cx="80" cy="58" r="10" />
      <path className={styles.stroke} d="M80 52v8l5 3" />
      <rect className={styles.matte} x="54" y="74" width="52" height="4" rx="1" />
    </Scene>
  ),
  "floor-plans": () => (
    <Scene>
      <rect className={styles.paper} x="30" y="26" width="100" height="60" rx="3" />
      <rect className={styles.tinted} x="40" y="36" width="28" height="20" rx="2" />
      <rect className={styles.matte} x="76" y="36" width="20" height="20" rx="2" />
      <rect className={styles.velvet} x="104" y="36" width="16" height="36" rx="2" />
      <rect className={styles.matte} x="40" y="62" width="56" height="14" rx="2" />
    </Scene>
  ),
  "chat-history": () => (
    <Scene>
      <rect className={styles.paper} x="32" y="28" width="70" height="28" rx="8" />
      <rect className={styles.tinted} x="58" y="62" width="70" height="24" rx="8" />
      <circle className={styles.velvet} cx="46" cy="42" r="3" />
      <rect className={styles.matte} x="54" y="39" width="36" height="5" rx="1" />
      <g className={styles.bob}>
        <circle className={styles.glow} cx="118" cy="36" r="6" />
      </g>
    </Scene>
  ),
  search: () => (
    <Scene>
      <circle className={styles.paper} cx="72" cy="52" r="22" />
      <circle className={styles.stroke} cx="72" cy="52" r="16" />
      <path className={styles.stroke} d="M84 64l16 16" />
      <path className={styles.strokeMuted} d="M64 52h16M72 44v16" />
    </Scene>
  ),
  recovery: () => (
    <Scene>
      <rect className={styles.paper} x="40" y="30" width="80" height="52" rx="4" />
      <path className={styles.velvet} d="M56 56l12 12 28-28" />
      <rect className={styles.matte} x="52" y="72" width="56" height="4" rx="1" />
    </Scene>
  ),
  "host-stand": () => (
    <Scene>
      <rect className={styles.paper} x="50" y="48" width="60" height="34" rx="3" />
      <rect className={styles.velvet} x="58" y="28" width="44" height="24" rx="3" />
      <rect className={styles.glow} x="70" y="36" width="20" height="8" rx="1" />
      <rect className={styles.matte} x="62" y="58" width="36" height="6" rx="1" />
    </Scene>
  ),
  briefing: () => (
    <Scene>
      <rect className={styles.paper} x="46" y="22" width="68" height="64" rx="3" />
      <rect className={styles.tinted} x="54" y="32" width="52" height="8" rx="1" />
      <rect className={styles.matte} x="54" y="46" width="40" height="5" rx="1" />
      <rect className={styles.matte} x="54" y="56" width="48" height="5" rx="1" />
      <rect className={styles.velvet} x="54" y="66" width="28" height="5" rx="1" />
    </Scene>
  ),
  "night-summary": () => (
    <Scene>
      <circle className={styles.velvet} cx="80" cy="48" r="20" />
      <circle className={styles.glow} cx="88" cy="42" r="8" />
      <rect className={styles.paper} x="48" y="70" width="64" height="12" rx="2" />
      <rect className={styles.matte} x="56" y="74" width="20" height="4" rx="1" />
    </Scene>
  ),
  group: () => (
    <Scene>
      <rect className={styles.paper} x="28" y="40" width="32" height="40" rx="3" />
      <rect className={styles.tinted} x="64" y="32" width="32" height="48" rx="3" />
      <rect className={styles.velvet} x="100" y="44" width="32" height="36" rx="3" />
      <rect className={styles.matte} x="34" y="50" width="20" height="4" rx="1" />
      <rect className={styles.matte} x="70" y="44" width="20" height="4" rx="1" />
    </Scene>
  ),
  dashboard: () => (
    <Scene>
      <rect className={styles.paper} x="28" y="28" width="48" height="28" rx="3" />
      <rect className={styles.tinted} x="84" y="28" width="48" height="28" rx="3" />
      <rect className={styles.paper} x="28" y="62" width="104" height="20" rx="3" />
      <rect className={styles.velvet} x="36" y="36" width="16" height="12" rx="2" />
      <rect className={styles.matte} x="92" y="38" width="28" height="6" rx="1" />
    </Scene>
  ),
  booking: () => (
    <Scene>
      <rect className={styles.paper} x="38" y="26" width="84" height="58" rx="4" />
      <rect className={styles.tinted} x="38" y="26" width="84" height="16" rx="4" />
      <circle className={styles.ink} cx="52" cy="34" r="2" />
      <circle className={styles.ink} cx="64" cy="34" r="2" />
      <rect className={styles.matte} x="50" y="52" width="24" height="20" rx="2" />
      <rect className={styles.velvet} x="82" y="52" width="24" height="20" rx="2" />
    </Scene>
  ),
  settings: () => (
    <Scene>
      <circle className={styles.paper} cx="80" cy="54" r="26" />
      <circle className={styles.tinted} cx="80" cy="54" r="12" />
      <rect className={styles.velvet} x="76" y="22" width="8" height="12" rx="2" />
      <rect className={styles.velvet} x="76" y="74" width="8" height="12" rx="2" />
      <rect className={styles.velvet} x="48" y="50" width="12" height="8" rx="2" />
      <rect className={styles.velvet} x="100" y="50" width="12" height="8" rx="2" />
    </Scene>
  ),
  "no-venue": () => (
    <Scene>
      <path className={styles.paper} d="M40 78V46l40-20 40 20v32z" />
      <rect className={styles.velvet} x="70" y="56" width="20" height="22" rx="1" />
      <rect className={styles.tinted} x="50" y="52" width="12" height="10" rx="1" />
      <rect className={styles.tinted} x="98" y="52" width="12" height="10" rx="1" />
    </Scene>
  ),
  "not-found": () => (
    <Scene>
      <rect className={styles.paper} x="44" y="28" width="72" height="54" rx="4" />
      <path className={styles.stroke} d="M60 48h40M60 60h24" />
      <circle className={styles.velvet} cx="108" cy="70" r="12" />
      <path className={styles.stroke} d="M104 70h8M108 66v8" />
    </Scene>
  ),
  permission: () => (
    <Scene>
      <rect className={styles.paper} x="52" y="48" width="56" height="36" rx="4" />
      <path className={styles.stroke} d="M64 48v-10a16 16 0 0 1 32 0v10" />
      <circle className={styles.velvet} cx="80" cy="66" r="5" />
    </Scene>
  ),
  "caught-up": () => (
    <Scene>
      <rect className={styles.paper} x="36" y="34" width="88" height="48" rx="6" />
      <path className={styles.stroke} d="M36 46l44 22 44-22" />
      <path className={styles.velvet} d="M68 70l8 8 16-18" />
    </Scene>
  ),
  error: () => (
    <Scene>
      <circle className={styles.paper} cx="80" cy="54" r="26" />
      <path className={styles.stroke} d="M80 40v18" />
      <circle className={styles.velvet} cx="80" cy="66" r="3" />
    </Scene>
  ),
  offline: () => (
    <Scene>
      <path className={styles.stroke} d="M48 62c10-16 54-16 64 0" />
      <path className={styles.strokeMuted} d="M58 70c8-10 36-10 44 0" />
      <circle className={styles.velvet} cx="80" cy="80" r="4" />
      <path className={styles.stroke} d="M54 40l52 44" />
    </Scene>
  ),
  "gen-preview": () => (
    <Scene>
      <rect className={styles.paper} x="30" y="28" width="100" height="56" rx="4" />
      <rect className={styles.tinted} x="38" y="36" width="36" height="40" rx="2" />
      <rect className={styles.velvet} x="82" y="36" width="40" height="16" rx="2" />
      <rect className={styles.matte} x="82" y="58" width="40" height="18" rx="2" />
      <g className={styles.bob}>
        <circle className={styles.glow} cx="118" cy="30" r="5" />
      </g>
    </Scene>
  ),
  "gen-history": () => (
    <Scene>
      <rect className={styles.paper} x="42" y="24" width="76" height="14" rx="3" />
      <rect className={styles.tinted} x="42" y="44" width="76" height="14" rx="3" />
      <rect className={styles.paper} x="42" y="64" width="76" height="14" rx="3" />
      <circle className={styles.velvet} cx="52" cy="31" r="3" />
      <circle className={styles.secondary} cx="52" cy="51" r="3" />
      <circle className={styles.muted} cx="52" cy="71" r="3" />
    </Scene>
  ),
  "gen-templates": () => (
    <Scene>
      <rect className={styles.paper} x="28" y="30" width="32" height="44" rx="3" />
      <rect className={styles.tinted} x="64" y="30" width="32" height="44" rx="3" />
      <rect className={styles.velvet} x="100" y="30" width="32" height="44" rx="3" />
      <rect className={styles.matte} x="34" y="40" width="20" height="4" rx="1" />
      <rect className={styles.matte} x="70" y="40" width="20" height="4" rx="1" />
    </Scene>
  ),
  "gen-json": () => (
    <Scene>
      <rect className={styles.paper} x="40" y="24" width="80" height="62" rx="4" />
      <path className={styles.stroke} d="M58 40c-6 0-8 4-8 8s2 8 8 8" />
      <path className={styles.stroke} d="M102 40c6 0 8 4 8 8s-2 8-8 8" />
      <rect className={styles.velvet} x="70" y="50" width="20" height="6" rx="1" />
    </Scene>
  ),
  "gen-spec": () => (
    <Scene>
      <rect className={styles.paper} x="36" y="26" width="88" height="58" rx="4" />
      <rect className={styles.tinted} x="46" y="38" width="28" height="34" rx="2" />
      <rect className={styles.matte} x="82" y="38" width="30" height="10" rx="2" />
      <rect className={styles.velvet} x="82" y="54" width="30" height="18" rx="2" />
    </Scene>
  ),
  "rialto-demo": () => (
    <Scene>
      <rect className={styles.paper} x="34" y="30" width="40" height="48" rx="4" />
      <rect className={styles.tinted} x="86" y="30" width="40" height="22" rx="4" />
      <rect className={styles.velvet} x="86" y="58" width="40" height="20" rx="4" />
      <circle className={styles.glow} cx="54" cy="48" r="8" />
    </Scene>
  ),
  drivers: () => (
    <Scene>
      <circle className={styles.paper} cx="80" cy="54" r="28" />
      <circle className={styles.tinted} cx="80" cy="54" r="10" />
      <path className={styles.stroke} d="M80 26v12M80 70v12M52 54h12M96 54h12" />
      <circle className={styles.velvet} cx="80" cy="54" r="4" />
    </Scene>
  ),
  notifications: () => (
    <Scene>
      <path
        className={styles.paper}
        d="M80 26c-16 0-24 12-24 26v12l-8 10h64l-8-10V52c0-14-8-26-24-26z"
      />
      <circle className={styles.velvet} cx="80" cy="82" r="6" />
      <circle className={styles.glow} cx="100" cy="34" r="6" />
    </Scene>
  ),
  "tape-chart": () => (
    <Scene>
      <rect className={styles.paper} x="28" y="30" width="104" height="52" rx="3" />
      <rect className={styles.tinted} x="28" y="30" width="24" height="52" />
      <rect className={styles.velvet} x="60" y="40" width="36" height="12" rx="2" />
      <rect className={styles.matte} x="78" y="58" width="40" height="12" rx="2" />
    </Scene>
  ),
  onboarding: () => (
    <Scene>
      <rect className={styles.paper} x="34" y="34" width="28" height="44" rx="3" />
      <rect className={styles.tinted} x="66" y="34" width="28" height="44" rx="3" />
      <rect className={styles.velvet} x="98" y="34" width="28" height="44" rx="3" />
      <path className={styles.stroke} d="M48 78h64" />
    </Scene>
  ),
  invite: () => (
    <Scene>
      <rect className={styles.paper} x="36" y="36" width="88" height="48" rx="4" />
      <path className={styles.tinted} d="M36 36l44 24 44-24" />
      <circle className={styles.velvet} cx="80" cy="60" r="6" />
    </Scene>
  ),
  help: () => (
    <Scene>
      <circle className={styles.paper} cx="80" cy="54" r="26" />
      <path className={styles.stroke} d="M72 46c0-6 16-6 16 2 0 6-8 6-8 12" />
      <circle className={styles.velvet} cx="80" cy="70" r="3" />
    </Scene>
  ),
};

export function EmptyIllustration({ id }: { id: EmptyIllustrationId }): ReactElement {
  const draw = ILLUSTRATIONS[id];
  return draw();
}

export function emptyIllustrationIds(): readonly EmptyIllustrationId[] {
  return Object.keys(ILLUSTRATIONS) as EmptyIllustrationId[];
}
