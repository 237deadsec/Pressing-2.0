/* Espace client — Light Pressing
   Parcours : lien personnel (WhatsApp) → confirmation du numéro → suivi.
   Toutes les données affichées passent par esc() : rien n'est interprété
   comme du HTML. */
'use strict';
(function () {
  const $root = document.getElementById('pt-root');
  const TZ = 'Africa/Douala';
  const STEPS = [
    { key: 'depose', label: 'Déposé' },
    { key: 'traitement', label: 'En traitement' },
    { key: 'pret', label: 'Prêt' },
    { key: 'livre', label: 'Retiré' },
  ];
  const STATUS = { depose: 'Déposé', traitement: 'En traitement', pret: 'Prêt à retirer', livre: 'Retiré', annule: 'Annulé', detachage: 'Détachage', repassage: 'Repassage' };
  // Repassage seul : l'étape « traitement » devient détachage puis repassage.
  const isIron = (o) => o.service === 'repassage';
  const statusText = (o) => (isIron(o) && o.status === 'traitement'
    ? (o.stage === 'detachage' ? 'Détachage en cours' : 'Repassage en cours') : (STATUS[o.status] || o.status));
  const stepLabel = (o, s) => (isIron(o) && s.key === 'traitement' ? (o.stage === 'detachage' ? 'Détachage' : 'Repassage') : s.label);
  const stateKey = (o) => o.status + '/' + (o.stage || '');
  const ACTIVE = ['depose', 'traitement', 'pret'];
  const REFRESH_MS = 30000;

  // Icônes (traits 2 px, 24×24), à la place des émojis : rendu identique
  // sur Android, iPhone et PC.
  const P = {
    logo: '<path d="M6 7h12l-1 13H7L6 7Z"/><path d="M9 7a3 3 0 0 1 6 0"/>',
    depose: '<path d="M6 7h12l-1 13H7L6 7Z"/><path d="M9 7a3 3 0 0 1 6 0"/>',
    traitement: '<path d="M12 3s6 6.2 6 10.5A6 6 0 0 1 6 13.5C6 9.2 12 3 12 3Z"/><path d="M9.5 14a2.5 2.5 0 0 0 2.5 2.5"/>',
    pret: '<path d="M12 6a2 2 0 1 1 2 2c-1 0-2 .7-2 1.6V10"/><path d="m12 10 9 6.5a1 1 0 0 1-.6 1.8H3.6a1 1 0 0 1-.6-1.8L12 10Z"/>',
    livre: '<path d="M20 6 9 17l-5-5"/>',
    bell: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    belloff: '<path d="M8.7 3A6 6 0 0 1 18 8a21 21 0 0 0 .6 5"/><path d="M17 17H3s3-2 3-9a5 5 0 0 1 .3-1.7"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/><path d="m2 2 20 20"/>',
    phone: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
    wallet: '<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M3 10h18"/><path d="M16 15h2"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="3"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/>',
    call: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2Z"/>',
    wifi: '<path d="M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M2 9a15 15 0 0 1 20 0"/><path d="M12 20h.01"/>',
  };
  const ico = (n, size) => `<svg ${size ? `width="${size}" height="${size}" ` : ''}viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n] || ''}</svg>`;
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Chiffres qui défilent jusqu'à leur valeur à l'arrivée sur la page.
  function countUp(root) {
    root.querySelectorAll('[data-count]').forEach((el) => {
      const end = Number(el.dataset.count) || 0;
      const fmt = (n) => (el.dataset.money ? money(n) : String(n));
      if (reduced() || end === 0) { el.textContent = fmt(end); return; }
      const t0 = performance.now(), dur = 900;
      const step = (t) => {
        const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
        el.textContent = fmt(Math.round(end * e));
        if (k < 1) requestAnimationFrame(step);
      };
      el.textContent = fmt(0);
      requestAnimationFrame(step);
    });
  }

  const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  // U+202F (espace fine) remplacée : la police Jakarta n'a pas ce glyphe.
  const money = (n) => (Number(n) || 0).toLocaleString('fr-FR').replace(/\u202f/g, '\u00a0') + '\u00a0F';
  const fmtDate = (s, withTime) => {
    if (!s) return '';
    const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T12:00:00') : new Date(s);
    if (isNaN(d)) return esc(s);
    return d.toLocaleString('fr-FR', withTime
      ? { timeZone: TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
      : { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' });
  };
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* stockage indisponible */ } },
  };
  const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  async function api(method, path, body) {
    const r = await fetch('/api/portal' + path, {
      method, credentials: 'same-origin', cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, data };
  }

  let toastTimer;
  function toast(msg) {
    const t = document.getElementById('pt-toast');
    t.textContent = msg;
    t.classList.add('pt-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('pt-show'), 3800);
  }

  // ── Service worker (hors ligne + notifications) ──────────────────
  let swReg = null;
  const swReady = ('serviceWorker' in navigator)
    ? navigator.serviceWorker.register('/client/sw.js', { scope: '/client/' }).then((r) => (swReg = r)).catch(() => null)
    : Promise.resolve(null);

  // ── Installation ─────────────────────────────────────────────────
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; renderBanners(); });
  window.addEventListener('online', () => { if (me && offlineAt) refresh(true); });
  window.addEventListener('appinstalled', () => { installEvt = null; renderBanners(); toast('Application installée ✔'); });

  const pathToken = (location.pathname.match(/^\/client\/([\w-]{24})$/) || [])[1] || null;
  let me = null, prev = new Map(), pushState = 'unknown', timer = null, offlineAt = null;

  // Dernier suivi reçu, gardé sur ce téléphone : sans connexion, le client
  // revoit où en sont ses vêtements (avec l'heure de cette copie).
  function saveLast(data) { store.set('pt_last', JSON.stringify({ at: Date.now(), data })); }
  function loadLast() {
    try {
      const v = JSON.parse(store.get('pt_last') || 'null');
      if (v && v.data && Array.isArray(v.data.orders) && (!pathToken || v.data.link === pathToken)) return v;
    } catch { /* copie illisible */ }
    return null;
  }

  // ── Démarrage ────────────────────────────────────────────────────
  async function boot() {
    if (pathToken) store.set('pt_link', pathToken);
    const r = await api('GET', '/me').catch(() => null);
    if (!r) {
      const last = loadLast();
      if (!last) return offline();
      offlineAt = last.at;
      return start(last.data, true);
    }
    offlineAt = null;
    if (r.ok && (!pathToken || r.data.link === pathToken)) return start(r.data);
    if (pathToken) return confirmView(pathToken);
    const saved = store.get('pt_link');
    if (saved && /^[\w-]{24}$/.test(saved)) return location.replace('/client/' + saved);
    return noLinkView();
  }

  function offline() {
    $root.innerHTML = `<div class="pt-center"><div class="pt-glass pt-card pt-empty pt-in">
      <div class="pt-big">${ico('wifi')}</div><h2>Pas de connexion</h2>
      <p class="pt-muted" style="margin:8px 0 16px">Vérifiez votre connexion internet puis réessayez.</p>
      <button class="pt-btn" id="pt-retry">Réessayer</button></div></div>`;
    document.getElementById('pt-retry').onclick = boot;
  }

  function noLinkView() {
    $root.innerHTML = `<div class="pt-center"><div class="pt-glass pt-card pt-empty pt-in">
      <div class="pt-big">${ico('chat')}</div><h2>Ouvrez votre lien personnel</h2>
      <p class="pt-muted" style="margin-top:8px">Le pressing vous a envoyé par WhatsApp un lien pour suivre vos vêtements.
      Ouvrez-le depuis ce téléphone. Vous ne le trouvez plus ? Demandez-le au comptoir.</p></div></div>`;
  }

  async function confirmView(token) {
    const r = await api('GET', '/link/' + token).catch(() => null);
    if (!r) return offline();
    if (!r.ok) {
      store.set('pt_link', null);
      $root.innerHTML = `<div class="pt-center"><div class="pt-glass pt-card pt-empty pt-in">
        <div class="pt-big">${ico('lock')}</div><h2>Lien expiré</h2>
        <p class="pt-muted" style="margin-top:8px">${esc(r.data.error || 'Ce lien n’est plus valable.')}</p></div></div>`;
      return;
    }
    const d = r.data;
    $root.innerHTML = `<div class="pt-center">
      <div class="pt-head pt-in"><div class="pt-logo">${ico('logo')}</div><div><h1>${esc(d.shop || 'Light Pressing')}</h1><p>Suivi de vos vêtements</p></div></div>
      <form class="pt-glass pt-card pt-in" id="pt-form" style="animation-delay:.08s" novalidate>
        <div class="pt-eyebrow">Votre espace client</div>
        <div class="pt-hello">Bonjour ${esc(d.first_name)} <span class="pt-wave">👋</span></div>
        <p class="pt-muted">Pour protéger vos informations, confirmez votre numéro de téléphone (il se termine par <b>${esc(d.phone_hint.replace(/\D/g, ''))}</b>). C’est la seule fois qu’on vous le demande sur ce téléphone.</p>
        <div class="pt-field"><label for="pt-phone">Votre numéro de téléphone</label>
          <input id="pt-phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="6 XX XX XX XX" required></div>
        <div class="pt-err" id="pt-err" role="alert"></div>
        <button class="pt-btn pt-block" id="pt-go" type="submit">Accéder à mon suivi</button>
        <p class="pt-secure">${ico('lock')} Lien personnel, réservé à vous</p>
      </form></div>`;
    const form = document.getElementById('pt-form');
    const input = document.getElementById('pt-phone');
    input.focus();
    form.onsubmit = async (e) => {
      e.preventDefault();
      const btn = document.getElementById('pt-go'), err = document.getElementById('pt-err');
      err.textContent = '';
      if (input.value.replace(/\D/g, '').length < 8) { err.textContent = 'Saisissez votre numéro complet.'; return; }
      btn.disabled = true; btn.textContent = 'Vérification…';
      const res = await api('POST', '/login', { token, phone: input.value }).catch(() => null);
      btn.disabled = false; btn.textContent = 'Accéder à mon suivi';
      if (!res) { err.textContent = 'Pas de connexion internet.'; return; }
      if (!res.ok) {
        err.textContent = res.data.error || 'Numéro incorrect.';
        input.classList.remove('pt-shake'); void input.offsetWidth; input.classList.add('pt-shake');
        return;
      }
      const m = await api('GET', '/me');
      if (m.ok) start(m.data); else err.textContent = 'Connexion impossible, réessayez.';
    };
  }

  // ── Tableau de bord ──────────────────────────────────────────────
  function start(data, fromCopy) {
    me = data;
    if (!fromCopy) saveLast(data);
    store.set('pt_link', data.link);
    if (!pathToken || pathToken !== data.link) history.replaceState(null, '', '/client/' + data.link + location.hash);
    prev = new Map(data.orders.map((o) => [o.code, stateKey(o)]));
    render(true);
    checkPush();
    clearInterval(timer);
    timer = setInterval(refresh, REFRESH_MS);
  }

  async function refresh(manual) {
    if (document.hidden && !manual) return;
    const btn = document.getElementById('pt-refresh');
    if (btn) btn.classList.add('pt-busy');
    const r = await api('GET', '/me').catch(() => null);
    if (btn) btn.classList.remove('pt-busy');
    if (!r) {
      if (manual) toast('Pas de connexion internet');
      if (!offlineAt) { offlineAt = Date.now(); renderBanners(); }
      return;
    }
    if (r.status === 401) { clearInterval(timer); offlineAt = null; return boot(); }
    if (!r.ok) return;
    const wasOffline = !!offlineAt;
    offlineAt = null;
    saveLast(r.data);
    if (wasOffline) renderBanners();
    const changed = [];
    for (const o of r.data.orders) {
      const before = prev.get(o.code);
      if (before && before !== stateKey(o)) changed.push(o);
    }
    me = r.data;
    prev = new Map(me.orders.map((o) => [o.code, stateKey(o)]));
    render(false);
    for (const o of changed) {
      toast(`${o.code} : ${statusText(o)}`);
      const el = document.getElementById('o-' + o.code);
      if (el) { el.classList.remove('pt-flash'); void el.offsetWidth; el.classList.add('pt-flash'); }
      // Pas d'abonnement push sur cet appareil : notification locale.
      if (pushState !== 'on' && 'Notification' in window && Notification.permission === 'granted' && swReg)
        swReg.showNotification(`${statusText(o)} · ${o.code}`, { body: 'Votre commande a avancé.', icon: '/icons/icon-192.png', tag: o.code });
    }
    if (manual && !changed.length) toast('À jour ✔');
  }

  function stepTimes(o) {
    const t = {};
    for (const h of o.history) if (!t[h.status]) t[h.status] = h.at;
    if (!t.traitement) t.traitement = t.detachage || t.repassage;
    return t;
  }

  function orderCard(o, i, grow) {
    const times = stepTimes(o);
    const p = o.step < 0 ? 0 : o.step / (STEPS.length - 1);
    const steps = o.status === 'annule'
      ? `<div class="pt-cancel">Commande annulée${times.annule ? ' le ' + fmtDate(times.annule, true) : ''}</div>`
      : `<ol class="pt-steps${grow ? ' pt-grow' : ''}" style="--p:${p}" aria-label="Avancement">${STEPS.map((s, k) => {
          const cls = k < o.step ? 'pt-done' : k === o.step ? 'pt-done pt-now' : '';
          return `<li class="pt-step ${cls}" style="--k:${k}"${k === o.step ? ' aria-current="step"' : ''}><span class="pt-dot">${k < o.step || o.step === 3 ? ico('livre') : ico(s.key)}</span>
            <b>${esc(stepLabel(o, s))}</b><time>${times[s.key] ? fmtDate(times[s.key], true) : ''}</time></li>`;
        }).join('')}</ol>`;
    const lines = o.type === 'kilo'
      ? `<li><span>⚖️ ${esc(o.weight)} kg × ${money(o.price_kg)}</span><span>${money(o.subtotal)}</span></li>${o.kilo_items ? `<li><span class="pt-muted">${esc(o.kilo_items)}</span></li>` : ''}`
      : (o.items || []).map((it) => `<li><span>${esc(it.icon || '🧺')} ${esc(it.name)} × ${esc(it.qty)}</span><span>${money(it.price * it.qty)}</span></li>`).join('');
    const money2 = o.status === 'annule' ? '' : (o.balance > 0
      ? `<div class="pt-money"><span>Reste à payer</span><span class="pt-left">${money(o.balance)}</span></div>`
      : `<div class="pt-money"><span>Total ${money(o.total)}</span><span class="pt-paid">✓ Payé</span></div>`);
    const promise = o.status === 'pret' || (ACTIVE.includes(o.status) && o.promise_date)
      ? (o.status === 'pret'
        ? `<div class="pt-promise pt-ready-now">${ico('spark')} Disponible dès maintenant au pressing</div>`
        : `<div class="pt-promise">${ico('cal')} Retrait prévu : ${fmtDate(o.promise_date)}</div>`) : '';
    return `<article class="pt-glass pt-order pt-in pt-s-${esc(o.status)} pt-is-${esc(o.status)}" id="o-${esc(o.code)}" style="animation-delay:${Math.min(i, 8) * 0.05}s">
      <div class="pt-order-top"><div><div class="pt-code">${esc(o.code)}</div><div class="pt-date">Déposé ${fmtDate(o.created_at)}</div></div>
        <span class="pt-pill pt-s-${esc(o.status)}">${esc(statusText(o))}</span></div>
      ${steps}${promise}${money2}
      <details class="pt-more"><summary>Détails</summary><div class="pt-more-body">
        <ul class="pt-lines">${lines}
          ${o.discount ? `<li><span>Remise</span><span>−${money(o.discount)}</span></li>` : ''}
          <li class="pt-tot"><span>Total</span><span>${money(o.total)}</span></li>
          ${o.paid_total ? `<li><span>Déjà payé</span><span>${money(o.paid_total)}</span></li>` : ''}
          ${o.invoice_no ? `<li><span>Facture</span><span>${esc(o.invoice_no)}</span></li>` : ''}</ul>
        <ul class="pt-hist">${o.history.map((h) => `<li class="pt-s-${esc(h.status)}">${esc(STATUS[h.status] || h.status)}<small>${fmtDate(h.at, true)}</small></li>`).join('')}</ul>
      </div></details></article>`;
  }

  function shopWa() {
    const first = String(me.shop.phone || '').split('/')[0].replace(/\D/g, '');
    if (!first) return '';
    return first.length === 9 ? '237' + first : first;
  }

  function render(first) {
    const openCodes = new Set([...document.querySelectorAll('details.pt-more[open]')].map((d) => d.closest('article').id));
    // Les commandes prêtes d'abord : c'est ce que le client vient chercher.
    const active = me.orders.filter((o) => ACTIVE.includes(o.status))
      .sort((x, y) => (y.status === 'pret') - (x.status === 'pret'));
    const past = me.orders.filter((o) => !ACTIVE.includes(o.status));
    const due = me.orders.filter((o) => o.status !== 'annule').reduce((s, o) => s + Math.max(0, o.balance), 0);
    const ready = active.filter((o) => o.status === 'pret').length;
    const firstName = String(me.name).trim().split(/\s+/)[0];
    const wa = shopWa();
    const sub = ready ? `${ready === 1 ? 'Une commande vous attend' : ready + ' commandes vous attendent'} au pressing ✨`
      : active.length ? 'Voici où en sont vos vêtements.' : 'Aucune commande en cours pour le moment.';
    const owe = due > 0;
    $root.innerHTML = `
      <header class="pt-head pt-in"><div class="pt-logo">${me.shop.logo ? `<img src="${esc(me.shop.logo)}" alt="">` : ico('logo')}</div>
        <div><h1>${esc(me.shop.name || 'Light Pressing')}</h1><p>Suivi de vos vêtements</p></div>
        <button class="pt-icon-btn" id="pt-refresh" aria-label="Actualiser"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg></button></header>
      <div class="pt-in" style="animation-delay:.05s"><div class="pt-hello">Bonjour ${esc(firstName)} <span class="pt-wave">👋</span></div><p class="pt-sub">${sub}</p></div>
      <section class="pt-kpis" aria-label="Résumé">
        <div class="pt-glass pt-kpi pt-in" style="animation-delay:.1s"><b data-count="${active.length}">${active.length}</b><span>En cours</span></div>
        <div class="pt-glass pt-kpi pt-ready pt-in" style="animation-delay:.15s"><b data-count="${ready}">${ready}</b><span>Prêtes à retirer</span></div>
        <div class="pt-glass pt-kpi pt-due ${owe ? 'pt-owe' : 'pt-clear'} pt-in" style="animation-delay:.2s">
          <div><span>${owe ? 'Reste à payer' : 'Tout est réglé'}</span><b data-count="${due}" data-money="1">${money(due)}</b>
          <small>${owe ? 'À régler au retrait de vos vêtements' : 'Aucun montant en attente'}</small></div>
          <span class="pt-kico">${ico(owe ? 'wallet' : 'check', 22)}</span></div>
      </section>
      <div id="pt-banners"></div>
      ${active.length ? `<h2 class="pt-section">En cours <em>${active.length}</em></h2>${active.map((o, i) => orderCard(o, i + 3, first)).join('')}` : ''}
      ${!me.orders.length ? `<div class="pt-glass pt-card pt-empty pt-in"><div class="pt-big">${ico('depose')}</div><p class="pt-muted">Vos commandes apparaîtront ici dès votre prochain dépôt.</p></div>` : ''}
      ${past.length ? `<h2 class="pt-section">Historique <em>${past.length}</em></h2>${past.slice(0, 20).map((o, i) => orderCard(o, i + active.length + 3, false)).join('')}` : ''}
      <footer class="pt-foot">
        ${wa ? `<a href="https://wa.me/${esc(wa)}" target="_blank" rel="noopener">${ico('chat')} WhatsApp</a>` : ''}
        ${me.shop.phone ? `<a href="tel:${esc(String(me.shop.phone).split('/')[0].replace(/[^\d+]/g, ''))}">${ico('call')} Appeler</a>` : ''}
        <button id="pt-logout" class="pt-quiet">Se déconnecter</button></footer>`;
    if (first) countUp($root);
    if (!first) {
      // Pas d'animation d'entrée à chaque rafraîchissement.
      $root.querySelectorAll('.pt-in').forEach((el) => { el.style.animation = 'none'; el.style.opacity = 1; el.style.transform = 'none'; });
    }
    openCodes.forEach((id) => { const d = document.querySelector(`#${CSS.escape(id)} details`); if (d) d.open = true; });
    document.getElementById('pt-refresh').onclick = () => refresh(true);
    document.getElementById('pt-logout').onclick = logout;
    renderBanners();
    if (first && location.hash) {
      const el = document.getElementById('o-' + decodeURIComponent(location.hash.slice(1)));
      if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('pt-flash'); }
    }
  }

  // ── Bandeaux : notifications et installation ─────────────────────
  function renderBanners() {
    const box = document.getElementById('pt-banners');
    if (!box || !me) return;
    let html = '';
    if (offlineAt) {
      const t = new Date(offlineAt).toLocaleString('fr-FR', { timeZone: TZ, weekday: 'short', hour: '2-digit', minute: '2-digit' });
      html += banner('wifi', 'Pas de connexion', `Suivi affiché tel qu’au ${t}. Il se met à jour tout seul au retour du réseau.`, 'pt-retry-net', 'Réessayer');
    }
    const iosNeedsInstall = isIOS() && !isStandalone();
    if (me.push.enabled && pushState !== 'on' && pushState !== 'denied') {
      if (iosNeedsInstall) {
        html += banner('bell', 'Être prévenu sur iPhone', 'Installez d’abord l’application sur l’écran d’accueil : Apple n’envoie les notifications qu’aux applications installées.', 'pt-ios-help', 'Comment faire');
      } else if (pushSupported()) {
        html += banner('bell', 'Être prévenu à chaque étape', 'Recevez une notification dès que vos vêtements avancent ou sont prêts.', 'pt-push-on', 'Activer');
      }
    } else if (pushState === 'denied') {
      html += banner('belloff', 'Notifications bloquées', 'Autorisez les notifications pour ce site dans les réglages du navigateur.', '', '');
    }
    if (!isStandalone()) {
      if (installEvt) html += banner('phone', 'Installer l’application', 'Retrouvez votre suivi en un geste, comme une vraie application.', 'pt-install', 'Installer');
      else if (iosNeedsInstall && !(me.push.enabled && pushState !== 'on')) html += banner('phone', 'Installer sur iPhone', 'Ajoutez le suivi à votre écran d’accueil.', 'pt-ios-help', 'Comment faire');
    }
    box.innerHTML = html;
    const on = document.getElementById('pt-push-on'); if (on) on.onclick = enablePush;
    const rn = document.getElementById('pt-retry-net'); if (rn) rn.onclick = () => refresh(true);
    const inst = document.getElementById('pt-install'); if (inst) inst.onclick = async () => { const e = installEvt; installEvt = null; e.prompt(); await e.userChoice.catch(() => null); renderBanners(); };
    document.querySelectorAll('#pt-ios-help').forEach((b) => { b.onclick = iosSheet; });
  }
  const banner = (icon, title, text, id, label) => `<div class="pt-glass pt-banner pt-in"><span class="pt-ico">${ico(icon)}</span>
    <div><strong>${title}</strong><small>${text}</small></div>${id ? `<button class="pt-btn" id="${id}">${label}</button>` : ''}</div>`;

  function iosSheet() {
    const s = document.createElement('div');
    s.className = 'pt-sheet';
    s.innerHTML = `<div class="pt-glass" role="dialog" aria-modal="true" aria-label="Installer sur iPhone"><h3>Installer sur iPhone</h3>
      <ol><li>Ouvrez cette page dans <b>Safari</b>.</li><li>Touchez le bouton <b>Partager</b> (carré avec une flèche ↑).</li>
      <li>Choisissez <b>Sur l’écran d’accueil</b>, puis <b>Ajouter</b>.</li>
      <li>Ouvrez l’application depuis l’écran d’accueil, confirmez votre numéro, puis touchez <b>Activer</b> les notifications.</li></ol>
      <p class="pt-muted" style="margin-bottom:14px">Notifications possibles à partir d’iOS 16.4.</p>
      <button class="pt-btn pt-block">J’ai compris</button></div>`;
    s.onclick = (e) => { if (e.target === s || e.target.tagName === 'BUTTON') s.remove(); };
    document.body.appendChild(s);
  }

  const b64ToBytes = (b64) => {
    const s = atob((b64 + '='.repeat((4 - b64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  };

  async function checkPush() {
    if (!pushSupported() || !me.push.enabled) { pushState = 'unsupported'; return renderBanners(); }
    if (Notification.permission === 'denied') { pushState = 'denied'; return renderBanners(); }
    const reg = await swReady;
    const sub = reg && await reg.pushManager.getSubscription().catch(() => null);
    if (sub && Notification.permission === 'granted') {
      // Resynchronise (l'appareil a pu changer de client, ou la base a oublié l'abonnement).
      const r = await api('POST', '/push', sub.toJSON()).catch(() => null);
      pushState = r && r.ok ? 'on' : 'off';
    } else pushState = 'off';
    renderBanners();
  }

  async function enablePush() {
    const btn = document.getElementById('pt-push-on');
    if (btn) { btn.disabled = true; btn.textContent = '…'; }
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { pushState = perm === 'denied' ? 'denied' : 'off'; renderBanners(); return; }
      const reg = await swReady;
      if (!reg) throw new Error('sw');
      const sub = (await reg.pushManager.getSubscription()) ||
        await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(me.push.public_key) });
      const r = await api('POST', '/push', sub.toJSON());
      if (!r.ok) throw new Error(r.data.error);
      pushState = 'on';
      toast('Notifications activées 🔔');
    } catch (e) {
      pushState = 'off';
      toast('Impossible d’activer les notifications sur cet appareil');
    }
    renderBanners();
  }

  async function logout() {
    if (!confirm('Se déconnecter de ce téléphone ? Vous ne recevrez plus les notifications ici.')) return;
    const reg = await swReady;
    const sub = reg && await reg.pushManager?.getSubscription().catch(() => null);
    await api('POST', '/logout', sub ? { endpoint: sub.endpoint } : {}).catch(() => null);
    if (sub) await sub.unsubscribe().catch(() => null);
    clearInterval(timer);
    me = null;
    store.set('pt_last', null);
    // On garde le lien : il faudra seulement reconfirmer le numéro.
    if (store.get('pt_link')) location.replace('/client/' + store.get('pt_link')); else noLinkView();
  }

  document.addEventListener('visibilitychange', () => { if (!document.hidden && me) refresh(false); });
  navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data === 'pt-refresh' && me) refresh(false); });
  boot();
})();
