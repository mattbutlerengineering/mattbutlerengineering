import { createElement, memo, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { GRADIENTS, ART } from "./night-palette.js";
import {
  nightArt,
  type AttrValue,
  type Layer,
  type NightTextKey,
  type PNode,
} from "./night-shapes.js";
import styles from "./paper-night.module.css";

const moduleClass = (names: string): string =>
  names
    .split(" ")
    .map((n) => (styles as Record<string, string>)[n] ?? n)
    .join(" ");

function propsOf(attrs: PNode["attrs"], key: number): Record<string, unknown> {
  const props: Record<string, unknown> = { key };
  for (const [name, value] of Object.entries(attrs) as [string, AttrValue][]) {
    if (name === "class") props["className"] = moduleClass(String(value));
    else if (name === "style") props["style"] = value as CSSProperties;
    else props[name] = value;
  }
  return props;
}

function renderNode(node: PNode, key: number, text: (k: NightTextKey) => string): ReactNode {
  const children: ReactNode[] = node.children.map((child, i) => renderNode(child, i, text));
  if (node.textKey) children.push(text(node.textKey));
  return createElement(node.tag, propsOf(node.attrs, key), ...children);
}

function LayerView({ layer, index }: { layer: Layer; index: number }) {
  const { t } = useTranslation();
  const text = (k: NightTextKey): string => t(`showcase.night.${k}`);
  const popStyle = {
    "--i": index,
    ...(layer.shadow
      ? {
          "--sy": `${layer.shadow.y}px`,
          "--sb": `${layer.shadow.blur}px`,
          "--sa": layer.shadow.alpha,
        }
      : {}),
  } as CSSProperties;
  return (
    <div className={styles.layer} data-depth={layer.depth}>
      <div className={layer.shadow ? styles.pop : `${styles.pop} ${styles.flat}`} style={popStyle}>
        <svg id={`pn-${layer.id}`} viewBox="0 0 1200 800" preserveAspectRatio="xMidYMid slice">
          {layer.nodes.map((node, i) => renderNode(node, i, text))}
        </svg>
      </div>
    </div>
  );
}

/** Shared gradients and filters the paper refers to by `url(#pn-…)`. */
function Defs() {
  const { skyTop, skyBottom, sunGlow, moonGlow, lamp, spill, cone } = GRADIENTS;
  return (
    <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: "absolute" }}>
      <defs>
        <linearGradient id="pn-sky" x1="0" y1="0" x2="0" y2="1">
          <stop data-pn="skyTop" offset="0" stopColor={skyTop} />
          <stop data-pn="skyBottom" offset="1" stopColor={skyBottom} />
        </linearGradient>
        <radialGradient id="pn-sunGlow">
          <stop offset="0" stopColor={sunGlow[0]} stopOpacity=".75" />
          <stop offset="1" stopColor={sunGlow[1]} stopOpacity="0" />
        </radialGradient>
        <radialGradient id="pn-moonGlow">
          <stop offset="0" stopColor={moonGlow[0]} stopOpacity=".45" />
          <stop offset="1" stopColor={moonGlow[1]} stopOpacity="0" />
        </radialGradient>
        <radialGradient id="pn-lamp">
          <stop offset="0" stopColor={lamp[0]} stopOpacity=".95" />
          <stop offset=".4" stopColor={lamp[1]} stopOpacity=".38" />
          <stop offset="1" stopColor={lamp[2]} stopOpacity="0" />
        </radialGradient>
        <radialGradient id="pn-spill">
          <stop offset="0" stopColor={spill[0]} stopOpacity=".55" />
          <stop offset="1" stopColor={spill[1]} stopOpacity="0" />
        </radialGradient>
        <linearGradient id="pn-cone" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={cone[0]} stopOpacity=".5" />
          <stop offset="1" stopColor={cone[1]} stopOpacity="0" />
        </linearGradient>
        <filter id="pn-rough" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency=".035"
            numOctaves="2"
            seed="4"
            result="t"
          />
          <feDisplacementMap in="SourceGraphic" in2="t" scale="3" />
        </filter>
        <filter id="pn-blur6">
          <feGaussianBlur stdDeviation="6" />
        </filter>
        <clipPath id="pn-winClip">
          <rect x="412" y="502" width="286" height="138" />
        </clipPath>
        <radialGradient id="pn-sweep">
          <stop offset="0" stopColor={ART.sweep} stopOpacity=".5" />
          <stop offset=".22" stopColor={ART.sweep} stopOpacity="0" />
        </radialGradient>
        <radialGradient id="pn-vignette" cx=".5" cy=".55" r=".72">
          <stop offset=".58" stopColor={ART.vignette} stopOpacity="0" />
          <stop offset="1" stopColor={ART.vignette} stopOpacity=".5" />
        </radialGradient>
        <linearGradient id="pn-scrim" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={ART.vignette} stopOpacity=".86" />
          <stop offset=".42" stopColor={ART.vignette} stopOpacity=".74" />
          <stop offset=".58" stopColor={ART.vignette} stopOpacity=".36" />
          <stop offset=".74" stopColor={ART.vignette} stopOpacity="0" />
        </linearGradient>
      </defs>
    </svg>
  );
}

/** The nine paper layers, then the light sweep, grain, vignette and a caption scrim. */
export const PaperNightArt = memo(function PaperNightArt() {
  const art = nightArt();
  return (
    <>
      <Defs />
      <div aria-hidden="true">
        {art.layers.map((layer, i) => (
          <LayerView key={layer.id} layer={layer} index={i} />
        ))}
        <svg className={styles.light} viewBox="0 0 100 100" preserveAspectRatio="none">
          <rect width="100" height="100" fill="url(#pn-sweep)" />
        </svg>
        <div className={styles.grain} />
        <svg className={styles.overlay} viewBox="0 0 100 100" preserveAspectRatio="none">
          <rect width="100" height="100" fill="url(#pn-vignette)" />
          <rect width="100" height="100" fill="url(#pn-scrim)" />
        </svg>
      </div>
    </>
  );
});
