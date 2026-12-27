// Keep Electron optional for Web and TUI users. Use the desktop lockfile on first launch.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const desktop = path.resolve(__dirname, '../apps/desktop');
const electron = path.join(desktop, 'node_modules/electron');
const version = require(path.join(desktop, 'package.json')).devDependencies.electron;
const installed = path.join(electron, 'package.json');
const options = { cwd: desktop, stdio: 'inherit' };

if (!fs.existsSync(installed) || require(installed).version !== version) {
  execFileSync(process.execPath, [process.env.npm_execpath, 'ci', '--include=dev'], options);
}

// Resolve the pinned runtime through Electron's installer, then check its output.
const executable = require(electron);
fs.accessSync(executable, fs.constants.X_OK);
