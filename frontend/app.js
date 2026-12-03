(() => {
  'use strict';

  const TOKEN_KEY = 'logixpay_token';
  const $ = (id) => document.getElementById(id);
  const clp = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });

  // ---- Helper DOM seguro (nunca innerHTML) ----
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') node.className = v;
      else node.setAttribute(k, v);
    }
    for (const c of children) node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return node;
  }

  // ---- Sesión (sessionStorage: se descarta al cerrar la pestaña) ----
  const getToken = () => sessionStorage.getItem(TOKEN_KEY);
  const setToken = (t) => sessionStorage.setItem(TOKEN_KEY, t);
  const clearToken = () => sessionStorage.removeItem(TOKEN_KEY);

  function tokenSubject(token) {
    try {
      const b64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      return JSON.parse(atob(b64)).sub || 'usuario';
    } catch (_) {
      return 'usuario';
    }
  }

  function showMessage(text, isError = false) {
    const box = $('app-message');
    box.textContent = text;
    box.className = isError ? 'notice error' : 'notice';
    box.hidden = !text;
  }

  function renderView() {
    const token = getToken();
    $('login-view').hidden = Boolean(token);
    $('app-view').hidden = !token;
    $('session-box').hidden = !token;
    if (token) $('session-user').textContent = tokenSubject(token);
  }

  function logout(message) {
    clearToken();
    $('result').replaceChildren();
    $('node-info').textContent = '';
    showMessage('');
    renderView();
    if (message) {
      const err = $('login-error');
      err.textContent = message;
      err.hidden = false;
    }
  }

  // ---- Cliente API (rutas relativas: el ALB enruta /api/* al backend) ----
  async function api(path, options = {}) {
    const headers = { Accept: 'application/json', ...(options.headers || {}) };
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(path, { ...options, headers, cache: 'no-store' });
    let data = null;
    try { data = await res.json(); } catch (_) { /* respuesta sin cuerpo JSON */ }
    return { ok: res.ok, status: res.status, data };
  }

  // ---- Login ----
  async function onLogin(ev) {
    ev.preventDefault();
    const err = $('login-error');
    err.hidden = true;
    const btn = ev.submitter;
    btn.disabled = true;
    try {
      const { ok, status, data } = await api('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: $('username').value, password: $('password').value }),
      });
      if (ok && data && data.token) {
        setToken(data.token);
        $('password').value = '';
        renderView();
        loadHealth();
      } else {
        err.textContent = status === 429
          ? 'Demasiados intentos. Espere un minuto.'
          : (data && data.error) || 'No fue posible iniciar sesión.';
        err.hidden = false;
      }
    } catch (_) {
      err.textContent = 'No hay conexión con el servicio.';
      err.hidden = false;
    } finally {
      btn.disabled = false;
    }
  }

  // ---- Estado del servicio (muestra la AZ que atiende) ----
  async function loadHealth() {
    try {
      const { ok, data } = await api('/health');
      $('node-info').textContent = ok && data ? `API: ${data.status} · AZ ${data.az}` : 'API no disponible';
    } catch (_) {
      $('node-info').textContent = 'API no disponible';
    }
  }

  // ---- Liquidaciones ----
  function renderGuias(guias) {
    const rows = guias.map((g) =>
      el('tr', {},
        el('td', {}, g.folio),
        el('td', {}, g.fechaEmision),
        el('td', {}, `${g.origen} → ${g.destino}`),
        el('td', {}, g.patente),
        el('td', { class: 'num' }, `${g.pesoKg.toLocaleString('es-CL')} kg`),
        el('td', { class: 'num' }, clp.format(g.montoNeto)),
        el('td', {}, g.estadoSII)));
    return el('table', { class: 'sub' },
      el('thead', {}, el('tr', {}, ...['Folio', 'Emisión', 'Ruta', 'Patente', 'Peso', 'Neto', 'Estado SII'].map((h) => el('th', {}, h)))),
      el('tbody', {}, ...rows));
  }

  function renderLiquidacion(l) {
    const badge = el('span', { class: `badge badge-${l.estado.split(' ')[0].toLowerCase()}` }, l.estado);
    return el('article', { class: 'card liq' },
      el('header', { class: 'liq-head' },
        el('h3', {}, l.id), badge),
      el('p', { class: 'muted' }, `Transportista: ${l.transportista.razonSocial} (${l.transportista.rut})`),
      el('p', { class: 'muted' }, `Cliente: ${l.cliente.razonSocial} (${l.cliente.rut}) · Liquidación: ${l.fechaLiquidacion}`),
      el('dl', { class: 'totals' },
        el('div', {}, el('dt', {}, 'Neto'), el('dd', {}, clp.format(l.montoNeto))),
        el('div', {}, el('dt', {}, 'IVA 19%'), el('dd', {}, clp.format(l.iva))),
        el('div', {}, el('dt', {}, 'Total'), el('dd', {}, clp.format(l.montoTotal))),
        el('div', {}, el('dt', {}, `Factoring (${(l.tasaFactoring * 100).toFixed(1)}%)`), el('dd', {}, clp.format(l.comisionFactoring))),
        el('div', { class: 'highlight' }, el('dt', {}, 'A pagar'), el('dd', {}, clp.format(l.montoAPagar)))),
      el('details', {},
        el('summary', {}, `Guías de despacho electrónicas (${l.guias.length})`),
        renderGuias(l.guias)));
  }

  async function loadLiquidaciones() {
    const result = $('result');
    showMessage('Consultando…');
    result.replaceChildren();
    const estado = $('status-filter').value;
    const query = estado ? `?estado=${encodeURIComponent(estado)}` : '';
    try {
      const { ok, status, data } = await api(`/api/v1/liquidaciones${query}`);
      if (status === 401) { logout('Su sesión expiró. Inicie sesión nuevamente.'); return; }
      if (!ok) { showMessage((data && data.error) || `Error ${status}`, true); return; }
      showMessage(`${data.total} liquidación(es) · atendido por la zona ${data.nodoAz}`);
      result.append(...data.items.map(renderLiquidacion));
    } catch (_) {
      showMessage('No hay conexión con el servicio.', true);
    }
  }

  // ---- Inicio ----
  document.addEventListener('DOMContentLoaded', () => {
    $('login-form').addEventListener('submit', onLogin);
    $('btn-load').addEventListener('click', loadLiquidaciones);
    $('btn-health').addEventListener('click', loadHealth);
    $('btn-logout').addEventListener('click', () => logout());
    renderView();
    if (getToken()) loadHealth();
  });
})();
                                      
