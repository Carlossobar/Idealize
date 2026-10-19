# ADR 0003 — Clerk como proveedor de identidad para passkeys y SSO

- **Estado:** aceptada
- **Fecha:** 2026-10-14
- **Historia:** ID-195
- **Relacionada:** ID-25 (login local y SSO con Entra ID), ID-187 / ID-192 (app web y pantalla de login)

## Contexto

Idealize ya autentica de dos formas (ID-25): cuenta local con contraseña y SSO
directo contra Microsoft Entra ID con OIDC + PKCE. Las dos terminan igual: la API
emite su **sesión propia** (HMAC, `via` en los claims) y todo lo demás —la matriz
de autorización incluida— solo entiende esa sesión.

Faltan dos cosas que ninguna de las dos cubre bien:

1. **Passkeys (WebAuthn).** Hacerlas a mano implica registrar credenciales,
   guardar claves públicas por dispositivo, verificar atestaciones y manejar la
   recuperación de cuenta. Es mucha superficie de seguridad para un equipo de
   curso.
2. **Más de un IdP sin un flujo OIDC por proveedor.** El SSO de Entra ID depende
   de que el tenant de la universidad deje registrar la aplicación, que es el
   riesgo número 1 del proyecto.

## Decisión

Se agrega **Clerk** como tercer camino de entrada, **complementario** al login
local y a Entra ID directo, sin reemplazarlos.

- Clerk autentica en el navegador: passkeys, SSO social o enterprise (Entra ID
  incluido, como conexión de Clerk) y lo que se habilite en su panel.
- El navegador manda a `POST /auth/clerk` el token de sesión que le da Clerk
  (`getToken()`). La API lo valida con `jose` contra el JWKS de la instancia
  —firma RS256, emisor, `exp`/`nbf`, `azp` contra los orígenes autorizados,
  `sts`— y **lo canjea por la sesión propia** con `via: 'clerk'`.
- La cuenta se casa por `(external_provider = 'clerk', external_subject = user_id)`,
  nunca por correo, igual que con Entra ID.
- Los webhooks de Clerk (`/webhooks/clerk`, firmados con Svix) sincronizan
  correo y nombre, y dejan constancia de los borrados.

### Por qué canjear y no aceptar el token de Clerk en cada petición

- **Un solo tipo de sesión en toda la API.** `authenticate`, `requireRole` y la
  matriz de ID-24 no cambian, y no hay un segundo camino de validación que
  probar en cada ruta.
- **Sin dependencia de red por petición.** El token de Clerk vive alrededor de
  un minuto y obliga a refrescarlo y revalidarlo constantemente; la sesión
  propia se verifica con un HMAC local.
- **Mismo patrón que Entra ID.** Quien conoce un flujo conoce el otro.

### Por qué no usar el SDK de backend de Clerk

La validación son tres llamadas a `jose`, que ya es dependencia del proyecto, y
no hace falta la *secret key* de Clerk: el JWKS del Frontend API es público. Un
secreto menos en Key Vault y un SDK menos que mantener al día. El único secreto
de Clerk que usa la API es el de firma de los webhooks.

### Por qué no reemplazar Entra ID directo

ID-25 está implementado y probado, y el login local es el respaldo cuando ningún
IdP está disponible. Clerk se configura por entorno: si sus variables faltan, la
API arranca igual y solo sus rutas responden 503, como pasa con Entra ID.

## Consecuencias

- **Una misma persona puede tener dos cuentas** si entra por Entra ID directo y
  después por Entra ID a través de Clerk: son identidades distintas
  (`entra-id/<oid>` contra `clerk/<user_id>`). El canje no las fusiona solo y
  responde 409 `CUENTA_EXISTENTE` si el correo ya pertenece a otra cuenta. **En
  cada entorno conviene ofrecer un solo camino hacia Entra ID**: si Clerk está
  configurado, el SSO de Entra ID va como conexión de Clerk.
- **La revocación en Clerk no corta la sesión de Idealize al instante.** Si se
  borra o se bloquea a alguien en Clerk, no consigue sesiones nuevas, pero la
  vigente dura hasta 8 horas. Es el mismo comportamiento que con Entra ID.
- **El correo exige configuración en el panel.** El token de Clerk no lo trae
  por defecto; hay que agregar los claims `email` y `name` al token de sesión
  (ver `docs/sso-clerk-passkeys.md`). Sin ellos, el canje se rechaza.
- **Las passkeys están atadas al dominio** (RP ID). En producción hace falta un
  dominio propio estable para la app web; cambiarlo invalida las passkeys
  registradas.
- **Dependencia de un tercero con plan gratuito acotado.** Hoy alcanza para el
  volumen del curso; si se supera, el login local y Entra ID siguen funcionando.

## Revisión

Se revisa si aparece cualquiera de estas:

- El tenant de la universidad permite registrar la aplicación y se decide
  ofrecer Entra ID solo por el camino directo.
- Se necesita cortar sesiones al instante (lista de revocación o comprobación
  contra la base en `authenticate`).
- El plan de Clerk deja de alcanzar o cambia sus condiciones.
