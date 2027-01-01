import { studioMiddleware } from './scripts/studio.mjs';
import { readFileSync, statSync } from 'node:fs';
import { basename, resolve, extname } from 'node:path';
import { defaultClientConditions, defineConfig, loadEnv, type Plugin } from 'vite';
import { prepareAssets, scanAssets } from './scripts/game-assets.mjs';
import { addressablesSettings, loadAddressablesSettings, saveAddressablesSettings } from './scripts/addressables-settings.mjs';
import { gzipPreview } from './scripts/gzip-preview.mjs';
import { compressDecoders } from './scripts/atlases.mjs';
import { groupFor, groups } from './src/addressableGroups';
import { requiredStartupAssets } from './src/assetLoadPlan';

// skipExtensionImports disables both automatic presets at runtime. Rollup still
// emits their dynamic chunks unless we exclude these two edges at build time.
const explicitPixiExtensions: Plugin = {
  name: 'explicit-pixi-extensions',
  apply: 'build',
  resolveDynamicImport(source, importer) {
    if ((source === './browserAll.mjs' && importer.endsWith('/pixi.js/lib/environment-browser/browserExt.mjs'))
      || (source === './webworkerAll.mjs' && importer.endsWith('/pixi.js/lib/environment-webworker/webworkerExt.mjs'))) {
      return '\0pixi-auto-extensions';
    }
  },
  load(id) {
    if (id === '\0pixi-auto-extensions') return 'export {};';
  },
};

// One metadata module even in dev. Registering 183 URLs should not request 183 modules.
function assetCatalog(mode: string): Plugin {
  const id = 'virtual:game-assets';
  const env = loadEnv(mode, process.cwd(), 'VITE_ADDRESSABLES_');
  const settingsPath = resolve('.addressables.local.json');
  const settingsEndpoint = '/__addressables/settings';
  let settings = loadAddressablesSettings(settingsPath, env);
  let build = false;
  return {
    name: 'game-assets',
    configResolved(config) { build = config.command === 'build'; },
    resolveId(source) { if (source === id) return '\0' + id; },
    load(source) {
      if (source !== '\0' + id) return;
      const remote = new Set<string>(settings.remoteGroups);
      const url = (file: string, name = basename(file)) => {
        if (!build) return 'import.meta.env.BASE_URL + ' + JSON.stringify(file.split(/[\\/]/).map(encodeURIComponent).join('/'));
        const ref = this.emitFile({ type: 'asset', name, source: readFileSync(file) });
        return 'import.meta.ROLLUP_FILE_URL_' + ref;
      };
      const sources = scanAssets(mode, (file: string) => this.addWatchFile(resolve(file)));
      const soundIds = sources.filter(source => source.audio)
        .map(source => source.name.slice(0, -source.format.length));
      const required = new Set(requiredStartupAssets(soundIds).map(groupFor));
      const formats = new Set(sources.map(source => source.format));
      // Inspect original KTX2 headers even for remote groups to select the decoder.
      const prepared = prepareAssets(sources.filter(source => !remote.has(source.group)
        || (source.format === '.ktx2' && !source.encode)), warning => this.warn(warning));
      const { frames, fullDecoder: needsFullDecoder } = prepared;
      const entries = prepared.entries.filter(entry => !remote.has(entry.group));
      const catalogs = [...remote].map(group => ({
        paths: sources.filter(source => source.group === group).map(source => source.name),
        group, mode, required: required.has(group), fullDecoder: needsFullDecoder,
        url: `${settings.url}/${mode}/${group}/catalog.json`,
      }));
      let setup = "import { textureLoader } from '@pixi-stream/gpu-texture-budget/texture-loader';";
      const parsers: string[] = [];
      if (['.png', '.jpg', '.webp', '.avif'].some(ext => formats.has(ext))) {
        if (mode === 'ktx2-flac') {
          setup += "import { rasterAtlas } from '/src/rasterAtlas.ts';";
        }
        parsers.push('loadTextures');
      }
      if (formats.has('.ktx')) parsers.push('loadKTX');
      if (needsFullDecoder) parsers.push('loadKTX2');
      if (parsers.length) setup += `import { ${parsers.join(',')} } from 'pixi.js';`;
      if (mode === 'ktx2-flac' && parsers.includes('loadTextures')) parsers.unshift('rasterAtlas');
      if (formats.has('.ktx2')) {
        compressDecoders();
        setup += "import { compactKtx2 } from '/src/loadKtx2.ts';";
        if (needsFullDecoder) {
          // A remote group or Studio bundle may still contain compact atlas frames.
          parsers.unshift("{...compactKtx2,id:'atlas',test:url=>url.includes('.ktx2#')}");
        } else parsers.push('compactKtx2');
        if (build) {
          const notices = ['src/vendor/uastc/NOTICE.md', 'src/vendor/uastc/license.md', 'node_modules/fzstd/LICENSE']
            .map(path => readFileSync(path, 'utf8'));
          this.emitFile({ type: 'asset', fileName: 'assets/decoder-licenses.txt', source: notices.join('\n\n') });
        }
      }
      if (needsFullDecoder) {
        const transcoder = (ext: string) => url('node_modules/pixi.js/transcoders/ktx/libktx.' + ext);
        setup += `import {setKTXTranscoderPath} from 'pixi.js';
          setKTXTranscoderPath({jsUrl:${transcoder('js')}, wasmUrl:${transcoder('wasm')}});`;
      }
      setup += `textureLoader.parsers.splice(0, textureLoader.parsers.length, ${parsers.join(',')});`;
      const strips = new Map<string, number>();
      const catalog = entries.map(({ name, file, bytes, resolution = 1 }) => {
        const frame = frames.get(name);
        if (!frame) {
          return `{path:${JSON.stringify(name)},url:${url(file, basename(name))},bytes:${bytes},resolution:${resolution},fileBytes:${statSync(file).size}}`;
        }
        if (!strips.has(frame.file)) strips.set(frame.file, strips.size);
        return `sprite(${JSON.stringify(name)},${strips.get(frame.file)},${frame.y},${frame.width},${frame.height},${frame.x ?? 0},${resolution})`;
      });
      if (strips.size) {
        const files = [...strips.keys()].map((file, i) => `[${url(file, 'strip-' + i + extname(file))},${statSync(file).size}]`);
        setup += `const strips = [${files.join(',')}];
          function sprite(path, index, y, w, h, x, resolution) {
            const [url, fileBytes] = strips[index];
            return { path, url: url + '#' + (x ? [y,w,h,x] : [y,w,h]).join(','), bytes: w*h*4, resolution, fileBytes };
          }`;
      }
      const label = [...formats].map(ext => ext.slice(1).toUpperCase()).join(' + ');
      return {
        code: setup + `export const assetLabel = ${JSON.stringify(label)};` + `export const remote = ${catalogs.length ? JSON.stringify(catalogs) : 'undefined'};
          export const soundIds = ${JSON.stringify(soundIds)};
          export const fullDecoder = ${needsFullDecoder};
          export const assetMode = ${JSON.stringify(mode)};
          export const settingsEditor = ${build ? 'undefined' : JSON.stringify({
            endpoint: settingsEndpoint, url: settings.url, fromEnvironment: settings.fromEnvironment,
          })};
          export default [${catalog.join(',')}];`,
        meta: { gameTextures: entries.filter(({ name }) => /\.(png|jpg|webp|avif|ktx2?)$/.test(name)).length },
      };
    },
    transformIndexHtml(html, context) {
      return context.server && context.path !== '/studio.html'
        ? html.replace('Kenney Brick Pack</a>', 'Kenney Brick Pack</a> · <a href="/studio.html">Asset Studio</a>')
        : html;
    },
    configureServer(server) {
      server.middlewares.use('/__studio', studioMiddleware(() => {
        const catalog = server.moduleGraph.getModuleById('\0' + id);
        if (catalog) server.moduleGraph.invalidateModule(catalog);
      }, () => settings.remoteGroups));
      server.middlewares.use(settingsEndpoint, async (request, response) => {
        const reply = (status: number, error?: string) => {
          response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          response.end(JSON.stringify(error ? { error } : {}));
        };
        const host = request.headers.host ?? '';
        const origin = request.headers.origin;
        if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)
          || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress ?? '')
          || !origin || !['http://' + host, 'https://' + host].includes(origin)) {
          return reply(403, 'Open the editor from the local development server.');
        }
        if (request.method !== 'POST' || request.headers['content-type'] !== 'application/json') {
          return reply(405, 'Send settings as a JSON POST request.');
        }
        if (settings.fromEnvironment) return reply(409, 'Vite environment variables override the editor.');
        const length = Number(request.headers['content-length']);
        if (!Number.isInteger(length) || length < 1 || length > 8192) return reply(413, 'Invalid settings payload size.');

        let nextSettings;
        try {
          let body = '';
          request.setEncoding('utf8');
          for await (const part of request) body += part;
          const { remoteGroups, url } = JSON.parse(body);
          nextSettings = addressablesSettings(remoteGroups, url);
        } catch (error) {
          return reply(400, error instanceof Error ? error.message : 'Invalid Addressables settings.');
        }

        try {
          saveAddressablesSettings(settingsPath, nextSettings);
          settings = { ...nextSettings, fromEnvironment: false };
          const catalog = server.moduleGraph.getModuleById('\0' + id);
          if (catalog) server.moduleGraph.invalidateModule(catalog);
          reply(200);
        } catch (error) {
          server.config.logger.error(String(error));
          reply(500, 'Could not save Addressables settings.');
        }
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((request, response, next) => {
        if (/-[\w-]{8}\.(png|jpg|webp|avif|ktx2?|glb|mp3|wav|flac|js|css|wasm|zst)$/i.test(request.url?.split('?')[0] ?? '')) {
          response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
        next();
      });
      server.middlewares.use(gzipPreview(mode, server.config.build.outDir));
    },
  };
}

export default defineConfig(({ mode }) => ({
  base: './',
  resolve: { conditions: ['pixi-stream-textures', ...defaultClientConditions] },
  optimizeDeps: { include: ['fzstd', '@pixi/3d', '@pixi/3d/extras', 'mediabunny'] },
  plugins: [assetCatalog(mode), explicitPixiExtensions],
  build: {
    outDir: mode === 'png-mp3' ? '.build/png-mp3' : 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 0,
  },
}));
