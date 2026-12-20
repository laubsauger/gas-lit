import * as THREE from 'three';
import { PMREMGenerator, RenderPipeline, WebGPURenderer } from 'three/webgpu';
import { clamp, dot, float, length, mix, pass, screenUV, step, uniform, vec2, vec3, vec4 } from 'three/tsl';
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
  scanPulseUniform: ScalarUniform;
  resize(width: number, height: number): void;
  render(): void;
  dispose(): void;
}

/**
 * Pure Three.js 0.187 WebGPU renderer with:
 *  - Subtle dark-warehouse PMREM RoomEnvironment IBL so wet blood, brass, steel & gasoline
 *    actually reflect crisp highlights!
 *  - TSL RenderPipeline with HDR Bloom + high-contrast 2-frame B&W/amber comic-ink impact punch
 *    (replacing raw RGB inversion) + danger/choke vignette.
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

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  await renderer.init();

  // Subtle dark-industrial PMREM IBL for realistic specular reflections on metal, puddles & gore
  const pmrem = new PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = 0.22;
  pmrem.dispose();

  const pipeline = new RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  const scenePassColor = scenePass.getTextureNode('output');

  const bloomPass = bloom(scenePassColor, 0.45, 0.34, 0.72);

  const impactFlashUniform = uniform(0);
  const dangerVignetteUniform = uniform(0);
  const scanPulseUniform = uniform(0);

  const centered = screenUV.sub(vec2(0.5, 0.5));
  const distFromCenter = length(centered);
  const baseVignette = clamp(distFromCenter.mul(1.36).sub(0.3), 0.0, 1.0);

  const combined = scenePassColor.add(bloomPass);

  const dangerTint = vec3(0.95, 0.12, 0.08);
  const scanTint = vec3(0.12, 0.92, 0.88);
  const darkened = combined.rgb.mul(float(1.0).sub(baseVignette.mul(0.36)));
  const withDanger = mix(darkened, dangerTint, baseVignette.mul(dangerVignetteUniform).mul(0.6));
  const withScan = mix(withDanger, scanTint, baseVignette.mul(scanPulseUniform).mul(0.22));

  // Crisp Jackbox / anime 2-frame high-contrast comic-ink impact frame (stark ink black + hot amber-white!)
  const luma = dot(clamp(withScan, 0.0, 1.0), vec3(0.299, 0.587, 0.114));
  const inkBand = step(0.24, luma);
  const comicTone = mix(vec3(0.03, 0.02, 0.04), vec3(1.15, 0.88, 0.42), inkBand);
  const finalRgb = mix(withScan, comicTone, impactFlashUniform);

  pipeline.outputNode = vec4(finalRgb, combined.a);

  return {
    renderer,
    pipeline,
    impactFlashUniform,
    dangerVignetteUniform,
    scanPulseUniform,
    resize(width: number, height: number): void {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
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
