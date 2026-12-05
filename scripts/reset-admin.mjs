#!/usr/bin/env node
// Restablece (o crea) la cuenta de administrador sin pasar por la web.
//
//   npm run admin:reset -- --user admin --generate
//   npm run admin:reset -- --user admin --password "MiClaveSegura"
//
// Sirve para recuperar el acceso cuando se olvidan el usuario o la contraseña.
// Si el usuario ya existe se promociona a admin y se invalida su sesión; si no
// existe se crea. No imprime secretos salvo la contraseña temporal generada.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);

function arg(name, fallback = '') {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? String(args[index + 1] || '') : fallback;
}

const dbPath = path.resolve(
  arg('db', process.env.FORUM_DB_PATH || path.join(ROOT, 'data', 'forum.sqlite'))
);
if (!fs.existsSync(dbPath)) {
  console.error(`No existe la base de datos: ${dbPath}`);
  console.error('Arranca el servidor una vez (npm start) para crearla y vuelve a intentarlo.');
  process.exit(1);
}

const username = arg('user').trim().toLowerCase();
if (!/^[a-z0-9]{3,24}$/.test(username)) {
  console.error('Usuario no válido: entre 3 y 24 caracteres, solo letras minúsculas y números (sin ñ, acentos ni espacios).');
  process.exit(1);
}

let password = arg('password');
let generated = false;
if (!password) {
  password = `Temp-${crypto.randomBytes(4).toString('hex')}`;
  generated = true;
}
// La cuenta admin es la única que puede usar una clave corta (p. ej. "200").
if (password.length < 3) {
  console.error('La contraseña debe tener al menos 3 caracteres.');
  process.exit(1);
}

const salt = crypto.randomBytes(16).toString('hex');
const hash = crypto.scryptSync(password, salt, 64).toString('hex');
const now = new Date().toISOString();

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA busy_timeout = 5000');
try {
  const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'").get();
  if (!table) {
    console.error(`La base ${dbPath} no tiene la tabla users.`);
    process.exit(1);
  }
  const existing = db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(username);
  if (existing) {
    db.prepare("UPDATE users SET role = 'admin', password_salt = ?, password_hash = ? WHERE id = ?")
      .run(salt, hash, existing.id);
    // Al cambiar la contraseña, las sesiones abiertas dejan de ser válidas.
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existing.id);
  } else {
    db.prepare(`
      INSERT INTO users (username, display_name, password_salt, password_hash, role, avatar_color, created_at, last_seen)
      VALUES (?, ?, ?, ?, 'admin', '#f39c12', ?, ?)
    `).run(username, username, salt, hash, now, now);
  }
  // Marca las credenciales como elegidas por el dueño: el arranque ya no
  // impondrá admin/200 ni ADMIN_* encima de este cambio.
  db.exec('CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('admin_credentials_custom', '1') ON CONFLICT(key) DO UPDATE SET value = '1'").run();
  console.log(`Administrador ${existing ? 'actualizado' : 'creado'}: ${username}`);
  if (generated) console.log(`Contraseña temporal: ${password}`);
  else console.log('Contraseña actualizada.');
  console.log('Entra en la app → Admin. Puedes cambiarla repitiendo el comando con --password.');
} finally {
  db.close();
}
