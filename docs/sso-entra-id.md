# SSO con Microsoft Entra ID — puesta en marcha

La implementación está completa y probada (ID-25). Lo que queda es de
configuración, y **depende de un permiso que hay que verificar antes de
prometerlo**: el riesgo número 1 del proyecto.

> Para passkeys, o si el tenant no da el permiso, Entra ID también se puede
> ofrecer como conexión de Clerk: ver [sso-clerk-passkeys.md](sso-clerk-passkeys.md)
> y el [ADR 0003](adr/0003-clerk-para-passkeys-y-sso.md).

## Antes que nada: ¿se puede registrar la aplicación?

En el tenant de la universidad, registrar aplicaciones suele estar restringido a
administradores. Compruébalo antes de planificar nada alrededor:

```bash
az login
az rest --method GET \
  --url "https://graph.microsoft.com/v1.0/policies/authorizationPolicy" \
  --query "defaultUserRolePermissions.allowedToCreateApps"
```

- `true`: cualquiera del tenant puede registrar aplicaciones. Sigue abajo.
- `false`: necesitas que un administrador la registre, o un tenant propio.

**Si no hay permiso, la plataforma no se detiene.** La API arranca sin las
variables `ENTRA_*`, el login local funciona igual y solo las rutas del
proveedor responden 503 diciendo que el SSO no está configurado. La alternativa
es crear un tenant propio de Entra ID (gratuito) para el proyecto, que es lo que
recomendamos si la universidad no da el permiso: el flujo es idéntico y solo
cambia el identificador del tenant.

## Registro de la aplicación

```bash
az ad app create --display-name "Idealize" \
  --sign-in-audience AzureADMyOrg \
  --web-redirect-uris "https://<host-de-la-api>/auth/entra-id/callback" \
                      "http://localhost:3000/auth/entra-id/callback"
```

Del resultado se necesitan `appId` (el cliente) y el `id` del tenant. El secreto
se crea aparte:

```bash
az ad app credential reset --id <appId> --append --display-name "idealize-api"
```

Los permisos delegados `openid`, `profile` y `email` bastan: la aplicación no
lee el directorio, solo autentica.

## Variables que consume la API

| Variable | Para qué |
|---|---|
| `ENTRA_TENANT_ID` | Arma el emisor y los endpoints del proveedor |
| `ENTRA_CLIENT_ID` | Identifica la aplicación y es la audiencia esperada del token |
| `ENTRA_CLIENT_SECRET` | Autentica el intercambio del código. **De Key Vault, nunca del repositorio** |
| `ENTRA_REDIRECT_URI` | Debe coincidir exactamente con una de las registradas |

Si falta cualquiera, el SSO queda deshabilitado y se avisa en el arranque.

## Qué hace el flujo, y por qué

1. `GET /auth/entra-id` genera el par PKCE, un `state` y un `nonce`, los guarda
   en una cookie firmada `HttpOnly` y redirige al proveedor.

   La cookie —y no la memoria del servidor— es lo que permite que la vuelta caiga
   en otra réplica sin romper el inicio de sesión.

2. `GET /auth/entra-id/callback` compara el `state`, canjea el código con el
   verificador PKCE, y valida el `id_token`: firma contra las claves públicas del
   proveedor, emisor, audiencia, expiración y `nonce`.

   Cada una de esas comprobaciones tiene su test con el token manipulado. El
   `nonce` es la que impide reinyectar un token legítimo de otra sesión.

3. La cuenta se busca por `(proveedor, subject)`, nunca por correo: un IdP puede
   cambiar el correo de una cuenta, y casar por correo dejaría entrar como esa
   persona a quien registre ese buzón en otro proveedor.

4. Se emite la sesión propia de Idealize, que es la que el resto de la API
   entiende.

## Verificación sin tenant

El flujo completo se prueba en `apps/api/test/autenticacion.test.ts` contra un
proveedor de mentira con claves RSA generadas en el test, así que no hace falta
Azure para saber que funciona. Lo que el tenant real aporta es la confirmación de
los endpoints y del registro, no la lógica.
