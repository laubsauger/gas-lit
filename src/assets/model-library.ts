import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export type ModelKey =
  | 'worker'
  | 'airlock-door'
  | 'vault-door'
  | 'cage-gate'
  | 'pipe-manifold'
  | 'exhaust-fan'
  | 'oil-drum'
  | 'crate'
  | 'shelf-rack'
  | 'breaker-panel';

const MODEL_FILES: Record<ModelKey, string> = {
  worker: './models/worker.glb',
  'airlock-door': './models/airlock-door.glb',
  'vault-door': './models/vault-door.glb',
  'cage-gate': './models/cage-gate.glb',
  'pipe-manifold': './models/pipe-manifold.glb',
  'exhaust-fan': './models/exhaust-fan.glb',
  'oil-drum': './models/oil-drum.glb',
  crate: './models/crate.glb',
  'shelf-rack': './models/shelf-rack.glb',
  'breaker-panel': './models/breaker-panel.glb',
};

/**
 * Loads all Blender 5.1.2 sculpted .glb assets once at boot and hands out
 * shadow-enabled clones with per-instance material tinting (e.g. coworker suits & hardhats).
 */
export class ModelLibrary {
  private readonly loader = new GLTFLoader();
  private readonly templates = new Map<ModelKey, THREE.Group>();

  async loadAll(rustedSteelTex?: THREE.Texture): Promise<void> {
    const entries = Object.entries(MODEL_FILES) as [ModelKey, string][];
    await Promise.all(
      entries.map(async ([key, url]) => {
        const gltf = await this.loader.loadAsync(url);
        const root = gltf.scene;
        root.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
            // Dress flat Blender steel surfaces with our weathered rusted_steel PBR texture!
            if (rustedSteelTex && obj.material instanceof THREE.MeshStandardMaterial) {
              const name = obj.material.name;
              if (
                name.startsWith('AirlockSteel') ||
                name.startsWith('VaultSteel') ||
                name.startsWith('VaultRust') ||
                name.startsWith('GateSteel') ||
                name.startsWith('RackSteel') ||
                name.startsWith('RustFrame') ||
                name.startsWith('FanHousing') ||
                name.startsWith('PanelSteel')
              ) {
                obj.material.map = rustedSteelTex;
                obj.material.bumpMap = rustedSteelTex;
                obj.material.bumpScale = 0.035;
                obj.material.needsUpdate = true;
              }
            }
          }
        });
        this.templates.set(key, root);
      }),
    );
  }

  clone(key: ModelKey): THREE.Group {
    const tpl = this.templates.get(key);
    if (!tpl) {
      return new THREE.Group();
    }
    const copy = tpl.clone(true);
    copy.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    return copy;
  }

  /**
   * Clones the sculpted Blender worker with unique cloned Suit & Hardhat materials
   * so each OSHA coworker has their own color & can fade cleanly in Soot Ghost mode.
   */
  cloneWorker(suitHex: number, hatHex: number): {
    root: THREE.Group;
    tintableMaterials: THREE.MeshStandardMaterial[];
  } {
    const root = this.clone('worker');
    const tintableMaterials: THREE.MeshStandardMaterial[] = [];

    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mat = obj.material;
      if (mat instanceof THREE.MeshStandardMaterial) {
        const clonedMat = mat.clone();
        if (clonedMat.name.startsWith('Suit')) {
          clonedMat.color.setHex(suitHex);
        } else if (clonedMat.name.startsWith('Hardhat')) {
          clonedMat.color.setHex(hatHex);
        } else if (clonedMat.name.startsWith('HiVis')) {
          // Kill dark-room glow so workers don't look weirdly emissive in pitch blackness!
          clonedMat.emissiveIntensity = 0.03;
        }
        obj.material = clonedMat;
        tintableMaterials.push(clonedMat);
      }
    });

    return { root, tintableMaterials };
  }
}
