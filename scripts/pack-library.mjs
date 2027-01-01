import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import ts from 'typescript';

const output = resolve(process.env.PIXI_STREAM_PACK_DIR ?? '.build/library');
const staging = mkdtempSync(join(tmpdir(), 'pixi-stream-pack-'));

function relocateTargets(target, directory) {
  if (typeof target === 'string') return `${directory}/${target.slice(2)}`;
  return Object.fromEntries(Object.entries(target)
    .map(([condition, path]) => [condition, relocateTargets(path, directory)]));
}

try {
  const source = 'packages/asset-loader';
  const manifest = await Bun.file(join(source, 'package.json')).json();
  for (const file of manifest.files) {
    cpSync(join(source, file), join(staging, file), { recursive: true });
  }
  const aliases = new Map();
  const imports = { ...manifest.imports };

  // Ship private packages as files inside the archive, with no registry lookups.
  for (const [name, version] of Object.entries(manifest.dependencies)) {
    const source = join('node_modules', name);
    const dependency = await Bun.file(join(source, 'package.json')).json();
    if (dependency.name !== name || dependency.version !== version) {
      throw new Error(`Expected ${name}@${version} in the workspace`);
    }
    const shortName = name.slice('@pixi-stream/'.length);
    const directory = `./dist/vendor/${shortName}`;
    const destination = join(staging, directory);
    mkdirSync(destination, { recursive: true });
    for (const file of dependency.files) {
      cpSync(join(source, file), join(destination, file), { recursive: true });
    }
    for (const [subpath, target] of Object.entries(dependency.exports)) {
      const suffix = subpath.slice(1);
      const alias = `#pixi-stream/${shortName}${suffix}`;
      aliases.set(name + suffix, alias);
      imports[alias] = relocateTargets(target, directory);
    }
    for (const [alias, target] of Object.entries(dependency.imports ?? {})) {
      if (alias in imports) throw new Error(`Duplicate package import: ${alias}`);
      imports[alias] = relocateTargets(target, directory);
    }
  }

  for (const name of new Bun.Glob('dist/**/*.{js,d.ts}').scanSync({ cwd: staging })) {
    const path = join(staging, name);
    const code = await Bun.file(path).text();
    let rewritten = code;
    for (const { fileName, pos } of ts.preProcessFile(code, true, true).importedFiles.reverse()) {
      if (!fileName.startsWith('@pixi-stream/')) continue;
      const alias = aliases.get(fileName);
      if (!alias) throw new Error(`Missing archive export for ${fileName} in ${name}`);
      // TypeScript reports the position of the opening quote.
      rewritten = rewritten.slice(0, pos + 1) + alias + rewritten.slice(pos + 1 + fileName.length);
    }
    if (rewritten !== code) await Bun.write(path, rewritten);
  }

  cpSync('skills/pixi-stream/SKILL.md', join(staging, 'SKILL.md'));
  manifest.files.push('SKILL.md');
  if (process.argv.includes('--npm')) {
    manifest.name = 'pixi-stream';
    manifest.description = 'Staged asset loading, reference counting and GPU texture budgets for PixiJS v8';
    manifest.repository = { type: 'git', url: 'git+https://github.com/lagatun54/pixi-stream.git' };
    manifest.keywords = ['pixi.js', 'pixijs', 'assets', 'textures'];
  }
  manifest.imports = imports;
  delete manifest.dependencies;
  delete manifest.devDependencies;
  delete manifest.scripts;
  await Bun.write(join(staging, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');

  mkdirSync(output, { recursive: true });
  const result = Bun.spawnSync([process.execPath, 'pm', 'pack', '--quiet', '--destination', output], {
    cwd: staging,
    stderr: 'inherit',
  });
  if (!result.success) throw new Error('Could not pack the PixiStream library');
  console.log(resolve(output, result.stdout.toString().trim()));
} finally {
  rmSync(staging, { recursive: true, force: true });
}
