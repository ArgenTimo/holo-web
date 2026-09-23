#!/usr/bin/env node
/**
 * `npm run regenerate` — queue a regeneration of the output formats for every
 * record (11 §11.4, 08 §8.3).
 *
 * Widening OUTPUT_FORMATS makes existing records unpublishable until they have
 * the new format. This is the bulk version of the button on the detail screen.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function env() {
  const out = {};
  for (const line of readFileSync(resolve(ROOT, '.env'), 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return out;
}

const config = env();
const AUTH = 'http://127.0.0.1:9099';
const FUNCTIONS = 'http://127.0.0.1:5001/demo-holo-web/us-central1';

const signIn = await (
  await fetch(
    `${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-emulator-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: config.OPERATOR_EMAIL,
        password: config.OPERATOR_PASSWORD,
        returnSecureToken: true,
      }),
    },
  )
).json();

if (!signIn.idToken) {
  console.error('Не удалось войти оператором. Запущены ли эмуляторы, и верен ли .env?');
  process.exit(1);
}

const response = await fetch(`${FUNCTIONS}/regenerateOutputs`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signIn.idToken}` },
  body: JSON.stringify({ data: {} }),
});

const body = await response.json();
if (body.error) {
  console.error(`Не удалось: ${body.error.message}`);
  process.exit(1);
}

console.log(`Поставлено задач: ${body.result.queued}`);
console.log(`Форматы: ${body.result.formats.join(', ')}`);
for (const skipped of body.result.skipped) {
  console.log(`  пропущено ${skipped.id}: ${skipped.reason}`);
}
console.log('\nСледите за прогрессом в интерфейсе или в логе воркера.');
