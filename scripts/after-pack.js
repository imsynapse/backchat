// electron-builder afterPack hook: strip macOS extended attributes (provenance,
// quarantine, Finder info…) from the packed app before it goes into the DMG/zip.
const { execFileSync } = require('child_process');
exports.default = async function afterPack(ctx) {
  if (process.platform === 'darwin') execFileSync('xattr', ['-cr', ctx.appOutDir]);
};
