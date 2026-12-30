import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { packager } from '@electron/packager';
import { build } from 'esbuild';
import yazl from 'yazl';

const require = createRequire(import.meta.url);
const { version, devDependencies } = require('./package.json');
const desktop = import.meta.dirname;
const output = path.resolve(desktop, '../../dist');
const name = 'Aoko Music';

// Windows ICO can store the existing 256x256 PNG directly as its sole image.
async function writeIcon(file) {
  const png = await fs.readFile(path.join(desktop, 'assets/icon.png'));
  const header = Buffer.alloc(22);
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(1, 4); // one image, zero width/height bytes mean 256
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(header.length, 18);
  await fs.writeFile(file, Buffer.concat([header, png]));
}

async function stageApp(dir) {
  // Build from an allowlist so local databases, credentials and dev files stay out.
  await fs.mkdir(dir);
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({
    name: 'aoko-music', productName: name, version, main: 'main.cjs',
  }));
  for (const file of ['main.cjs', 'helpers.cjs', 'preload.cjs', 'assets']) {
    await fs.cp(path.join(desktop, file), path.join(dir, file), { recursive: true });
  }
  await fs.cp(path.resolve(desktop, '../web/dist'), path.join(dir, 'web/dist'), { recursive: true });
  await build({
    entryPoints: [path.resolve(desktop, '../server/dist/index.js')],
    outfile: path.join(dir, 'server/dist/index.mjs'),
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    // Some CommonJS dependencies require Node built-ins at runtime.
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    legalComments: 'eof',
  });
}

async function archive(folder) {
  const file = path.join(output, `Aoko-Music-${version}-win32-x64.zip`);
  const zip = new yazl.ZipFile();
  const entries = await fs.readdir(folder, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const source = path.join(entry.parentPath, entry.name);
    const relative = path.relative(folder, source).split(path.sep).join('/');
    zip.addFile(source, `${name}/${relative}`);
  }
  const done = pipeline(zip.outputStream, createWriteStream(file));
  zip.end();
  await done;
  console.log(`Created ${file}`);
}

const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'aoko-win-'));
try {
  const dir = path.join(temp, 'app');
  const icon = path.join(temp, 'icon.ico');
  await stageApp(dir);
  await writeIcon(icon);
  const [folder] = await packager({
    dir, name, icon, out: output,
    platform: 'win32', arch: 'x64', appVersion: version,
    electronVersion: devDependencies.electron,
    download: { checksums: require('electron/checksums.json') },
    win32metadata: { CompanyName: name },
    // The Node child needs real paths to the server and web assets.
    asar: false, prune: false, overwrite: true,
  });
  await archive(folder);
} finally {
  await fs.rm(temp, { recursive: true, force: true });
}
