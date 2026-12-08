import fs from 'node:fs';
import path from 'node:path';

/**
 * Builds a complete replacement beside the live data and promotes it only
 * after every input has been parsed and every output has been written.
 */
export function createPuzzleBankPublisher(shardsDir, manifestPath) {
  const resolvedShards = path.resolve(shardsDir);
  const resolvedManifest = path.resolve(manifestPath);
  const shardsParent = path.dirname(resolvedShards);
  fs.mkdirSync(shardsParent, { recursive: true });
  // Stage beside resolvedShards on the same filesystem so renameSync never fails with EXDEV.
  const stagingRoot = fs.mkdtempSync(path.join(shardsParent, '.sudoku-bank-stage-'));
  const stagingDir = path.join(stagingRoot, 'shards');

  if (fs.existsSync(resolvedShards)) {
    fs.cpSync(resolvedShards, stagingDir, { recursive: true });
  } else {
    fs.mkdirSync(stagingDir, { recursive: true });
  }
  let published = false;
  const cleanupStaging = () => {
    if (!published && fs.existsSync(stagingRoot)) {
      fs.rmSync(stagingRoot, { recursive: true, force: true });
    }
  };
  process.once('exit', cleanupStaging);

  return {
    stagingDir,
    publish(manifestContent) {
      const suffix = `${process.pid}-${Date.now()}`;
      const shardsBackup = `${resolvedShards}.backup-${suffix}`;
      const manifestBackup = `${resolvedManifest}.backup-${suffix}`;
      const manifestStage = `${resolvedManifest}.stage-${suffix}`;
      const hadManifest = fs.existsSync(resolvedManifest);
      fs.writeFileSync(manifestStage, manifestContent, 'utf8');

      try {
        if (hadManifest) fs.renameSync(resolvedManifest, manifestBackup);
        if (fs.existsSync(resolvedShards)) fs.renameSync(resolvedShards, shardsBackup);
        fs.renameSync(stagingDir, resolvedShards);
        fs.renameSync(manifestStage, resolvedManifest);
      } catch (error) {
        if (fs.existsSync(resolvedShards) && fs.existsSync(shardsBackup)) {
          fs.rmSync(resolvedShards, { recursive: true, force: true });
        }
        if (fs.existsSync(shardsBackup)) fs.renameSync(shardsBackup, resolvedShards);
        if (fs.existsSync(resolvedManifest) && fs.existsSync(manifestBackup)) {
          fs.rmSync(resolvedManifest, { force: true });
        }
        if (fs.existsSync(manifestBackup)) fs.renameSync(manifestBackup, resolvedManifest);
        throw error;
      } finally {
        if (fs.existsSync(manifestStage)) fs.rmSync(manifestStage, { force: true });
      }

      if (fs.existsSync(shardsBackup)) fs.rmSync(shardsBackup, { recursive: true, force: true });
      if (fs.existsSync(manifestBackup)) fs.rmSync(manifestBackup, { force: true });
      if (fs.existsSync(stagingRoot)) fs.rmSync(stagingRoot, { recursive: true, force: true });
      published = true;
      process.removeListener('exit', cleanupStaging);
    },
  };
}
