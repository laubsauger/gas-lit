import * as THREE from 'three';
import { PMREMGenerator, RenderPipeline, WebGPURenderer } from 'three/webgpu';
import {
  clamp,
  dot,
  float,
  length,
  mix,
  mrt,
  nodeObject,
  normalView,
  output,
  pass,
  screenUV,
  step,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { denoise } from 'three/addons/tsl/display/DenoiseNode.js';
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
 *  - Real-time WebGPU Ground-Truth Ambient Occlusion (GTAO) from MRT normalView + depth
 *  - Ultra-subtle PMREM IBL (0.028) for glossy wet speculars WITHOUT washing out darkness!
 *  - HDR Bloom + 2-frame B&W/amber comic-ink blast impact flash + danger vignette.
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
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  await renderer.init();

  // Whisper-subtle PMREM IBL: lets clearcoat gasoline puddles, wet blood & brass pipes
  // catch realistic specular reflections while keeping unlit rooms genuinely PITCH DARK!
  const pmrem = new PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = 0.028;
  pmrem.dispose();

  const pipeline = new RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  scenePass.setMRT(mrt({ output, normal: normalView }));

  const scenePassColor = scenePass.getTextureNode('output');
  const scenePassNormal = scenePass.getTextureNode('normal');
  const scenePassDepth = scenePass.getTextureNode('depth');

  // Real-time WebGPU GTAO + Denoise (eliminates patchy wall noise while keeping crisp crevice AO!)
  const aoPass = ao(scenePassDepth, scenePassNormal, camera);
  aoPass.resolutionScale = 0.5;
  aoPass.radius.value = 0.65;
  aoPass.scale.value = 1.15;
  aoPass.thickness.value = 1.0;
  aoPass.samples.value = 16;

  const denoisePass = denoise(aoPass.getTextureNode(), scenePassDepth, scenePassNormal, camera);
  denoisePass.radius.value = 4;
  denoisePass.lumaPhi.value = 5;
  denoisePass.depthPhi.value = 4;
  denoisePass.normalPhi.value = 4;

  const aoFactor = (nodeObject(denoisePass) as unknown as { r: ReturnType<typeof float> }).r;
  const occludedColor = vec4(scenePassColor.rgb.mul(mix(float(0.42), float(1.0), aoFactor)), scenePassColor.a);

  const bloomPass = bloom(occludedColor, 0.42, 0.32, 0.76);

  const impactFlashUniform = uniform(0);
  const dangerVignetteUniform = uniform(0);
  const scanPulseUniform = uniform(0);

  const centered = screenUV.sub(vec2(0.5, 0.5));
  const distFromCenter = length(centered);
  const baseVignette = clamp(distFromCenter.mul(1.38).sub(0.28), 0.0, 1.0);

  const combined = occludedColor.add(bloomPass);

  const dangerTint = vec3(0.95, 0.12, 0.08);
  const scanTint = vec3(0.12, 0.92, 0.88);
  const darkened = combined.rgb.mul(float(1.0).sub(baseVignette.mul(0.42)));
  const withDanger = mix(darkened, dangerTint, baseVignette.mul(dangerVignetteUniform).mul(0.6));
  const withScan = mix(withDanger, scanTint, baseVignette.mul(scanPulseUniform).mul(0.2));

  // Crisp 2-frame B&W/amber comic-ink impact punch
  const luma = dot(clamp(withScan, 0.0, 1.0), vec3(0.299, 0.587, 0.114));
  const inkBand = step(0.22, luma);
  const comicTone = mix(vec3(0.02, 0.02, 0.03), vec3(1.18, 0.86, 0.38), inkBand);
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
