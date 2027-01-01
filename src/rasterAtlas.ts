import { createTexture, ExtensionType, ImageSource, type LoaderParser, type Texture } from 'pixi.js';

const pending = new Map<string, Promise<Blob>>();

export const rasterAtlas: LoaderParser<Texture> = {
  id: 'rasterAtlas',
  extension: { type: ExtensionType.LoadParser, name: 'rasterAtlas' },
  test: url => /\.(png|jpg|webp|avif)#\d+,\d+,\d+(,\d+)?$/i.test(url),
  async load(url, asset, loader) {
    const [file, fragment] = url.split(/#(?=\d+,)/);
    const [y, width, height, x = 0] = fragment.split(',').map(Number);
    if (width < 1 || height < 1 || x + width > 4096 || y + height > 4096) throw new Error('Invalid raster frame');
    let request = pending.get(file);
    if (!request) {
      request = fetch(file).then(response => {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.blob();
      }).finally(() => pending.delete(file));
      pending.set(file, request);
    }
    const resource = await createImageBitmap(await request, x, y, width, height);
    return createTexture(new ImageSource({ ...asset?.data, resource }), loader!, url);
  },
  unload(texture) { texture.destroy(true); },
};
