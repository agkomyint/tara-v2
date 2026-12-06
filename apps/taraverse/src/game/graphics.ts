import {
  type AbstractMesh,
  type Camera,
  CascadedShadowGenerator,
  DefaultRenderingPipeline,
  type Engine,
  ImageProcessingConfiguration,
  type Scene,
} from "@babylonjs/core";
import type { Sky } from "./sky";

export interface GfxSettings {
  shadows: boolean;
  shadowRes: 1024 | 2048 | 4096;
  bloom: boolean;
  toneMapping: boolean;
  fxaa: boolean;
  /** Render resolution multiplier (0.5 .. 1.5; above 1 = supersampling). */
  resolution: number;
  /** View-distance multiplier for fog / draw distance. */
  viewDistance: number;
}

export type PresetName = "low" | "medium" | "high" | "ultra";
export const PRESETS: Record<PresetName, GfxSettings> = {
  low: { shadows: false, shadowRes: 1024, bloom: false, toneMapping: false, fxaa: false, resolution: 0.7, viewDistance: 0.6 },
  medium: { shadows: true, shadowRes: 1024, bloom: false, toneMapping: true, fxaa: true, resolution: 1, viewDistance: 0.8 },
  high: { shadows: true, shadowRes: 2048, bloom: true, toneMapping: true, fxaa: true, resolution: 1, viewDistance: 1 },
  ultra: { shadows: true, shadowRes: 4096, bloom: true, toneMapping: true, fxaa: true, resolution: 1.4, viewDistance: 1.3 },
};

const KEY = "sws.graphics";
export function loadSettings(): GfxSettings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (s && typeof s === "object") return { ...PRESETS.high, ...s };
  } catch {
    /* storage blocked */
  }
  return { ...PRESETS.high };
}

export interface Graphics {
  settings: GfxSettings;
  /** The post-processing pipeline (photo mode borrows it for focus, grain and colour). */
  pipe: DefaultRenderingPipeline;
  apply(patch?: Partial<GfxSettings>): void;
}

const SKIP = /^(sky|water|waypoint)/;

/**
 * Real-time lighting extras. WebGL has no hardware ray tracing, so this is the closest practical set:
 * cascaded sun shadows, bloom, ACES tone mapping and FXAA, all switchable at runtime.
 */
export function setupGraphics(scene: Scene, engine: Engine, camera: Camera, sky: Sky, onViewDistance: (mult: number) => void): Graphics {
  const shadows = new CascadedShadowGenerator(2048, sky.sun, false, camera);
  shadows.numCascades = 2;
  shadows.shadowMaxZ = 140;
  shadows.stabilizeCascades = true;
  shadows.lambda = 0.85;
  shadows.usePercentageCloserFiltering = true;
  shadows.filteringQuality = 1;
  shadows.bias = 0.0008;
  shadows.normalBias = 0.03;
  shadows.darkness = 0.4;
  shadows.depthClamp = true;

  const register = (m: AbstractMesh) => {
    if (SKIP.test(m.name) || m.name === "ground1") return;
    m.receiveShadows = true;
    if (!m.name.startsWith("terrain_")) shadows.addShadowCaster(m, false);
  };
  scene.meshes.forEach(register);
  scene.onNewMeshAddedObservable.add(register);

  const pipe = new DefaultRenderingPipeline("fx", true, scene, [camera]);
  pipe.bloomThreshold = 0.9;
  pipe.bloomWeight = 0.35;
  pipe.bloomKernel = 48;
  pipe.bloomScale = 0.5;
  pipe.imageProcessingEnabled = true;
  pipe.imageProcessing.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
  pipe.imageProcessing.exposure = 1.15;
  pipe.imageProcessing.contrast = 1.1;
  pipe.imageProcessing.vignetteEnabled = true;
  pipe.imageProcessing.vignetteWeight = 1.5;

  const baseScaling = engine.getHardwareScalingLevel();
  const settings = loadSettings();
  const gfx: Graphics = {
    settings,
    pipe,
    apply(patch) {
      Object.assign(settings, patch);
      sky.sun.shadowEnabled = settings.shadows;
      if (shadows.mapSize !== settings.shadowRes) shadows.mapSize = settings.shadowRes;
      shadows.numCascades = settings.shadowRes >= 4096 ? 3 : 2;
      pipe.bloomEnabled = settings.bloom;
      pipe.fxaaEnabled = settings.fxaa;
      pipe.imageProcessing.toneMappingEnabled = settings.toneMapping;
      engine.setHardwareScalingLevel(baseScaling / settings.resolution);
      onViewDistance(settings.viewDistance);
      try {
        localStorage.setItem(KEY, JSON.stringify(settings));
      } catch {
        /* storage blocked */
      }
    },
  };
  gfx.apply();
  return gfx;
}
