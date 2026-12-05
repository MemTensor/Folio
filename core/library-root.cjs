const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { within } = require('./file-store.cjs');

// User documents can live in cloud storage or an application's Documents
// container. Admit a specific document directory, never an account/container
// aggregate, application state or cache directory.
function libraryDocuments(root, home) {
  const mobile = path.join(home, 'Library/Mobile Documents');
  if (within(mobile, root)) {
    const parts = path.relative(mobile, root).split(path.sep);
    return parts.length >= 2 && parts.every((part) => part && !part.startsWith('.'));
  }
  const cloudStorage = path.join(home, 'Library/CloudStorage');
  if (within(cloudStorage, root)) {
    const parts = path.relative(cloudStorage, root).split(path.sep);
    return parts.length >= 2 && parts.every((part) => part && !part.startsWith('.'));
  }
  const containers = path.join(home, 'Library/Containers');
  if (!within(containers, root)) return false;
  const parts = path.relative(containers, root).split(path.sep);
  return (
    parts.length >= 4 &&
    parts[1] === 'Data' &&
    parts[2] === 'Documents' &&
    parts.every((part) => part && !part.startsWith('.'))
  );
}
function welcomeRoot(dataDir) {
  if (typeof dataDir !== 'string' || !dataDir) return null;
  // Custom data directories may use a symlink (for example /tmp on macOS).
  // Admission compares real paths, so resolve the trusted application directory
  // without following a separately substituted Welcome symlink.
  try {
    dataDir = fs.realpathSync(dataDir);
  } catch {
    dataDir = path.resolve(dataDir);
  }
  return path.join(dataDir, 'Welcome');
}
/** @param {string} root @param {string} [home] @param {{dataDir?: string}} [options] */
function allowedLibraryRoot(root, home = os.homedir(), { dataDir } = {}) {
  root = path.resolve(root);
  home = path.resolve(home);
  if (root === path.parse(root).root || within(root, home)) return false;
  if (
    within(path.join(home, 'Library'), root) &&
    root !== welcomeRoot(dataDir) &&
    !libraryDocuments(root, home)
  )
    return false;
  return true;
}
module.exports = { allowedLibraryRoot };
