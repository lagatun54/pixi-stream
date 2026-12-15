import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// npm pack skips hoisted workspace links. Stage the compiled packages as real
// directories so the archive can be installed before the scope is published.
const output = resolve('.build/library');
const staging = mkdtempSync(join(tmpdir(), 'pixi-stream-pack-'));

function stagePackage(source, target) {
  const manifest = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'));
  mkdirSync(target, { recursive: true });
  for (const file of manifest.files) {
    cpSync(join(source, file), join(target, file), { recursive: true });
  }
  cpSync(join(source, 'package.json'), join(target, 'package.json'));
  return manifest;
}

try {
  const manifest = stagePackage('packages/asset-loader', staging);
  manifest.bundleDependencies = Object.keys(manifest.dependencies);
  for (const name of manifest.bundleDependencies) {
    const dependency = stagePackage(join('node_modules', name), join(staging, 'node_modules', name));
    if (dependency.name !== name || dependency.version !== manifest.dependencies[name]) {
      throw new Error(`Expected ${name}@${manifest.dependencies[name]} in the workspace`);
    }
  }
  writeFileSync(join(staging, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
  mkdirSync(output, { recursive: true });
  const report = JSON.parse(execFileSync(process.execPath, [
    process.env.npm_execpath, 'pack', '--json', '--pack-destination', output,
  ], { cwd: staging, encoding: 'utf8' }));
  // npm 12 keys the report by package name. Earlier versions return an array.
  const [packed] = Object.values(report);
  for (const name of manifest.bundleDependencies) {
    if (!packed.bundled.includes(name)) throw new Error(`Missing bundled dependency: ${name}`);
  }
  console.log(join(output, packed.filename));
} finally {
  rmSync(staging, { recursive: true, force: true });
}
