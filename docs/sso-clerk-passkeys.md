# Clerk: passkeys y SSO — puesta en marcha

El backend está implementado y probado (ID-195). La decisión y sus
consecuencias están en el [ADR 0003](adr/0003-clerk-para-passkeys-y-sso.md).
Lo que queda es configurar Clerk y, cuando exista la app web (ID-187), integrar
el SDK de React según el contrato de abajo.

## 1. Crear la aplicación en Clerk

1. En [dashboard.clerk.com](https://dashboard.clerk.com) crea la aplicación
   "Idealize". Clerk crea una instancia **development**; la **production** se
   crea cuando haya dominio propio.
2. **User & Authentication → Passkeys:** habilítalas. Si quieres que se pueda
   entrar *solo* con passkey, deja el correo como identificador y la passkey
   como primer factor.
3. **SSO connections:** agrega los proveedores sociales que se quieran y, si
   corresponde, **Microsoft** como conexión enterprise (Entra ID). Ver en el ADR
   por qué no conviene ofrecer a la vez el SSO de Entra ID directo y a través de
   Clerk en el mismo entorno.

## 2. Agregar el correo y el nombre al token de sesión

**Obligatorio.** El token de sesión de Clerk no trae el correo por defecto, y la
API rechaza el canje sin él. En **Sessions → Customize session token**:

```json
{
  "email": "{{user.primary_email_address}}",
  "name": "{{user.full_name}}"
}
```

## 3. Orígenes autorizados

La API exige que el claim `azp` del token sea uno de los orígenes de la app web.
Son los mismos que se configuran en Clerk como orígenes permitidos:

- desarrollo: `http://localhost:5173`
- producción: el dominio de la app web

## 4. Webhook

En **Webhooks → Add endpoint**:

- URL: `https://<host-de-la-api>/webhooks/clerk`
- Eventos: `user.updated` y `user.deleted` (el resto se acepta y se ignora)

Copia el **Signing secret** (`whsec_…`): es `CLERK_WEBHOOK_SECRET`.

Para probarlo en local, expón la API con un túnel (por ejemplo `ngrok http 3000`)
y usa esa URL.

## Variables que consume la API

| Variable | Para qué |
|---|---|
| `CLERK_FRONTEND_API_URL` | URL del Frontend API de la instancia (panel → API keys). Es el emisor de los tokens y de ahí sale el JWKS |
| `CLERK_AUTHORIZED_PARTIES` | Orígenes de la app web, separados por comas |
| `CLERK_WEBHOOK_SECRET` | Firma de los webhooks. **De Key Vault, nunca del repositorio** |

Sin las dos primeras, `POST /auth/clerk` responde 503. Sin la tercera,
`/webhooks/clerk` responde 503. En ningún caso deja de arrancar la API.

La API **no** necesita la *secret key* de Clerk: el JWKS es público. La
*publishable key* es solo del frontend.

### En Azure

El despliegue lee estos valores del repositorio de GitHub (entorno `dev`):

- **Variables:** `CLERK_FRONTEND_API_URL`, `CLERK_AUTHORIZED_PARTIES`
- **Secreto:** `CLERK_WEBHOOK_SECRET`. Bicep lo guarda en Key Vault como
  `clerk-webhook-secret` y la Container App lo referencia desde ahí.

### En local

`docker compose` los toma del `.env` o del shell. `CLERK_AUTHORIZED_PARTIES`
vale `http://localhost:5173` por omisión.

## Contrato con la app web (para ID-187 / ID-192)

1. Instalar `@clerk/clerk-react` y envolver la app en `<ClerkProvider
   publishableKey={import.meta.env.VITE_CLERK_PUBLISHABLE_KEY}>`.
2. Mostrar `<SignIn />` (o un botón "Entrar con passkey / SSO" que lo abra)
   junto al login local. Las passkeys se gestionan desde `<UserProfile />`.
3. Al quedar autenticado en Clerk, canjear **una vez** el token por la sesión de
   Idealize y usar esa en adelante, igual que con el login local:

```ts
const { getToken } = useAuth();

const respuesta = await fetch(`${API}/auth/clerk`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${await getToken()}` },
});
// 200 → { token, user }: guardar `token` como con /auth/sesion.
// 409 CUENTA_EXISTENTE → ese correo ya tiene cuenta local o de Entra ID.
// 401 SSO_RECHAZADO → token inválido; volver a pedir inicio de sesión.
const { token, user } = await respuesta.json();
```

El token de Clerk dura alrededor de un minuto: hay que canjearlo apenas se
obtiene, no guardarlo.

## Qué valida el canje, y por qué

| Comprobación | Si faltara |
|---|---|
| Firma RS256 contra el JWKS de la instancia | Cualquiera podría fabricar un token |
| Algoritmo fijo en RS256 | Pasaría un token `alg: none` o firmado con la clave pública como secreto HMAC |
| `iss` = Frontend API | Serviría un token de otra instancia de Clerk |
| `exp` / `nbf` (5 s de tolerancia) | Un token viejo capturado seguiría sirviendo |
| `azp` en los orígenes autorizados | Un token emitido para otro sitio de la misma instancia serviría acá |
| `sts` activo | Entraría alguien con tareas obligatorias pendientes en Clerk |
| `email` presente | La cuenta se crearía sin correo, o con uno inventado |

Cada fila tiene su test con el token manipulado en `apps/api/test/clerk.test.ts`,
contra un Clerk falso con claves RSA generadas en el test. La firma de los
webhooks se prueba además con el vector oficial de Svix.
