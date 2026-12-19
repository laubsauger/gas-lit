import './style.css';
import { TinderGame } from './game/game';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const hudRoot = document.getElementById('hud-root') as HTMLElement | null;
  if (!canvas || !hudRoot) {
    throw new Error('Missing #game-canvas or #hud-root mount elements');
  }

  const game = new TinderGame(canvas, hudRoot);
  await game.init();
}

void bootstrap().catch((err) => {
  console.error('[GAS-LIT] Failed to boot WebGPU game:', err);
});
