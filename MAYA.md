# Maya · chat y configuración

Maya responde desde el propio servidor con el motor experto local y, después,
con el proveedor de IA configurado. **No usa OpenCode, no hay worker local y no
hay cola de órdenes.** Para código existe **Maya Code**: propone un parche, lo
revisas y se publica como commit. Nunca ejecuta comandos de terminal.

## 1. Cuenta de administrador

La cuenta admin se crea desde el servidor con `ADMIN_USERNAME` / `ADMIN_PASSWORD`
(o con `admin` / `200` si no defines nada en producción). Después puedes cambiar
el usuario y la contraseña en **Admin → Seguridad** y los cambios se conservan
al reiniciar y al desplegar.

La cuenta de arranque (`admin` / `200`, o `ADMIN_*` si las defines) solo se
reaplica mientras no hayas cambiado las credenciales en el panel. Desde el
primer cambio, tus credenciales se guardan y sobreviven a reinicios y
despliegues; `ADMIN_FORCE_RESET=1` vuelve a imponer las del entorno. La cuenta
admin admite contraseñas desde 3 caracteres; los usuarios del foro siguen
necesitando 8.

No hay registro público de administradores.

### ¿Olvidaste el usuario o la contraseña?

- **En local**: `npm run admin:reset -- --user admin` genera una contraseña
temporal y la muestra una vez. Para fijar una tú mismo:
`npm run admin:reset -- --user admin --password "MiClaveSegura"`.
- **En Render (si aún puedes entrar)**: cambia el usuario y la contraseña en
Admin → Seguridad; se guardan en la base y sobreviven a los reinicios.
- **En Render (si te has quedado fuera)**: define `ADMIN_USERNAME` y
`ADMIN_PASSWORD` en Environment, añade `ADMIN_FORCE_RESET=1` y reinicia. El
arranque vuelve a imponer esa cuenta. Quita `ADMIN_FORCE_RESET` después para
que los cambios del panel se conserven.

## 2. Motor de IA

Maya usa `src/lib/ai_provider.js`. Funciona sin clave con Pollinations, pero ese
servicio gratuito puede responder `429` cuando está saturado. Para que responda
siempre, añade **una** de estas claves en Render:

```env
GROQ_API_KEY=...
# o
ZAI_API_KEY=...
# o
OPENROUTER_API_KEY=...
# o
CLOUDFLARE_API_TOKEN=...
CLOUDFLARE_ACCOUNT_ID=...
# o
GEMINI_API_KEY=...
# o
OPENAI_API_KEY=...
```

También se puede usar cualquier servicio compatible con el formato OpenAI:

```env
AI_API_KEY=...
AI_BASE_URL=https://api.ejemplo.com/v1
AI_MODEL=modelo
```

Opcionalmente, `AI_PROVIDER=groq` (o el proveedor elegido) lo pone primero en la
cadena. Si un proveedor falla o agota su cuota, se prueba el siguiente y, como
último recurso, el motor experto local sigue respondiendo.

## 3. Usar a Maya

Abre **Más → Administrador**, entra con la cuenta administradora y escribe en el
chat. Esa Maya es la **asistente del proyecto**: habla del panel, las métricas,
las prioridades y las ideas de mejora; no es el chat de diagnóstico de coches.
Si preguntas por una avería, te deriva al Chat IA normal. El historial se guarda
en este navegador.

No existe el comando `agente:` ni una cola de trabajo. Para cambios de código
usa la sección **Maya · Código** del panel (ver abajo).

## 4. Cambios de código · Maya Code

Dentro de **Admin → Maya · Código** puedes elegir un archivo, explicar el cambio
y pedirle a Maya un parche. Maya devuelve ediciones literales, el servidor las
valida y el panel enseña el diff. Nada se escribe ni se publica hasta que pulses
**Publicar en GitHub** y escribas `PUBLICAR` para confirmar.

### Qué puede tocar

- `public/` (HTML, CSS, JS, service worker y manifiesto de la PWA).
- `src/` (backend y librerías).
- `server.js`.

Quedan fuera `.env`, `data/`, `android/`, `deploy/`, `node_modules`, `vendor`,
configuración de Render y dependencias. Los archivos de más de 400 KB no se
abren y Maya propone como máximo 6 ediciones por cambio.

### Publicación

Para publicar en producción hacen falta estas variables en Render:

```env
MAYA_CODE_REPO=pirocuervo89/diagnostico-mecanica
MAYA_CODE_BRANCH=master
MAYA_CODE_GITHUB_TOKEN=github_pat_...
MAYA_CODE_PUBLISH_KEY=una-clave-larga-y-distinta-de-la-del-admin
```

El token debe ser un token fine-grained con permiso **Contents: Read and write**
solo sobre ese repositorio. No lo pongas en el navegador ni en `render.yaml`:
vive únicamente en el servidor. `MAYA_CODE_PUBLISH_KEY` es la segunda llave que
se escribe en el panel justo antes de publicar; no se guarda en el navegador.
Así una sesión admin robada no basta para escribir código. `MAYA_CODE_ENABLED=0`
desactiva toda la sección. Si prefieres otro nombre para la variable, también se
acepta `GITHUB_TOKEN` como respaldo.

Cada publicación crea un commit en la rama indicada. Render tiene
`autoDeploy: true`, así que lanza el despliegue y el `Dockerfile` ejecuta las
pruebas; si alguna falla, la versión anterior sigue publicada.

### Límites y seguridad

- Solo la sesión administradora puede proponer, aplicar o publicar.
- En producción no se escribe en el disco efímero: el botón **Aplicar en local**
solo aparece fuera de producción.
- El archivo se envía al proveedor de IA configurado (`GROQ_API_KEY`,
`GEMINI_API_KEY`, etc.). No se envían `.env` ni datos de usuarios.
- Maya no ejecuta comandos, no instala paquetes y no toca el APK nativo. La app
Android que envuelve la PWA recibe los cambios de la web; el proyecto Android
nativo no se recompila desde el panel.

## 5. Variables que ya no se usan

Puedes borrar de Render y del `.env`:

```env
MAYA_AGENT_TOKEN=...
MAYA_AGENT_URL=...
MAYA_AGENT_OPENCODE=...
MAYA_AGENT_MODEL=...
```

El token `MAYA_AGENT_TOKEN` era un secreto interno compartido entre la web y el
worker; no era una API de pago ni una clave de IA. Ya no hace falta.
