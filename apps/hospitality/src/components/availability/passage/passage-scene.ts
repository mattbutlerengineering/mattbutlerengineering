import {
  AmbientLight,
  BoxGeometry,
  Color,
  DirectionalLight,
  Group,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  PlaneGeometry,
  SRGBColorSpace,
  Scene,
  SphereGeometry,
  WebGLRenderer,
} from "three";
import {
  DOOR_SPACING,
  GATE_COUNT,
  REFUSAL_OFFSET,
  doorX,
  tokenTarget,
  travelMs,
  type PassageStep,
} from "./passage-layout";
import { readPassagePalette, type PassagePalette, type Rgb } from "./passage-palette";

export interface PassageSceneInputs {
  readonly step: PassageStep;
  readonly reducedMotion: boolean;
}

export interface PassageScene {
  setStep(step: PassageStep): void;
  dispose(): void;
}

/** Retina is worth paying for; 3x displays are not. */
const MAX_DPR = 2;

const NOOP_SCENE: PassageScene = { setStep() {}, dispose() {} };

/** Rialto tokens are sRGB; `new Color(r, g, b)` would read them as linear and wash them out. */
export const toColor = (rgb: Rgb): Color =>
  new Color().setRGB(rgb[0], rgb[1], rgb[2], SRGBColorSpace);

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const DARK_SCHEME_QUERY = "(prefers-color-scheme: dark)";

function mediaQuery(query: string): MediaQueryList | null {
  return typeof window.matchMedia === "function" ? window.matchMedia(query) : null;
}

/**
 * Start the Passage on `canvas`: eight doorways in a raised three-quarter view,
 * a party token that travels and stops, a side lane for the refusal and the
 * booking path past gate 8. Frames render only while the token moves or the
 * theme/size changes, so a still scene costs nothing and is deterministic.
 *
 * No-op where WebGL is unavailable: the surrounding panel carries every fact.
 */
export function startPassageScene(
  canvas: HTMLCanvasElement,
  inputs: PassageSceneInputs
): PassageScene {
  const context = canvas.getContext("webgl2", { alpha: true, antialias: true });
  if (!context) return NOOP_SCENE;

  const renderer = new WebGLRenderer({
    canvas,
    context: context as WebGL2RenderingContext,
    alpha: true,
    antialias: true,
  });
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const half = ((GATE_COUNT + 2) * DOOR_SPACING) / 2;
  const camera = new OrthographicCamera(-half, half, half / 2, -half / 2, 0.1, 50);
  camera.position.set(0, 7, 6);
  camera.lookAt(0, 0, 0.4);

  scene.add(new AmbientLight(0xffffff, 1.6));
  const sun = new DirectionalLight(0xffffff, 1.2);
  sun.position.set(-3, 8, 5);
  scene.add(sun);

  const structure = new MeshStandardMaterial({ roughness: 0.9 });
  const refusal = new MeshStandardMaterial({ roughness: 0.9 });
  const booking = new MeshStandardMaterial({ roughness: 0.9 });
  const tokenMaterial = new MeshStandardMaterial({ roughness: 0.4 });

  const disposables: { dispose(): void }[] = [structure, refusal, booking, tokenMaterial];
  const group = new Group();
  scene.add(group);
  const addMesh = (
    geometry: BoxGeometry | PlaneGeometry | SphereGeometry,
    material: MeshStandardMaterial
  ) => {
    disposables.push(geometry);
    const mesh = new Mesh(geometry, material);
    group.add(mesh);
    return mesh;
  };

  // Main lane, refusal lane beside it, booking path past gate 8.
  const lane = addMesh(new PlaneGeometry(DOOR_SPACING * GATE_COUNT, 0.5), structure);
  lane.rotation.x = -Math.PI / 2;
  lane.position.set(0, 0, 0);
  const side = addMesh(new PlaneGeometry(DOOR_SPACING * GATE_COUNT, 0.35), refusal);
  side.rotation.x = -Math.PI / 2;
  side.position.set(0, 0, REFUSAL_OFFSET);
  const path = addMesh(new PlaneGeometry(DOOR_SPACING, 0.5), booking);
  path.rotation.x = -Math.PI / 2;
  path.position.set(doorX(GATE_COUNT) + DOOR_SPACING, 0, 0);

  for (let gate = 1; gate <= GATE_COUNT; gate++) {
    const post = addMesh(new BoxGeometry(0.16, 0.9, 0.16), structure);
    post.position.set(doorX(gate) - 0.3, 0.45, 0);
    const post2 = addMesh(new BoxGeometry(0.16, 0.9, 0.16), structure);
    post2.position.set(doorX(gate) + 0.3, 0.45, 0);
    const lintel = addMesh(new BoxGeometry(0.76, 0.14, 0.16), structure);
    lintel.position.set(doorX(gate), 0.95, 0);
  }

  const token = addMesh(new SphereGeometry(0.22, 24, 16), tokenMaterial);
  const start = tokenTarget(inputs.step);
  token.position.set(start.x, 0.25, start.z);

  let frameId = 0;
  let stopped = false;
  let tween: {
    from: [number, number];
    to: [number, number];
    startedAt: number;
    ms: number;
  } | null = null;

  function applyPalette(palette: PassagePalette): void {
    structure.color = toColor(palette.line).lerp(toColor(palette.surface), 0.8);
    refusal.color = toColor(palette.fail);
    booking.color = toColor(palette.pass);
    tokenMaterial.color = toColor(palette.accent);
  }

  function resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);
    const aspect = width / height;
    camera.left = -half;
    camera.right = half;
    camera.top = half / aspect;
    camera.bottom = -half / aspect;
    camera.updateProjectionMatrix();
  }

  function render(): void {
    if (!stopped) renderer.render(scene, camera);
  }

  function tick(now: number): void {
    frameId = 0;
    if (stopped || !tween) return;
    const t = Math.min(1, (now - tween.startedAt) / tween.ms);
    const eased = 1 - (1 - t) * (1 - t);
    token.position.x = tween.from[0] + (tween.to[0] - tween.from[0]) * eased;
    token.position.z = tween.from[1] + (tween.to[1] - tween.from[1]) * eased;
    render();
    if (t >= 1) tween = null;
    else if (!document.hidden) frameId = requestAnimationFrame(tick);
  }

  function setStep(step: PassageStep): void {
    if (stopped) return;
    const target = tokenTarget(step);
    const distance = Math.hypot(target.x - token.position.x, target.z - token.position.z);
    const ms = travelMs({ reducedMotion, distance });
    if (frameId) cancelAnimationFrame(frameId);
    frameId = 0;
    if (ms === 0) {
      tween = null;
      token.position.set(target.x, 0.25, target.z);
      render();
      return;
    }
    tween = {
      from: [token.position.x, token.position.z],
      to: [target.x, target.z],
      startedAt: performance.now(),
      ms,
    };
    frameId = requestAnimationFrame(tick);
  }

  /** A hidden tab pauses the tween; coming back snaps to the resting place. */
  function onVisibility(): void {
    if (document.hidden) {
      if (frameId) cancelAnimationFrame(frameId);
      frameId = 0;
      if (tween) {
        token.position.set(tween.to[0], 0.25, tween.to[1]);
        tween = null;
      }
    } else {
      render();
    }
  }

  function onThemeChange(): void {
    applyPalette(readPassagePalette(canvas));
    render();
  }
  // `subtree` catches a nested `data-theme` scope; the media query catches the OS scheme.
  const themeChange = new MutationObserver(onThemeChange);
  themeChange.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
    subtree: true,
  });
  const scheme = mediaQuery(DARK_SCHEME_QUERY);
  scheme?.addEventListener("change", onThemeChange);
  // The motion preference can flip while the page is open; read it live.
  const motion = mediaQuery(REDUCED_MOTION_QUERY);
  let reducedMotion = inputs.reducedMotion;
  const onMotionChange = (event: MediaQueryListEvent): void => {
    reducedMotion = event.matches;
  };
  motion?.addEventListener("change", onMotionChange);
  window.addEventListener("resize", onResize);
  document.addEventListener("visibilitychange", onVisibility);

  function onResize(): void {
    resize();
    render();
  }

  applyPalette(readPassagePalette(canvas));
  resize();
  render();

  return {
    setStep,
    dispose() {
      if (stopped) return;
      stopped = true;
      if (frameId) cancelAnimationFrame(frameId);
      themeChange.disconnect();
      scheme?.removeEventListener("change", onThemeChange);
      motion?.removeEventListener("change", onMotionChange);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
      for (const item of disposables) item.dispose();
      renderer.forceContextLoss();
      renderer.dispose();
    },
  };
}
