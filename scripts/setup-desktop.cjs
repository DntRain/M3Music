// Keep Electron optional for Web and TUI users. Use the desktop lockfile on first launch.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const desktop = path.resolve(__dirname, '../apps/desktop');
const electron = path.join(desktop, 'node_modules/electron');
const packaging = process.argv.includes('--package');
const dependencies = require(path.join(desktop, 'package.json')).devDependencies;
const missing = Object.entries(dependencies).some(([name, version]) => {
  if (!packaging && name !== 'electron') return false;
  const installed = path.join(desktop, 'node_modules', name, 'package.json');
  return !fs.existsSync(installed) || require(installed).version !== version;
});
const options = { cwd: desktop, stdio: 'inherit' };

if (missing) {
  execFileSync(process.execPath, [process.env.npm_execpath, 'ci', '--include=dev'], options);
}

// The packager downloads the target runtime and doesn't need a host binary.
if (!packaging) {
  const executable = require(electron);
  fs.accessSync(executable, fs.constants.X_OK);
}
