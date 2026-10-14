import { createHmac, randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWK } from 'jose';
import type { Express } from 'express';
import type { Pool } from '@idealize/db';
import { createPool, findUserByExternalIdentity, loadMigrations, migrateUp } from '@idealize/db';
import {
  clerkConfig,
  createApp,
  verifyClerkSessionToken,
  verifyWebhookSignature,
  type ClerkConfig,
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
const WEBHOOK_SECRET = `whsec_${Buffer.from('secreto-de-webhook-de-prueba').toString('base64')}`;

/** Instancia de Clerk de mentira. */
const CLERK: ClerkConfig = clerkConfig({
  frontendApiUrl: 'https://clerk.idealize.test/',
  authorizedParties: ['http://localhost:5173', 'https://app.idealize.test'],
});

/** Firma un aviso como lo haría Svix. */
const firmarAviso = (cuerpo: string, opciones: { id?: string; timestamp?: number } = {}) => {
  const id = opciones.id ?? `msg_${randomUUID()}`;
  const timestamp = String(opciones.timestamp ?? Math.floor(Date.now() / 1000));
  const clave = Buffer.from(WEBHOOK_SECRET.replace('whsec_', ''), 'base64');
  const firma = createHmac('sha256', clave).update(`${id}.${timestamp}.${cuerpo}`).digest('base64');
  return { 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': `v1,${firma}` };
};

describe('firma de los webhooks', () => {
  // Vector de prueba publicado en la documentación de Svix: si esto pasa, el
  // algoritmo es el mismo que usa Clerk, no uno que solo coincide consigo mismo.
  const vector = {
    secret: 'whsec_plJ3nmyCDGBKInavdOK15jsl',
    headers: {
      id: 'msg_loFOjxBNrRLzqYUf',
      timestamp: '1731705121',
      signature: 'v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=',
    },
    rawBody: '{"event_type":"ping","data":{"success":true}}',
    now: () => 1731705121 * 1000,
  };

  it('acepta el vector de prueba oficial de Svix', () => {
    expect(verifyWebhookSignature(vector)).toBe(true);
  });

  it('acepta si alguna de varias firmas coincide (rotación del secreto)', () => {
    expect(
      verifyWebhookSignature({
        ...vector,
        headers: { ...vector.headers, signature: `v1,otra-firma= ${vector.headers.signature}` },
      }),
    ).toBe(true);
  });

  it('rechaza un cuerpo alterado', () => {
    expect(
      verifyWebhookSignature({ ...vector, rawBody: vector.rawBody.replace('true', 'false') }),
    ).toBe(false);
  });

  it('rechaza un aviso fuera de la ventana de antigüedad', () => {
    expect(verifyWebhookSignature({ ...vector, now: () => (1731705121 + 301) * 1000 })).toBe(false);
  });

  it('rechaza si falta alguna cabecera', () => {
    expect(
      verifyWebhookSignature({ ...vector, headers: { ...vector.headers, id: undefined } }),
    ).toBe(false);
  });

  it('rechaza una versión de firma desconocida', () => {
    expect(
      verifyWebhookSignature({
        ...vector,
        headers: { ...vector.headers, signature: vector.headers.signature.replace('v1,', 'v2,') },
      }),
    ).toBe(false);
  });
});

describe('token de sesión de Clerk', () => {
  let privateKey: CryptoKey;
  let jwks: JWK;

  beforeAll(async () => {
    const par = await generateKeyPair('RS256');
    privateKey = par.privateKey;
    jwks = { ...(await exportJWK(par.publicKey)), alg: 'RS256', kid: 'clave-clerk' };
  });

  it('normaliza la barra final del Frontend API y deriva el JWKS', () => {
    expect(CLERK.issuer).toBe('https://clerk.idealize.test');
    expect(CLERK.jwksUri).toBe('https://clerk.idealize.test/.well-known/jwks.json');
  });

  it('acepta un token válido y usa el correo como nombre si no hay nombre', async () => {
    const token = await new SignJWT({ azp: 'http://localhost:5173', email: 'p@uai.cl' })
      .setProtectedHeader({ alg: 'RS256' })
      .setSubject('user_abc')
      .setIssuer(CLERK.issuer)
      .setIssuedAt()
      .setExpirationTime('1m')
      .sign(privateKey);

    const identidad = await verifyClerkSessionToken({
      config: CLERK,
      token,
      keyStore: createLocalJWKSet({ keys: [jwks] }),
    });
    expect(identidad).toEqual({ subject: 'user_abc', email: 'p@uai.cl', displayName: 'p@uai.cl' });
  });
});

describe.skipIf(!DATABASE_URL)('inicio de sesión con Clerk', () => {
  let pool: Pool;
  let app: Express;
  let privateKey: CryptoKey;
  let jwks: JWK;

  /** Emite un token de sesión como lo haría Clerk, con lo que se le pida cambiar. */
  const tokenClerk = async (
    overrides: {
      subject?: string;
      email?: string | null;
      name?: string;
      issuer?: string;
      azp?: string | null;
      sts?: string;
      expira?: string;
      noAntesDe?: string;
      clave?: CryptoKey;
    } = {},
  ) => {
    const claims: Record<string, unknown> = {
      sid: `sess_${randomUUID()}`,
      v: 2,
      ...(overrides.sts !== undefined ? { sts: overrides.sts } : {}),
      ...(overrides.name !== undefined ? { name: overrides.name } : { name: 'Persona Clerk' }),
    };
    if (overrides.email !== null) claims['email'] = overrides.email ?? 'persona@uai.cl';
    if (overrides.azp !== null) claims['azp'] = overrides.azp ?? 'http://localhost:5173';

    const jwt = new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'clave-clerk' })
      .setSubject(overrides.subject ?? `user_${randomUUID()}`)
      .setIssuer(overrides.issuer ?? CLERK.issuer)
      .setIssuedAt()
      .setExpirationTime(overrides.expira ?? '1m');
    if (overrides.noAntesDe !== undefined) jwt.setNotBefore(overrides.noAntesDe);
    return jwt.sign(overrides.clave ?? privateKey);
  };

  const canjear = (token: string | null, aplicacion = app) => {
    const peticion = request(aplicacion).post('/auth/clerk');
    return token === null ? peticion : peticion.set('Authorization', `Bearer ${token}`);
  };

  const correo = () => `clerk-${randomUUID().slice(0, 8)}@uai.cl`;

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await migrateUp(pool, await loadMigrations(MIGRATIONS));

    const par = await generateKeyPair('RS256');
    privateKey = par.privateKey;
    jwks = { ...(await exportJWK(par.publicKey)), alg: 'RS256', kid: 'clave-clerk' };

    app = createApp({
      pool,
      sessionSecret: SECRET,
      secureCookies: false,
      clerk: CLERK,
      clerkKeyStore: createLocalJWKSet({ keys: [jwks] }),
      clerkWebhookSecret: WEBHOOK_SECRET,
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe('canje del token', () => {
    it('sin configuración, lo dice en vez de fallar', async () => {
      const sinClerk = createApp({ pool, sessionSecret: SECRET });
      const respuesta = await canjear(await tokenClerk(), sinClerk);
      expect(respuesta.status).toBe(503);
      expect(respuesta.body.error).toBe('SSO_NO_CONFIGURADO');
    });

    it('crea la cuenta federada y entrega una sesión que el resto de la API entiende', async () => {
      const email = correo();
      const canje = await canjear(await tokenClerk({ email, name: 'Ana Pérez' }));

      expect(canje.status).toBe(200);
      expect(canje.body.user).toMatchObject({
        email,
        displayName: 'Ana Pérez',
        externalProvider: 'clerk',
      });

      const yo = await request(app)
        .get('/auth/yo')
        .set('Authorization', `Bearer ${canje.body.token}`);
      expect(yo.status).toBe(200);
      expect(yo.body.email).toBe(email);

      // El token de Clerk no es una sesión de Idealize: no abre rutas protegidas.
      const directo = await request(app)
        .get('/auth/yo')
        .set('Authorization', `Bearer ${await tokenClerk()}`);
      expect(directo.status).toBe(401);
    });

    it('la segunda vez reconoce a la misma persona en vez de duplicarla', async () => {
      const subject = `user_${randomUUID()}`;
      const email = correo();
      const primera = await canjear(await tokenClerk({ subject, email }));
      const segunda = await canjear(await tokenClerk({ subject, email }));
      expect(primera.body.user.id).toBe(segunda.body.user.id);
    });

    it('dos canjes simultáneos de una persona nueva terminan en una sola cuenta', async () => {
      const subject = `user_${randomUUID()}`;
      const email = correo();
      const [uno, otro] = await Promise.all([
        canjear(await tokenClerk({ subject, email })),
        canjear(await tokenClerk({ subject, email })),
      ]);
      expect(uno.status).toBe(200);
      expect(otro.status).toBe(200);
      expect(uno.body.user.id).toBe(otro.body.user.id);
    });

    it('no fusiona con una cuenta local que tenga el mismo correo', async () => {
      const email = correo();
      await request(app)
        .post('/auth/registro')
        .send({ email, displayName: 'Local', password: 'contraseña-larga-1' });

      const canje = await canjear(await tokenClerk({ email }));
      expect(canje.status).toBe(409);
      expect(canje.body.error).toBe('CUENTA_EXISTENTE');
    });

    it('exige el token', async () => {
      expect((await canjear(null)).status).toBe(401);
    });

    it.each([
      ['de otra instancia', { issuer: 'https://otra.clerk.accounts.dev' }],
      ['expirado', { expira: '-1m' }],
      ['que todavía no es válido', { noAntesDe: '5m' }],
      ['emitido para un origen no autorizado', { azp: 'https://sitio-ajeno.test' }],
      ['sin origen', { azp: null }],
      ['de una sesión pendiente', { sts: 'pending' }],
      ['sin correo (falta el claim personalizado)', { email: null }],
      ['con un correo inutilizable', { email: 'no-es-un-correo' }],
    ])('rechaza un token %s', async (_caso, overrides) => {
      const respuesta = await canjear(await tokenClerk(overrides));
      expect(respuesta.status).toBe(401);
      expect(respuesta.body.error).toBe('SSO_RECHAZADO');
    });

    it('rechaza un token firmado con otra clave', async () => {
      const ajena = await generateKeyPair('RS256');
      const respuesta = await canjear(await tokenClerk({ clave: ajena.privateKey }));
      expect(respuesta.status).toBe(401);
    });

    it('rechaza un token simétrico aunque la firma cuadre', async () => {
      const hs = await new SignJWT({ azp: 'http://localhost:5173', email: correo() })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject('user_hs')
        .setIssuer(CLERK.issuer)
        .setExpirationTime('1m')
        .sign(new TextEncoder().encode('un-secreto-cualquiera-de-32-bytes!!'));
      expect((await canjear(hs)).status).toBe(401);
    });

    it('no filtra qué parte de la validación falló', async () => {
      const respuesta = await canjear(await tokenClerk({ azp: 'https://sitio-ajeno.test' }));
      expect(JSON.stringify(respuesta.body)).not.toMatch(/azp|origen|issuer|exp/i);
    });
  });

  describe('webhooks', () => {
    const avisar = (evento: unknown, cabeceras?: Record<string, string>) => {
      const cuerpo = JSON.stringify(evento);
      return request(app)
        .post('/webhooks/clerk')
        .set('content-type', 'application/json')
        .set(cabeceras ?? firmarAviso(cuerpo))
        .send(cuerpo);
    };

    const usuarioActualizado = (id: string, email: string, nombre = 'Nombre Nuevo') => ({
      type: 'user.updated',
      data: {
        id,
        first_name: nombre.split(' ')[0],
        last_name: nombre.split(' ').slice(1).join(' '),
        primary_email_address_id: 'idn_principal',
        email_addresses: [
          { id: 'idn_otro', email_address: 'secundario@uai.cl' },
          { id: 'idn_principal', email_address: email },
        ],
      },
    });

    it('sincroniza correo y nombre de quien ya entró', async () => {
      const subject = `user_${randomUUID()}`;
      await canjear(await tokenClerk({ subject, email: correo() }));

      const nuevo = correo();
      const aviso = await avisar(usuarioActualizado(subject, nuevo, 'Ana María Soto'));
      expect(aviso.status).toBe(204);

      const usuario = await findUserByExternalIdentity(pool, 'clerk', subject);
      expect(usuario?.email).toBe(nuevo);
      expect(usuario?.displayName).toBe('Ana María Soto');
    });

    it('no crea cuentas para quien nunca entró a Idealize', async () => {
      const subject = `user_${randomUUID()}`;
      expect((await avisar(usuarioActualizado(subject, correo()))).status).toBe(204);
      expect(await findUserByExternalIdentity(pool, 'clerk', subject)).toBeNull();
    });

    it('acepta un aviso repetido sin volver a versionar la cuenta', async () => {
      const subject = `user_${randomUUID()}`;
      await canjear(await tokenClerk({ subject, email: correo() }));

      const evento = usuarioActualizado(subject, correo());
      await avisar(evento);
      const antes = await findUserByExternalIdentity(pool, 'clerk', subject);
      await avisar(evento);
      const despues = await findUserByExternalIdentity(pool, 'clerk', subject);
      expect(despues?.version).toBe(antes?.version);
    });

    it('acepta sin romper un cambio de correo que choca con otra cuenta', async () => {
      const subject = `user_${randomUUID()}`;
      const original = correo();
      await canjear(await tokenClerk({ subject, email: original }));

      const ocupado = correo();
      await request(app)
        .post('/auth/registro')
        .send({ email: ocupado, displayName: 'Local', password: 'contraseña-larga-1' });

      // Reintentar no lo arreglaría, así que no debe devolver un error que haga
      // reintentar a Clerk.
      expect((await avisar(usuarioActualizado(subject, ocupado))).status).toBe(204);
      expect((await findUserByExternalIdentity(pool, 'clerk', subject))?.email).toBe(original);
    });

    it('deja constancia del borrado sin eliminar la cuenta', async () => {
      const subject = `user_${randomUUID()}`;
      await canjear(await tokenClerk({ subject, email: correo() }));

      const aviso = await avisar({ type: 'user.deleted', data: { id: subject, deleted: true } });
      expect(aviso.status).toBe(204);

      const usuario = await findUserByExternalIdentity(pool, 'clerk', subject);
      expect(usuario).not.toBeNull();
      const { rows } = await pool.query(
        `SELECT action FROM audit_log WHERE entity_id = $1 AND action = 'user.deleted_at_provider'`,
        [usuario!.id],
      );
      expect(rows).toHaveLength(1);
    });

    it('ignora con 2xx los eventos que no procesa', async () => {
      expect((await avisar({ type: 'session.created', data: { id: 'sess_1' } })).status).toBe(204);
    });

    it('rechaza un aviso sin firma', async () => {
      const respuesta = await request(app)
        .post('/webhooks/clerk')
        .set('content-type', 'application/json')
        .send(JSON.stringify(usuarioActualizado('user_x', correo())));
      expect(respuesta.status).toBe(401);
    });

    it('rechaza un aviso cuyo cuerpo no es el que se firmó', async () => {
      const firmado = JSON.stringify(usuarioActualizado('user_x', correo()));
      const respuesta = await avisar(usuarioActualizado('user_y', correo()), firmarAviso(firmado));
      expect(respuesta.status).toBe(401);
    });

    it('rechaza un aviso viejo aunque la firma sea correcta', async () => {
      const evento = usuarioActualizado('user_x', correo());
      const haceUnaHora = Math.floor(Date.now() / 1000) - 3600;
      const respuesta = await avisar(
        evento,
        firmarAviso(JSON.stringify(evento), { timestamp: haceUnaHora }),
      );
      expect(respuesta.status).toBe(401);
    });

    it('sin secreto configurado, lo dice en vez de aceptar avisos sin verificar', async () => {
      const sinSecreto = createApp({ pool, sessionSecret: SECRET });
      const cuerpo = JSON.stringify({ type: 'user.created', data: { id: 'user_1' } });
      const respuesta = await request(sinSecreto)
        .post('/webhooks/clerk')
        .set('content-type', 'application/json')
        .set(firmarAviso(cuerpo))
        .send(cuerpo);
      expect(respuesta.status).toBe(503);
    });
  });
});
