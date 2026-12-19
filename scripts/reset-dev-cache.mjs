/**
 * Clears Next.js dev artifacts that often corrupt on Windows (ENOENT on
 * _buildManifest.js.tmp.*). Safe to run before `next dev`; does not touch
 * production build output unless you use `npm run clean`.
 */
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const paths = [
  join(root, ".next", "static", "development"),
  join(root, ".next", "cache", "webpack"),
];

for (const path of paths) {
  if (!existsSync(path)) continue;
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    // Dev server may still be locking files; user can stop dev and run npm run clean
  }
}