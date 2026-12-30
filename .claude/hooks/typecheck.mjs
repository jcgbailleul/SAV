import fs from 'node:fs';
import { execSync } from 'node:child_process';

const raw = fs.readFileSync(0, 'utf8').trim();
if (!raw) process.exit(0);

const event = JSON.parse(raw);
const filePath = String(event.tool_input?.file_path || '');

if (!filePath.endsWith('.ts') || !fs.existsSync('tsconfig.json')) {
  process.exit(0);
}

try {
  execSync('npx tsc --noEmit', { stdio: 'pipe' });
} catch (err) {
  console.error('[TYPECHECK] Erreurs TypeScript détectées :');
  console.error(err.stdout?.toString() || err.stderr?.toString() || err.message);
}
process.exit(0);
