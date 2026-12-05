const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { supportedText } = require('./text-formats.cjs');

// Called only for OS-originated paths or a native file chooser's result. This
// resolver does not admit roots, scan directories, or read document contents.
async function resolveOpenTarget(target, { library, requestAccess, fsImpl = fs }) {
  let accessTarget = target,
    directory = !supportedText(target);
  async function inspect(file) {
    const canonical = await fsImpl.realpath(file);
    accessTarget = canonical;
    const stat = await fsImpl.stat(canonical);
    directory = stat.isDirectory();
    if (stat.isDirectory()) return { root: await library.validateRoot(canonical) };
    if (!stat.isFile() || !supportedText(canonical)) throw Error('请选择支持的文本文件。');
    // Opening the exact user-selected document lets macOS apply its normal
    // consent checks. O_NONBLOCK also avoids hanging on a replaced special file.
    const handle = await fsImpl.open(
      canonical,
      constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
    );
    try {
      if (!(await handle.stat()).isFile()) throw Error('这不是普通文件。');
    } finally {
      await handle.close();
    }
    const root = await library.validateRoot(
      (await library.rootFor(canonical)) || path.dirname(canonical),
    );
    return { root, path: canonical };
  }
  try {
    return await inspect(target);
  } catch (error) {
    if (!['EACCES', 'EPERM'].includes(error.code) || !requestAccess) throw error;
    // A state-store failure must not request access to an unrelated document.
    if (
      error.path &&
      error.path !== accessTarget &&
      !path.resolve(accessTarget).startsWith(path.resolve(error.path) + path.sep)
    )
      throw error;
    const selected = await requestAccess(accessTarget, { directory });
    if (!selected) return null;
    return inspect(selected); // One explicit retry, never a permission loop.
  }
}
module.exports = { resolveOpenTarget };
