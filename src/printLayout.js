'use strict';
/* ══════════════════════════════════════════════════════════════════
   Mise en page des documents imprimés (bon de dépôt, facture, récapitulatif).

   Formats retenus (décision d'Obam, 29/11/2026) :
   • A4 (210 × 297 mm), portrait — facture, récapitulatif ;
   • A6 (210 × 105 mm, couché) : papier de l'Epson d'Obam (04/12/2026), bon et
     facture par défaut ; si le document déborde, l'aperçu passe en A4 complet ;
   • A5 (210 × 148 mm couché, ou 148 × 210 debout) ;
   • T80 : ticket de caisse 80 mm (imprimante thermique), hauteur selon le contenu.

   Deux styles :
   • « sobre » : noir sur blanc, filets et encadrés, sans aplat ni couleur.
     Pour l'Epson LQ-590 (matricielle) et les imprimantes thermiques, qui
     n'impriment ni dégradés, ni transparences, ni couleurs ;
   • « couleur » : bandeau et accents à la couleur de l'app, pour une
     imprimante laser / jet d'encre ou un PDF envoyé au client.
   Le ticket 80 mm est toujours en style sobre (papier thermique monochrome).

   LQ-590 (Reference Guide Epson) : feuille de 100 à 257 mm de large, zone
   imprimable 203,2 mm, marges minimales 3 mm (côtés) et 4,2 mm (haut/bas).
   A4 paysage (297 mm) ne passe pas : seul le portrait est proposé en A4.
   ══════════════════════════════════════════════════════════════════ */

const FORMATS = {
  bon: ['A6', 'A5', 'A4', 'T80'],
  facture: ['A6', 'A5', 'A4', 'T80'],
};
const ORIENTATIONS = { A4: ['portrait'], A6: ['portrait'], A5: ['portrait', 'landscape'], T80: ['portrait'] };

const DEFAULT_LAYOUT = Object.freeze({
  bon_format: 'A6',
  bon_orientation: 'portrait',
  invoice_orientation: 'portrait',
  style: 'sobre',               // 'sobre' | 'couleur'
  accent_color: '#2f5df4',      // couleur d'accent de l'app (style couleur)
  margin_top_mm: 8,
  margin_side_mm: 8,
  font_size_pt: 10,
  font_family: 'jakarta',       // 'jakarta' (police de l'app), 'arial', 'mono'
  show_logo: true,
  show_address: true,
  show_phone: true,
  show_niu: true,
  show_rccm: true,
  show_email: true,
  show_header_text: true,
  show_items_on_bon: true,
  show_payments: true,
  show_tracking: true,
  show_amount_words: true,
  show_signatures: true,
  title_bon: 'BON DE DÉPÔT',
  title_invoice: 'FACTURE',
  bon_note: 'Présentez ce bon pour retirer vos vêtements et obtenir votre facture.',
  conditions: '',
  auto_print_bon: false,
});

const BOOL_KEYS = Object.keys(DEFAULT_LAYOUT).filter((k) => typeof DEFAULT_LAYOUT[k] === 'boolean');
const TEXT_LIMITS = { title_bon: 40, title_invoice: 40, bon_note: 300, conditions: 600 };

const clampInt = (v, min, max, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
};

/* Retourne une mise en page complète et valide, quelle que soit l'entrée
   (JSON en base abîmé, champs manquants, anciennes valeurs comme A6). */
function normalizeLayout(input) {
  let src = input;
  if (typeof src === 'string') { try { src = JSON.parse(src); } catch { src = {}; } }
  if (!src || typeof src !== 'object' || Array.isArray(src)) src = {};
  const out = { ...DEFAULT_LAYOUT };

  if (FORMATS.bon.includes(src.bon_format)) out.bon_format = src.bon_format;
  if (['portrait', 'landscape'].includes(src.bon_orientation)) out.bon_orientation = src.bon_orientation;
  if (['portrait', 'landscape'].includes(src.invoice_orientation)) out.invoice_orientation = src.invoice_orientation;
  if (!ORIENTATIONS[out.bon_format].includes(out.bon_orientation)) out.bon_orientation = 'portrait';
  if (['sobre', 'couleur'].includes(src.style)) out.style = src.style;
  if (typeof src.accent_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(src.accent_color)) out.accent_color = src.accent_color.toLowerCase();

  out.margin_top_mm = clampInt(src.margin_top_mm, 5, 30, DEFAULT_LAYOUT.margin_top_mm);
  out.margin_side_mm = clampInt(src.margin_side_mm, 5, 30, DEFAULT_LAYOUT.margin_side_mm);
  out.font_size_pt = clampInt(src.font_size_pt, 8, 14, DEFAULT_LAYOUT.font_size_pt);
  if (['jakarta', 'arial', 'mono'].includes(src.font_family)) out.font_family = src.font_family;

  for (const k of BOOL_KEYS) if (typeof src[k] === 'boolean') out[k] = src[k];
  for (const [k, max] of Object.entries(TEXT_LIMITS)) {
    if (typeof src[k] === 'string') out[k] = src[k].trim().slice(0, max);
  }
  if (!out.title_bon) out.title_bon = DEFAULT_LAYOUT.title_bon;
  if (!out.title_invoice) out.title_invoice = DEFAULT_LAYOUT.title_invoice;
  return out;
}

const normalizeInvoiceFormat = (f) => (FORMATS.facture.includes(f) ? f : 'A6');

module.exports = { FORMATS, ORIENTATIONS, DEFAULT_LAYOUT, normalizeLayout, normalizeInvoiceFormat };
