/* ══════════════════════════════════════════════════════════════════════
 * print.js — Bons de dépôt, factures et récapitulatifs imprimés
 *
 * Formats : A4 (portrait), A5 (demi-A4, portrait ou paysage) et ticket
 * thermique 80 mm. Deux styles :
 *  • « sobre »   : noir sur blanc, filets, encadrés, typographie. Pour
 *                  l'Epson LQ-590 (matricielle) et les imprimantes thermiques ;
 *  • « couleur » : bandeau et accents à la couleur de l'app, pour une
 *                  imprimante laser / jet d'encre ou un PDF.
 * Le verre dépoli de l'app (flous, transparences, dégradés) ne s'imprime
 * pas : l'identité passe par la police, la hiérarchie, le logo et les filets.
 *
 * Chaque document est une page HTML complète écrite dans une iframe dédiée
 * puis imprimée par le navigateur. @page fixe le papier EN MILLIMÈTRES
 * (Chrome ignore les formats nommés qu'il ne connaît pas et retombe sur
 * Letter). Le ticket 80 mm reçoit la hauteur exacte de son contenu.
 *
 * Ne dépend d'app.js qu'au moment des appels (showModal, toast), jamais au chargement.
 * Paramètres par défaut : alignés sur src/printLayout.js.
 * ══════════════════════════════════════════════════════════════════════ */
(function (global) {
  'use strict';

  const PAPER = { A4: [210, 297], A6: [210, 105], A5: [210, 148], T80: [80, 200] };
  const ORIENTATIONS = { A4: ['portrait'], A6: ['portrait'], A5: ['portrait', 'landscape'], T80: ['portrait'] };
  const FORMATS = { bon: ['A6', 'A5', 'A4', 'T80'], facture: ['A6', 'A5', 'A4', 'T80'], recap: ['A4'], test: ['A4', 'A6', 'A5', 'T80'] };
  /* Petits formats de l'Epson : quand le document déborde, on passe à l'A4 complet.
     A6 = papier d'Obam (04/12/2026, confirmé feuille en main) : 210 mm de large × 105 mm de haut, couché. */
  const HALF = ['A6', 'A5'];
  const FORMAT_LABEL = { A4: 'A4 complet', A6: 'Demi-A4 couché 210 × 105', A5: 'A5 couché 210 × 148', T80: 'Ticket 80 mm' };
  const MM_PX = 96 / 25.4;
  // Ticket : largeur imprimable usuelle 72 mm sur un rouleau de 80 mm.
  const TICKET_SIDE_MM = 4;

  const DEFAULT_LAYOUT = {
    bon_format: 'A6', bon_orientation: 'portrait', invoice_orientation: 'portrait',
    style: 'sobre', accent_color: '#2f5df4',
    margin_top_mm: 8, margin_side_mm: 8, font_size_pt: 10, font_family: 'jakarta',
    show_logo: true, show_address: true, show_phone: true, show_niu: true, show_rccm: true, show_email: true,
    show_header_text: true, show_items_on_bon: true, show_payments: true, show_tracking: true,
    show_amount_words: true, show_signatures: true,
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
  const safeColor = (c) => (/^#[0-9a-fA-F]{6}$/.test(c || '') ? c : DEFAULT_LAYOUT.accent_color);

  function layoutOf(S) {
    return Object.assign({}, DEFAULT_LAYOUT, (S && S.print_layout) || {});
  }

  function pageSize(fmt, orient) {
    const [w, hh] = PAPER[fmt] || PAPER.A4;
    return orient === 'landscape' ? [hh, w] : [w, hh];
  }

  /* Feuille couchée (plus large que haute) ? Depuis le 01/12/2026, l'A5 de
     l'Epson LQ-590 vaut 210 × 148 mm en « portrait » (papier engagé par le
     grand côté) : la mise en page et les libellés suivent la forme réelle de
     la feuille, pas le nom du réglage. */
  function isWide(fmt, orient) {
    const [w, hh] = pageSize(fmt, orient);
    return w > hh;
  }
  function sheetLabel(fmt, orient) {
    const [w, hh] = pageSize(fmt, orient);
    return `${w > hh ? 'Couchée' : 'Debout'} ${w} × ${hh} mm`;
  }

  /* Format et sens retenus pour un document. */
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
    if (n < 70) { const t = Math.floor(n / 10), u = n % 10; return TENS[t] + (u === 0 ? '' : u === 1 ? ' et un' : '-' + UNITS[u]); }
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
    for (const [size, name] of [[1e9, 'milliard'], [1e6, 'million'], [1e3, 'mille']]) {
      const k = Math.floor(n / size);
      if (!k) continue;
      n %= size;
      if (name === 'mille') parts.push(k === 1 ? 'mille' : below1000(k).replace(/(cent|vingt)s$/, '$1') + ' mille');
      else parts.push(below1000(k) + ' ' + name + (k > 1 ? 's' : ''));
    }
    if (n) parts.push(below1000(n));
    const words = parts.join(' ');
    if (words === 'un') return 'un franc CFA';
    return words + (/(million|milliard)s?$/.test(words) ? ' de francs CFA' : ' francs CFA');
  }

  /* ── Feuille de style ────────────────────────────────────────────── */
  function styles(fmt, orient, L, ticket) {
    const [w, hh] = pageSize(fmt, orient);
    const color = !ticket && L.style === 'couleur';
    const acc = safeColor(L.accent_color);
    const ink = color ? '#0e1726' : '#000';
    const muted = color ? '#4a5468' : '#000';
    const line = color ? '#d5dae4' : '#000';
    const fs = ticket ? Math.max(8, L.font_size_pt - 1) : L.font_size_pt;
    const font = L.font_family === 'mono' ? "'Courier New',Courier,monospace"
      : L.font_family === 'arial' ? 'Arial,Helvetica,sans-serif'
        : "'Jakarta',Arial,Helvetica,sans-serif";
    const small = hh <= 120;  // 210 × 105 : marges réduites (LQ-590 : 3 mm côtés, 4,2 mm haut/bas minimum)
    const mt = ticket ? 2 : small ? Math.min(5, L.margin_top_mm) : L.margin_top_mm;
    const ms = ticket ? TICKET_SIDE_MM : small ? Math.min(5, L.margin_side_mm) : L.margin_side_mm;
    // Ticket : hauteur provisoire, recalculée sur le contenu au moment d'imprimer.
    const pageRule = `@page{size:${w}mm ${hh}mm;margin:${mt}mm ${ms}mm}`;
    return `
@font-face{font-family:'Jakarta';src:url('/fonts/jakarta.woff2') format('woff2');font-weight:200 800;font-display:block}
${pageRule}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#fff;color:${ink}}
body{font-family:${font};font-size:${fs}pt;line-height:1.35;-webkit-print-color-adjust:exact;print-color-adjust:exact}
@media screen{body{width:${w}mm;min-height:${ticket ? 0 : hh}mm;padding:${mt}mm ${ms}mm ${ticket ? 8 : mt}mm}}
.b{font-weight:700}.r{text-align:right}.c{text-align:center}.mt{margin-top:2.5mm}.small{font-size:.86em}
.muted{color:${muted}}.pre{white-space:pre-line}.keep{page-break-inside:avoid;break-inside:avoid}
.label{font-size:.72em;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:${color ? acc : '#000'}}
.num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
table{border-collapse:collapse;width:100%}
td,th{padding:1mm 1.5mm;vertical-align:top;text-align:left}

/* En-tête */
.band{height:${color ? 2.2 : 0}mm;background:${acc};border-radius:1mm;margin-bottom:${color ? 4 : 0}mm}
.head{display:flex;gap:6mm;align-items:flex-start;justify-content:space-between;padding-bottom:3mm;
  border-bottom:${color ? `.35mm solid ${line}` : '1.2mm double #000'}}
.brand{display:flex;gap:3.5mm;align-items:flex-start;min-width:0;flex:1 1 auto}
.logo{max-height:18mm;max-width:32mm;object-fit:contain;${color ? '' : 'filter:grayscale(1) contrast(1.15);'}}
.shop-name{font-size:1.55em;font-weight:800;letter-spacing:-.01em;line-height:1.1;color:${ink}}
.shop-lines{margin-top:1mm;font-size:.88em;line-height:1.35}
.doc-id{text-align:right;flex:0 0 auto}
.doc-kind{font-size:1.75em;font-weight:800;letter-spacing:.06em;line-height:1;color:${color ? acc : '#000'}}
.doc-no{font-size:1.1em;font-weight:700;margin-top:1.2mm}
.doc-meta{margin-top:1.5mm;font-size:.88em}
.doc-meta div{white-space:nowrap}

/* Cartes client / dépôt */
.cards{display:flex;gap:4mm;margin-top:4mm}
.card{flex:1 1 0;border:${color ? `.3mm solid ${line}` : '.35mm solid #000'};border-radius:${color ? 2.5 : 0}mm;padding:2.5mm 3mm;min-width:0;
  ${color ? `background:${acc}0d;` : ''}}
.card .val{font-size:1.1em;font-weight:700;margin-top:.8mm}
.code-box{border:${color ? `.5mm solid ${acc}` : '.6mm solid #000'};border-radius:${color ? 2.5 : 0}mm;padding:2.5mm 3mm;text-align:center;margin-top:4mm}
.code-box .code{font-size:1.9em;font-weight:800;letter-spacing:.05em;margin-top:.5mm}

/* Lignes */
.items{margin-top:4mm}
.items thead th{font-size:.75em;letter-spacing:.1em;text-transform:uppercase;padding:1.6mm 1.5mm;
  ${color ? `background:${acc};color:#fff;` : 'border-top:.35mm solid #000;border-bottom:.35mm solid #000;'}}
${color ? '.items thead th:first-child{border-radius:1.5mm 0 0 1.5mm}.items thead th:last-child{border-radius:0 1.5mm 1.5mm 0}' : ''}
.items tbody td{border-bottom:${color ? `.25mm solid ${line}` : '.2mm dotted #000'};padding:1.4mm 1.5mm}
${color ? `.items tbody tr:nth-child(even) td{background:${acc}08}` : ''}
.items thead{display:table-header-group}.items tr{page-break-inside:avoid;break-inside:avoid}
.items .w-qty{width:12%}.items .w-pu{width:17%}.items .w-amt{width:20%}

/* Totaux */
.sum{display:flex;gap:6mm;align-items:flex-start;justify-content:space-between;margin-top:4mm}
.sum .words{flex:1 1 auto;font-size:.92em}
.totals{width:auto;min-width:62mm;margin-left:auto;flex:0 0 auto}
.totals td{padding:.9mm 1.5mm}
.totals .grand td{font-size:1.18em;font-weight:800;padding:2mm 2.5mm;
  ${color ? `background:${acc};color:#fff;` : 'border-top:.6mm solid #000;border-bottom:.6mm solid #000;'}}
${color ? '.totals .grand td:first-child{border-radius:1.5mm 0 0 1.5mm}.totals .grand td:last-child{border-radius:0 1.5mm 1.5mm 0}' : ''}
.totals .due td{font-weight:800}
.stamp{display:block;width:max-content;margin:1.5mm 0 0 auto;padding:.6mm 3mm;border:.6mm solid currentColor;border-radius:1.2mm;
  font-weight:800;letter-spacing:.12em;font-size:1.05em;text-align:center;transform:rotate(-4deg)}
.stamp small{display:block;font-size:.62em;letter-spacing:0;font-weight:600}
.stamp.paid{color:#157a2e}.stamp.due{color:#555}
.short .stamp{margin-top:.6mm;padding:.2mm 2mm;font-size:.9em}

/* Bas de page */
.sign{display:flex;gap:10mm;margin-top:9mm}.sign div{flex:1 1 0;text-align:center;padding-top:14mm}
.sign span{display:block;border-top:.3mm solid ${ink};padding-top:1mm;font-size:.88em}
.foot{margin-top:5mm;padding-top:2mm;border-top:${color ? `.3mm solid ${line}` : '.3mm solid #000'};font-size:.84em}
.foot .thanks{text-align:center;font-weight:700;margin-top:1.5mm}

/* Pages étroites (A5 portrait) : blocs empilés */
.narrow .head{gap:4mm}.narrow .shop-name{font-size:1.3em}.narrow .doc-kind{font-size:1.35em}.narrow .logo{max-height:13mm;max-width:24mm}
.narrow .cards{gap:3mm}.narrow .card{padding:2mm 2.5mm}
.narrow .code-box{padding:1.8mm 3mm}.narrow .code-box .code{font-size:1.6em}
.narrow .items,.narrow .sum,.narrow .cards,.narrow .code-box{margin-top:3mm}
.narrow .sum{flex-direction:column-reverse;gap:2mm}.narrow .totals{width:100%}
.narrow .sign{margin-top:3mm}.narrow .sign div{padding-top:8mm}.narrow .foot{margin-top:2.5mm;padding-top:1.5mm}
/* Demi-A4 (papier de l'Epson) : lignes serrées pour qu'une commande courante
   tienne sur une seule demi-feuille ; au-delà, l'aperçu propose l'A4 complet. */
.narrow{line-height:1.25}.narrow .head{padding-bottom:2mm}
.narrow .items thead th{padding:1mm 1.2mm}.narrow .items tbody td{padding:.75mm 1.2mm}
.narrow .totals td{padding:.5mm 1.5mm}.narrow .totals .grand td{padding:1.2mm 2mm}
.narrow .code-box{margin-top:2.5mm}.narrow .cards{margin-top:2.5mm}.narrow .items,.narrow .sum{margin-top:2.5mm}
.narrow .card .val{margin-top:.4mm}.narrow .shop-lines{margin-top:.6mm}
/* Demi-A4 couché 210 × 105 : deux colonnes, texte resserré pour qu'une commande courante
   tienne sur une feuille ; au-delà, l'aperçu passe en A4 complet. */
.short{font-size:.8em;line-height:1.15}.short .head{gap:2mm;padding-bottom:1.2mm}
.short .shop-name{font-size:1.1em}.short .doc-kind{font-size:1.1em}.short .logo{max-height:8mm;max-width:18mm}
.short .shop-lines{margin-top:.3mm}.short .doc-meta{margin-top:.3mm}
.short .cards{gap:1.5mm;margin-top:1.5mm}.short .card{padding:.8mm 1.5mm}.short .card .label{font-size:.85em}
.short .card .muted{display:none}
.short .code-box{margin-top:1.5mm;padding:.8mm 2mm}.short .code-box .code{font-size:1.25em}
.short .items,.short .sum{margin-top:1.5mm}
.short .items thead th{padding:.6mm .8mm}.short .items tbody td{padding:.4mm .8mm}
.short .items th,.short .items td{word-break:break-word}
.short .totals td{padding:.2mm 1mm}.short .totals .grand td{padding:.6mm 1.2mm}
.short .sign{display:none}.short .foot{margin-top:1.2mm;padding-top:.8mm}.short .foot .thanks{margin-top:.5mm}
.short .words{font-size:.9em}
.short .cols{gap:4mm}.short .band{margin-bottom:1.5mm}
.short .shop-lines div{display:inline}.short .shop-lines div+div:before{content:" · "}
.short .doc-meta div{display:inline}.short .doc-meta div+div:before{content:" · "}
.short[data-kind=facture] .cards .card+.card{display:none}
.short .totals tr:not(.grand):not(.due) td{padding:0 1mm}
/* A5 paysage : deux colonnes */
.cols{display:flex;gap:6mm;align-items:flex-start}.cols>div{flex:1 1 50%;min-width:0}
.compact{line-height:1.25}.compact .head{padding-bottom:2mm}.compact .cards,.compact .code-box,.compact .items,.compact .sum{margin-top:2.5mm}
.compact .shop-name{font-size:1.35em}.compact .doc-kind{font-size:1.45em}.compact .logo{max-height:13mm}
.compact .items thead th{padding:1mm 1.2mm}.compact .items tbody td{padding:.75mm 1.2mm}
.compact .totals{width:100%}.compact .totals td{padding:.5mm 1.5mm}.compact .totals .grand td{padding:1.2mm 2mm}
.compact .card .val{margin-top:.4mm}.compact .card{padding:1.8mm 2.5mm}.compact .doc-meta{margin-top:.8mm}
.compact .sign{margin-top:2.5mm}.compact .sign div{padding-top:6mm}.compact .foot{margin-top:2mm;padding-top:1.2mm}

/* Ticket 80 mm */
.ticket .t-head{text-align:center}
.ticket .t-logo{max-height:16mm;max-width:46mm;filter:grayscale(1) contrast(1.2)}
.ticket .shop-name{font-size:1.4em}
.ticket .rule{border-top:.35mm dashed #000;margin:2mm 0}
.ticket .rule2{border-top:.6mm solid #000;margin:2mm 0}
.ticket .t-title{text-align:center;font-weight:800;letter-spacing:.12em;font-size:1.05em}
.ticket .t-code{text-align:center;font-weight:800;font-size:1.6em;letter-spacing:.04em;margin-top:.5mm}
.ticket .kv{display:flex;justify-content:space-between;gap:2mm}
.ticket .kv>span:last-child{text-align:right;font-weight:700}
.ticket .it-name{font-weight:700;margin-top:1mm}
.ticket .grand{font-size:1.3em;font-weight:800;border-top:.6mm solid #000;border-bottom:.6mm solid #000;padding:1.2mm 0;margin:1.5mm 0}
.ticket .t-foot{text-align:center;font-size:.9em}
`;
  }

  function page(title, fmt, orient, L, body, kind) {
    const [w, hh] = pageSize(fmt, orient);
    const ticket = fmt === 'T80';
    const cls = ticket ? 'ticket' : (w < 200 ? 'narrow ' : '') + (hh <= 120 ? 'short ' : '') + (hh <= 150 ? 'compact ' : '') + (L.style === 'couleur' ? 'couleur' : 'sobre');
    return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${h(title)}</title>
<style>${styles(fmt, orient, L, ticket)}</style></head><body class="${cls}" data-kind="${h(kind)}" data-format="${h(fmt)}">${body}</body></html>`;
  }

  /* ── Blocs communs ───────────────────────────────────────────────── */
  function identityLines(S, L) {
    const lines = [];
    if (L.show_address && S.shop_address) lines.push(h(S.shop_address));
    const contact = [];
    if (L.show_phone && S.shop_phone) contact.push('Tél. / WhatsApp ' + h(S.shop_phone));
    if (L.show_email && S.shop_email) contact.push(h(S.shop_email));
    if (contact.length) lines.push(contact.join(' · '));
    const legal = [];
    if (L.show_niu && S.shop_niu) legal.push('NIU ' + h(S.shop_niu));
    if (L.show_rccm && S.shop_rccm) legal.push('RCCM ' + h(S.shop_rccm));
    if (legal.length) lines.push(legal.join(' · '));
    if (L.show_header_text && S.invoice_header) lines.push(`<span class="pre">${h(S.invoice_header)}</span>`);
    return lines;
  }

  function brandBlock(S, L) {
    const logo = L.show_logo && S.invoice_logo ? `<img class="logo" src="${h(S.invoice_logo)}" alt="">` : '';
    return `<div class="brand">${logo}<div><div class="shop-name">${h(S.shop_name || 'Light Pressing')}</div>` +
      `<div class="shop-lines muted">${identityLines(S, L).map((l) => `<div>${l}</div>`).join('')}</div></div></div>`;
  }

  function headBlock(S, L, kind, no, meta) {
    return `<div class="band"></div><div class="head">${brandBlock(S, L)}<div class="doc-id"><div class="doc-kind">${h(kind)}</div>` +
      (no ? `<div class="doc-no">N° ${h(no)}</div>` : '') +
      `<div class="doc-meta">${meta.map(([k, v]) => `<div><span class="muted">${h(k)} </span><span class="b">${h(v)}</span></div>`).join('')}</div></div></div>`;
  }

  function itemRows(o) {
    if (o.type === 'kilo') {
      const kg = (+o.weight || 0).toLocaleString('fr-FR');
      return [{ label: 'Lavage au kilo' + (o.kilo_items ? ' — ' + o.kilo_items : ''), qty: kg + ' kg', pu: o.price_kg, amount: o.subtotal ?? Math.round((+o.weight || 0) * (+o.price_kg || 0)) }];
    }
    return (o.items || []).map((it) => ({ label: it.name + (it.express ? ' (express)' : ''), qty: String(it.qty), pu: it.price, amount: it.price * it.qty }));
  }

  function itemsTable(o, withPu) {
    let b = `<table class="items"><thead><tr><th>Désignation</th><th class="num w-qty">Qté</th>${withPu ? '<th class="num w-pu">P.U.</th>' : ''}<th class="num w-amt">Montant</th></tr></thead><tbody>`;
    for (const r of itemRows(o)) {
      b += `<tr><td>${h(r.label)}</td><td class="num">${h(r.qty)}</td>${withPu ? `<td class="num">${h(num(r.pu))}</td>` : ''}<td class="num">${h(num(r.amount))}</td></tr>`;
    }
    return b + '</tbody></table>';
  }

  /* Situation du règlement : « Avance » tant qu'il reste à payer, « Payé » une fois soldé.
     (Le mot « acompte » embrouillait la caisse.) */
  function payState(o) {
    const paid = +o.paid_total || 0, bal = o.balance ?? ((+o.total || 0) - paid);
    const last = (o.payments || []).reduce((d, p) => (!d || p.created_at > d ? p.created_at : d), null);
    return { paid, bal, settled: bal <= 0 && (+o.total || 0) > 0, last };
  }

  function totalsTable(o, full) {
    const st = payState(o);
    let b = '<table class="totals keep">';
    if (full || o.discount) b += `<tr><td class="muted">Sous-total</td><td class="num">${h(money(o.subtotal ?? o.total))}</td></tr>`;
    if (o.discount) b += `<tr><td class="muted">Remise${o.discount_reason ? ' (' + h(o.discount_reason) + ')' : ''}</td><td class="num">-${h(money(o.discount))}</td></tr>`;
    b += `<tr class="grand"><td>${full ? 'Net à payer' : 'Total'}</td><td class="num">${h(money(o.total))}</td></tr>`;
    b += `<tr><td class="muted">${st.settled ? 'Payé' : 'Avance'}</td><td class="num">${h(money(st.paid))}</td></tr>`;
    b += st.bal > 0
      ? `<tr class="due"><td>Reste à payer</td><td class="num">${h(money(st.bal))}</td></tr>`
      : '<tr class="due"><td>Soldé</td><td class="num">✓</td></tr>';
    return b + '</table>';
  }

  /* Tampon de la facture : PAYÉ (avec la date du dernier règlement) ou NON SOLDÉE. */
  function stampBlock(o) {
    const st = payState(o);
    return st.settled
      ? `<div class="stamp paid keep">PAYÉ${st.last ? `<small>le ${h(dateOnly(st.last))}</small>` : ''}</div>`
      : `<div class="stamp due keep">NON SOLDÉE<small>reste ${h(money(st.bal))}</small></div>`;
  }

  function footBlock(S, L, extra) {
    let b = '<div class="foot keep">';
    if (extra) b += extra;
    if (L.conditions) b += `<div class="pre">${h(L.conditions)}</div>`;
    if (S.invoice_footer) b += `<div class="thanks">${h(S.invoice_footer)}</div>`;
    return b + '</div>';
  }

  function signBlock(S, L) {
    return L.show_signatures
      ? `<div class="sign keep"><div><span>Le client</span></div><div><span>Pour ${h(S.shop_name || 'le pressing')}</span></div></div>`
      : '';
  }

  /* ── Ticket 80 mm ────────────────────────────────────────────────── */
  function ticketHead(S, L) {
    let b = '<div class="t-head">';
    if (L.show_logo && S.invoice_logo) b += `<img class="t-logo" src="${h(S.invoice_logo)}" alt=""><br>`;
    b += `<div class="shop-name">${h(S.shop_name || 'Light Pressing')}</div>`;
    b += identityLines(S, L).map((l) => `<div class="small">${l}</div>`).join('');
    return b + '</div><div class="rule2"></div>';
  }
  function ticketItems(o) {
    let b = '';
    for (const r of itemRows(o)) {
      b += `<div class="it-name">${h(r.label)}</div><div class="kv"><span>${h(r.qty)} × ${h(num(r.pu))}</span><span>${h(money(r.amount))}</span></div>`;
    }
    return b;
  }
  function ticketTotals(o) {
    let b = '';
    if (o.discount) b += `<div class="kv"><span>Remise</span><span>-${h(money(o.discount))}</span></div>`;
    b += `<div class="kv grand"><span>TOTAL</span><span>${h(money(o.total))}</span></div>`;
    const st = payState(o);
    b += `<div class="kv"><span>${st.settled ? 'Payé' : 'Avance'}</span><span>${h(money(st.paid))}</span></div>`;
    b += st.bal > 0 ? `<div class="kv"><span>Reste à payer</span><span>${h(money(o.balance))}</span></div>` : '<div class="kv"><span>Soldé</span><span>✓</span></div>';
    return b;
  }
  function ticketFoot(S, L, extra) {
    let b = '<div class="rule"></div><div class="t-foot">' + (extra || '');
    if (L.conditions) b += `<div class="pre small">${h(L.conditions)}</div>`;
    if (S.invoice_footer) b += `<div class="b mt">${h(S.invoice_footer)}</div>`;
    return b + '</div>';
  }

  /* ── Bon de dépôt ────────────────────────────────────────────────── */
  function bon(o, S, opts) {
    opts = opts || {};
    const L = layoutOf(S);
    const { fmt, orient } = resolveFormat('bon', S, opts.fmt, opts.orient);
    const title = `Bon ${o.code}`;
    const track = L.show_tracking && opts.origin && (o.portal_url || o.track_token)
      ? (o.portal_url || opts.origin + '/suivi/' + o.track_token) : '';
    const note = (L.bon_note ? `<div class="b">${h(L.bon_note)}</div>` : '') +
      (track ? `<div class="small mt">Suivez votre commande : <span class="b">${h(track)}</span></div>` : '');

    if (fmt === 'T80') {
      let b = ticketHead(S, L);
      b += `<div class="t-title">${h(L.title_bon)}</div><div class="t-code">${h(o.code)}</div><div class="rule"></div>`;
      b += `<div class="kv"><span>Déposé le</span><span>${h(dateTime(o.created_at))}</span></div>`;
      b += `<div class="kv"><span>Client</span><span>${h(o.client_name)}</span></div>`;
      if (o.phone) b += `<div class="kv"><span>Téléphone</span><span>${h(o.phone)}</span></div>`;
      if (o.promise_date) b += `<div class="kv"><span>Retrait prévu</span><span>${h(dateOnly(o.promise_date))}</span></div>`;
      if (L.show_items_on_bon) b += '<div class="rule"></div>' + ticketItems(o);
      b += '<div class="rule"></div>' + ticketTotals(o);
      b += ticketFoot(S, L, note ? `<div class="small" style="margin-bottom:1.5mm">${note}</div>` : '');
      return { kind: 'bon', fmt, orient, title, html: page(title, fmt, orient, L, b, 'bon') };
    }

    const meta = [['Déposé le', dateTime(o.created_at)]];
    const head = headBlock(S, L, L.title_bon, '', meta);
    const ident = `<div class="code-box keep"><div class="label">N° de dépôt</div><div class="code">${h(o.code)}</div></div>` +
      `<div class="cards"><div class="card"><div class="label">Client</div><div class="val">${h(o.client_name)}</div>${o.phone ? `<div>${h(o.phone)}</div>` : ''}</div>` +
      (o.promise_date ? `<div class="card"><div class="label">Retrait prévu</div><div class="val">${h(dateOnly(o.promise_date))}</div><div class="muted small">à partir de cette date</div></div>` : '') +
      '</div>';
    const detail = (L.show_items_on_bon ? itemsTable(o, false) : '') + `<div class="sum">${totalsTable(o, false)}</div>`;
    const b = isWide(fmt, orient)
      ? `${head}<div class="cols"><div>${ident}</div><div>${detail}</div></div>${footBlock(S, L, note)}`
      : `${head}${ident}${detail}${footBlock(S, L, note)}`;
    return { kind: 'bon', fmt, orient, title, html: page(title, fmt, orient, L, b, 'bon') };
  }

  /* ── Facture ─────────────────────────────────────────────────────── */
  function facture(o, S, opts) {
    opts = opts || {};
    const L = layoutOf(S);
    const { fmt, orient } = resolveFormat('facture', S, opts.fmt, opts.orient);
    const kind = L.title_invoice + (opts.duplicata ? ' — DUPLICATA' : '');
    const issued = o.invoiced_at || o.delivered_at || o.created_at;
    const title = `Facture ${o.invoice_no || o.code}`;
    const words = L.show_amount_words ? `Arrêtée la présente facture à la somme de <span class="b">${h(amountInWords(o.total))}</span>.` : '';
    const pays = L.show_payments && o.payments && o.payments.length
      ? `<div class="small mt"><span class="b">Paiements :</span> ${o.payments.map((p) => `${h(dateOnly(p.created_at))} — ${h(p.method)} ${h(money(p.amount))}`).join(' ; ')}</div>` : '';

    if (fmt === 'T80') {
      let b = ticketHead(S, L);
      b += `<div class="t-title">${h(kind)}</div><div class="t-code">${h(o.invoice_no || '—')}</div><div class="rule"></div>`;
      b += `<div class="kv"><span>Date</span><span>${h(dateTime(issued))}</span></div>`;
      b += `<div class="kv"><span>Commande</span><span>${h(o.code)}</span></div>`;
      b += `<div class="kv"><span>Client</span><span>${h(o.client_name)}</span></div>`;
      if (o.phone) b += `<div class="kv"><span>Téléphone</span><span>${h(o.phone)}</span></div>`;
      b += '<div class="rule"></div>' + ticketItems(o) + '<div class="rule"></div>';
      if (o.discount) b += `<div class="kv"><span>Sous-total</span><span>${h(money(o.subtotal))}</span></div>`;
      b += ticketTotals(o);
      if (words) b += `<div class="small mt">${words}</div>`;
      if (pays) b += pays;
      b += stampBlock(o);
      b += ticketFoot(S, L);
      return { kind: 'facture', fmt, orient, title, html: page(title, fmt, orient, L, b, 'facture') };
    }

    let b = headBlock(S, L, kind, o.invoice_no || '—', [['Date', dateOnly(issued)], ['Commande', o.code]]);
    b += '<div class="cards">' +
      `<div class="card"><div class="label">Facturé à</div><div class="val">${h(o.client_name)}</div>${o.phone ? `<div>${h(o.phone)}</div>` : ''}</div>` +
      `<div class="card"><div class="label">Dépôt</div><div class="val">${h(o.code)}</div><div class="muted">Déposé le ${h(dateOnly(o.created_at))}${o.delivered_at ? ' · retiré le ' + h(dateOnly(o.delivered_at)) : ''}</div></div>` +
      '</div>';
    if (isWide(fmt, orient)) {
      // Demi-A4 couché (148 mm de haut) : deux colonnes, comme le bon.
      const cards = b.slice(b.indexOf('<div class="cards">'));
      b = b.slice(0, b.indexOf('<div class="cards">'));
      const [, hh] = pageSize(fmt, orient);
      if (hh <= 120) {
        // 210 × 105 : client + totaux à gauche, articles, montant en lettres et paiements à droite.
        b += `<div class="cols"><div>${cards}<div class="sum">${totalsTable(o, true)}</div></div>` +
          `<div>${itemsTable(o, true)}${words ? `<div class="words small mt">${words}</div>` : ''}${pays}${stampBlock(o)}</div></div>`;
      } else {
        b += `<div class="cols"><div>${cards}<div class="sum">${totalsTable(o, true)}</div>` +
          (words || pays ? `<div class="words small mt">${words}${pays}</div>` : '') +
          `</div><div>${itemsTable(o, true)}${stampBlock(o)}</div></div>`;
      }
    } else {
      b += itemsTable(o, true);
      b += `<div class="sum"><div class="words">${words}${pays}</div>${totalsTable(o, true)}</div>` + stampBlock(o);
    }
    b += signBlock(S, L) + footBlock(S, L);
    return { kind: 'facture', fmt, orient, title, html: page(title, fmt, orient, L, b, 'facture') };
  }

  /* ── Récapitulatif client (A4) ───────────────────────────────────── */
  function recap(data, S) {
    const L = layoutOf(S);
    const fmt = 'A4', orient = 'portrait';
    const c = data.client || {};
    const orders = data.orders || [];
    const t = data.totals || { total: 0, paid: 0, balance: 0 };
    const period = data.from || data.to
      ? `Du ${data.from ? dateOnly(data.from) : 'début'} au ${data.to ? dateOnly(data.to) : "aujourd'hui"}`
      : 'Toutes les commandes';
    let b = headBlock(S, L, 'RÉCAPITULATIF', '', [['Période', period], ['Édité le', dateTime(new Date().toISOString())]]);
    b += '<div class="cards">' +
      `<div class="card"><div class="label">Client</div><div class="val">${h(c.name)}</div>${c.phone ? `<div>${h(c.phone)}</div>` : ''}${c.address ? `<div class="muted">${h(c.address)}</div>` : ''}</div>` +
      `<div class="card"><div class="label">Commandes</div><div class="val">${orders.length}</div><div class="muted">${h(money(t.total))} au total</div></div>` +
      `<div class="card"><div class="label">Reste dû</div><div class="val">${h(money(t.balance))}</div><div class="muted">${h(money(t.paid))} déjà payés</div></div>` +
      '</div>';
    b += '<table class="items"><thead><tr><th>Date</th><th>Commande</th><th>Facture</th><th>Statut</th><th class="num">Montant</th><th class="num">Payé</th><th class="num">Reste</th></tr></thead><tbody>';
    for (const o of orders) {
      b += `<tr><td>${h(dateOnly(o.day))}</td><td>${h(o.code)}</td><td>${h(o.invoice_no || '—')}</td><td>${h(STATUS[o.status] || o.status)}</td>` +
        `<td class="num">${h(num(o.total))}</td><td class="num">${h(num(o.paid))}</td><td class="num">${o.balance > 0 ? h(num(o.balance)) : '—'}</td></tr>`;
    }
    if (!orders.length) b += '<tr><td colspan="7" class="c muted">Aucune commande sur cette période</td></tr>';
    b += '</tbody></table>';
    const totals = `<table class="totals keep"><tr><td class="muted">Total des commandes</td><td class="num">${h(money(t.total))}</td></tr>` +
      `<tr><td class="muted">Déjà payé</td><td class="num">${h(money(t.paid))}</td></tr>` +
      `<tr class="grand"><td>Reste dû</td><td class="num">${h(money(t.balance))}</td></tr></table>`;
    const words = L.show_amount_words
      ? `Total des commandes : <span class="b">${h(amountInWords(t.total))}</span>.` + (t.balance > 0 ? `<br>Reste dû : <span class="b">${h(amountInWords(t.balance))}</span>.` : '<br>Aucun montant restant dû.')
      : '';
    b += `<div class="sum"><div class="words">${words}</div>${totals}</div>`;
    b += signBlock(S, L) + footBlock(S, L);
    const title = `Récapitulatif ${c.name || ''}`;
    return { kind: 'recap', fmt, orient, title, html: page(title, fmt, orient, L, b, 'recap') };
  }

  /* ── Page de test ────────────────────────────────────────────────── */
  function testPage(S, opts) {
    opts = opts || {};
    const L = layoutOf(S);
    const { fmt, orient } = resolveFormat('test', S, opts.fmt, opts.orient);
    const [w, hh] = pageSize(fmt, orient);
    const t = `Page de test ${FORMAT_LABEL[fmt]}`;
    if (fmt === 'T80') {
      let ruler = '';
      for (let x = 0; x < 72; x += 8) ruler += `<span style="display:inline-block;width:8mm;border-left:.3mm solid #000;height:${x % 24 ? 2 : 4}mm"></span>`;
      const b = `${ticketHead(S, L)}<div class="t-title">PAGE DE TEST</div><div class="c">Ticket 80 mm — zone imprimable 72 mm</div>
<div style="white-space:nowrap;overflow:hidden;margin:2mm 0;border-right:.3mm solid #000">${ruler}</div>
<div class="kv"><span>Gauche</span><span>Droite</span></div><div class="rule"></div>
<div class="c small">Si une graduation manque à gauche ou à droite, la zone imprimable du pilote est plus étroite : vérifiez le papier choisi (80 mm) et l'échelle (100 %).</div>
<div class="kv grand"><span>TOTAL</span><span>12 500 F</span></div>`;
      return { kind: 'test', fmt, orient, title: t, html: page(t, fmt, orient, L, b, 'test') };
    }
    const iw = w - 2 * L.margin_side_mm, ih = hh - 2 * L.margin_top_mm - 2;
    let ticks = '';
    for (let x = 10; x < iw; x += 10) ticks += `<div style="position:absolute;left:${x}mm;top:0;height:${x % 50 ? 2 : 4}mm;border-left:.25mm solid #000"></div>`;
    const b = `<div style="position:relative;width:${iw}mm;height:${ih}mm;border:.4mm solid #000">${ticks}
<div style="position:absolute;top:8mm;left:6mm;right:6mm" class="c">
<div class="doc-kind">PAGE DE TEST</div>
<div class="mt b">${h(FORMAT_LABEL[fmt])} — ${orient === 'landscape' ? 'réglage paysage' : 'réglage portrait'} : feuille ${isWide(fmt, orient) ? 'couchée' : 'debout'}</div>
<div>Feuille ${w} × ${hh} mm (largeur × hauteur) — réglez le guide papier sur ${w} mm.</div>
<div class="mt b">↑ Ce bord entre en premier dans l'imprimante ↑</div>
<div class="mt small">Le cadre doit être entier, à ${L.margin_side_mm} mm des bords gauche et droit et ${L.margin_top_mm} mm du haut.
Graduations tous les 10 mm. Cadre coupé ou décalé : vérifiez le format choisi dans la fenêtre d'impression,
l'échelle (100 %) et les marges (« Par défaut »).</div>
<div class="mt">Texte ${L.font_size_pt} pt : 0123456789 — ÉÈÀÇ éèàç — 12 500 F</div>
</div></div>`;
    return { kind: 'test', fmt, orient, title: t, html: page(t, fmt, orient, L, b, 'test') };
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
      try {
        if (doc.fmt === 'T80') {
          // Ticket : une seule « page » de la hauteur du contenu (+ marge pour la découpe).
          const mm = Math.ceil(d.body.scrollHeight / MM_PX) + 10;
          const st = d.createElement('style');
          st.textContent = `@page{size:80mm ${Math.max(60, mm)}mm;margin:2mm ${TICKET_SIDE_MM}mm}@media print{body{padding:0}}`;
          d.head.appendChild(st);
        }
        f.contentWindow.focus(); f.contentWindow.print();
      } catch (e) { console.error('Impression impossible :', e); if (global.toast) global.toast('Impression impossible : ' + e.message, 'err'); }
    };
    const images = Array.from(d.images).filter((i) => !i.complete).map((i) => new Promise((ok) => { i.onload = i.onerror = ok; }));
    // fonts.ready peut se résoudre avant même que la police soit demandée : on la charge explicitement.
    const fonts = d.fonts && d.fonts.load ? d.fonts.load('700 10pt Jakarta').then(() => d.fonts.ready).catch(() => {}) : Promise.resolve();
    // Police et images chargées avant d'imprimer, sans attendre plus de 2 s.
    Promise.race([Promise.all([...images, fonts]), new Promise((ok) => setTimeout(ok, 2000))]).then(() => setTimeout(go, 30));
    return f;
  }

  // Aperçu à l'échelle, dans une iframe isolée (aucun style de l'application n'y entre).
  function previewHTML(doc, maxWidthPx) {
    const [w, hh] = pageSize(doc.fmt, doc.orient);
    const pw = w * MM_PX, ph = hh * MM_PX;
    const k = Math.min(1, (maxWidthPx || 360) / pw);
    return `<div class="print-preview" data-format="${doc.fmt}" data-orientation="${doc.orient}" data-scale="${k}" ` +
      `style="width:${Math.round(pw * k)}px;height:${Math.round(ph * k)}px;overflow:hidden;margin:0 auto;background:#fff;` +
      `box-shadow:0 1px 2px rgba(15,23,42,.08),0 18px 40px -12px rgba(15,23,42,.35);border-radius:4px">` +
      `<iframe class="print-preview-frame" sandbox="allow-same-origin" title="Aperçu ${h(doc.title)}" srcdoc="${h(doc.html)}" ` +
      `style="width:${pw}px;height:${ph}px;border:0;transform:scale(${k});transform-origin:0 0;background:#fff;display:block"></iframe></div>`;
  }

  // Ticket : la hauteur de l'aperçu suit le contenu.
  function fitPreview(container) {
    const box = container && container.querySelector('.print-preview');
    if (!box || box.dataset.format !== 'T80') return;
    const fr = box.querySelector('iframe'), k = +box.dataset.scale || 1;
    const fit = () => {
      try {
        const hpx = fr.contentDocument.body.scrollHeight;
        if (!hpx) return;
        fr.style.height = hpx + 'px';
        box.style.height = Math.round(hpx * k) + 'px';
      } catch (e) { /* aperçu inaccessible : taille par défaut */ }
    };
    fr.addEventListener('load', fit);
  }

  /* Hauteur réelle du contenu (le body a une hauteur minimale d'une page). */
  function contentHeight(d) {
    const kids = Array.from(d.body.children);
    const bottom = kids.length ? Math.max(...kids.map((e) => e.getBoundingClientRect().bottom + (parseFloat(d.defaultView.getComputedStyle(e).marginBottom) || 0))) : 0;
    return bottom + (parseFloat(d.defaultView.getComputedStyle(d.body).paddingBottom) || 0);
  }

  /* Nombre de pages du document affiché dans l'aperçu (1 pour un ticket). */
  function measurePages(container) {
    const box = container && container.querySelector('.print-preview');
    if (!box || box.dataset.format === 'T80') return Promise.resolve(1);
    const fr = box.querySelector('iframe');
    const [, hh] = pageSize(box.dataset.format, box.dataset.orientation);
    const count = () => {
      try {
        const d = fr.contentDocument;
        const ready = d.fonts && d.fonts.load ? d.fonts.load('700 10pt Jakarta').then(() => d.fonts.ready).catch(() => {}) : Promise.resolve();
        // Marge de sécurité de 4 mm : à l'impression, les blocs insécables
        // (totaux, signatures) peuvent passer à la page suivante un peu plus tôt.
        return ready.then(() => Math.max(1, Math.ceil((contentHeight(d) + 4 * MM_PX) / (hh * MM_PX))));
      } catch (e) { return 1; }
    };
    return new Promise((ok) => {
      const d = fr.contentDocument;
      if (d && d.readyState === 'complete' && d.body && d.body.childElementCount) ok(count());
      else fr.addEventListener('load', () => ok(count()), { once: true });
    });
  }

  function paperHint(doc) {
    if (doc.fmt === 'T80') {
      return 'Ticket 80 mm (imprimante thermique) : choisissez l\'imprimante ticket, papier 80 mm (« Roll paper 80 »), ' +
        'échelle 100 %, marges « Aucune », sans en-têtes ni pieds de page. Le ticket s\'arrête après le dernier texte.';
    }
    const [w, hh] = pageSize(doc.fmt, doc.orient);
    return `Feuille <b>${doc.fmt} ${isWide(doc.fmt, doc.orient) ? 'couchée' : 'debout'}</b>, ${w} × ${hh} mm. ` +
      `Fenêtre d'impression : format <b>${doc.fmt}</b>, échelle 100 %, marges « Par défaut », sans en-têtes ni pieds de page` +
      (HALF.includes(doc.fmt) ? `. Epson LQ-590 : guide papier à ${w} mm.` : '.');
  }

  /* ── Fenêtre d'impression (aperçu + choix du format) ─────────────── */
  function openDialog(cfg) {
    // app.js déclare S avec « let » : il n'est pas sur window. Sans cfg.S, le
    // format choisi dans la page Impression était ignoré (facture toujours en A4).
    const S = cfg.S || global.S || {};
    const kinds = FORMATS[cfg.kind];
    const start = resolveFormat(cfg.kind, S, cfg.fmt, cfg.orient);
    // manual : l'utilisateur a choisi le format lui-même (on ne le change plus).
    const state = { fmt: start.fmt, orient: start.orient, duplicata: !!cfg.duplicata, manual: !!cfg.fmt, auto: '' };
    const opt = (v, l, cur) => `<option value="${v}"${v === cur ? ' selected' : ''}>${l}</option>`;
    let html = `<h3>${h(cfg.heading)}</h3>` + (cfg.intro || '');
    if (kinds.length > 1 || cfg.kind === 'facture') {
      html += '<div class="print-opts" style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin-bottom:12px">';
      if (kinds.length > 1) html += `<label style="font-size:.85rem">Format<br><select id="pd-fmt">${kinds.map((k) => opt(k, FORMAT_LABEL[k], state.fmt)).join('')}</select></label>`;
      html += '<label style="font-size:.85rem">Sens<br><select id="pd-orient"></select></label>';
      if (cfg.kind === 'facture') html += `<label style="font-size:.85rem;display:flex;gap:6px;align-items:center"><input type="checkbox" id="pd-dup" style="width:auto"${state.duplicata ? ' checked' : ''}> Mention DUPLICATA</label>`;
      html += '</div>';
    }
    html += '<div id="pd-preview" style="max-height:62vh;overflow:auto;padding:4px 0 12px"></div><p id="pd-fit" role="status" style="display:none;font-size:.85rem;line-height:1.45;margin:4px 0 0;padding:8px 10px;border-radius:8px;background:var(--warn-soft,#fff4d6);color:var(--ink,#111)"></p><p id="pd-hint" style="font-size:.78rem;color:var(--ink-3,var(--txt2));margin-top:8px;line-height:1.45"></p>';
    html += `<div class="actions"><button class="btn-o" onclick="closeModal()">Fermer</button>${cfg.extraActions || ''}` +
      '<button class="btn" id="pd-print"><svg class="svg-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/><path d="M17 12h.01"/></svg> Imprimer</button></div>';
    global.showModal(html);

    const $ = (id) => document.getElementById(id);
    let doc;
    const render = () => {
      const o = $('pd-orient');
      if (o) {
        const list = ORIENTATIONS[state.fmt];
        if (!list.includes(state.orient)) state.orient = 'portrait';
        o.innerHTML = list.map((v) => opt(v, sheetLabel(state.fmt, v), state.orient)).join('');
        o.disabled = list.length < 2;
      }
      doc = cfg.build(state.fmt, state.orient, state.duplicata);
      const box = $('pd-preview');
      const width = Math.min((box.clientWidth || 380) - 8, doc.fmt === 'T80' ? 300 : 480);
      box.innerHTML = previewHTML(doc, width);
      fitPreview(box);
      $('pd-hint').innerHTML = paperHint(doc);
      fitted = checkFit(box, doc);
    };
    /* Le papier de l'Epson est un demi-A4 (A5). Quand il y a trop d'articles
       pour tenir sur un demi-A4, on passe d'office en A4 complet (si
       l'utilisateur n'a pas choisi lui-même) et on le dit. Il peut revenir au
       demi-A4 : le document s'imprime alors sur plusieurs demi-feuilles. */
    let fitted = Promise.resolve();
    const checkFit = (box, d) => measurePages(box).then((pages) => {
      if (d !== doc) return;                        // un autre rendu a pris la place
      const note = $('pd-fit');
      if (!note) return;
      if (HALF.includes(d.fmt) && pages > 1 && !state.manual && FORMATS[cfg.kind].includes('A4')) {
        state.fmt = 'A4'; state.orient = 'portrait';
        state.auto = `Trop d'articles pour un demi-A4 (il faudrait ${pages} demi-feuilles) : <b>A4 complet</b> choisi automatiquement. ` +
          'Vous pouvez revenir au demi-A4 avec la liste « Format ».';
        if ($('pd-fmt')) $('pd-fmt').value = 'A4';
        render();
        return fitted;
      }
      let msg = '';
      if (d.fmt === 'A4' && state.auto) msg = state.auto;
      else if (pages > 1) msg = `Ce document tient sur <b>${pages} feuilles ${h(FORMAT_LABEL[d.fmt])}</b>.` +
        (HALF.includes(d.fmt) && FORMATS[cfg.kind].includes('A4') ? ' Choisissez « A4 complet » pour tout avoir sur une seule feuille.' : '');
      note.innerHTML = msg;
      note.style.display = msg ? '' : 'none';
      if (box.querySelector('.print-preview')) box.querySelector('.print-preview').dataset.pages = String(pages);
    });
    if ($('pd-fmt')) $('pd-fmt').onchange = (e) => { state.fmt = e.target.value; state.manual = true; render(); };
    if ($('pd-orient')) $('pd-orient').onchange = (e) => { state.orient = e.target.value; render(); };
    if ($('pd-dup')) $('pd-dup').onchange = (e) => { state.duplicata = e.target.checked; render(); };
    $('pd-print').onclick = () => print(doc);
    render();
    // Impression automatique : après le choix du format (demi-A4 ou A4).
    if (cfg.autoPrint) fitted.then(() => print(doc));
    return { get doc() { return doc; } };
  }

  /* Exemples pour l'aperçu de la page Impression. */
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
    const day = new Date().toISOString().slice(0, 10);
    return {
      client: { name: 'Client exemple', phone: '690 00 00 00', address: '' },
      from: day.slice(0, 8) + '01', to: day,
      orders: [
        { day, code: 'LP-000000-0001', invoice_no: 'FAC-00001', status: 'livre', total: 6500, paid: 6500, balance: 0 },
        { day, code: 'LP-000000-0002', invoice_no: null, status: 'pret', total: 3000, paid: 1000, balance: 2000 },
      ],
      totals: { total: 9500, paid: 7500, balance: 2000 },
    };
  }

  const api = {
    PAPER, ORIENTATIONS, FORMATS, FORMAT_LABEL, DEFAULT_LAYOUT,
    layoutOf, resolveFormat, pageSize, amountInWords,
    bon, facture, recap, testPage,
    print, previewHTML, fitPreview, measurePages, contentHeight, paperHint, openDialog,
    sampleOrder, sampleRecap,
    last: null,
  };
  global.PRINT = api;
})(window);
