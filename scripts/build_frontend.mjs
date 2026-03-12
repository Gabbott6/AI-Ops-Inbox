import { promises as fs } from "node:fs";
import path from "node:path";
import { stripTypeScriptTypes } from "node:module";

const ROOT = process.cwd();
const FRONTEND_DIR = path.join(ROOT, "frontend");
const SRC_DIR = path.join(FRONTEND_DIR, "src");
const VENDOR_DIR = path.join(FRONTEND_DIR, "vendor");
const DIST_DIR = path.join(FRONTEND_DIR, "dist");

const BARE_IMPORTS = new Map([
  ["react", path.join(DIST_DIR, "vendor", "react", "index.js")],
  ["react-dom/client", path.join(DIST_DIR, "vendor", "react-dom", "client.js")],
]);

await fs.rm(DIST_DIR, { recursive: true, force: true });
await copyTree(SRC_DIR, DIST_DIR);
await copyTree(VENDOR_DIR, path.join(DIST_DIR, "vendor"));

async function copyTree(sourceDir, targetDir) {
  const entries = await fs.readdir(sourceDir, { withFileTypes: true });
  await fs.mkdir(targetDir, { recursive: true });

  for (const entry of entries) {
    const sourcePath = path.join(sourceDir, entry.name);
    const targetPath = path.join(targetDir, entry.name.replace(/\.ts$/, ".js"));

    if (entry.isDirectory()) {
      await copyTree(sourcePath, targetPath);
      continue;
    }

    if (entry.name.endsWith(".ts")) {
      const source = await fs.readFile(sourcePath, "utf8");
      const transformed = stripTypeScriptTypes(source, { mode: "transform" });
      const rewritten = rewriteImports(transformed, targetPath);
      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      await fs.writeFile(targetPath, rewritten, "utf8");
      continue;
    }

    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.copyFile(sourcePath, targetPath);
  }
}

function rewriteImports(code, outputPath) {
  return code.replace(/(from\s+["'])([^"']+)(["'])/g, (match, prefix, specifier, suffix) => {
    return `${prefix}${resolveSpecifier(specifier, outputPath)}${suffix}`;
  });
}

function resolveSpecifier(specifier, outputPath) {
  if (BARE_IMPORTS.has(specifier)) {
    return toImportPath(path.relative(path.dirname(outputPath), BARE_IMPORTS.get(specifier)));
  }

  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    if (specifier.endsWith(".ts")) {
      return specifier.replace(/\.ts$/, ".js");
    }
    if (!path.extname(specifier)) {
      return `${specifier}.js`;
    }
  }

  return specifier;
}

function toImportPath(relativePath) {
  const normalized = relativePath.split(path.sep).join("/");
  return normalized.startsWith(".") ? normalized : `./${normalized}`;
}
