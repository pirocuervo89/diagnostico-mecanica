import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { callAI, aiStatus } from './ai_provider.js';

// Maya Code no es un editor libre: trabaja sobre una lista cerrada de archivos
// de la web/PWA y del servidor, propone cambios pequeños y exige confirmación
// antes de escribir o publicar. Los archivos de configuración, secretos,
// datos, Android nativo y dependencias quedan fuera a propósito.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MAX_FILE_BYTES = 400_000;
const MAX_FILES = 300;
const MAX_PROPOSALS = 30;
const PROPOSAL_TTL_MS = 30 * 60 * 1000;

const PUBLIC_FILES = new Set([
  'public/index.html',
  'public/offline.html',
  'public/sw.js',
  'public/manifest.webmanifest'
]);

const BLOCKED_PARTS = new Set([
  'node_modules', 'vendor', '.git', 'data', 'android', 'deploy',
  'backups', '.tmp', 'download', 'img', 'fonts', 'models', 'video',
  'promo', 'legal'
]);

const proposals = new Map();

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function codeEnabled(env = process.env) {
  const value = String(env.MAYA_CODE_ENABLED ?? '1').trim().toLowerCase();
  return !['0', 'false', 'off', 'no'].includes(value);
}

function githubConfig(env = process.env) {
  return {
    repo: String(env.MAYA_CODE_REPO || 'pirocuervo89/diagnostico-mecanica').trim(),
    branch: String(env.MAYA_CODE_BRANCH || 'master').trim(),
    token: String(env.MAYA_CODE_GITHUB_TOKEN || env.GITHUB_TOKEN || '').trim()
  };
}

function publishKey(env = process.env) {
  return String(env.MAYA_CODE_PUBLISH_KEY || '').trim();
}

function sameSecret(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  return left.length > 0 && left.length === right.length && crypto.timingSafeEqual(left, right);
}

function validRepo(repo) {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo);
}

function safeParts(rel) {
  return rel.split('/').every(part => part && !part.startsWith('.') && !BLOCKED_PARTS.has(part));
}

/**
 * Convierte una ruta del panel en una ruta relativa permitida. Lanza 400/403
 * para cualquier intento de salir del proyecto o tocar secretos.
 */
export function normalizeCodePath(input) {
  const raw = String(input ?? '').trim().replace(/\\/g, '/');
  if (!raw || raw.length > 300 || raw.includes('\0') || raw.startsWith('/')) {
    throw httpError(400, 'Ruta de archivo no válida.');
  }

  const rel = path.posix.normalize(raw);
  if (!rel || rel === '.' || rel.startsWith('../') || rel.includes('/../') || !safeParts(rel)) {
    throw httpError(403, 'Ese archivo no está permitido para Maya Code.');
  }

  if (rel === 'server.js') return rel;
  if (PUBLIC_FILES.has(rel)) return rel;

  const ext = path.posix.extname(rel).toLowerCase();
  if (rel.startsWith('public/js/') && ext === '.js' && !rel.split('/').includes('vendor')) return rel;
  if (rel.startsWith('public/css/') && ext === '.css') return rel;
  if (rel.startsWith('src/') && (ext === '.js' || ext === '.mjs')) return rel;

  throw httpError(403, 'Solo se pueden editar archivos de código de public/, src/ y server.js.');
}

function resolveCodeFile(rel) {
  const clean = normalizeCodePath(rel);
  const abs = path.resolve(ROOT, clean);
  const root = ROOT.endsWith(path.sep) ? ROOT : `${ROOT}${path.sep}`;
  if (!abs.startsWith(root)) throw httpError(403, 'Ruta fuera del proyecto.');
  return { rel: clean, abs };
}

export function readCodeFile(inputPath) {
  const { rel, abs } = resolveCodeFile(inputPath);
  let stat;
  try {
    stat = fs.lstatSync(abs);
  } catch {
    throw httpError(404, 'El archivo ya no existe.');
  }
  if (stat.isSymbolicLink()) throw httpError(403, 'No se editan enlaces simbólicos.');
  if (!stat.isFile()) throw httpError(400, 'La ruta no es un archivo.');
  if (stat.size > MAX_FILE_BYTES) {
    throw httpError(413, `El archivo es demasiado grande para Maya Code (máximo ${Math.round(MAX_FILE_BYTES / 1024)} KB).`);
  }

  const content = fs.readFileSync(abs, 'utf8');
  if (content.includes('\0')) throw httpError(400, 'El archivo parece binario.');
  return {
    path: rel,
    abs,
    content,
    bytes: stat.size,
    sha256: crypto.createHash('sha256').update(content).digest('hex')
  };
}

function walkCodeFiles(dir, accept, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (entry.name.startsWith('.') || BLOCKED_PARTS.has(entry.name)) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkCodeFiles(abs, accept, out);
      continue;
    }
    if (!entry.isFile()) continue;
    const rel = path.relative(ROOT, abs).split(path.sep).join('/');
    if (!accept(rel)) continue;
    try {
      const file = readCodeFile(rel);
      out.set(rel, { path: rel, bytes: file.bytes });
    } catch { /* archivo no editable: se omite */ }
  }
}

export function listCodeFiles() {
  const files = new Map();
  for (const rel of PUBLIC_FILES) {
    try {
      const file = readCodeFile(rel);
      files.set(rel, { path: rel, bytes: file.bytes });
    } catch { /* puede no existir en una instalación antigua */ }
  }

  walkCodeFiles(path.join(ROOT, 'public', 'js'), rel => rel.endsWith('.js') && !rel.split('/').includes('vendor'), files);
  walkCodeFiles(path.join(ROOT, 'public', 'css'), rel => rel.endsWith('.css'), files);
  walkCodeFiles(path.join(ROOT, 'src'), rel => rel.endsWith('.js') || rel.endsWith('.mjs'), files);

  return [...files.values()]
    .sort((a, b) => a.path.localeCompare(b.path, 'es'))
    .slice(0, MAX_FILES);
}

function cleanText(value, max) {
  return String(value ?? '').replace(/\r/g, '').trim().slice(0, max);
}

/**
 * Aplica ediciones literales sobre el contenido. Cada `find` debe aparecer una
 * sola vez en el estado actual; así Maya no puede aplicar un parche ambiguo.
 */
export function applyEditsToContent(content, edits) {
  if (!Array.isArray(edits) || edits.length < 1) {
    throw httpError(422, 'Maya no ha propuesto ningún cambio aplicable.');
  }
  if (edits.length > 8) throw httpError(422, 'Maya ha propuesto demasiados cambios; pide uno más pequeño.');

  let current = String(content);
  const normalized = [];

  for (const [index, raw] of edits.entries()) {
    if (!raw || typeof raw !== 'object') throw httpError(422, `El cambio ${index + 1} no es válido.`);
    const find = String(raw.find ?? raw.old ?? raw.search ?? '');
    const replace = String(raw.replace ?? raw.new ?? raw.replacement ?? '');
    if (!find) throw httpError(422, `El cambio ${index + 1} no indica qué texto reemplazar.`);
    if (find.length > 30_000 || replace.length > 40_000) {
      throw httpError(422, `El cambio ${index + 1} es demasiado grande.`);
    }
    if (find === replace) throw httpError(422, `El cambio ${index + 1} no modifica nada.`);

    const first = current.indexOf(find);
    if (first < 0) {
      throw httpError(422, `Maya ha propuesto un fragmento que ya no coincide con el archivo (cambio ${index + 1}).`);
    }
    if (current.indexOf(find, first + 1) !== -1) {
      throw httpError(422, `El fragmento del cambio ${index + 1} aparece más de una vez; hay que ser más específico.`);
    }

    current = `${current.slice(0, first)}${replace}${current.slice(first + find.length)}`;
    normalized.push({ find, replace });
  }

  if (current === content) throw httpError(422, 'El cambio no modifica el archivo.');
  return { content: current, edits: normalized };
}

/** Valida sintaxis antes de escribir o publicar. */
export function checkCodeSyntax(rel, content) {
  const ext = path.posix.extname(rel).toLowerCase();
  if (ext === '.json' || ext === '.webmanifest') {
    try {
      JSON.parse(content);
    } catch (error) {
      throw httpError(422, `El JSON no es válido: ${error.message}`);
    }
    return;
  }
  if (ext !== '.js' && ext !== '.mjs') return;

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dym-maya-code-'));
  const file = path.join(dir, 'comprobacion.mjs');
  try {
    fs.writeFileSync(file, content, 'utf8');
    const result = spawnSync(process.execPath, ['--check', file], {
      encoding: 'utf8',
      timeout: 12_000
    });
    if (result.status !== 0) {
      const detail = String(result.stderr || result.stdout || 'Sintaxis no válida')
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean)
        .find(line => !line.startsWith('node:') && !line.includes('comprobacion.mjs')) || 'Sintaxis no válida';
      throw httpError(422, `El código no pasa la comprobación de sintaxis: ${detail.slice(0, 300)}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function buildPrompt(rel, content, instruction) {
  const marker = crypto.randomBytes(8).toString('hex');
  const start = `[[[MAYA_${marker}_INICIO]]]`;
  const end = `[[[MAYA_${marker}_FIN]]]`;
  return [
    'Eres Maya Code, la ingeniera de software del proyecto Diagnóstico y Mecánica.',
    'Estás dentro del panel de administración y vas a modificar UN solo archivo del repositorio.',
    'Devuelve SOLO un objeto JSON válido, sin markdown ni explicaciones fuera del JSON.',
    'Formato exacto: {"summary":"resumen breve en español","edits":[{"find":"texto literal exacto","replace":"texto nuevo"}]}',
    'Reglas obligatorias:',
    '- Usa entre 1 y 6 ediciones pequeñas y quirúrgicas. No reescribas el archivo entero.',
    '- `find` debe ser un fragmento literal que aparezca EXACTAMENTE UNA VEZ en el archivo.',
    '- Copia el fragmento con su sangría y saltos de línea exactos. No inventes ni resumas.',
    '- `replace` debe mantener el estilo del proyecto y no añadir dependencias.',
    '- No cambies archivos ni datos fuera de este archivo. No ejecutes comandos ni accedas a secretos.',
    '- Si no puedes hacer el cambio con seguridad, devuelve {"summary":"No se puede aplicar con seguridad","edits":[]}.',
    `Archivo: ${rel}`,
    `Tamaño: ${content.length} caracteres.`,
    `Instrucción del administrador: ${instruction}`,
    '',
    `Contenido actual (delimitado por ${start} y ${end}):`,
    start,
    content,
    end
  ].join('\n');
}

function parseAiProposal(text) {
  let raw = String(text || '').trim();
  raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw httpError(502, 'Maya no ha devuelto un JSON de cambios válido. Prueba con una instrucción más concreta.');
  }

  let data;
  try {
    data = JSON.parse(raw.slice(start, end + 1));
  } catch {
    throw httpError(502, 'Maya ha devuelto un cambio con formato inválido. Prueba de nuevo o con una instrucción más pequeña.');
  }

  const summary = cleanText(data.summary || data.resumen, 600) || 'Cambio propuesto por Maya.';
  const edits = Array.isArray(data.edits) ? data.edits : (Array.isArray(data.cambios) ? data.cambios : []);
  return { summary, edits };
}

function lineCount(text) {
  return String(text || '').split('\n').length;
}

function cleanupProposals() {
  const now = Date.now();
  for (const [id, proposal] of proposals) {
    if (now - proposal.createdAtMs > PROPOSAL_TTL_MS) proposals.delete(id);
  }
  while (proposals.size > MAX_PROPOSALS) {
    const oldest = proposals.keys().next().value;
    if (!oldest) break;
    proposals.delete(oldest);
  }
}

function getProposal(id, userId) {
  cleanupProposals();
  const proposal = proposals.get(String(id || ''));
  if (!proposal || String(proposal.userId) !== String(userId)) {
    throw httpError(404, 'La propuesta ha caducado o no existe. Vuelve a pedírsela a Maya.');
  }
  return proposal;
}

/** Pide a Maya un parche y lo guarda en memoria hasta que el admin lo confirme. */
export async function proposeCodeChange({ path: inputPath, instruction, userId, env = process.env }) {
  if (!codeEnabled(env)) throw httpError(403, 'Maya Code está desactivado en este servidor.');

  const text = cleanText(instruction, 2000);
  if (text.length < 8) throw httpError(400, 'Explica el cambio con un poco más de detalle (mínimo 8 caracteres).');

  const file = readCodeFile(inputPath);
  const prompt = buildPrompt(file.path, file.content, text);
  const ai = await callAI(prompt, {
    temperature: 0.15,
    maxOutputTokens: 6000,
    timeoutMs: 70_000,
    deadlineMs: 85_000,
    hardCapMs: 70_000
  });

  if (!ai?.ok || !ai.text) {
    throw httpError(503, 'Maya no ha podido consultar el proveedor de IA. Revisa la clave o inténtalo de nuevo.');
  }

  const parsed = parseAiProposal(ai.text);
  const applied = applyEditsToContent(file.content, parsed.edits);
  checkCodeSyntax(file.path, applied.content);

  const id = crypto.randomUUID();
  const proposal = {
    id,
    path: file.path,
    baseHash: file.sha256,
    originalBytes: file.bytes,
    content: applied.content,
    summary: parsed.summary,
    instruction: text,
    edits: applied.edits,
    added: applied.edits.reduce((total, edit) => total + lineCount(edit.replace), 0),
    removed: applied.edits.reduce((total, edit) => total + lineCount(edit.find), 0),
    provider: ai.providerLabel || ai.provider || '',
    model: ai.model || '',
    userId,
    createdAt: new Date().toISOString(),
    createdAtMs: Date.now()
  };
  proposals.set(id, proposal);
  cleanupProposals();

  return {
    id,
    path: proposal.path,
    summary: proposal.summary,
    edits: proposal.edits,
    added: proposal.added,
    removed: proposal.removed,
    originalBytes: proposal.originalBytes,
    provider: proposal.provider,
    model: proposal.model,
    createdAt: proposal.createdAt
  };
}

/** Solo para desarrollo local: en producción el archivo se perdería al reiniciar. */
export function applyCodeChange({ proposalId, userId, env = process.env }) {
  if (!codeEnabled(env)) throw httpError(403, 'Maya Code está desactivado en este servidor.');
  if (String(env.NODE_ENV || '') === 'production') {
    throw httpError(403, 'En producción no se escribe en el disco efímero. Publica el cambio en GitHub.');
  }

  const proposal = getProposal(proposalId, userId);
  const current = readCodeFile(proposal.path);
  if (current.sha256 !== proposal.baseHash) {
    throw httpError(409, 'El archivo ha cambiado desde que Maya hizo la propuesta. Vuelve a pedirla.');
  }
  checkCodeSyntax(proposal.path, proposal.content);

  const stat = fs.statSync(current.abs);
  const temp = path.join(path.dirname(current.abs), `.${path.basename(current.abs)}.maya-${crypto.randomBytes(4).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(temp, proposal.content, { encoding: 'utf8', mode: stat.mode });
    fs.renameSync(temp, current.abs);
  } finally {
    try { fs.rmSync(temp, { force: true }); } catch { /* ya se movió */ }
  }

  proposals.delete(proposal.id);
  return {
    ok: true,
    path: proposal.path,
    bytes: Buffer.byteLength(proposal.content, 'utf8'),
    restartNeeded: proposal.path === 'server.js' || proposal.path.startsWith('src/'),
    detail: 'Aplicado en este servidor. Si es un archivo del servidor, reinicia para cargarlo.'
  };
}

async function githubRequest(url, { token, method = 'GET', body } = {}) {
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'diagnostico-mecanica-maya-code'
  };
  if (body) headers['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000)
    });
  } catch (error) {
    throw httpError(502, `No se ha podido conectar con GitHub: ${error.message}`);
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    let message = data?.message ? String(data.message).slice(0, 200) : `HTTP ${response.status}`;
    if (response.status === 401) message = 'GitHub ha rechazado el token. Comprueba que sigue activo.';
    if (response.status === 403) message = 'El token de GitHub no tiene permiso de escritura sobre el repositorio.';
    if (response.status === 404) message = 'No se encuentra el repositorio o el archivo en GitHub.';
    if (response.status === 409) message = 'El archivo ha cambiado en GitHub mientras Maya preparaba el cambio.';
    throw httpError(response.status === 409 ? 409 : 502, `GitHub: ${message}`);
  }
  return data;
}

/** Publica el parche como commit en GitHub; Render lo despliega después. */
export async function publishCodeChange({ proposalId, userId, confirm, providedKey, env = process.env }) {
  if (!codeEnabled(env)) throw httpError(403, 'Maya Code está desactivado en este servidor.');
  if (String(confirm || '') !== 'PUBLICAR') {
    throw httpError(400, 'Falta la confirmación exacta para publicar el cambio.');
  }

  const proposal = getProposal(proposalId, userId);
  const requiredKey = publishKey(env);
  if (!requiredKey) {
    throw httpError(503, 'Falta MAYA_CODE_PUBLISH_KEY en el servidor; el cambio se ha preparado pero no se puede publicar.');
  }
  if (!sameSecret(providedKey, requiredKey)) {
    throw httpError(403, 'La clave de publicación no es correcta.');
  }

  const config = githubConfig(env);
  if (!config.token) {
    throw httpError(503, 'Falta el token de GitHub en el servidor; el cambio se ha preparado pero no se puede publicar.');
  }
  if (!validRepo(config.repo)) throw httpError(503, 'MAYA_CODE_REPO no tiene el formato usuario/repositorio.');

  checkCodeSyntax(proposal.path, proposal.content);
  const encodedPath = proposal.path.split('/').map(encodeURIComponent).join('/');
  const contentsUrl = `https://api.github.com/repos/${config.repo}/contents/${encodedPath}?ref=${encodeURIComponent(config.branch)}`;

  const remote = await githubRequest(contentsUrl, { token: config.token });
  if (!remote || remote.type !== 'file' || !remote.sha) {
    throw httpError(502, 'GitHub no ha devuelto un archivo válido para comparar.');
  }

  const remoteContent = Buffer.from(String(remote.content || '').replace(/\s/g, ''), 'base64').toString('utf8');
  const remoteHash = crypto.createHash('sha256').update(remoteContent).digest('hex');
  if (remoteHash !== proposal.baseHash) {
    throw httpError(409, 'El archivo ha cambiado en GitHub desde que Maya lo leyó. Vuelve a proponer el cambio sobre la versión actual.');
  }

  const commitMessage = `Maya: ${proposal.summary.slice(0, 120)}\n\nArchivo: ${proposal.path}\nSolicitud: ${proposal.instruction.slice(0, 280)}`;
  const result = await githubRequest(
    `https://api.github.com/repos/${config.repo}/contents/${encodedPath}`,
    {
      token: config.token,
      method: 'PUT',
      body: {
        message: commitMessage,
        content: Buffer.from(proposal.content, 'utf8').toString('base64'),
        sha: remote.sha,
        branch: config.branch
      }
    }
  );

  proposals.delete(proposal.id);
  return {
    ok: true,
    path: proposal.path,
    branch: config.branch,
    repo: config.repo,
    commit: result?.commit?.sha || '',
    commitUrl: result?.commit?.html_url || '',
    detail: 'Publicado en GitHub. Render desplegará el cambio tras pasar las pruebas; si fallan, seguirá la versión anterior.'
  };
}

export function discardCodeProposal({ proposalId, userId }) {
  const proposal = getProposal(proposalId, userId);
  proposals.delete(proposal.id);
  return { ok: true };
}

export function codeStatus(env = process.env) {
  const config = githubConfig(env);
  const enabled = codeEnabled(env);
  const ai = aiStatus(env);
  const keyConfigured = Boolean(publishKey(env));
  const repoValid = validRepo(config.repo);
  return {
    enabled,
    canApplyLocal: enabled && String(env.NODE_ENV || '') !== 'production',
    canPublish: enabled && Boolean(config.token) && repoValid && keyConfigured,
    githubConfigured: Boolean(config.token),
    publishKeyConfigured: keyConfigured,
    repoValid,
    repo: config.repo,
    branch: config.branch,
    ai: {
      configured: ai.configured,
      provider: ai.provider || null,
      providerLabel: ai.providerLabel || null,
      model: ai.model || null
    },
    maxFileBytes: MAX_FILE_BYTES
  };
}
