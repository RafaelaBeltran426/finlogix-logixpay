'use strict';

const http = require('node:http');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT) || 3000;
const AZ = process.env.AZ || 'desconocida';
const ISSUER = 'logixpay-api';
const TOKEN_TTL_SECONDS = 15 * 60;
const MAX_BODY_BYTES = 4096;

// ---------- Logging estructurado (stdout) para auditoría AU-2 / AU-12 ----------
function log(level, data) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), level, az: AZ, ...data }));
}

// ---------- Configuración: SOLO desde variables de entorno ----------
function loadConfig() {
  const jwtSecret = process.env.JWT_SECRET || '';
  let demoUser = null;
  try {
    demoUser = JSON.parse(process.env.DEMO_USER_JSON || '');
  } catch (_) {
    demoUser = null;
  }
  const valid =
    jwtSecret.length >= 32 &&
    demoUser &&
    typeof demoUser.username === 'string' && demoUser.username.length > 0 &&
    typeof demoUser.password === 'string' && demoUser.password.length > 0;
  if (!valid) {
    log('fatal', { msg: 'Configuración inválida: JWT_SECRET (>=32 chars) y DEMO_USER_JSON {username,password} son obligatorios' });
    process.exit(1);
  }
  return { jwtSecret, demoUser };
}
const { jwtSecret, demoUser } = loadConfig();

// ---------- Utilidades criptográficas (JWT HS256) ----------
const b64urlJson = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
const hmac = (data) => crypto.createHmac('sha256', jwtSecret).update(data).digest('base64url');

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function signJwt(claims) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64urlJson({ alg: 'HS256', typ: 'JWT' });
  const body = b64urlJson({ iss: ISSUER, iat: now, exp: now + TOKEN_TTL_SECONDS, ...claims });
  return `${head}.${body}.${hmac(`${head}.${body}`)}`;
}

function verifyJwt(token) {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h, p, s] = parts;
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
  } catch (_) {
    return null;
  }
  if (header.alg !== 'HS256') return null; // evita alg=none
  if (!safeEqual(s, hmac(`${h}.${p}`))) return null;
  const now = Math.floor(Date.now() / 1000);
  if (payload.iss !== ISSUER || typeof payload.exp !== 'number' || payload.exp <= now) return null;
  return payload;
}

// ---------- Anti fuerza bruta en login (5 fallos / 60 s por IP) ----------
const failures = new Map();
const WINDOW_MS = 60_000;
const MAX_FAILURES = 5;

function clientIp(req) {
  // El ALB agrega la IP real del cliente al final de X-Forwarded-For
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',').pop().trim();
  return req.socket.remoteAddress || 'desconocida';
}
function isBlocked(ip) {
  const rec = failures.get(ip);
  if (!rec) return false;
  if (rec.resetAt <= Date.now()) { failures.delete(ip); return false; }
  return rec.count >= MAX_FAILURES;
}
function registerFailure(ip) {
  const rec = failures.get(ip);
  if (!rec || rec.resetAt <= Date.now()) failures.set(ip, { count: 1, resetAt: Date.now() + WINDOW_MS });
  else rec.count += 1;
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, rec] of failures) if (rec.resetAt <= now) failures.delete(ip);
}, WINDOW_MS).unref();

// ---------- Datos de ejemplo (ficticios) FinLogix Austral SpA ----------
const IVA = 0.19;
const TIPO_DOC = 'Guía de Despacho Electrónica (DTE 52)';

const guia = (folio, fechaEmision, origen, destino, patente, pesoKg, montoNeto, estadoSII) =>
  ({ folio, tipoDocumento: TIPO_DOC, fechaEmision, origen, destino, patente, pesoKg, montoNeto, estadoSII });

function liquidacion({ id, transportista, cliente, fecha, estado, tasaFactoring, guias }) {
  const montoNeto = guias.reduce((acc, g) => acc + g.montoNeto, 0);
  const iva = Math.round(montoNeto * IVA);
  const montoTotal = montoNeto + iva;
  const comisionFactoring = Math.round(montoNeto * tasaFactoring);
  return {
    id, fechaLiquidacion: fecha, estado, transportista, cliente, guias,
    montoNeto, iva, montoTotal, tasaFactoring, comisionFactoring,
    montoAPagar: montoTotal - comisionFactoring,
    moneda: 'CLP',
  };
}

const LIQUIDACIONES = Object.freeze([
  liquidacion({
    id: 'LIQ-2026-0001', fecha: '2026-11-24', estado: 'Pagada', tasaFactoring: 0.018,
    transportista: { razonSocial: 'Transportes Biobío Ltda.', rut: '76.111.222-3' },
    cliente: { razonSocial: 'Forestal Araucanía S.A.', rut: '96.555.444-1' },
    guias: [
      guia(100231, '2026-11-20', 'Los Ángeles', 'Coronel (Puerto)', 'LKRT-52', 28400, 1_250_000, 'Aceptada'),
      guia(100232, '2026-11-21', 'Los Ángeles', 'Coronel (Puerto)', 'LKRT-52', 27950, 1_230_000, 'Aceptada'),
    ],
  }),
  liquidacion({
    id: 'LIQ-2026-0002', fecha: '2026-11-27', estado: 'Autorizada', tasaFactoring: 0.021,
    transportista: { razonSocial: 'Cargas del Sur SpA', rut: '77.321.654-K' },
    cliente: { razonSocial: 'Agrícola Ñuble Ltda.', rut: '79.888.777-5' },
    guias: [
      guia(450871, '2026-11-25', 'Chillán', 'San Antonio (Puerto)', 'PHBX-18', 24100, 1_480_000, 'Aceptada'),
      guia(450872, '2026-11-25', 'Chillán', 'San Antonio (Puerto)', 'PHBX-19', 23800, 1_460_000, 'Aceptada'),
      guia(450873, '2026-11-26', 'Chillán', 'San Antonio (Puerto)', 'PHBX-18', 24300, 1_490_000, 'Aceptada'),
    ],
  }),
  liquidacion({
    id: 'LIQ-2026-0003', fecha: '2026-12-01', estado: 'Pendiente de validación', tasaFactoring: 0.019,
    transportista: { razonSocial: 'Logística Araucanía SpA', rut: '76.909.808-2' },
    cliente: { razonSocial: 'Lácteos Osorno S.A.', rut: '93.123.456-7' },
    guias: [
      guia(780014, '2026-11-29', 'Temuco', 'Osorno', 'RTSD-77', 18600, 640_000, 'Aceptada'),
      guia(780015, '2026-11-30', 'Temuco', 'Puerto Montt', 'RTSD-77', 19200, 910_000, 'Pendiente de respuesta SII'),
    ],
  }),
  liquidacion({
    id: 'LIQ-2026-0004', fecha: '2026-12-02', estado: 'Observada', tasaFactoring: 0.023,
    transportista: { razonSocial: 'Fletes Maule Ltda.', rut: '78.444.333-9' },
    cliente: { razonSocial: 'Viñedos del Maule S.A.', rut: '92.777.666-0' },
    guias: [
      guia(310556, '2026-11-30', 'Talca', 'Valparaíso (Puerto)', 'WXCV-31', 21000, 1_120_000, 'Rechazada (error en RUT receptor)'),
    ],
  }),
]);

// ---------- Helpers HTTP ----------
const SECURITY_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function send(res, status, body, extra = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Length': Buffer.byteLength(payload), ...extra });
  res.end(payload);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) { reject(Object.assign(new Error('too_large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch (_) { reject(Object.assign(new Error('bad_json'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function authenticate(req) {
  const m = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(req.headers.authorization || '');
  return m ? verifyJwt(m[1]) : null;
}

// ---------- Rutas ----------
const routes = {
  'GET /health': (req, res) =>
    send(res, 200, { status: 'ok', service: 'logixpay-api', az: AZ, uptimeSeconds: Math.round(process.uptime()) }),

  'POST /api/v1/auth/login': async (req, res, ctx) => {
    const ip = clientIp(req);
    if (isBlocked(ip)) {
      ctx.user = '-';
      return send(res, 429, { error: 'Demasiados intentos fallidos. Reintente en un minuto.' }, { 'Retry-After': '60' });
    }
    const body = await readJson(req);
    const username = typeof body.username === 'string' ? body.username : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const okUser = safeEqual(username, demoUser.username);
    const okPass = safeEqual(password, demoUser.password);
    if (!(okUser && okPass)) {
      registerFailure(ip);
      ctx.user = 'invalido';
      return send(res, 401, { error: 'Credenciales inválidas' });
    }
    ctx.user = username;
    const token = signJwt({ sub: username, role: 'operador' });
    return send(res, 200, { token, tokenType: 'Bearer', expiresIn: TOKEN_TTL_SECONDS });
  },

  'GET /api/v1/liquidaciones': (req, res, ctx, url) => {
    const claims = authenticate(req);
    if (!claims) {
      return send(res, 401, { error: 'Token ausente, inválido o expirado' }, { 'WWW-Authenticate': 'Bearer realm="logixpay"' });
    }
    ctx.user = claims.sub;
    const estado = url.searchParams.get('estado');
    const items = estado ? LIQUIDACIONES.filter((l) => l.estado === estado) : LIQUIDACIONES;
    return send(res, 200, { empresa: 'FinLogix Austral SpA', nodoAz: AZ, total: items.length, items });
  },
};

const knownPaths = new Set(Object.keys(routes).map((k) => k.split(' ')[1]));

async function handle(req, res) {
  const started = Date.now();
  const ctx = { user: '-' };
  const url = new URL(req.url, 'http://localhost');
  try {
    const handler = routes[`${req.method} ${url.pathname}`];
    if (handler) await handler(req, res, ctx, url);
    else if (knownPaths.has(url.pathname)) send(res, 405, { error: 'Método no permitido' });
    else send(res, 404, { error: 'Recurso no encontrado' });
  } catch (err) {
    const status = err.status || 500;
    if (!res.headersSent) send(res, status, { error: status === 500 ? 'Error interno' : 'Solicitud inválida' });
    if (status === 500) log('error', { msg: err.message });
  } finally {
    if (url.pathname !== '/health') {
      log('access', {
        method: req.method, path: url.pathname, status: res.statusCode,
        user: ctx.user, ip: clientIp(req), ms: Date.now() - started,
      });
    }
  }
}

const server = http.createServer(handle);
server.requestTimeout = 10_000;
server.headersTimeout = 10_000;
server.keepAliveTimeout = 65_000; // > idle timeout del ALB (60 s)

server.listen(PORT, '0.0.0.0', () => log('info', { msg: `LogixPay-API escuchando en :${PORT}` }));

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    log('info', { msg: `${sig} recibido, cerrando` });
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
