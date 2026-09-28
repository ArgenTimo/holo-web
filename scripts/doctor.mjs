#!/usr/bin/env node
/**
 * `npm run doctor` — checks the whole chain and says what is wrong.
 *
 * Every question that has cost time in this project has the same shape: it
 * works here and not there. The phone cannot open the health check; the friend
 * gets nothing; the converter says Blender is missing. Each has a cheap
 * answer, and each was found by hand. This asks all of them in order, from the
 * cheapest, and prints the fix rather than the symptom.
 */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const red = (s) => `\u001b[31m${s}\u001b[0m`;
const green = (s) => `\u001b[32m${s}\u001b[0m`;
const yellow = (s) => `\u001b[33m${s}\u001b[0m`;
const dim = (s) => `\u001b[2m${s}\u001b[0m`;

let failures = 0;
let warnings = 0;

function ok(label, detail = '') {
  console.log(`${green('  ok  ')} ${label}${detail ? dim(` — ${detail}`) : ''}`);
}
function bad(label, fix) {
  failures += 1;
  console.log(`${red(' fail ')} ${label}`);
  if (fix) console.log(`        ${dim(fix)}`);
}
function warn(label, detail) {
  warnings += 1;
  console.log(`${yellow(' warn ')} ${label}`);
  if (detail) console.log(`        ${dim(detail)}`);
}

function env() {
  const path = resolve(ROOT, '.env');
  if (!existsSync(path)) return null;
  const out = {};
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return out;
}

async function reachable(url, timeoutMs = 4000) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return { ok: true, status: response.status, body: await response.text() };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

function lanAddresses() {
  const out = [];
  for (const [name, addrs] of Object.entries(networkInterfaces())) {
    if (/^(docker|br-|veth|virbr|lo|tun|tap|zt)/.test(name)) continue;
    for (const addr of addrs ?? []) {
      if (addr.family === 'IPv4' && !addr.internal) out.push({ name, address: addr.address });
    }
  }
  return out;
}

console.log('\nholo-web · проверка окружения\n');

// --- 1. tools -------------------------------------------------------------
const config = env();

if (!config) {
  bad('.env отсутствует', 'cp .env.example .env && npm run lan-ip');
} else {
  ok('.env на месте');
}

const nodeMajor = Number(process.versions.node.split('.')[0]);
if (nodeMajor === 20) ok(`Node ${process.versions.node}`);
else bad(`Node ${process.versions.node}, а функции объявлены на nodejs20`, 'nvm use 20');

for (const [bin, args, label, fix] of [
  ['java', ['-version'], 'Java (нужна эмуляторам Firestore и Storage)', 'sudo apt install openjdk-17-jdk-headless'],
  ['firebase', ['--version'], 'Firebase CLI', 'npm i -g firebase-tools'],
  [config?.BLENDER_BIN || 'blender', ['--version'], 'Blender (без него ничего не конвертируется)', 'установите Blender 4.2+ или задайте BLENDER_BIN'],
  // .rar and .7z packs, and archives inside a .zip (workspace.ts). 7z from
  // p7zip does not open RAR5; unar does.
  ['unar', ['-v'], 'unar (распаковка .rar, .7z и архивов внутри архива)', 'sudo apt install unar'],
]) {
  try {
    const { stdout, stderr } = await run(bin, args, { timeout: 15000 });
    ok(label, (stdout || stderr).split('\n')[0]?.trim());
  } catch {
    bad(label + ' не найдена', fix);
  }
}

// --- 2. configuration -----------------------------------------------------
// While `npm run share` runs, the service uses the tunnel's address, not the
// one in .env; it leaves that address in .share/url for exactly this check.
const sharePath = resolve(ROOT, '.share/url');
const shareUrl = existsSync(sharePath) ? readFileSync(sharePath, 'utf8').trim() : '';
const baseUrl = shareUrl || (config?.PUBLIC_BASE_URL ?? '');
if (shareUrl) ok('запущен npm run share', shareUrl);

if (baseUrl === '') {
  bad('PUBLIC_BASE_URL не задан', 'npm run lan-ip и впишите строку в .env');
} else if (/localhost|127\.0\.0\.1|0\.0\.0\.0/.test(baseUrl)) {
  bad(
    `PUBLIC_BASE_URL = ${baseUrl}`,
    'Телефон не разрешит этот адрес. Каталог будет выглядеть корректным и окажется мёртвым на устройстве.',
  );
} else {
  ok('PUBLIC_BASE_URL', baseUrl);

  // Does it point at this machine at all?
  const addresses = lanAddresses().map((a) => a.address);
  const host = (() => {
    try {
      return new URL(baseUrl).hostname;
    } catch {
      return '';
    }
  })();

  if (addresses.includes(host)) {
    ok('адрес принадлежит этому компьютеру', host);
  } else if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    warn(
      `${host} не найден среди адресов этого компьютера`,
      `Сейчас доступны: ${addresses.join(', ') || 'нет'}. После переподключения к Wi-Fi адрес меняется — npm run lan-ip.`,
    );
  } else {
    ok('адрес не из локальной сети — похоже на туннель', host);
  }
}

// --- 3. the service -------------------------------------------------------
const local = await reachable('http://127.0.0.1:5000/api/v1/health');
if (local.ok) {
  ok('сервис отвечает локально', local.body);
} else {
  bad('сервис не отвечает на 127.0.0.1:5000', 'npm run dev');
}

if (local.ok && baseUrl !== '') {
  const outside = await reachable(`${baseUrl}/api/v1/health`);
  if (outside.ok) {
    ok('сервис отвечает по PUBLIC_BASE_URL', `${baseUrl}/api/v1/health`);
  } else {
    bad(
      `по ${baseUrl} сервис не отвечает`,
      'Брандмауэр (sudo ufw status), изоляция клиентов на роутере, или адрес устарел.',
    );
  }
}

const converter = await reachable('http://127.0.0.1:4000/');
if (converter.ok) ok('панель эмуляторов открыта', 'http://localhost:4000');

// --- 4. what the phone will get ------------------------------------------
if (local.ok) {
  const catalog = await reachable('http://127.0.0.1:5000/api/v1/catalog');
  if (catalog.ok) {
    try {
      const parsed = JSON.parse(catalog.body);
      const urls = [
        ...parsed.models.flatMap((m) => [m.thumbnail.url, ...m.files.map((f) => f.url)]),
        ...parsed.animations.flatMap((a) => a.files.map((f) => f.url)),
      ];
      const dead = urls.filter((url) => /localhost|127\.0\.0\.1/.test(url));

      if (parsed.models.length + parsed.animations.length === 0) {
        warn('каталог пуст', 'Ничего не опубликовано — телефону нечего забирать.');
      } else if (dead.length > 0) {
        bad(`${dead.length} ссылок в каталоге указывают на localhost`, dead[0]);
      } else {
        ok(
          `каталог: моделей ${parsed.models.length}, анимаций ${parsed.animations.length}`,
          urls[0] ?? '',
        );
      }
    } catch {
      warn('каталог вернул не JSON');
    }
  }
}

// --- 5. summary -----------------------------------------------------------
console.log('');
if (failures > 0) {
  console.log(red(`Проблем: ${failures}${warnings ? `, предупреждений: ${warnings}` : ''}`));
  process.exit(1);
}
console.log(green(`Всё в порядке${warnings ? `, предупреждений: ${warnings}` : ''}`));
