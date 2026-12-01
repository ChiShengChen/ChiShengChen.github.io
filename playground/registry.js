// Lazy mode loaders. Imported by mode-controller.js only after a visitor opts into a mode,
// so nothing here (or below it) is fetched on the default academic view.
export { createHost } from './core/host.js';

const LOADERS = {
  neural: () => import('./modes/neural.js'),
  quantum: () => import('./modes/quantum.js'),
  dynamics: () => import('./modes/dynamics.js'),
  thermal: () => import('./modes/thermal.js'),
  latent: () => import('./modes/latent.js'),
};

export const ORDER = Object.keys(LOADERS);

export async function load(id) {
  const loader = LOADERS[id];
  if (!loader) throw new Error(`Unknown mode: ${id}`);
  return (await loader()).default;
}
