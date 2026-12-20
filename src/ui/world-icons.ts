import * as THREE from 'three';
import { SpriteNodeMaterial } from 'three/webgpu';
import type { FluidSolver } from '../sim/fluid-solver';
import type { HazardSystem } from '../sim/hazards';

export type IconKind = 'choke' | 'ignite' | 'fan' | 'spark' | 'leak';

/**
 * Crisp Jackbox-style illustrated world-space diegetic iconography!
 * Floating comic badges anchored cleanly above characters & hazards so every state
 * ("I'm choking!", "Match about to ignite!", "Fan sucking gas!", "Live sparks!")
 * reads in half a second with zero HUD hunting.
 */
export class WorldIconsSystem {
  readonly group = new THREE.Group();

  private readonly textures = new Map<IconKind, THREE.CanvasTexture>();
  private readonly materials = new Map<IconKind, SpriteNodeMaterial>();

  private readonly playerStatusSprite: THREE.Sprite;
  private readonly hazardSprites: { sprite: THREE.Sprite; kind: IconKind; x: number; z: number; index: number }[] = [];

  constructor() {
    this.buildIcon('choke', this.drawChokeIcon);
    this.buildIcon('ignite', this.drawIgniteIcon);
    this.buildIcon('fan', this.drawFanIcon);
    this.buildIcon('spark', this.drawSparkIcon);
    this.buildIcon('leak', this.drawLeakIcon);

    this.playerStatusSprite = new THREE.Sprite(this.materials.get('choke'));
    this.playerStatusSprite.scale.set(0.95, 0.95, 1);
    this.playerStatusSprite.visible = false;
    this.playerStatusSprite.renderOrder = 30;
    this.group.add(this.playerStatusSprite);
  }

  private buildIcon(kind: IconKind, draw: (ctx: CanvasRenderingContext2D, s: number) => void): void {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (ctx) draw(ctx, 256);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;

    const mat = new SpriteNodeMaterial({
      map: tex,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.textures.set(kind, tex);
    this.materials.set(kind, mat);
  }

  private drawBadgeCircle(ctx: CanvasRenderingContext2D, s: number, fill: string, stroke: string): void {
    const r = s * 0.42;
    ctx.save();
    ctx.beginPath();
    ctx.arc(s * 0.5, s * 0.5, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 14;
    ctx.strokeStyle = stroke;
    ctx.stroke();
    ctx.restore();
  }

  private drawChokeIcon = (ctx: CanvasRenderingContext2D, s: number): void => {
    this.drawBadgeCircle(ctx, s, 'rgba(18, 34, 18, 0.94)', '#76f235');
    // Expressive cartoon coughing skull / toxic gas cloud icon!
    ctx.fillStyle = '#9cf542';
    ctx.beginPath();
    ctx.arc(s * 0.5, s * 0.44, 52, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(s * 0.37, s * 0.56, s * 0.26, 36);
    // Big X eyes
    ctx.strokeStyle = '#122212';
    ctx.lineWidth = 12;
    ctx.lineCap = 'round';
    for (const ex of [s * 0.4, s * 0.6]) {
      ctx.beginPath();
      ctx.moveTo(ex - 12, s * 0.38);
      ctx.lineTo(ex + 12, s * 0.48);
      ctx.moveTo(ex + 12, s * 0.38);
      ctx.lineTo(ex - 12, s * 0.48);
      ctx.stroke();
    }
    // Choke wavy fumes text
    ctx.fillStyle = '#122212';
    ctx.fillRect(s * 0.42, s * 0.62, 10, 22);
    ctx.fillRect(s * 0.54, s * 0.62, 10, 22);
  };

  private drawIgniteIcon = (ctx: CanvasRenderingContext2D, s: number): void => {
    this.drawBadgeCircle(ctx, s, 'rgba(42, 10, 12, 0.95)', '#ff334b');
    // Comic starburst + exclamation!
    ctx.fillStyle = '#ffcf40';
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const r = i % 2 === 0 ? 78 : 44;
      const x = s * 0.5 + Math.cos(a) * r;
      const y = s * 0.5 + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#1c0608';
    ctx.font = '900 112px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('!', s * 0.5, s * 0.54);
  };

  private drawFanIcon = (ctx: CanvasRenderingContext2D, s: number): void => {
    this.drawBadgeCircle(ctx, s, 'rgba(10, 28, 34, 0.88)', '#38f28b');
    ctx.strokeStyle = '#67f9b0';
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    // Swirling vacuum airflow arcs
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3;
      ctx.beginPath();
      ctx.arc(s * 0.5 + Math.cos(a) * 24, s * 0.5 + Math.sin(a) * 24, 30, a, a + Math.PI * 1.15);
      ctx.stroke();
    }
  };

  private drawSparkIcon = (ctx: CanvasRenderingContext2D, s: number): void => {
    this.drawBadgeCircle(ctx, s, 'rgba(14, 24, 38, 0.9)', '#38d9ff');
    // Bold comic lightning bolt
    ctx.fillStyle = '#ffe047';
    ctx.beginPath();
    ctx.moveTo(s * 0.56, s * 0.22);
    ctx.lineTo(s * 0.34, s * 0.54);
    ctx.lineTo(s * 0.5, s * 0.54);
    ctx.lineTo(s * 0.42, s * 0.8);
    ctx.lineTo(s * 0.68, s * 0.45);
    ctx.lineTo(s * 0.52, s * 0.45);
    ctx.closePath();
    ctx.fill();
  };

  private drawLeakIcon = (ctx: CanvasRenderingContext2D, s: number): void => {
    this.drawBadgeCircle(ctx, s, 'rgba(34, 24, 10, 0.88)', '#f4b91a');
    // Flame-drop hazard symbol
    ctx.fillStyle = '#f4b91a';
    ctx.beginPath();
    ctx.moveTo(s * 0.5, s * 0.24);
    ctx.quadraticCurveTo(s * 0.74, s * 0.56, s * 0.5, s * 0.78);
    ctx.quadraticCurveTo(s * 0.26, s * 0.56, s * 0.5, s * 0.24);
    ctx.fill();
  };

  rebuildForLevel(hazards: HazardSystem): void {
    for (const hs of this.hazardSprites) {
      this.group.remove(hs.sprite);
    }
    this.hazardSprites.length = 0;

    hazards.fans.forEach((f, idx) => {
      const sp = new THREE.Sprite(this.materials.get('fan'));
      sp.scale.set(0.62, 0.62, 1);
      sp.position.set(f.def.x, 2.35, f.def.z);
      sp.renderOrder = 28;
      this.group.add(sp);
      this.hazardSprites.push({ sprite: sp, kind: 'fan', x: f.def.x, z: f.def.z, index: idx });
    });

    hazards.breakers.forEach((b, idx) => {
      const sp = new THREE.Sprite(this.materials.get('spark'));
      sp.scale.set(0.58, 0.58, 1);
      sp.position.set(b.def.x, 2.15, b.def.z);
      sp.renderOrder = 28;
      this.group.add(sp);
      this.hazardSprites.push({ sprite: sp, kind: 'spark', x: b.def.x, z: b.def.z, index: idx });
    });

    hazards.leaks.forEach((l, idx) => {
      const sp = new THREE.Sprite(this.materials.get('leak'));
      sp.scale.set(0.54, 0.54, 1);
      sp.position.set(l.def.x, 1.95, l.def.z);
      sp.renderOrder = 28;
      this.group.add(sp);
      this.hazardSprites.push({ sprite: sp, kind: 'leak', x: l.def.x, z: l.def.z, index: idx });
    });
  }

  update(
    elapsed: number,
    playerX: number,
    playerZ: number,
    playerAlive: boolean,
    chokeFactor: number,
    ignitionCharge: number,
    hazards: HazardSystem,
    fluid: FluidSolver,
  ): void {
    // 1. Player immediate diegetic status icon (Clutch Ignition `!` takes priority, then Choking Skull!)
    if (playerAlive && ignitionCharge > 0.08) {
      this.playerStatusSprite.material = this.materials.get('ignite')!;
      this.playerStatusSprite.visible = true;
      const pulse = 0.85 + Math.sin(elapsed * 26) * 0.22 + ignitionCharge * 0.35;
      this.playerStatusSprite.scale.set(pulse, pulse, 1);
      this.playerStatusSprite.position.set(playerX, 2.25 + Math.sin(elapsed * 18) * 0.08, playerZ);
    } else if (playerAlive && chokeFactor > 0.12) {
      this.playerStatusSprite.material = this.materials.get('choke')!;
      this.playerStatusSprite.visible = true;
      const pulse = 0.72 + chokeFactor * 0.48 + Math.sin(elapsed * 12) * 0.12;
      this.playerStatusSprite.scale.set(pulse, pulse, 1);
      this.playerStatusSprite.position.set(playerX, 2.2 + Math.sin(elapsed * 7) * 0.09, playerZ);
    } else {
      this.playerStatusSprite.visible = false;
    }

    // 2. Active hazard icons (strictly hidden behind unopened closed rooms!)
    for (const hs of this.hazardSprites) {
      const open = fluid.isWorldPointVisible(hs.x, hs.z);
      let active = false;
      if (hs.kind === 'fan') {
        active = open && Boolean(hazards.fans[hs.index]?.on);
      } else if (hs.kind === 'spark') {
        active = open && Boolean(hazards.breakers[hs.index]?.sparking);
      } else if (hs.kind === 'leak') {
        active = open && (hazards.leaks[hs.index]?.shutoffRemainingSec ?? 1) <= 0;
      }

      hs.sprite.visible = active;
      if (active) {
        const bob = Math.sin(elapsed * 4.5 + hs.index * 1.7) * 0.09;
        hs.sprite.position.y = (hs.kind === 'fan' ? 2.3 : hs.kind === 'spark' ? 2.1 : 1.9) + bob;
      }
    }
  }

  dispose(): void {
    this.textures.forEach((t) => t.dispose());
    this.materials.forEach((m) => m.dispose());
  }
}
