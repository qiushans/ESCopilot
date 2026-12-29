import { rmSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
for (const target of [
  path.join(root, "release"),
  path.join(root, "dist"),
  path.join(root, "apps", "desktop", "release"),
  path.join(root, "apps", "desktop", "build-resources"),
]) {
  rmSync(target, { recursive: true, force: true });
  console.log(`Removed ${target}`);
}
