import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import { color, cos, float, mix, parallaxUV, reflector, sin, smoothstep, texture, time, uv, vec2, vec3 } from 'three/tsl';

export interface MaterialLibrary {
  floor: MeshStandardNodeMaterial;
  wallBody: MeshStandardNodeMaterial;
  wallTop: MeshStandardNodeMaterial;
  wallTrim: MeshStandardNodeMaterial;
  doorSteel: MeshStandardNodeMaterial;
  hazardStripe: MeshStandardNodeMaterial;
  darkMetal: MeshStandardNodeMaterial;
  pipeBrass: MeshStandardNodeMaterial;
  valveRed: MeshStandardNodeMaterial;
  valveGreen: MeshStandardNodeMaterial;
  boilerIron: MeshStandardNodeMaterial;
  flourBurlap: MeshStandardNodeMaterial;
  propaneRed: MeshPhysicalNodeMaterial;
  crateWood: MeshStandardNodeMaterial;
  barrelBlue: MeshStandardNodeMaterial;
  coneOrange: MeshStandardNodeMaterial;
  puddleGas: MeshPhysicalNodeMaterial;
  puddleReflectorTarget: THREE.Object3D;
  rustedSteelTexture: THREE.Texture;
  exitGlow: MeshStandardNodeMaterial;
  goreGloss: MeshPhysicalNodeMaterial;
  boneClean: MeshStandardNodeMaterial;
  charredSoot: MeshStandardNodeMaterial;
  contactShadow: MeshStandardNodeMaterial;
  dispose(): void;
}

function makeCanvasTexture(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  repeatX = 1,
  repeatY = 1,
  srgb = true,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createMaterialLibrary(): MaterialLibrary {
  const textures: THREE.Texture[] = [];
  const texLoader = new THREE.TextureLoader();

  const loadPbrTex = (url: string, repX: number, repY: number, srgb = true): THREE.Texture => {
    const t = texLoader.load(url);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repX, repY);
    t.anisotropy = 16;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    textures.push(t);
    return t;
  };

  // Concept-A/B weathered photorealistic PBR textures!
  const floorPhotoTex = loadPbrTex('./textures/concrete_floor.jpg', 6, 4, true);
  const wallPhotoTex = loadPbrTex('./textures/concrete_wall.jpg', 3, 1, true);
  const rustedSteelTex = loadPbrTex('./textures/rusted_steel.jpg', 1, 1, true);

  // 1. Industrial concrete tile floor with grout lines & subtle grime
  const floorColorTex = makeCanvasTexture(
    512,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = '#333840';
      ctx.fillRect(0, 0, w, h);

      // Subtle concrete grain
      for (let i = 0; i < 4200; i++) {
        const x = (i * 73) % w;
        const y = (i * 197 + Math.floor(i / 7)) % h;
        const v = 42 + ((i * 29) % 24);
        ctx.fillStyle = `rgb(${v},${v + 3},${v + 7})`;
        ctx.fillRect(x, y, 2, 2);
      }

      // Tile seams (4x4 grid)
      ctx.strokeStyle = '#1e2228';
      ctx.lineWidth = 4;
      const step = w / 4;
      for (let i = 0; i <= 4; i++) {
        ctx.beginPath();
        ctx.moveTo(i * step, 0);
        ctx.lineTo(i * step, h);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, i * step);
        ctx.lineTo(w, i * step);
        ctx.stroke();
      }

      // Subtle bevel highlights
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
          ctx.strokeRect(i * step + 3, j * step + 3, step - 6, step - 6);
        }
      }

      // Faint oil stains
      const g = ctx.createRadialGradient(180, 290, 10, 180, 290, 95);
      g.addColorStop(0, 'rgba(18, 22, 16, 0.35)');
      g.addColorStop(1, 'rgba(18, 22, 16, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(80, 190, 200, 200);
    },
    6,
    4,
    true,
  );
  textures.push(floorColorTex);

  // 1b. Matching concrete tile bump/roughness map so matchlight catches real grout & micro-grain!
  const floorBumpTex = makeCanvasTexture(
    512,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = '#c8c8c8';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 3600; i++) {
        const x = (i * 97) % w;
        const y = (i * 211 + Math.floor(i / 5)) % h;
        const v = 165 + ((i * 31) % 60);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(x, y, 2, 2);
      }
      ctx.strokeStyle = '#202020';
      ctx.lineWidth = 6;
      const step = w / 4;
      for (let i = 0; i <= 4; i++) {
        ctx.beginPath();
        ctx.moveTo(i * step, 0);
        ctx.lineTo(i * step, h);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, i * step);
        ctx.lineTo(w, i * step);
        ctx.stroke();
      }
    },
    6,
    4,
    false,
  );
  textures.push(floorBumpTex);

  // 1c. Concrete floor roughness map (matte concrete slabs + damp low-roughness oil spots!)
  const floorRoughTex = makeCanvasTexture(
    512,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = '#c8c8c8'; // ~0.78 roughness base
      ctx.fillRect(0, 0, w, h);
      // Damp glossy grease patches (low roughness = bright specular reflections!)
      const patches = [
        [150, 260, 110],
        [390, 110, 85],
        [90, 420, 75],
      ];
      for (const [px, py, pr] of patches) {
        const g = ctx.createRadialGradient(px, py, 8, px, py, pr);
        g.addColorStop(0, '#2a2a2a');
        g.addColorStop(1, '#c8c8c8');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(px, py, pr, 0, Math.PI * 2);
        ctx.fill();
      }
      // Grout seams stay matte
      ctx.strokeStyle = '#f2f2f2';
      ctx.lineWidth = 5;
      const step = w / 4;
      for (let i = 0; i <= 4; i++) {
        ctx.beginPath();
        ctx.moveTo(i * step, 0);
        ctx.lineTo(i * step, h);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, i * step);
        ctx.lineTo(w, i * step);
        ctx.stroke();
      }
    },
    6,
    4,
    false,
  );
  textures.push(floorRoughTex);

  // 1d. Soft radial contact shadow decal texture for grounding props, barrels & characters!
  const contactShadowTex = makeCanvasTexture(
    128,
    128,
    (ctx, w, h) => {
      const g = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.08, w * 0.5, h * 0.5, w * 0.5);
      g.addColorStop(0, 'rgba(0, 0, 0, 0.78)');
      g.addColorStop(0.58, 'rgba(0, 0, 0, 0.36)');
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    },
    1,
    1,
    false,
  );
  contactShadowTex.wrapS = THREE.ClampToEdgeWrapping;
  contactShadowTex.wrapT = THREE.ClampToEdgeWrapping;
  textures.push(contactShadowTex);

  // 2. Industrial wall paneling with hazard bottom stripe
  const wallTex = makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#4f5764';
      ctx.fillRect(0, 0, w, h);

      // Vertical panel lines
      ctx.strokeStyle = '#39404b';
      ctx.lineWidth = 3;
      for (let x = 0; x < w; x += 64) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }

      // Lower industrial dado band
      ctx.fillStyle = '#383f49';
      ctx.fillRect(0, h * 0.62, w, h * 0.38);

      // Safety yellow accent line
      ctx.fillStyle = '#e6b422';
      ctx.fillRect(0, h * 0.59, w, 8);
    },
    3,
    1,
    true,
  );
  textures.push(wallTex);

  // 3. Bold yellow/black hazard chevrons
  const hazardTex = makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#f2b705';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#181a1f';
      for (let i = -h; i < w + h; i += 44) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i + 22, 0);
        ctx.lineTo(i + 22 - h, h);
        ctx.lineTo(i - h, h);
        ctx.closePath();
        ctx.fill();
      }
    },
    2,
    1,
    true,
  );
  textures.push(hazardTex);

  // 4. Crate wood slats
  const crateTex = makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#8b5e34';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#5c3c1e';
      ctx.lineWidth = 6;
      ctx.strokeRect(4, 4, w - 8, h - 8);
      for (let y = 42; y < h; y += 42) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(14, 14);
      ctx.lineTo(w - 14, h - 14);
      ctx.stroke();
    },
    1,
    1,
    true,
  );
  textures.push(crateTex);

  // 5. Burlap flour sack weave
  const burlapTex = makeCanvasTexture(
    128,
    128,
    (ctx, w, h) => {
      ctx.fillStyle = '#d4c39e';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(130, 108, 72, 0.35)';
      ctx.lineWidth = 2;
      for (let i = 0; i < w; i += 6) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, h);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, i);
        ctx.lineTo(w, i);
        ctx.stroke();
      }
      ctx.fillStyle = '#b03a2e';
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText('FLOUR', 26, 72);
    },
    1,
    1,
    true,
  );
  textures.push(burlapTex);

  // REAL-TIME WEBGPU PLANAR MIRROR REFLECTION (0.35 res scale for smooth high FPS!)
  const puddleReflection = reflector({ resolutionScale: 0.35, bounces: false });
  puddleReflection.target.rotateX(-Math.PI * 0.5);
  puddleReflection.target.position.y = 0.015;

  const puddleGas = new MeshPhysicalNodeMaterial({
    roughness: 0.04,
    metalness: 0.25,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
  });
  const pUv = uv();
  const ripple = sin(pUv.x.mul(7.0).add(time.mul(0.45))).mul(cos(pUv.y.mul(6.5).sub(time.mul(0.35))));
  const oilR = sin(ripple.mul(2.4).add(time.mul(0.25))).mul(0.5).add(0.5);
  const oilG = sin(ripple.mul(2.4).add(time.mul(0.25)).add(1.8)).mul(0.5).add(0.5);
  const oilB = sin(ripple.mul(2.4).add(time.mul(0.25)).add(3.6)).mul(0.5).add(0.5);
  const darkBase = color(0x05070a);
  const subtleOil = vec3(oilR.mul(0.11), oilG.mul(0.13), oilB.mul(0.18));
  const oilBase = mix(darkBase, subtleOil, float(0.08));
  puddleGas.colorNode = mix(oilBase, puddleReflection.rgb, float(0.68));
  puddleGas.emissiveNode = puddleReflection.rgb.mul(0.16);

  // 2-step TSL Parallax Occlusion Mapping (POM) + Concept-A glistening damp concrete patches!
  const floorMat = new MeshStandardNodeMaterial({
    map: floorPhotoTex,
    bumpMap: floorPhotoTex,
    bumpScale: 0.095,
    roughnessMap: floorRoughTex,
    roughness: 0.86,
    metalness: 0.16,
  });
  const fUvRaw = uv();
  const fBaseUv = fUvRaw.mul(vec2(6.0, 4.0));
  const fH1 = texture(floorPhotoTex, fBaseUv).r;
  const fPom1 = parallaxUV(fBaseUv, fH1.sub(0.5).mul(0.032));
  const fH2 = texture(floorPhotoTex, fPom1).r;
  const fPom2 = parallaxUV(fBaseUv, fH2.sub(0.5).mul(0.032));
  const wetWave = sin(fUvRaw.x.mul(17.0).add(cos(fUvRaw.y.mul(13.0)))).mul(cos(fUvRaw.y.mul(15.0).sub(fUvRaw.x.mul(9.0))));
  const wetPatch = smoothstep(float(0.18), float(0.68), wetWave);
  const fColSample = texture(floorPhotoTex, fPom2);
  floorMat.colorNode = mix(fColSample, fColSample.mul(0.72), wetPatch);
  floorMat.roughnessNode = mix(float(0.84), float(0.16), wetPatch);

  // 2-step TSL Parallax Occlusion Mapping + Concept-A damp lower water-stain dado on concrete bunker walls!
  const wallMat = new MeshStandardNodeMaterial({
    map: wallPhotoTex,
    bumpMap: wallPhotoTex,
    bumpScale: 0.085,
    roughness: 0.82,
    metalness: 0.09,
  });
  const wRawUv = uv();
  const wBaseUv = wRawUv.mul(vec2(3.0, 1.0));
  const wH1 = texture(wallPhotoTex, wBaseUv).r;
  const wPom = parallaxUV(wBaseUv, wH1.sub(0.5).mul(0.024));
  const wColSample = texture(wallPhotoTex, wPom);
  const dampDado = float(1.0).sub(smoothstep(float(0.08), float(0.46), wRawUv.y));
  wallMat.colorNode = mix(wColSample, wColSample.mul(vec3(0.54, 0.58, 0.54)), dampDado);
  wallMat.roughnessNode = mix(float(0.86), float(0.38), dampDado);

  const materials = {
    floor: floorMat,
    wallBody: wallMat,
    wallTop: new MeshStandardNodeMaterial({
      map: floorPhotoTex,
      color: 0x3b3d3e,
      roughness: 0.92,
      metalness: 0.08,
    }),
    wallTrim: new MeshStandardNodeMaterial({
      map: rustedSteelTex,
      color: 0x4b5159,
      roughness: 0.62,
      metalness: 0.55,
    }),
    doorSteel: new MeshStandardNodeMaterial({
      map: rustedSteelTex,
      bumpMap: rustedSteelTex,
      bumpScale: 0.04,
      roughness: 0.48,
      metalness: 0.72,
    }),
    hazardStripe: new MeshStandardNodeMaterial({
      map: hazardTex,
      roughness: 0.52,
      metalness: 0.15,
    }),
    darkMetal: new MeshStandardNodeMaterial({
      map: rustedSteelTex,
      color: 0x626a74,
      roughness: 0.46,
      metalness: 0.78,
    }),
    pipeBrass: new MeshStandardNodeMaterial({
      color: 0xc2934b,
      roughness: 0.34,
      metalness: 0.82,
    }),
    valveRed: new MeshStandardNodeMaterial({
      color: 0xe63946,
      emissive: 0x4a0b10,
      emissiveIntensity: 0.6,
      roughness: 0.36,
      metalness: 0.45,
    }),
    valveGreen: new MeshStandardNodeMaterial({
      color: 0x2ec4b6,
      emissive: 0x0b4a42,
      emissiveIntensity: 0.9,
      roughness: 0.32,
      metalness: 0.4,
    }),
    boilerIron: new MeshStandardNodeMaterial({
      color: 0x3b3536,
      roughness: 0.58,
      metalness: 0.72,
    }),
    flourBurlap: new MeshStandardNodeMaterial({
      map: burlapTex,
      roughness: 0.92,
      metalness: 0.02,
    }),
    propaneRed: new MeshPhysicalNodeMaterial({
      color: 0xd92626,
      roughness: 0.25,
      metalness: 0.35,
      clearcoat: 0.85,
      clearcoatRoughness: 0.18,
    }),
    crateWood: new MeshStandardNodeMaterial({
      map: crateTex,
      roughness: 0.84,
      metalness: 0.05,
    }),
    barrelBlue: new MeshStandardNodeMaterial({
      color: 0x2c6e91,
      roughness: 0.44,
      metalness: 0.58,
    }),
    coneOrange: new MeshStandardNodeMaterial({
      color: 0xb84614,
      roughness: 0.62,
      metalness: 0.04,
    }),
    puddleGas,
    exitGlow: new MeshStandardNodeMaterial({
      color: 0x38f28b,
      emissive: 0x28e078,
      emissiveIntensity: 2.0,
      roughness: 0.25,
      metalness: 0.1,
    }),
    goreGloss: new MeshPhysicalNodeMaterial({
      color: 0x9e0b16,
      emissive: 0x2b0205,
      emissiveIntensity: 0.35,
      roughness: 0.12,
      metalness: 0.05,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    }),
    boneClean: new MeshStandardNodeMaterial({
      color: 0xf4eee0,
      roughness: 0.38,
      metalness: 0.05,
    }),
    charredSoot: new MeshStandardNodeMaterial({
      color: 0x171618,
      roughness: 0.94,
      metalness: 0.04,
    }),
    contactShadow: new MeshStandardNodeMaterial({
      map: contactShadowTex,
      color: 0x000000,
      transparent: true,
      opacity: 0.88,
      roughness: 1.0,
      metalness: 0.0,
      depthWrite: false,
    }),
  };

  return {
    ...materials,
    puddleReflectorTarget: puddleReflection.target,
    rustedSteelTexture: rustedSteelTex,
    dispose(): void {
      for (const t of textures) t.dispose();
      Object.values(materials).forEach((m) => m.dispose());
    },
  };
}
