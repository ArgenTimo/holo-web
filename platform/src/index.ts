/**
 * Local API of holo-web for the holo platform (holo-hub, «Публикация» studio).
 *
 * NOT the phone API (05 is untouched): a separate process on 127.0.0.1 that lets the platform do what the operator
 * console does, by the same path —
 *   upload  = the draft record first, pointing at the upload, then the bytes under drafts/… (04 §4.3, upload.ts);
 *             the storage trigger and the converter take it from there as for any console upload;
 *   jobs    = conversionJobs, with the console's own progress (job-progress.ts);
 *   publish = the `publish` callable (04 §4.5), signed as the local operator (emulators only — like the effects
 *             studio; a real holo-web would refuse the token);
 *   export  = the draft's canonical GLB (or the latest published one) copied to a local file for the platform;
 *   /ws     = Firestore snapshots → events (jobs, models).
 * The platform contract: holo-models-processor/holo-hub/docs/STUDIO_TEMPLATE.md.
 */

import { randomBytes } from 'node:crypto';
import { createWriteStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import { join, resolve } from 'node:path';

import Busboy from 'busboy';
import express, { type NextFunction, type Request, type Response } from 'express';
import { initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore, Timestamp, type DocumentData } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { WebSocketServer, type WebSocket } from 'ws';

import {
  EMULATOR_PORTS,
  FILE_SIZE_LIMITS,
  PROJECT_ID,
  STORAGE_BUCKET,
  jobFraction,
  jobStages,
  newId,
  newModelDoc,
  uploadRejection,
  useEmulators,
  type ConversionJobDoc,
} from '@holo/shared';

const PORT = Number(process.env['PLATFORM_PORT'] ?? 5010);
const CONSOLE = process.env['CONSOLE_URL'] ?? `http://127.0.0.1:${process.env['WEB_PORT'] ?? 5175}`;
const ROOT = resolve(__dirname, '..', '..');
const DATA = join(ROOT, '.platform-data');
mkdirSync(join(DATA, 'exports'), { recursive: true });
mkdirSync(join(DATA, 'uploads'), { recursive: true });

useEmulators();
initializeApp({ projectId: PROJECT_ID, storageBucket: STORAGE_BUCKET });
const db = getFirestore();
const bucket = getStorage().bucket();

// ---------------------------------------------------------------- who may call (same rule as the studios' guard.py)
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const LOCAL_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost):\d+$/;
const hostOk = (h: IncomingHttpHeaders) => HOSTS.has(String(h.host ?? '').toLowerCase());
/** a browser page of this computer (the hub, a studio) or a local program without an Origin */
const originOk = (h: IncomingHttpHeaders) => !h.origin || LOCAL_ORIGIN.test(String(h.origin).toLowerCase());
/** sockets: programs (the hub's bridge), this server's own pages and the operator console (it follows the platform) */
const WS_ORIGINS = new Set([...HOSTS].map((x) => `http://${x}`).concat([CONSOLE.toLowerCase(), CONSOLE.toLowerCase().replace('127.0.0.1', 'localhost')]));
const wsOk = (h: IncomingHttpHeaders) => hostOk(h) && (!h.origin || WS_ORIGINS.has(String(h.origin).toLowerCase()));

// ---------------------------------------------------------------- events
const clients = new Set<WebSocket>();
function publish(e: Record<string, unknown>): void {
  const msg = JSON.stringify(e);
  for (const c of clients) if (c.readyState === 1) c.send(msg);
}

// ---------------------------------------------------------------- state (which model the platform focuses here)
const STATE_FILE = join(DATA, 'state.json');
let state: { model_id: string | null } = { model_id: null };
try { state = JSON.parse(readFileSync(STATE_FILE, 'utf8')); } catch { /* first start */ }

// ---------------------------------------------------------------- helpers
const ms = (t: unknown): number | null =>
  t && typeof (t as Timestamp).toMillis === 'function' ? (t as Timestamp).toMillis() / 1000 : null;

function briefModel(id: string, d: DocumentData) {
  return {
    id, name: d['name'], kind: d['kind'], status: d['status'], version: d['version'], rig_id: d['rigId'] ?? null,
    validation: d['validation']?.status ?? null, issues: (d['validation']?.issues ?? []).length,
    has_canonical: Boolean(d['draftFiles']?.canonical), has_thumbnail: Boolean(d['draftFiles']?.thumbnail),
    duplicate_of: d['duplicateOf'] ?? null, favorite: Boolean(d['favorite']), tags: d['tags'] ?? [],
    created_at: ms(d['createdAt']), updated_at: ms(d['updatedAt']), published_at: ms(d['publishedAt']),
    console_url: `${CONSOLE}/models/${id}`,
  };
}

function briefJob(id: string, j: ConversionJobDoc) {
  const stages = jobStages(j);
  const stage = j.progress?.stage ?? null;
  const inStage = j.progress?.stageStartedAt ? Date.now() / 1000 - (ms(j.progress.stageStartedAt) ?? 0) : 0;
  const status = j.status === 'queued' ? 'queued' : j.status === 'running' ? 'running' : j.status === 'done' ? 'done' : 'failed';
  return {
    id, kind: 'conversion', status, created_at: ms(j.queuedAt), started_at: ms(j.startedAt), finished_at: ms(j.finishedAt),
    progress: status === 'done' ? 1 : status === 'running' ? jobFraction(stages, stage, inStage) : 0,
    message: j.error?.message ?? (status === 'done' ? 'готово' : stage ? stages.find((s) => s.id === stage)?.label ?? stage : null),
    params: { title: `${j.mode === 'normalize' ? 'конвертация' : j.mode === 'extract_clip' ? 'клип' : 'форматы'} · ${j.entityType}` },
    result: status === 'done' ? { model_id: j.entityType === 'models' ? j.entityId : null, entity_id: j.entityId } : null,
    entity: { kind: j.entityType, id: j.entityId }, upload_id: j.uploadId,
  };
}

// platform-side jobs (an upload until its conversion job exists; an export; a publish)
interface PJob { id: string; kind: string; status: string; progress: number; message: string | null; created_at: number;
  started_at: number; params: { title: string }; result: Record<string, unknown> | null; upload_id?: string }
const pjobs = new Map<string, PJob>();
function pjob(kind: string, title: string): PJob {
  const j: PJob = { id: `${kind}_${randomBytes(6).toString('hex')}`, kind, status: 'running', progress: 0, message: null,
    created_at: Date.now() / 1000, started_at: Date.now() / 1000, params: { title }, result: null };
  pjobs.set(j.id, j);
  publish({ type: 'job', job: j });
  return j;
}
function setJob(j: PJob, ch: Partial<PJob>): void { Object.assign(j, ch); publish({ type: 'job', job: j }); }

// the local operator's emulator token (unsigned; the emulators skip signature checks — see the module comment)
function operatorToken(): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  return `${enc({ alg: 'none', typ: 'JWT' })}.${enc({ iss: `https://securetoken.google.com/${PROJECT_ID}`, aud: PROJECT_ID,
    auth_time: now, iat: now, exp: now + 3600, sub: 'platform-local', user_id: 'platform-local', email: 'platform@holo.local',
    firebase: { identities: {}, sign_in_provider: 'custom' } })}.`;
}
async function callable(name: string, data: unknown): Promise<unknown> {
  const r = await fetch(`http://127.0.0.1:${EMULATOR_PORTS.functions}/${PROJECT_ID}/us-central1/${name}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${operatorToken()}` },
    body: JSON.stringify({ data }) });
  const body = (await r.json().catch(() => ({}))) as { result?: unknown; error?: { message?: string } };
  if (body.error) throw new Error(body.error.message ?? 'holo-web: ошибка');
  if (!r.ok) throw new Error(`holo-web ответил ${r.status}`);
  return body.result;
}

// ---------------------------------------------------------------- HTTP
const app = express();
app.use((req: Request, res: Response, next: NextFunction) => {
  if (!hostOk(req.headers)) { res.status(403).json({ detail: 'forbidden host' }); return; }
  if (!originOk(req.headers)) { res.status(403).json({ detail: 'forbidden origin' }); return; }
  if (req.headers.origin) { res.setHeader('Access-Control-Allow-Origin', req.headers.origin); res.setHeader('Vary', 'Origin'); }
  if (req.method === 'OPTIONS') { res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Hub-Source, X-Studio-Source'); res.status(204).end(); return; }
  next();
});
app.use(express.json({ limit: '1mb' }));
const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) =>
  fn(req, res).catch((e: Error) => res.status(e.message.startsWith('404') ? 404 : 400).json({ detail: e.message.replace(/^404 /, '') }));

// what this API implements — the platform reads it to know what to ask for (holo-hub studios.has)
app.get('/openapi.json', (_req, res) => {
  const paths = ['/api/health', '/api/state', '/api/models', '/api/models/{id}', '/api/models/{id}/thumbnail', '/api/models/upload',
    '/api/models/{id}/export', '/api/models/{id}/publish', '/api/jobs', '/api/jobs/{id}/cancel'];
  res.json({ openapi: '3.0.0', info: { title: 'holo-web platform API', version: '0.1.0' }, paths: Object.fromEntries(paths.map((p) => [p, {}])) });
});
app.get('/api/health', (_req, res) => { res.json({ ok: true, console: CONSOLE, project: PROJECT_ID }); });
// the platform shows the console in its tab
app.get('/', (_req, res) => { res.redirect(state.model_id ? `${CONSOLE}/models/${state.model_id}` : CONSOLE); });

app.get('/api/state', (_req, res) => { res.json({ studio: 'web', model_id: state.model_id, console: CONSOLE }); });
app.patch('/api/state', (req, res) => {
  if ('model_id' in (req.body ?? {})) state.model_id = req.body.model_id ?? null;
  writeFileSync(STATE_FILE, JSON.stringify(state));
  publish({ type: 'state', author: req.headers['x-hub-source'] ?? req.headers['x-studio-source'] ?? 'user' });
  res.json({ studio: 'web', ...state, console: CONSOLE });
});

app.get('/api/models', wrap(async (_req, res) => {
  const snap = await db.collection('models').orderBy('updatedAt', 'desc').limit(300).get();
  res.json(snap.docs.map((d) => briefModel(d.id, d.data())));
}));
app.get('/api/models/:id', wrap(async (req, res) => {
  const d = await db.collection('models').doc(String(req.params['id'])).get();
  if (!d.exists) throw new Error('404 нет такой модели');
  const data = d.data()!;
  const jobs = await db.collection('conversionJobs').where('entityId', '==', d.id).get();
  res.json({ model: briefModel(d.id, data), files: { draft: data['draftFiles'] ?? null, published: data['publishedFiles'] ?? null },
    validation: data['validation'] ?? null, metadata: data['metadata'] ?? null,
    jobs: jobs.docs.map((j) => briefJob(j.id, j.data() as ConversionJobDoc)).sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0)) });
}));
app.get('/api/models/:id/thumbnail', wrap(async (req, res) => {
  const d = await db.collection('models').doc(String(req.params['id'])).get();
  const p = d.data()?.['draftFiles']?.thumbnail?.path ?? d.data()?.['publishedFiles']?.thumbnail?.path;
  if (!p) throw new Error('404 превью нет');
  res.setHeader('Content-Type', 'image/png');
  bucket.file(p).createReadStream().on('error', () => res.status(404).end()).pipe(res);
}));

// upload: multipart `file` (+ optional fields name, rig_id) — exactly the console's order of writes (upload.ts)
app.post('/api/models/upload', (req, res) => {
  let bb: ReturnType<typeof Busboy>;
  try { bb = Busboy({ headers: req.headers, limits: { files: 1, fileSize: FILE_SIZE_LIMITS.source } }); }
  catch { res.status(400).json({ detail: 'нужен multipart/form-data с полем file' }); return; }
  const fields: Record<string, string> = {};
  let saved: Promise<{ path: string; name: string; size: number; truncated: boolean }> | null = null;
  bb.on('field', (k, v) => { fields[k] = v; });
  bb.on('file', (_k, stream, info) => {
    const path = join(DATA, 'uploads', `${randomBytes(6).toString('hex')}_${info.filename.replace(/[^\w.\-]+/g, '_')}`);
    let size = 0, truncated = false;
    stream.on('data', (c: Buffer) => { size += c.length; });
    stream.on('limit', () => { truncated = true; });
    saved = new Promise((ok, fail) => { const w = createWriteStream(path); stream.pipe(w); w.on('finish', () => ok({ path, name: info.filename, size, truncated })); w.on('error', fail); });
  });
  bb.on('close', async () => {
    if (!saved) { res.status(400).json({ detail: 'нет файла (поле file)' }); return; }
    const f = await saved;
    const ext = f.name.includes('.') ? f.name.slice(f.name.lastIndexOf('.') + 1).toLowerCase() : '';
    const problem = uploadRejection(ext) ?? (f.truncated ? `файл больше ${FILE_SIZE_LIMITS.source / 1024 / 1024} МБ` : f.size === 0 ? 'файл пустой' : null);
    if (problem) { res.status(400).json({ detail: problem }); return; }
    const job = pjob('upload', `загрузка: ${f.name}`);
    res.json({ id: job.id });
    try {
      const entityId = newId('models'), uploadId = newId('jobs');
      const name = (fields['name'] || f.name.replace(/\.[^.]+$/, '')).slice(0, 120);
      await db.collection('models').doc(entityId).set({
        ...newModelDoc({ name, rigId: fields['rig_id'] || null }, Timestamp.now()),
        currentUploadId: uploadId, archiveEntry: null, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      });
      setJob(job, { message: 'файл → хранилище holo-web', progress: 0.1, upload_id: uploadId, result: { model_id: entityId } });
      await bucket.upload(f.path, { destination: `drafts/models/${entityId}/${uploadId}/source.${ext}`, contentType: 'application/octet-stream' });
      setJob(job, { message: 'ждёт конвертера', progress: 0.2 });
      waitConversion(job, entityId, uploadId);
    } catch (e) { setJob(job, { status: 'failed', message: (e as Error).message }); }
  });
  req.pipe(bb);
});

/** the upload job mirrors the conversion job the trigger queues for it */
function waitConversion(job: PJob, entityId: string, uploadId: string): void {
  const t0 = Date.now();
  const unsub = db.collection('conversionJobs').where('uploadId', '==', uploadId).onSnapshot(async (snap) => {
    const cj = snap.docs[0];
    if (!cj) return;
    const b = briefJob(cj.id, cj.data() as ConversionJobDoc);
    if (b.status === 'done' || b.status === 'failed') {
      unsub();
      const m = (await db.collection('models').doc(entityId).get()).data() ?? {};
      const dup = m['duplicateOf'] ?? null;
      setJob(job, { status: b.status, progress: 1, message: b.status === 'failed' ? b.message : dup ? `такой файл уже есть: ${dup}` : 'готово — черновик в holo-web',
        result: { model_id: entityId, duplicate_of: dup, console_url: `${CONSOLE}/models/${entityId}` } });
    } else setJob(job, { progress: 0.2 + 0.8 * b.progress, message: b.message ?? 'конвертация…' });
  });
  setTimeout(() => { if (job.status === 'running' && Date.now() - t0 > 3_600_000) { unsub(); setJob(job, { status: 'failed', message: 'конвертация не началась за час — работает ли конвертер?' }); } }, 3_600_000);
}

// export: the canonical GLB (draft) or the latest published GLB → a local file for the platform's catalogue
app.post('/api/models/:id/export', wrap(async (req, res) => {
  const d = await db.collection('models').doc(String(req.params['id'])).get();
  if (!d.exists) throw new Error('404 нет такой модели');
  const m = d.data()!;
  const ref = (req.body?.which === 'published' ? m['publishedFiles']?.outputs?.glb : null) ?? m['draftFiles']?.canonical ?? m['publishedFiles']?.outputs?.glb;
  if (!ref?.path) throw new Error('у модели ещё нет готового GLB (конвертация не закончена?)');
  const job = pjob('export', `экспорт: ${m['name']}`);
  res.json({ id: job.id });
  const out = join(DATA, 'exports', `${d.id}_${String(m['name']).replace(/[^\w\-]+/g, '_').slice(0, 60)}.glb`);
  bucket.file(ref.path).download({ destination: out })
    .then(() => setJob(job, { status: 'done', progress: 1, message: out, result: { out, files: { glb: out }, model_id: d.id } }))
    .catch((e: Error) => setJob(job, { status: 'failed', message: e.message }));
}));

// publish (04 §4.5) — the console's «Опубликовать»; rules and checks are the callable's own
app.post('/api/models/:id/publish', wrap(async (req, res) => {
  const id = String(req.params['id']);
  const job = pjob('publish', `публикация: ${id}`);
  res.json({ id: job.id });
  callable('publish', { kind: 'models', entityId: id })
    .then((r) => setJob(job, { status: 'done', progress: 1, message: 'опубликовано', result: { model_id: id, publish: r } }))
    .catch((e: Error) => setJob(job, { status: 'failed', message: e.message }));
}));

app.get('/api/jobs', wrap(async (_req, res) => {
  const snap = await db.collection('conversionJobs').orderBy('queuedAt', 'desc').limit(40).get();
  const conv = snap.docs.map((d) => briefJob(d.id, d.data() as ConversionJobDoc));
  const mine = [...pjobs.values()].sort((a, b) => b.created_at - a.created_at).slice(0, 40);
  res.json([...mine, ...conv]);
}));
app.post('/api/jobs/:id/cancel', (_req, res) => { res.status(400).json({ detail: 'конвертацию holo-web не отменить — она идёт в конвертере' }); });

// ---------------------------------------------------------------- server + /ws
const server = createServer(app);
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/ws' || !wsOk(req.headers)) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => {
    clients.add(ws);
    ws.send(JSON.stringify({ type: 'hello', studio: 'web' }));
    ws.on('close', () => clients.delete(ws));
  });
});

// Firestore → events (the platform's feed / activity, the console's own UI updates itself)
let first = true;
db.collection('conversionJobs').orderBy('queuedAt', 'desc').limit(20).onSnapshot((snap) => {
  if (first) { first = false; return; }
  for (const ch of snap.docChanges()) if (ch.type !== 'removed') publish({ type: 'job', job: briefJob(ch.doc.id, ch.doc.data() as ConversionJobDoc) });
}, () => { /* emulator restarted: the next snapshot resumes */ });
let firstM = true;
db.collection('models').orderBy('updatedAt', 'desc').limit(50).onSnapshot((snap) => {
  if (firstM) { firstM = false; return; }
  for (const ch of snap.docChanges()) publish({ type: 'models', model_id: ch.doc.id, status: ch.doc.data()['status'] });
}, () => { /* see above */ });

server.listen(PORT, '127.0.0.1', () => console.log(`[platform] http://127.0.0.1:${PORT} · консоль ${CONSOLE}`));
