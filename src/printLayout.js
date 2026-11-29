'use strict';
/* ══════════════════════════════════════════════════════════════════
   Mise en page des documents imprimés (bon de dépôt, facture, récapitulatif).

   Imprimante du pressing : Epson LQ-590 (matricielle 24 aiguilles, chariot
   étroit). Limites du constructeur (Reference Guide, « Printer Specifications ») :
   • feuille à feuille : largeur 100 à 257 mm, longueur 100 à 364 mm ;
   • zone imprimable : 203,2 mm de large au plus ; marges minimales 3 mm à
     gauche/droite et 4,2 mm en haut/bas (13 mm sur les côtés en papier continu).
   Conséquences :
   • A4 portrait (210 mm) passe ; A4 paysage (297 mm) est plus large que
     257 mm, donc refusé ;
   • A5 et A6 passent dans les deux sens (le côté le plus court fait 105 mm) ;
   • sur A4, 210 − 203,2 = 6,8 mm : il faut au moins 3,4 mm de marge de
     chaque côté, d'où le minimum de 5 mm imposé ici.
   ══════════════════════════════════════════════════════════════════ */

const FORMATS = {
  bon: ['A6', 'A5'],
  facture: ['A4', 'A5', 'A6'],
};
// Orientations autorisées par format (A4 paysage dépasse la largeur du chariot).
const ORIENTATIONS = { A4: ['portrait'], A5: ['portrait', 'landscape'], A6: ['portrait', 'landscape'] };

const DEFAULT_LAYOUT = Object.freeze({
  bon_format: 'A6',
  bon_orientation: 'portrait',
  invoice_orientation: 'portrait',
  margin_top_mm: 6,
  margin_side_mm: 6,
  font_size_pt: 10,
  font_family: 'sans',          // 'sans' (Arial) ou 'mono' (Courier New)
  show_logo: true,
  show_address: true,
  show_phone: true,
  show_niu: true,
  show_header_text: true,
  show_items_on_bon: true,
  show_payments: true,
  show_tracking: true,          // lien / code de suivi sur le bon
  show_amount_words: true,      // « Arrêtée la présente facture à la somme de … »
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
   (JSON en base abîmé, champs manquants, valeurs hors bornes). */
function normalizeLayout(input) {
  let src = input;
  if (typeof src === 'string') { try { src = JSON.parse(src); } catch { src = {}; } }
  if (!src || typeof src !== 'object' || Array.isArray(src)) src = {};
  const out = { ...DEFAULT_LAYOUT };

  if (FORMATS.bon.includes(src.bon_format)) out.bon_format = src.bon_format;
  if (['portrait', 'landscape'].includes(src.bon_orientation)) out.bon_orientation = src.bon_orientation;
  if (['portrait', 'landscape'].includes(src.invoice_orientation)) out.invoice_orientation = src.invoice_orientation;
  if (!ORIENTATIONS[out.bon_format].includes(out.bon_orientation)) out.bon_orientation = 'portrait';

  out.margin_top_mm = clampInt(src.margin_top_mm, 5, 30, DEFAULT_LAYOUT.margin_top_mm);
  out.margin_side_mm = clampInt(src.margin_side_mm, 5, 30, DEFAULT_LAYOUT.margin_side_mm);
  out.font_size_pt = clampInt(src.font_size_pt, 8, 14, DEFAULT_LAYOUT.font_size_pt);
  if (['sans', 'mono'].includes(src.font_family)) out.font_family = src.font_family;

  for (const k of BOOL_KEYS) if (typeof src[k] === 'boolean') out[k] = src[k];
  for (const [k, max] of Object.entries(TEXT_LIMITS)) {
    if (typeof src[k] === 'string') out[k] = src[k].trim().slice(0, max);
  }
  if (!out.title_bon) out.title_bon = DEFAULT_LAYOUT.title_bon;
  if (!out.title_invoice) out.title_invoice = DEFAULT_LAYOUT.title_invoice;
  return out;
}

module.exports = { FORMATS, ORIENTATIONS, DEFAULT_LAYOUT, normalizeLayout };
