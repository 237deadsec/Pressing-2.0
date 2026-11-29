/* ══════════════════════════════════════════════════════════════════════
 * print.js — Bons de dépôt, factures et récapitulatifs imprimés
 *
 * Imprimante : Epson LQ-590 (matricielle, chariot étroit). Limites du
 * constructeur : feuille de 100 à 257 mm de large, zone imprimable de
 * 203,2 mm au plus, marges minimales 3 mm (côtés) et 4,2 mm (haut/bas).
 * D'où : A4 en portrait uniquement, A5/A6 dans les deux sens, marges ≥ 5 mm.
 *
 * Chaque document est une page HTML complète, écrite dans une iframe dédiée
 * puis imprimée par le navigateur. La règle @page fixe le format et le sens
 * du papier : Chrome/Edge présélectionnent ce format dans la fenêtre
 * d'impression. Rendu volontairement noir sur blanc, sans fond, sans gris :
 * une matricielle imprime mal les aplats et les couleurs.
 *
 * Ce fichier ne dépend d'app.js qu'au moment des appels (showModal, toast…),
 * jamais au chargement.
 * ══════════════════════════════════════════════════════════════════════ */
(function (global) {
  'use strict';

  const PAPER = { A4: [210, 297], A5: [148, 210], A6: [105, 148] };
  const ORIENTATIONS = { A4: ['portrait'], A5: ['portrait', 'landscape'], A6: ['portrait', 'landscape'] };
  const FORMATS = { bon: ['A6', 'A5'], facture: ['A4', 'A5', 'A6'], recap: ['A4'], test: ['A4', 'A5', 'A6'] };
  const MM_PX = 96 / 25.4;

  // Doit rester aligné sur src/printLayout.js (DEFAULT_LAYOUT).
  const DEFAULT_LAYOUT = {
    bon_format: 'A6', bon_orientation: 'portrait', invoice_orientation: 'portrait',
    margin_top_mm: 6, margin_side_mm: 6, font_size_pt: 10, font_family: 'sans',
    show_logo: true, show_address: true, show_phone: true, show_niu: true, show_header_text: true,
    show_items_on_bon: true, show_payments: true, show_tracking: true, show_amount_words: true,
    show_signatures: true,
    title_bon: 'BON DE DÉPÔT', title_invoice: 'FACTURE',
    bon_note: 'Présentez ce bon pour retirer vos vêtements et obtenir votre facture.',
    conditions: '', auto_print_bon: false,
  };

  /* ── Utilitaires ─────────────────────────────────────────────────── */
  const h = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  // Espaces ordinaires : certaines polices de pilote n'ont pas l'espace fine insécable.
  const num = (n) => Math.round(+n || 0).toLocaleString('fr-FR').replace(/[  ]/g, ' ');
  const money = (n) => num(n) + ' F';
  const dateTime = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
  const dateOnly = (v) => {
    if (!v) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) { const [y, m, d] = v.split('-'); return `${d}/${m}/${y}`; }
    const d = new Date(v); return isNaN(d) ? '' : d.toLocaleDateString('fr-FR');
  };
  const STATUS = { depose: 'Déposé', traitement: 'En traitement', pret: 'Prêt', livre: 'Livré', annule: 'Annulé' };

  function layoutOf(S) {
    return Object.assign({}, DEFAULT_LAYOUT, (S && S.print_layout) || {});
  }

  function pageSize(fmt, orient) {
    const [w, hh] = PAPER[fmt] || PAPER.A4;
    return orient === 'landscape' ? [hh, w] : [w, hh];
  }

  /* Format et sens retenus pour un document, en respectant les limites de la LQ-590. */
  function resolveFormat(kind, S, fmt, orient) {
    const L = layoutOf(S);
    const allowed = FORMATS[kind] || FORMATS.facture;
    let f = fmt || (kind === 'bon' ? L.bon_format : kind === 'facture' ? (S && S.invoice_format) : 'A4');
    if (!allowed.includes(f)) f = allowed[0];
    let o = orient || (kind === 'bon' ? L.bon_orientation : kind === 'facture' ? L.invoice_orientation : 'portrait');
    if (!ORIENTATIONS[f].includes(o)) o = 'portrait';
    return { fmt: f, orient: o };
  }

  /* ── Montant en lettres (français, francs CFA) ───────────────────── */
  const UNITS = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix',
    'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
  const TENS = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante'];

  function below100(n) {
    if (n < 20) return UNITS[n];
    if (n < 70) {
      const t = Math.floor(n / 10), u = n % 10;
      return TENS[t] + (u === 0 ? '' : u === 1 ? ' et un' : '-' + UNITS[u]);
    }
    if (n < 80) return n === 71 ? 'soixante et onze' : 'soixante-' + UNITS[n - 60];
    if (n === 80) return 'quatre-vingts';
    return 'quatre-vingt-' + UNITS[n - 80];
  }
  function below1000(n) {
    const c = Math.floor(n / 100), r = n % 100;
    let s = '';
    if (c > 0) s = (c === 1 ? 'cent' : UNITS[c] + ' cent' + (r === 0 ? 's' : ''));
    if (r > 0) s += (s ? ' ' : '') + below100(r);
    return s;
  }
  function amountInWords(value) {
    let n = Math.round(Math.abs(+value || 0));
    if (n === 0) return 'zéro franc CFA';
    const parts = [];
    const scales = [[1e9, 'milliard'], [1e6, 'million'], [1e3, 'mille']];
    for (const [size, name] of scales) {
      const k = Math.floor(n / size);
      if (!k) continue;
      n %= size;
      if (name === 'mille') parts.push(k === 1 ? 'mille' : below1000(k).replace(/(cent|vingt)s$/, '$1') + ' mille');
      else parts.push(below1000(k) + ' ' + name + (k > 1 ? 's' : ''));
    }
    if (n) parts.push(below1000(n));
    const words = parts.join(' ');
    if (words === 'un') return 'un franc CFA';
    // « un million de francs », mais « un million deux cents francs ».
    return words + (/(million|milliard)s?$/.test(words) ? ' de francs CFA' : ' francs CFA');
  }

  /* ── Feuille de style commune ────────────────────────────────────── */
  function styles(fmt, orient, L) {
    const [w, hh] = pageSize(fmt, orient);
    const fs = Math.max(7, L.font_size_pt - (Math.min(w, hh) <= 105 ? 1 : 0));
    const font = L.font_family === 'mono' ? "'Courier New',Courier,monospace" : 'Arial,Helvetica,sans-serif';
    const mt = L.margin_top_mm, ms = L.margin_side_mm;
    // Dimensions en mm et non « A6 » : A6 n'est pas un format nommé de CSS
    // (Chrome l'ignore et imprime en Letter). La largeur précède la hauteur,
    // ce qui fixe aussi le sens du papier.
    return `
@page{size:${w}mm ${hh}mm;margin:${mt}mm ${ms}mm}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#fff;color:#000}
body{font-family:${font};font-size:${fs}pt;line-height:1.25}
@media screen{body{width:${w}mm;min-height:${hh}mm;padding:${mt}mm ${ms}mm}}
.c{text-align:center}.r{text-align:right}.b{font-weight:bold}
.shop-name{font-size:1.3em;font-weight:bold}
.logo{max-height:${w >= 200 ? 22 : 14}mm;max-width:60%}
.title{font-size:1.25em;font-weight:bold;letter-spacing:.05em;margin:1.5mm 0}
.code{font-size:1.6em;font-weight:bold;letter-spacing:.04em}
.small{font-size:.85em}
hr{border:0;border-top:.3mm dashed #000;margin:1.5mm 0}
table{border-collapse:collapse;width:100%}
td,th{padding:.6mm 1mm;vertical-align:top;text-align:left}
th{font-weight:bold}
.lines th{border-bottom:.3mm solid #000}
.grid td,.grid th{border:.25mm solid #000}
.grid thead{display:table-header-group}
.grid tr{page-break-inside:avoid}
.num{text-align:right;white-space:nowrap}
.box{border:.3mm solid #000;padding:1.5mm 2mm}
.totals{width:auto;margin-left:auto;min-width:55%}
.totals td{padding:.5mm 1.5mm}
.totals .net td{border-top:.3mm solid #000;border-bottom:.3mm solid #000;font-weight:bold;font-size:1.1em}
.head{display:flex;gap:4mm;align-items:flex-start}
.head-l{flex:1 1 58%;min-width:0}.head-r{flex:0 0 42%}
.narrow .head{display:block}.narrow .head-r{margin-top:1.5mm}
.cols{display:flex;gap:5mm;align-items:flex-start}.cols>div{flex:1 1 50%;min-width:0}
.grid .w-qty{width:12%}.grid .w-pu{width:16%}.grid .w-amt{width:20%}
.compact{line-height:1.15}
.compact hr{margin:.8mm 0}
.compact td,.compact th{padding:.15mm .8mm}
.compact .title{margin:.4mm 0;font-size:1.1em}
.compact .code{font-size:1.35em}
.compact .mt{margin-top:1mm}
.compact .logo{max-height:9mm}
.compact .shop-name{font-size:1.15em}
.sign{margin-top:6mm}.sign td{width:50%;padding-top:14mm;text-align:center}
.sign span{display:inline-block;border-top:.3mm solid #000;min-width:70%;padding-top:.5mm}
.pre{white-space:pre-line}
.mt{margin-top:2mm}
.keep{page-break-inside:avoid}
`;
  }

  function page(title, fmt, orient, L, body, extraClass) {
    const [w, hh] = pageSize(fmt, orient);
    // narrow : largeur < A4 (blocs empilés) ; compact : page courte (A6, A5 paysage).
    const cls = (w < 200 ? 'narrow ' : '') + (hh <= 150 ? 'compact ' : '') + (extraClass || '');
    return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${h(title)}</title>
<style>${styles(fmt, orient, L)}</style></head><body class="${cls}">${body}</body></html>`;
  }

  function shopBlock(S, L, align, compact) {
    const a = align === 'left' ? '' : ' class="c"';
    let s = '';
    if (L.show_logo && S.invoice_logo) s += `<div${a}><img class="logo" src="${h(S.invoice_logo)}" alt=""></div>`;
    s += `<div${a}><span class="shop-name">${h(S.shop_name || 'Light Pressing')}</span></div>`;
    const addr = L.show_address && S.shop_address ? h(S.shop_address) : '';
    const tel = L.show_phone && S.shop_phone ? 'Tél : ' + h(S.shop_phone) : '';
    const niu = L.show_niu && S.shop_niu ? 'NIU : ' + h(S.shop_niu) : '';
    if (compact) {
      // Pages courtes : coordonnées regroupées pour gagner des lignes.
      const lines = [addr, [tel, niu].filter(Boolean).join(' — ')].filter(Boolean);
      for (const l of lines) s += `<div${a} class="small">${l}</div>`;
    } else {
      if (addr) s += `<div${a}>${addr}</div>`;
      if (tel) s += `<div${a}>${tel}</div>`;
      if (niu) s += `<div${a}>${niu}</div>`;
    }
    if (L.show_header_text && S.invoice_header) s += `<div${a} class="pre small">${h(S.invoice_header)}</div>`;
    return s;
  }

  function itemRows(o) {
    if (o.type === 'kilo') {
      const kg = (+o.weight || 0).toLocaleString('fr-FR');
      return [{ label: 'Lavage au kilo' + (o.kilo_items ? ' — ' + o.kilo_items : ''), qty: kg + ' kg', pu: o.price_kg, amount: o.subtotal ?? Math.round((+o.weight || 0) * (+o.price_kg || 0)) }];
    }
    return (o.items || []).map((it) => ({ label: it.name + (it.express ? ' (express)' : ''), qty: String(it.qty), pu: it.price, amount: it.price * it.qty }));
  }

  function tailBlock(S, L) {
    let s = '';
    if (L.conditions) s += `<div class="small pre mt">${h(L.conditions)}</div>`;
    if (S.invoice_footer) s += `<hr><div class="c small">${h(S.invoice_footer)}</div>`;
    return s;
  }

  /* ── Bon de dépôt ────────────────────────────────────────────────── */
  function bon(o, S, opts) {
    opts = opts || {};
    const L = layoutOf(S);
    const { fmt, orient } = resolveFormat('bon', S, opts.fmt, opts.orient);
    const compact = pageSize(fmt, orient)[1] <= 150, twoCols = orient === 'landscape';

    let id = `<div class="c title">${h(L.title_bon)}</div><div class="c code">${h(o.code)}</div>`;
    id += '<table class="mt">';
    id += `<tr><td>Déposé le</td><td class="b">${h(dateTime(o.created_at))}</td></tr>`;
    id += `<tr><td>Client</td><td class="b">${h(o.client_name)}</td></tr>`;
    if (o.phone) id += `<tr><td>Téléphone</td><td>${h(o.phone)}</td></tr>`;
    if (o.promise_date) id += `<tr><td>Retrait prévu</td><td class="b">${h(dateOnly(o.promise_date))}</td></tr>`;
    id += '</table>';

    let detail = '';
    const rows = itemRows(o);
    if (L.show_items_on_bon && rows.length) {
      detail += '<table class="lines"><thead><tr><th>Article</th><th class="num">Qté</th><th class="num">Montant</th></tr></thead><tbody>';
      for (const r of rows) detail += `<tr><td>${h(r.label)}</td><td class="num">${h(r.qty)}</td><td class="num">${h(money(r.amount))}</td></tr>`;
      detail += '</tbody></table><hr>';
    }
    detail += '<table class="totals">';
    if (o.discount) detail += `<tr><td>Remise</td><td class="num">-${h(money(o.discount))}</td></tr>`;
    detail += `<tr class="net"><td>Total</td><td class="num">${h(money(o.total))}</td></tr>`;
    detail += `<tr><td>Payé</td><td class="num">${h(money(o.paid_total))}</td></tr>`;
    detail += o.balance > 0
      ? `<tr><td class="b">Reste à payer</td><td class="num b">${h(money(o.balance))}</td></tr>`
      : '<tr><td colspan="2" class="b">Soldé</td></tr>';
    detail += '</table>';

    let tail = '';
    if (L.show_tracking && o.track_token && opts.origin) {
      tail += `<div class="small mt">Suivi : <span class="b">${h(opts.origin + '/suivi/' + o.track_token)}</span></div>`;
    }
    if (L.bon_note) tail += `<div class="small mt b">${h(L.bon_note)}</div>`;
    tail += tailBlock(S, L);

    const shop = shopBlock(S, L, 'center', compact);
    const b = twoCols
      ? `<div class="cols"><div>${shop}<hr>${id}</div><div>${detail}${tail}</div></div>`
      : `${shop}<hr>${id}<hr>${detail}${tail}`;
    return { kind: 'bon', fmt, orient, title: `Bon ${o.code}`, html: page(`Bon ${o.code}`, fmt, orient, L, b) };
  }

  /* ── Facture ─────────────────────────────────────────────────────── */
  function facture(o, S, opts) {
    opts = opts || {};
    const L = layoutOf(S);
    const { fmt, orient } = resolveFormat('facture', S, opts.fmt, opts.orient);
    const title = L.title_invoice + (opts.duplicata ? ' — DUPLICATA' : '');
    const issued = o.delivered_at || o.created_at;
    const compact = pageSize(fmt, orient)[1] <= 150;
    let b = '<div class="head">';
    b += `<div class="head-l">${shopBlock(S, L, 'left', compact)}</div>`;
    b += `<div class="head-r"><div class="box"><div class="title">${h(title)}</div>`;
    b += `<div>N° <span class="b">${h(o.invoice_no || '—')}</span></div>`;
    b += `<div>Date : ${h(dateOnly(issued))}</div>`;
    b += `<div>Commande : ${h(o.code)}</div><div class="small">Déposée le ${h(dateOnly(o.created_at))}</div></div></div>`;
    b += '</div>';
    b += `<div class="box mt"><span class="b">Client :</span> ${h(o.client_name)}${o.phone ? ' — Tél : ' + h(o.phone) : ''}</div>`;
    b += '<table class="grid mt"><thead><tr><th>Désignation</th><th class="num w-qty">Qté</th><th class="num w-pu">P.U.</th><th class="num w-amt">Montant</th></tr></thead><tbody>';
    for (const r of itemRows(o)) {
      b += `<tr><td>${h(r.label)}</td><td class="num">${h(r.qty)}</td><td class="num">${h(num(r.pu))}</td><td class="num">${h(num(r.amount))}</td></tr>`;
    }
    b += '</tbody></table>';
    b += '<table class="totals mt keep">';
    b += `<tr><td>Sous-total</td><td class="num">${h(money(o.subtotal ?? o.total))}</td></tr>`;
    if (o.discount) b += `<tr><td>Remise${o.discount_reason ? ' (' + h(o.discount_reason) + ')' : ''}</td><td class="num">-${h(money(o.discount))}</td></tr>`;
    b += `<tr class="net"><td>Net à payer</td><td class="num">${h(money(o.total))}</td></tr>`;
    b += `<tr><td>Déjà payé</td><td class="num">${h(money(o.paid_total))}</td></tr>`;
    b += `<tr><td class="b">${o.balance > 0 ? 'Reste à payer' : 'Soldé'}</td><td class="num b">${o.balance > 0 ? h(money(o.balance)) : ''}</td></tr>`;
    b += '</table>';
    if (L.show_amount_words) {
      b += `<div class="mt keep">Arrêtée la présente facture à la somme de : <span class="b">${h(amountInWords(o.total))}</span>.</div>`;
    }
    if (L.show_payments && o.payments && o.payments.length) {
      b += '<div class="mt small keep"><span class="b">Paiements :</span> ' +
        o.payments.map((p) => `${h(dateOnly(p.created_at))} ${h(p.method)} ${h(money(p.amount))}`).join(' ; ') + '</div>';
    }
    if (L.show_signatures) {
      b += `<table class="sign keep"><tr><td><span>Le client</span></td><td><span>Pour ${h(S.shop_name || 'le pressing')}</span></td></tr></table>`;
    }
    b += tailBlock(S, L);
    const t = `Facture ${o.invoice_no || o.code}`;
    return { kind: 'facture', fmt, orient, title: t, html: page(t, fmt, orient, L, b) };
  }

  /* ── Récapitulatif client (A4) ───────────────────────────────────── */
  function recap(data, S) {
    const L = layoutOf(S);
    const fmt = 'A4', orient = 'portrait';
    const c = data.client || {};
    const period = data.from || data.to
      ? `Du ${data.from ? dateOnly(data.from) : 'début'} au ${data.to ? dateOnly(data.to) : "aujourd'hui"}`
      : 'Toutes les commandes';
    let b = '<div class="head">';
    b += `<div class="head-l">${shopBlock(S, L, 'left')}</div>`;
    b += `<div class="head-r"><div class="box"><div class="title">RÉCAPITULATIF CLIENT</div>`;
    b += `<div>${h(period)}</div><div class="small">Édité le ${h(dateTime(new Date().toISOString()))}</div></div></div>`;
    b += '</div>';
    b += `<div class="box mt"><span class="b">Client :</span> ${h(c.name)}${c.phone ? ' — Tél : ' + h(c.phone) : ''}${c.address ? '<br>' + h(c.address) : ''}</div>`;
    b += '<table class="grid mt"><thead><tr><th>Date</th><th>Commande</th><th>Facture</th><th>Statut</th><th class="num">Montant</th><th class="num">Payé</th><th class="num">Reste</th></tr></thead><tbody>';
    for (const o of data.orders || []) {
      b += `<tr><td>${h(dateOnly(o.day))}</td><td>${h(o.code)}</td><td>${h(o.invoice_no || '—')}</td><td>${h(STATUS[o.status] || o.status)}</td>` +
        `<td class="num">${h(num(o.total))}</td><td class="num">${h(num(o.paid))}</td><td class="num">${o.balance > 0 ? h(num(o.balance)) : '—'}</td></tr>`;
    }
    if (!(data.orders || []).length) b += '<tr><td colspan="7" class="c">Aucune commande sur cette période</td></tr>';
    const t = data.totals || { total: 0, paid: 0, balance: 0 };
    b += `<tr class="b"><td colspan="4" class="r">TOTAL (${(data.orders || []).length} commande${(data.orders || []).length > 1 ? 's' : ''})</td>` +
      `<td class="num">${h(num(t.total))}</td><td class="num">${h(num(t.paid))}</td><td class="num">${h(num(t.balance))}</td></tr>`;
    b += '</tbody></table>';
    b += `<div class="mt keep">Montant total des commandes : <span class="b">${h(money(t.total))}</span>`;
    if (L.show_amount_words) b += ` (${h(amountInWords(t.total))})`;
    b += '.</div>';
    b += `<div class="keep">${t.balance > 0 ? `Reste dû : <span class="b">${h(money(t.balance))}</span>` + (L.show_amount_words ? ` (${h(amountInWords(t.balance))})` : '') + '.' : 'Aucun montant restant dû.'}</div>`;
    if (L.show_signatures) b += `<table class="sign keep"><tr><td><span>Le client</span></td><td><span>Pour ${h(S.shop_name || 'le pressing')}</span></td></tr></table>`;
    b += tailBlock(S, L);
    const title = `Récapitulatif ${c.name || ''}`;
    return { kind: 'recap', fmt, orient, title, html: page(title, fmt, orient, L, b) };
  }

  /* ── Page de test d'alignement ───────────────────────────────────── */
  function testPage(S, opts) {
    opts = opts || {};
    const L = layoutOf(S);
    const { fmt, orient } = resolveFormat('test', S, opts.fmt, opts.orient);
    const [w, hh] = pageSize(fmt, orient);
    const iw = w - 2 * L.margin_side_mm, ih = hh - 2 * L.margin_top_mm - 2;
    let ticks = '';
    for (let x = 10; x < iw; x += 10) ticks += `<div style="position:absolute;left:${x}mm;top:0;height:${x % 50 ? 2 : 4}mm;border-left:.25mm solid #000"></div>`;
    const b = `<div style="position:relative;width:${iw}mm;height:${ih}mm;border:.4mm solid #000">${ticks}
<div style="position:absolute;top:6mm;left:0;right:0" class="c">
<div class="title">PAGE DE TEST — ${h(fmt)} ${orient === 'landscape' ? 'PAYSAGE' : 'PORTRAIT'}</div>
<div>Feuille ${w} × ${hh} mm (largeur × hauteur)</div>
<div>Réglez le guide papier sur <span class="b">${w} mm</span> de large.</div>
<div class="mt b">↑ Ce bord entre en premier dans l'imprimante ↑</div>
<div class="mt small">Le cadre doit être entier, à ${L.margin_side_mm} mm des bords gauche/droite et ${L.margin_top_mm} mm du haut.<br>
Graduations tous les 10 mm. S'il est coupé ou décalé : vérifiez le format choisi dans la fenêtre d'impression,
l'échelle (100 %) et les marges (« Par défaut »).</div>
<div class="mt" style="font-size:${L.font_size_pt}pt">Texte de contrôle ${L.font_size_pt} pt : 0123456789 — ÉÈÀÇ éèàç — 12 500 F</div>
</div></div>`;
    const t = `Page de test ${fmt}`;
    return { kind: 'test', fmt, orient, title: t, html: page(t, fmt, orient, L, b) };
  }

  /* ── Impression et aperçu ────────────────────────────────────────── */
  function print(doc) {
    const [w, hh] = pageSize(doc.fmt, doc.orient);
    const old = document.getElementById('print-frame');
    if (old) old.remove();
    const f = document.createElement('iframe');
    f.id = 'print-frame';
    f.title = doc.title || 'Impression';
    f.setAttribute('aria-hidden', 'true');
    f.tabIndex = -1;
    // Hors écran mais à la taille du papier (une iframe display:none s'imprime vide).
    f.style.cssText = `position:fixed;left:-10000px;top:0;width:${w}mm;height:${hh}mm;border:0`;
    document.body.appendChild(f);
    const d = f.contentDocument;
    d.open(); d.write(doc.html); d.close();
    api.last = doc;
    const go = () => {
      try { f.contentWindow.focus(); f.contentWindow.print(); }
      catch (e) { console.error('Impression impossible :', e); if (global.toast) global.toast("Impression impossible : " + e.message, 'err'); }
    };
    const pending = Array.from(d.images).filter((i) => !i.complete);
    if (!pending.length) setTimeout(go, 50);
    else Promise.all(pending.map((i) => new Promise((ok) => { i.onload = i.onerror = ok; }))).then(go);
    return f;
  }

  // Aperçu à l'échelle, dans une iframe isolée (aucun style de l'application n'y entre).
  function previewHTML(doc, maxWidthPx) {
    const [w, hh] = pageSize(doc.fmt, doc.orient);
    const pw = w * MM_PX, ph = hh * MM_PX;
    const k = Math.min(1, (maxWidthPx || 360) / pw);
    return `<div class="print-preview" data-format="${doc.fmt}" data-orientation="${doc.orient}" ` +
      `style="width:${Math.round(pw * k)}px;height:${Math.round(ph * k)}px;overflow:hidden;margin:0 auto;background:#fff;` +
      `box-shadow:0 4px 18px rgba(0,0,0,.35);border-radius:2px">` +
      `<iframe class="print-preview-frame" sandbox="allow-same-origin" title="Aperçu ${h(doc.title)}" srcdoc="${h(doc.html)}" ` +
      `style="width:${pw}px;height:${ph}px;border:0;transform:scale(${k});transform-origin:0 0;background:#fff"></iframe></div>`;
  }

  function paperHint(doc) {
    const [w, hh] = pageSize(doc.fmt, doc.orient);
    return `Epson LQ-590 : feuille <b>${doc.fmt} ${doc.orient === 'landscape' ? 'couchée (paysage)' : 'debout (portrait)'}</b>, ` +
      `${w} × ${hh} mm, guide papier à ${w} mm. Dans la fenêtre d'impression : format <b>${doc.fmt}</b>, ` +
      `échelle 100 %, marges « Par défaut », sans en-têtes ni pieds de page.`;
  }

  /* ── Fenêtre d'impression (aperçu + choix du format) ─────────────── */
  // kind : 'bon' | 'facture' | 'recap' ; build(fmt, orient, duplicata) → doc
  function openDialog(cfg) {
    const S = global.S || {};
    const kinds = FORMATS[cfg.kind];
    const start = resolveFormat(cfg.kind, S, cfg.fmt, cfg.orient);
    const state = { fmt: start.fmt, orient: start.orient, duplicata: !!cfg.duplicata };
    const opt = (v, l, cur) => `<option value="${v}"${v === cur ? ' selected' : ''}>${l}</option>`;
    const controls = kinds.length > 1 || ORIENTATIONS[state.fmt].length > 1 || cfg.kind === 'facture';
    let html = `<h3>${h(cfg.heading)}</h3>`;
    if (controls) {
      html += '<div class="print-opts" style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin-bottom:12px">';
      if (kinds.length > 1) html += `<label style="font-size:.85rem">Format<br><select id="pd-fmt">${kinds.map((k) => opt(k, k, state.fmt)).join('')}</select></label>`;
      html += `<label style="font-size:.85rem">Sens<br><select id="pd-orient"></select></label>`;
      if (cfg.kind === 'facture') html += `<label style="font-size:.85rem;display:flex;gap:6px;align-items:center"><input type="checkbox" id="pd-dup"${state.duplicata ? ' checked' : ''}> Mention DUPLICATA</label>`;
      html += '</div>';
    }
    html += cfg.intro || '';
    html += '<div id="pd-preview"></div><p id="pd-hint" style="font-size:.78rem;color:var(--txt2);margin-top:10px;line-height:1.4"></p>';
    html += `<div class="actions"><button class="btn-o" onclick="closeModal()">Fermer</button>${cfg.extraActions || ''}` +
      '<button class="btn" id="pd-print">🖨️ Imprimer</button></div>';
    global.showModal(html);

    const $ = (id) => document.getElementById(id);
    let doc;
    const render = () => {
      const o = $('pd-orient');
      if (o) {
        const list = ORIENTATIONS[state.fmt];
        if (!list.includes(state.orient)) state.orient = 'portrait';
        o.innerHTML = list.map((v) => opt(v, v === 'portrait' ? 'Portrait' : 'Paysage', state.orient)).join('');
        o.disabled = list.length < 2;
      }
      doc = cfg.build(state.fmt, state.orient, state.duplicata);
      const box = $('pd-preview');
      const width = Math.min(box.clientWidth || 360, doc.fmt === 'A4' ? 460 : 360);
      box.innerHTML = previewHTML(doc, width);
      $('pd-hint').innerHTML = paperHint(doc);
    };
    if ($('pd-fmt')) $('pd-fmt').onchange = (e) => { state.fmt = e.target.value; render(); };
    if ($('pd-orient')) $('pd-orient').onchange = (e) => { state.orient = e.target.value; render(); };
    if ($('pd-dup')) $('pd-dup').onchange = (e) => { state.duplicata = e.target.checked; render(); };
    $('pd-print').onclick = () => print(doc);
    render();
    if (cfg.autoPrint) print(doc);
    return { get doc() { return doc; } };
  }

  /* Exemple de commande pour l'aperçu des paramètres. */
  function sampleOrder() {
    const now = new Date();
    const promise = new Date(now.getTime() + 2 * 864e5).toISOString().slice(0, 10);
    return {
      id: 0, code: 'LP-000000-0001', invoice_no: 'FAC-00001', type: 'article', client_name: 'Client exemple', phone: '690 00 00 00',
      items: [{ name: 'Chemise', qty: 3, price: 500 }, { name: 'Costume 2 pièces', qty: 1, price: 3500 }, { name: 'Drap', qty: 2, price: 1000 }],
      subtotal: 7000, discount: 500, discount_reason: 'Client fidèle', total: 6500, paid_total: 4000, balance: 2500,
      created_at: now.toISOString(), delivered_at: now.toISOString(), promise_date: promise, track_token: 'exemple',
      payments: [{ amount: 4000, method: 'Espèces', created_at: now.toISOString() }],
    };
  }
  function sampleRecap() {
    const o = sampleOrder();
    return {
      client: { name: o.client_name, phone: o.phone, address: '' },
      from: o.created_at.slice(0, 8) + '01', to: o.created_at.slice(0, 10),
      orders: [
        { day: o.created_at.slice(0, 10), code: 'LP-000000-0001', invoice_no: 'FAC-00001', status: 'livre', total: 6500, paid: 6500, balance: 0 },
        { day: o.created_at.slice(0, 10), code: 'LP-000000-0002', invoice_no: null, status: 'pret', total: 3000, paid: 1000, balance: 2000 },
      ],
      totals: { total: 9500, paid: 7500, balance: 2000 },
    };
  }

  const api = {
    PAPER, ORIENTATIONS, FORMATS, DEFAULT_LAYOUT,
    layoutOf, resolveFormat, pageSize, amountInWords,
    bon, facture, recap, testPage,
    print, previewHTML, paperHint, openDialog,
    sampleOrder, sampleRecap,
    last: null,
  };
  global.PRINT = api;
})(window);
