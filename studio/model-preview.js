import { Application } from 'pixi.js';
import { DirectionalLight, Model3D, View3D } from '@pixi/3d';
import { OrbitCamera } from '@pixi/3d/extras';
import { createModelStream } from '../src/models.ts';

export async function previewModel(host, path, url, reset, active) {
  const stream = createModelStream([{ path, url }]);
  const source = await stream.acquire(path);
  let app, orbit;
  async function dispose() {
    reset.onclick = null;
    orbit?.destroy();
    app?.destroy({ removeView: true }, { children: true });
    stream.release(path);
    await stream.unload(path);
  }
  try {
    if (!active()) return dispose();
    host.replaceChildren();
    const renderer = new Application();
    await renderer.init({ preference: 'webgl', resizeTo: host, backgroundAlpha: 0, antialias: true });
    app = renderer;
    if (!active()) return dispose();
    host.append(app.canvas);
    const view = new View3D({ autoResize: true, environment: { skyColor: 0xe7f4ff, groundColor: 0x918597 } });
    app.stage.addChild(view);
    const model = new Model3D({ source });
    const bounds = model.getLocalBounds();
    const center = bounds.getCenter();
    const scale = 2 / Math.hypot(bounds.width, bounds.height, bounds.depth);
    if (!Number.isFinite(scale)) throw new Error('The scene has no visible geometry.');
    model.scale.set(scale);
    model.position.set(-center.x * scale, -center.y * scale, -center.z * scale);
    const sun = new DirectionalLight({ intensity: 3 });
    sun.rotation.set(-0.7, -0.6, 0);
    view.root.addChild(model, sun);
    view.camera.position.set(1.1, 0.8, 2.5);
    orbit = new OrbitCamera({ view, minDistance: 0.5, maxDistance: 12, enablePan: false });
    reset.onclick = () => orbit.reset();
    return dispose;
  } catch (error) {
    await dispose();
    throw error;
  }
}
