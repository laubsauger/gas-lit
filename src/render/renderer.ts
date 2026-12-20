import * as THREE from 'three';
import { PMREMGenerator, RenderPipeline, WebGPURenderer } from 'three/webgpu';
import {
  clamp,
  dot,
  float,
  length,
  mix,
  pass,
  screenUV,
  step,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export interface ScalarUniform {
  value: number;
}

export interface WebGPUContext {
  renderer: WebGPURenderer;
  pipeline: RenderPipeline;
  impactFlashUniform: ScalarUniform;
  dangerVignetteUniform: ScalarUniform;
  chokeVignetteUniform: ScalarUniform;
  resize(width: number, height: number): void;
  render(): void;
  dispose(): void;
}

/**
 * Lean, high-FPS pure Three.js 0.187 WebGPU renderer:
 *  - Single color scene pass (NO expensive MRT + GTAO + Denoise + DoF stack!)
 *  - Capped 1.25 DPR for locked 60 FPS on Retina displays
 *  - Whisper-subtle PMREM IBL (0.022) so dark rooms stay moody while wet concrete & brass glint
 *  - Disciplined HDR Bloom on flames, arcs & sparks + outer-rim status vignettes + 2-frame comic impact punch
 */
export async function createWebGPUContext(
  canvas: HTMLCanvasElement,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
): Promise<WebGPUContext> {
  if (!('gpu' in navigator) || !navigator.gpu) {
    throw new Error('WebGPU is not supported in this browser. Enable WebGPU (Chrome/Edge/Safari Technology Preview) to run GAS-LIT.');
  }

  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) {
    throw new Error('No WebGPU adapter found on this GPU/driver.');
  }

  const renderer = new WebGPURenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    forceWebGL: false,
  });

  const maxDpr = 1.25;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  await renderer.init();

  // Ultra-subtle PMREM IBL for wet concrete & rusted steel specular glints without washing out dark rooms
  const pmrem = new PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = 0.022;
  pmrem.dispose();

  const pipeline = new RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  const sceneColor = scenePass.getTextureNode('output');

  // Disciplined HDR Bloom strictly on hot flames, electric arcs, sparks & explosions
  const bloomPass = bloom(sceneColor, 0.34, 0.26, 0.85);

  const impactFlashUniform = uniform(0);
  const dangerVignetteUniform = uniform(0);
  const chokeVignetteUniform = uniform(0);

  const centered = screenUV.sub(vec2(0.5, 0.5));
  const distFromCenter = length(centered);
  const baseVignette = clamp(distFromCenter.mul(1.4).sub(0.26), 0.0, 1.0);
  const statusRim = baseVignette.mul(baseVignette).mul(baseVignette);

  const combined = sceneColor.add(bloomPass);

  const dangerTint = vec3(0.95, 0.12, 0.06);
  const chokeTint = vec3(0.32, 0.78, 0.18);
  const darkened = combined.rgb.mul(float(1.0).sub(baseVignette.mul(0.42)));
  const withDanger = mix(darkened, dangerTint, statusRim.mul(dangerVignetteUniform).mul(0.45));
  const withChoke = mix(withDanger, chokeTint, statusRim.mul(chokeVignetteUniform).mul(0.52));

  // Crisp 2-frame B&W/amber comic-ink impact punch
  const luma = dot(clamp(withChoke, 0.0, 1.0), vec3(0.299, 0.587, 0.114));
  const inkBand = step(0.22, luma);
  const comicTone = mix(vec3(0.02, 0.02, 0.03), vec3(1.18, 0.86, 0.38), inkBand);
  const finalRgb = mix(withChoke, comicTone, impactFlashUniform);

  pipeline.outputNode = vec4(finalRgb, combined.a);

  return {
    renderer,
    pipeline,
    impactFlashUniform,
    dangerVignetteUniform,
    chokeVignetteUniform,
    resize(width: number, height: number): void {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
      renderer.setSize(width, height, false);
    },
    render(): void {
      pipeline.render();
    },
    dispose(): void {
      envTex.dispose();
      renderer.dispose();
    },
  };
}
