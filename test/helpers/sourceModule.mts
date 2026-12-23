// Load production modules that use webpack's extensionless imports into one VM
// context, so a test can run the real code against fake browser globals.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript-legacy';

export const repoRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

const compiled = new Map<string, string>();

function resolveSource(fromFile: string, specifier: string): string {
  const base = path.resolve(path.dirname(fromFile), specifier);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')]) {
    if (existsSync(candidate) && /\.tsx?$/.test(candidate)) return candidate;
  }
  throw new Error(`Cannot resolve ${specifier} from ${fromFile}`);
}

/**
 * `stubs` replaces modules by bare specifier (for example `react`) or by
 * repository path without extension (for example `src/shared/theme`).
 */
export function sourceLoader(globals: Record<string, unknown>, stubs: Record<string, unknown> = {}) {
  const context = vm.createContext({ console, ...globals });
  const cache = new Map<string, { exports: Record<string, unknown> }>();

  function load(file: string): Record<string, unknown> {
    const key = path.relative(repoRoot, file).replace(/\.tsx?$/, '');
    if (key in stubs) return stubs[key] as Record<string, unknown>;
    const cached = cache.get(file);
    if (cached) return cached.exports;
    const module = { exports: {} as Record<string, unknown> };
    cache.set(file, module);
    let code = compiled.get(file);
    if (code === undefined) {
      code = ts.transpileModule(readFileSync(file, 'utf8'), {
        fileName: file,
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.React,
          esModuleInterop: true,
        },
      }).outputText;
      compiled.set(file, code);
    }
    const run = vm.runInContext(`(function(require, module, exports) {${code}\n})`, context, { filename: file });
    run((specifier: string) => {
      if (specifier in stubs) return stubs[specifier];
      if (!specifier.startsWith('.')) throw new Error(`Unexpected dependency ${specifier} in ${key}`);
      return load(resolveSource(file, specifier));
    }, module, module.exports);
    return module.exports;
  }

  return {
    context,
    /** Load a module by repository-relative path, for example `src/shared/hackmd.ts`. */
    load: (relative: string) => load(path.join(repoRoot, relative)),
  };
}
