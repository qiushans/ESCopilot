import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const names = ['dist', 'out', 'release'];
function walk(dir) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      if (names.includes(item.name)) {
        fs.rmSync(full, { recursive: true, force: true });
      } else if (item.name !== 'node_modules' && !item.name.startsWith('.')) {
        walk(full);
      }
    }
  }
}
walk(root);
