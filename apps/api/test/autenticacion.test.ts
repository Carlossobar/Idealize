import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWK } from 'jose';
import type { Express } from 'express';
import type { Pool } from '@idealize/db';
import { createPool, findUserForLogin, loadMigrations, migrateUp } from '@idealize/db';
import {
  createApp,
  hashPassword,
  verifyPassword,
  type FetchLike,
  type OidcConfig,
} from '../src/index.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const MIGRATIONS = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'packages',
  'db',
  'migrations',
);
const SECRET = 'un-secreto-de-pruebas-largo-de-mas-de-32-caracteres';

/** Proveedor de identidad de mentira, con sus propias claves. */
const OIDC: OidcConfig = {
  issuer: 'https://idp-de-prueba.test/v2.0',
  authorizationEndpoint: 'https://idp-de-prueba.test/v2.0/authorize',
  tokenEndpoint: 'https://idp-de-prueba.test/v2.0/token',
  jwksUri: 'https://idp-de-prueba.test/v2.0/keys',
  clientId: 'cliente-de-prueba',
  clientSecret: 'secreto-de-cliente',
  redirectUri: 'https://idealize.test/auth/entra-id/callback',
};

describe('hash de contraseñas', () => {
  it('acepta la contraseña correcta y rechaza la equivocada', async () => {
    const hash = await hashPassword('una-contraseña-larga');
    expect(await verifyPassword('una-contraseña-larga', hash)).toBe(true);
    expect(await verifyPassword('otra-contraseña-larga', hash)).toBe(false);
  });

  it('nunca guarda la contraseña en claro', async () => {
    expect(await hashPassword('secreto-larguisimo-123')).not.toContain('secreto');
  });

  it('dos cuentas con la misma clave tienen hashes distintos', async () => {
    const [uno, otro] = await Promise.all([
      hashPassword('la-misma-contraseña'),
      hashPassword('la-misma-contraseña'),
    ]);
    expect(uno).not.toBe(otro);
  });

  it('rechaza una contraseña demasiado corta', async () => {
    await expect(hashPassword('corta')).rejects.toThrow(/al menos 12/);
  });

  it('no revienta con un hash con formato ajeno', async () => {
    expect(await verifyPassword('lo-que-sea', 'bcrypt$algo')).toBe(false);
  });
});

describe.skipIf(!DATABASE_URL)('autenticación', () => {
  let pool: Pool;
  let app: Express;
  /** Clave del IdP falso y el juego de claves que la API usará para validar. */
  let privateKey: CryptoKey;
  let jwks: JWK;

  /** Emite un id_token como lo haría el proveedor, con lo que se le pida cambiar. */
  const idToken = async (
    nonce: string,
    overrides: {
      subject?: string;
      email?: string;
      issuer?: string;
      audience?: string;
      expira?: string;
      nonce?: string;
    } = {},
  ) =>
    new SignJWT({
      email: overrides.email ?? 'persona@uai.cl',
      name: 'Persona de Prueba',
      nonce: overrides.nonce ?? nonce,
    })
      .setProtectedHeader({ alg: 'RS256' })
      .setSubject(overrides.subject ?? 'subject-estable-123')
      .setIssuer(overrides.issuer ?? OIDC.issuer)
      .setAudience(overrides.audience ?? OIDC.clientId)
      .setIssuedAt()
      .setExpirationTime(overrides.expira ?? '5m')
      .sign(privateKey);

  /** Responde al endpoint de token del proveedor con el id_token indicado. */
  const idpQueDevuelve =
    (token: string | null): FetchLike =>
    async () =>
      token === null
        ? new Response('no', { status: 400 })
        : new Response(JSON.stringify({ id_token: token }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });

  /** El proveedor caído: sirve para los pasos donde solo interesa el inicio. */
  const idpCaido: FetchLike = async () => new Response(null, { status: 500 });

  /** Inicia el flujo y devuelve la cookie y el nonce que viajaron. */
  const iniciarFlujo = async (aplicacion: Express) => {
    const inicio = await request(aplicacion).get('/auth/entra-id');
    const cookie = inicio.headers['set-cookie']![0]!;
    const url = new URL(inicio.headers['location']!);
    return {
      cookie,
      state: url.searchParams.get('state')!,
      nonce: url.searchParams.get('nonce')!,
      challenge: url.searchParams.get('code_challenge')!,
    };
  };

  const appConIdp = (fetchImpl: FetchLike) =>
    createApp({
      pool,
      sessionSecret: SECRET,
      oidc: OIDC,
      fetchImpl,
      keyStore: createLocalJWKSet({ keys: [jwks] }),
      secureCookies: false,
    });

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await migrateUp(pool, await loadMigrations(MIGRATIONS));

    const par = await generateKeyPair('RS256');
    privateKey = par.privateKey;
    jwks = { ...(await exportJWK(par.publicKey)), alg: 'RS256', kid: 'clave-de-prueba' };

    app = createApp({ pool, sessionSecret: SECRET, secureCookies: false });
  });

  afterAll(async () => {
    await pool?.end();
  });

  const correo = () => `persona-${randomUUID().slice(0, 8)}@uai.cl`;

  describe('registro y login local', () => {
    it('registra una cuenta y devuelve una sesión que sirve', async () => {
      const email = correo();
      const registro = await request(app)
        .post('/auth/registro')
        .send({ email, displayName: 'Persona', password: 'contraseña-larga-1' });

      expect(registro.status).toBe(201);
      const partesToken = registro.body.token.split('.');
      const claims = JSON.parse(
        Buffer.from(partesToken[1] ?? '', 'base64url').toString('utf8'),
      ) as Record<string, unknown>;
      expect(claims).toMatchObject({ sub: expect.any(String), via: 'local' });
      expect(claims).not.toHaveProperty('email');

      const yo = await request(app)
        .get('/auth/yo')
        .set('Authorization', `Bearer ${registro.body.token}`);
      expect(yo.body.email).toBe(email);
    });

    it('nunca devuelve el hash de la contraseña', async () => {
      const registro = await request(app)
        .post('/auth/registro')
        .send({ email: correo(), displayName: 'Persona', password: 'contraseña-larga-1' });
      expect(JSON.stringify(registro.body)).not.toContain('scrypt');
    });

    it('guarda la contraseña hasheada, no en claro', async () => {
      const email = correo();
      await request(app)
        .post('/auth/registro')
        .send({ email, displayName: 'Persona', password: 'contraseña-larga-1' });

      const guardado = await findUserForLogin(pool, email);
      expect(guardado?.passwordHash).toMatch(/^scrypt\$/);
      expect(guardado?.passwordHash).not.toContain('contraseña-larga-1');
    });

    it('rechaza una contraseña corta', async () => {
      const respuesta = await request(app)
        .post('/auth/registro')
        .send({ email: correo(), displayName: 'Persona', password: 'corta' });
      expect(respuesta.status).toBe(400);
    });

    it('inicia sesión con las credenciales correctas', async () => {
      const email = correo();
      await request(app)
        .post('/auth/registro')
        .send({ email, displayName: 'Persona', password: 'contraseña-larga-1' });

      const sesion = await request(app)
        .post('/auth/sesion')
        .send({ email, password: 'contraseña-larga-1' });
      expect(sesion.status).toBe(200);
      expect(sesion.body.token).toBeTypeOf('string');
    });

    it('responde igual ante una contraseña mala que ante un correo inexistente', async () => {
      const email = correo();
      await request(app)
        .post('/auth/registro')
        .send({ email, displayName: 'Persona', password: 'contraseña-larga-1' });

      const [malaClave, sinCuenta] = await Promise.all([
        request(app).post('/auth/sesion').send({ email, password: 'contraseña-equivocada' }),
        request(app).post('/auth/sesion').send({ email: correo(), password: 'lo-que-sea-larga' }),
      ]);

      // Si se distinguieran, el login serviría para averiguar qué correos
      // tienen cuenta.
      expect(malaClave.status).toBe(401);
      expect(sinCuenta.status).toBe(401);
      expect(malaClave.body).toEqual(sinCuenta.body);
    });

    it('el registro duplicado no confirma que el correo ya tiene cuenta', async () => {
      const email = correo();
      await request(app)
        .post('/auth/registro')
        .send({ email, displayName: 'Persona', password: 'contraseña-larga-1' });

      const repetido = await request(app)
        .post('/auth/registro')
        .send({ email, displayName: 'Otra', password: 'contraseña-larga-2' });

      expect(repetido.status).toBe(400);
      expect(JSON.stringify(repetido.body)).not.toMatch(/ya existe|registrado|duplicad/i);
    });

    it('/auth/yo exige sesión', async () => {
      expect((await request(app).get('/auth/yo')).status).toBe(401);
    });
  });

  describe('SSO con el proveedor externo', () => {
    it('sin configuración, las rutas del proveedor lo dicen en vez de fallar', async () => {
      const respuesta = await request(app).get('/auth/entra-id');
      expect(respuesta.status).toBe(503);
      expect(respuesta.body.error).toBe('SSO_NO_CONFIGURADO');
    });

    it('redirige al proveedor con PKCE y sin exponer el verificador', async () => {
      const aplicacion = appConIdp(idpQueDevuelve(null));
      const inicio = await request(aplicacion).get('/auth/entra-id');

      expect(inicio.status).toBe(302);
      const url = new URL(inicio.headers['location']!);
      expect(url.origin + url.pathname).toBe(OIDC.authorizationEndpoint);
      expect(url.searchParams.get('code_challenge_method')).toBe('S256');
      expect(url.searchParams.get('code_challenge')).toBeTruthy();
      // El verificador se queda del lado del servidor: si viajara, PKCE no
      // protegería de nada.
      expect(inicio.headers['location']).not.toContain('code_verifier');
    });

    it('la cookie del flujo no es accesible desde scripts de la página', async () => {
      const aplicacion = appConIdp(idpQueDevuelve(null));
      const inicio = await request(aplicacion).get('/auth/entra-id');
      expect(inicio.headers['set-cookie']![0]).toMatch(/HttpOnly/i);
    });

    it('completa el flujo y crea la cuenta federada', async () => {
      const flujo = await iniciarFlujo(appConIdp(idpCaido));
      const conToken = appConIdp(idpQueDevuelve(await idToken(flujo.nonce)));

      const vuelta = await request(conToken)
        .get(`/auth/entra-id/callback?code=un-codigo&state=${flujo.state}`)
        .set('Cookie', flujo.cookie);

      expect(vuelta.status).toBe(200);
      expect(vuelta.body.user.externalProvider).toBe('entra-id');

      const yo = await request(app)
        .get('/auth/yo')
        .set('Authorization', `Bearer ${vuelta.body.token}`);
      expect(yo.status).toBe(200);
    });

    it('la segunda vez reconoce a la misma persona en vez de duplicarla', async () => {
      const subject = `subject-${randomUUID()}`;
      const entrar = async () => {
        const flujo = await iniciarFlujo(appConIdp(idpCaido));
        const conToken = appConIdp(
          idpQueDevuelve(await idToken(flujo.nonce, { subject, email: `${subject}@uai.cl` })),
        );
        return request(conToken)
          .get(`/auth/entra-id/callback?code=codigo&state=${flujo.state}`)
          .set('Cookie', flujo.cookie);
      };

      const primera = await entrar();
      const segunda = await entrar();
      expect(primera.body.user.id).toBe(segunda.body.user.id);
    });

    const rechaza = async (
      overrides: Parameters<typeof idToken>[1],
      esperado: number,
    ): Promise<void> => {
      const flujo = await iniciarFlujo(appConIdp(idpCaido));
      const conToken = appConIdp(idpQueDevuelve(await idToken(flujo.nonce, overrides)));

      const vuelta = await request(conToken)
        .get(`/auth/entra-id/callback?code=codigo&state=${flujo.state}`)
        .set('Cookie', flujo.cookie);
      expect(vuelta.status).toBe(esperado);
    };

    it('rechaza un token de otro emisor', async () => {
      await rechaza({ issuer: 'https://otro-idp.test/v2.0' }, 401);
    });

    it('rechaza un token emitido para otra aplicación', async () => {
      await rechaza({ audience: 'otra-aplicacion' }, 401);
    });

    it('rechaza un token expirado', async () => {
      await rechaza({ expira: '-1m' }, 401);
    });

    it('rechaza un token con el nonce de otra sesión', async () => {
      await rechaza({ nonce: 'nonce-de-otra-sesion' }, 401);
    });

    it('rechaza un token sin correo utilizable', async () => {
      await rechaza({ email: 'no-es-un-correo' }, 401);
    });

    it('rechaza una vuelta con un state que no corresponde', async () => {
      const aplicacion = appConIdp(idpQueDevuelve(null));
      const flujo = await iniciarFlujo(aplicacion);

      const vuelta = await request(aplicacion)
        .get('/auth/entra-id/callback?code=codigo&state=state-inventado')
        .set('Cookie', flujo.cookie);
      expect(vuelta.status).toBe(400);
    });

    it('rechaza una vuelta sin la cookie del flujo', async () => {
      const aplicacion = appConIdp(idpQueDevuelve(null));
      const flujo = await iniciarFlujo(aplicacion);

      const vuelta = await request(aplicacion).get(
        `/auth/entra-id/callback?code=codigo&state=${flujo.state}`,
      );
      expect(vuelta.status).toBe(400);
    });

    it('rechaza una cookie de flujo manipulada', async () => {
      const aplicacion = appConIdp(idpQueDevuelve(null));
      const flujo = await iniciarFlujo(aplicacion);

      const vuelta = await request(aplicacion)
        .get(`/auth/entra-id/callback?code=codigo&state=${flujo.state}`)
        .set('Cookie', flujo.cookie.replace(/idealize_oidc=[^;]+/, 'idealize_oidc=falsificada.firma'));
      expect(vuelta.status).toBe(400);
    });

    it('con la web configurada, vuelve a ella con el token en el fragmento', async () => {
      const flujo = await iniciarFlujo(appConIdp(idpCaido));
      const conWeb = createApp({
        pool,
        sessionSecret: SECRET,
        oidc: OIDC,
        fetchImpl: idpQueDevuelve(await idToken(flujo.nonce)),
        keyStore: createLocalJWKSet({ keys: [jwks] }),
        secureCookies: false,
        postLoginRedirect: 'http://localhost:5173/auth/vuelta',
      });

      const vuelta = await request(conWeb)
        .get(`/auth/entra-id/callback?code=codigo&state=${flujo.state}`)
        .set('Cookie', flujo.cookie);

      expect(vuelta.status).toBe(302);
      const destino = new URL(vuelta.headers['location']!);
      expect(destino.origin + destino.pathname).toBe('http://localhost:5173/auth/vuelta');
      // En el fragmento y no en la query: el navegador no lo manda a ningún servidor.
      expect(destino.search).toBe('');
      const token = new URLSearchParams(destino.hash.slice(1)).get('token')!;
      const yo = await request(app).get('/auth/yo').set('Authorization', `Bearer ${token}`);
      expect(yo.status).toBe(200);
    });

    it('no filtra qué parte de la validación falló', async () => {
      const flujo = await iniciarFlujo(appConIdp(idpCaido));
      const conToken = appConIdp(
        idpQueDevuelve(await idToken(flujo.nonce, { audience: 'otra-aplicacion' })),
      );

      const vuelta = await request(conToken)
        .get(`/auth/entra-id/callback?code=codigo&state=${flujo.state}`)
        .set('Cookie', flujo.cookie);
      expect(JSON.stringify(vuelta.body)).not.toMatch(/audience|aud|issuer|nonce/i);
    });
  });
});
