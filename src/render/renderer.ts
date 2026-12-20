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
  perspectiveDepthToViewZ,
  screenUV,
  step,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { denoise } from 'three/addons/tsl/display/DenoiseNode.js';
import { dof } from 'three/addons/tsl/display/DepthOfFieldNode.js';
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
  scanPulseUniform: ScalarUniform;
  focusDistanceUniform: ScalarUniform;
  resize(width: number, height: number): void;
  render(): void;
  dispose(): void;
}

/**
 * Pure Three.js 0.187 WebGPU renderer:
 *  - Fast denoised WebGPU GTAO (8 samples + edge-preserving denoise = zero patchiness, high FPS)
 *  - Subtle Diorama Tilt-Shift Depth of Field (DepthOfFieldNode focused on the play plane!)
 *  - Whisper-subtle PMREM IBL (0.018) so rooms stay genuinely dark while wet surfaces glint
 *  - HDR Bloom + 2-frame B&W/amber comic-ink impact punch + separate crimson danger & toxic-green choke vignettes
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

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  await renderer.init();

  // Ultra-subtle PMREM IBL (0.018) for wet specular glints without brightening dark rooms
  const pmrem = new PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = 0.018;
  pmrem.dispose();

  const pipeline = new RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  scenePass.setMRT(mrt({ output, normal: normalView }));

  const scenePassColor = scenePass.getTextureNode('output');
  const scenePassNormal = scenePass.getTextureNode('normal');
  const scenePassDepth = scenePass.getTextureNode('depth');

  // 1. Fast edge-preserving denoised WebGPU GTAO
  const aoPass = ao(scenePassDepth, scenePassNormal, camera);
  aoPass.resolutionScale = 0.5;
  aoPass.radius.value = 0.6;
  aoPass.scale.value = 1.15;
  aoPass.thickness.value = 0.95;
  aoPass.samples.value = 8;

  const denoisePass = denoise(aoPass.getTextureNode(), scenePassDepth, scenePassNormal, camera);
  denoisePass.radius.value = 3;
  denoisePass.lumaPhi.value = 5;
  denoisePass.depthPhi.value = 4;
  denoisePass.normalPhi.value = 4;

  const aoFactor = (nodeObject(denoisePass) as unknown as { r: ReturnType<typeof float> }).r;
  const occludedColor = vec4(scenePassColor.rgb.mul(mix(float(0.38), float(1.0), aoFactor)), scenePassColor.a);

  // 2. Subtle Diorama Tilt-Shift Depth of Field (keeps player & active room razor sharp, softly blurs edges!)
  const focusDistanceUniform = uniform(18.6);
  const viewZ = perspectiveDepthToViewZ(scenePassDepth, float(camera.near), float(camera.far));
  const dofPass = nodeObject(
    dof(occludedColor, viewZ, focusDistanceUniform, float(9.5), float(1.65)),
  ) as unknown as typeof occludedColor;

  // 3. Disciplined HDR Bloom on flames, sparks & arc flashes
  const bloomPass = bloom(dofPass, 0.36, 0.28, 0.82);

  const impactFlashUniform = uniform(0);
  const dangerVignetteUniform = uniform(0);
  const chokeVignetteUniform = uniform(0);
  const scanPulseUniform = uniform(0);

  const centered = screenUV.sub(vec2(0.5, 0.5));
  const distFromCenter = length(centered);
  const baseVignette = clamp(distFromCenter.mul(1.42).sub(0.26), 0.0, 1.0);

  const combined = dofPass.add(bloomPass);

  const dangerTint = vec3(0.95, 0.12, 0.06);
  const chokeTint = vec3(0.28, 0.72, 0.16);
  const scanTint = vec3(0.12, 0.92, 0.88);
  const darkened = combined.rgb.mul(float(1.0).sub(baseVignette.mul(0.46)));
  const withDanger = mix(darkened, dangerTint, baseVignette.mul(dangerVignetteUniform).mul(0.58));
  const withChoke = mix(withDanger, chokeTint, baseVignette.mul(chokeVignetteUniform).mul(0.68));
  const withScan = mix(withChoke, scanTint, baseVignette.mul(scanPulseUniform).mul(0.18));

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
    chokeVignetteUniform,
    scanPulseUniform,
    focusDistanceUniform,
    resize(width: number, height: number): void {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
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
