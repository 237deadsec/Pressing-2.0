const { Router } = require('../router');
const router = Router();
const { fail } = require('../config');
const { getS, setS, logActivity, publicSettings } = require('../helpers');
const { auth } = require('../middleware');
const { normalizeLayout, FORMATS, ORIENTATIONS } = require('../printLayout');

// PUT /api/settings
router.put('/', auth('settings.manage'), async (req, res) => {
  const b = req.body || {};
  const kp = Math.round(+b.kilo_price), dd = Math.round(+b.default_delay);
  const mdp = Math.round(+b.max_discount_percent);
  if (!(kp > 0)) return fail(res, 'Tarif kilo invalide');
  if (!(dd >= 0 && dd <= 30)) return fail(res, 'Délai invalide (0 à 30 jours)');
  if (!(mdp >= 0 && mdp <= 100)) return fail(res, 'Plafond remise invalide (0 à 100 %)');
  if (b.invoice_format !== undefined && !FORMATS.facture.includes(String(b.invoice_format)))
    return fail(res, 'Format facture invalide (A4, A5 ou ticket 80 mm)');
  await setS('shop_name', String(b.shop_name || 'Light Pressing').trim().slice(0, 80));
  await setS('shop_address', String(b.shop_address || '').trim().slice(0, 160));
  await setS('shop_phone', String(b.shop_phone || '').trim().slice(0, 80));
  await setS('shop_niu', String(b.shop_niu || '').trim().slice(0, 40));
  // Ancien tarif kilo gardé avec sa date de fin : une commande au kilo saisie hors
  // ligne avant le changement est vérifiée avec le tarif de ce moment-là.
  const oldKp = Math.round(+(await getS('kilo_price')));
  if (oldKp > 0 && oldKp !== kp) {
    await setS('kilo_price_prev', oldKp);
    await setS('kilo_price_changed_at', new Date().toISOString());
  }
  await setS('kilo_price', kp);
  await setS('default_delay', dd);
  await setS('max_discount_percent', mdp);
  // Format, en-tête et pied de facture se règlent sur la page « Impression » :
  // absents de la requête, ils ne sont pas modifiés (avant, ils étaient effacés).
  if (b.invoice_format !== undefined) await setS('invoice_format', String(b.invoice_format));
  if (b.invoice_header !== undefined) await setS('invoice_header', String(b.invoice_header || '').trim().slice(0, 500));
  if (b.invoice_footer !== undefined) await setS('invoice_footer', String(b.invoice_footer || '').trim().slice(0, 300));
  logActivity(req.user, 'update_settings', 'settings', null, 'Paramètres modifiés');
  res.json(await publicSettings());
});

// PUT /api/settings/print-layout — page « Impression » : identité imprimée
// (nom, adresse, téléphones, NIU, RCCM, e-mail, en-tête, pied) et mise en page.
// Les champs d'identité absents de la requête ne sont pas modifiés.
router.put('/print-layout', auth('settings.manage'), async (req, res) => {
  const b = req.body || {};
  if (b.bon_format !== undefined && !FORMATS.bon.includes(b.bon_format))
    return fail(res, 'Format du bon invalide (A5, A4 ou ticket 80 mm)');
  if (b.invoice_format !== undefined && !FORMATS.facture.includes(b.invoice_format))
    return fail(res, 'Format facture invalide (A4, A5 ou ticket 80 mm)');
  const invFmt = b.invoice_format || (await publicSettings()).invoice_format;
  if (b.invoice_orientation === 'landscape' && !ORIENTATIONS[invFmt].includes('landscape'))
    return fail(res, invFmt === 'A4'
      ? 'A4 paysage (297 mm) dépasse la largeur maximale de l\'Epson LQ-590 (257 mm)'
      : 'Le ticket 80 mm ne s\'imprime qu\'en portrait');
  if (b.shop_name !== undefined && !String(b.shop_name).trim()) return fail(res, 'Nom du pressing requis');
  if (b.shop_email !== undefined && String(b.shop_email).trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(b.shop_email).trim()))
    return fail(res, 'Adresse e-mail invalide');
  const layout = normalizeLayout(b);
  if (!ORIENTATIONS[invFmt].includes(layout.invoice_orientation)) layout.invoice_orientation = 'portrait';

  const IDENTITY = { shop_name: 80, shop_address: 160, shop_phone: 80, shop_niu: 40, shop_rccm: 60, shop_email: 120,
    invoice_header: 500, invoice_footer: 300 };
  for (const [k, max] of Object.entries(IDENTITY)) {
    if (b[k] !== undefined) await setS(k, String(b[k] ?? '').trim().slice(0, max));
  }
  await setS('print_layout', JSON.stringify(layout));
  if (b.invoice_format) await setS('invoice_format', b.invoice_format);
  logActivity(req.user, 'update_settings', 'settings', null, 'Impression : identité et mise en page modifiées');
  res.json(await publicSettings());
});

// POST /api/settings/logo
router.post('/logo', auth('settings.manage'), async (req, res) => {
  const logo = String(req.body?.logo || '').trim();
  if (logo && !logo.startsWith('data:image/')) return fail(res, 'Format logo invalide (data:image/… attendu)');
  if (logo.length > 1500000) return fail(res, 'Logo trop volumineux (max ~1 Mo)');
  await setS('invoice_logo', logo);
  res.json({ ok: true });
});

// DELETE /api/settings/logo
router.delete('/logo', auth('settings.manage'), async (req, res) => {
  await setS('invoice_logo', '');
  res.json({ ok: true });
});

module.exports = router;
