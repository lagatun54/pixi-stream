import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';

const directory = 'specs/contracts';
const ids = new Map();
const tests = new Map();

function testNames(path) {
  if (!tests.has(path)) {
    const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest);
    const names = new Set();
    for (const statement of source.statements) {
      if (!ts.isExpressionStatement(statement)) continue;
      const call = statement.expression;
      if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression) || call.expression.text !== 'test') continue;
      const [name] = call.arguments;
      if (name && ts.isStringLiteralLike(name)) names.add(name.text);
    }
    tests.set(path, names);
  }
  return tests.get(path);
}

const index = readFileSync('specs/README.md', 'utf8');
const files = readdirSync(directory).filter(file => file.endsWith('.md'));
if (!files.length) throw new Error('Нет контрактов');
for (const link of index.matchAll(/\]\(contracts\/([^/)]+\.md)\)/g)) {
  if (!files.includes(link[1])) throw new Error('Отсутствует контракт ' + link[1]);
}
for (const file of files) {
  if (!index.includes('](contracts/' + file + ')')) throw new Error('Добавьте в specs/README.md ' + file);
  const [, ...sections] = readFileSync(resolve(directory, file), 'utf8').split(/^## /m);
  if (!sections.length) throw new Error(file + ' — нет требований');
  for (const section of sections) {
    const [heading, ...lines] = section.trim().split(/\r?\n/);
    const id = heading.match(/^([A-Z]+-\d{3}) \S/)?.[1];
    if (!id) throw new Error(file + ' — неверный заголовок ' + heading);
    if (ids.has(id)) throw new Error(id + ' повторяется в ' + ids.get(id) + ' и ' + file);
    ids.set(id, file);

    let description = false;
    let checked = false;
    for (const line of lines.map(line => line.trim()).filter(Boolean)) {
      if (/^Вручную — \S/.test(line)) {
        checked = true;
      } else if (line.startsWith('Автотест')) {
        const match = line.match(/^Автотест \[(.+?)\]\(\.\.\/\.\.\/((?:scripts|packages\/tests)\/[\w/-]+\.test\.mjs)\)$/);
        if (!match) throw new Error(id + ' — неверная ссылка ' + line);
        const [, name, path] = match;
        if (!testNames(path).has(name)) throw new Error(id + ' — тест не найден ' + line);
        checked = true;
      } else {
        description = true;
      }
    }
    if (!description || !checked) throw new Error(id + ' — нужны описание и проверка');
  }
}
console.log('Проверено контрактов', files.length, 'требований', ids.size, 'файлов тестов', tests.size);
