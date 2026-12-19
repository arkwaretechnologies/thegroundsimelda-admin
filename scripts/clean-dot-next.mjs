import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";

const dir = join(process.cwd(), ".next");
if (!existsSync(dir)) {
  console.log("No .next folder to remove.");
  process.exit(0);
}

rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log("Removed .next");