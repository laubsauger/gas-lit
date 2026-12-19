import * as THREE from 'three';
import { RenderPipeline, WebGPURenderer } from 'three/webgpu';
import { clamp, float, length, mix, pass, screenUV, uniform, vec2, vec3, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';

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
 * Pure Three.js 0.187 WebGPU renderer with TSL RenderPipeline (HDR Bloom +
 * comedic impact-frame invert/flash + gas danger vignette). Zero WebGL fallback.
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
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  await renderer.init();

  const pipeline = new RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  const scenePassColor = scenePass.getTextureNode('output');

  const bloomPass = bloom(scenePassColor, 0.42, 0.32, 0.78);

  const impactFlashUniform = uniform(0);
  const dangerVignetteUniform = uniform(0);
  const scanPulseUniform = uniform(0);

  const centered = screenUV.sub(vec2(0.5, 0.5));
  const distFromCenter = length(centered);
  const baseVignette = clamp(distFromCenter.mul(1.32).sub(0.32), 0.0, 1.0);

  const combined = scenePassColor.add(bloomPass);

  // Subtle crimson/amber danger edge vignette when LEL climbs high
  const dangerTint = vec3(0.95, 0.14, 0.08);
  const scanTint = vec3(0.15, 0.92, 0.85);
  const darkened = combined.rgb.mul(float(1.0).sub(baseVignette.mul(0.34)));
  const withDanger = mix(darkened, dangerTint, baseVignette.mul(dangerVignetteUniform).mul(0.55));
  const withScan = mix(withDanger, scanTint, baseVignette.mul(scanPulseUniform).mul(0.24));

  // Comic high-contrast impact frame on explosion (crisp white/inverted flash punch)
  const inverted = vec3(1.0, 1.0, 1.0).sub(clamp(withScan, 0.0, 1.0));
  const comicFlash = mix(withScan, inverted.mul(1.35).add(vec3(0.22, 0.15, 0.08)), impactFlashUniform);

  pipeline.outputNode = vec4(comicFlash, combined.a);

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
      renderer.dispose();
    },
  };
}
