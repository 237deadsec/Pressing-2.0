const { Router } = require('../router');
const router = Router();
const { fail } = require('../config');
const { setS, logActivity, publicSettings } = require('../helpers');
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
  await setS('shop_name', String(b.shop_name || 'Light Pressing').trim().slice(0, 80));
  await setS('shop_address', String(b.shop_address || '').trim().slice(0, 160));
  await setS('shop_phone', String(b.shop_phone || '').trim().slice(0, 40));
  await setS('shop_niu', String(b.shop_niu || '').trim().slice(0, 40));
  await setS('kilo_price', kp);
  await setS('default_delay', dd);
  await setS('max_discount_percent', mdp);
  const ifmt = String(b.invoice_format || 'A4');
  if (!FORMATS.facture.includes(ifmt)) return fail(res, 'Format facture invalide (A4/A5/A6)');
  await setS('invoice_format', ifmt);
  await setS('invoice_header', String(b.invoice_header || '').trim().slice(0, 500));
  await setS('invoice_footer', String(b.invoice_footer || '').trim().slice(0, 300));
  logActivity(req.user, 'update_settings', 'settings', null, 'Paramètres modifiés');
  res.json(await publicSettings());
});

// PUT /api/settings/print-layout — mise en page des documents imprimés
router.put('/print-layout', auth('settings.manage'), async (req, res) => {
  const b = req.body || {};
  if (b.bon_format !== undefined && !FORMATS.bon.includes(b.bon_format))
    return fail(res, 'Format du bon invalide (A6 ou A5)');
  if (b.invoice_format !== undefined && !FORMATS.facture.includes(b.invoice_format))
    return fail(res, 'Format facture invalide (A4/A5/A6)');
  const layout = normalizeLayout(b);
  const invFmt = b.invoice_format || (await publicSettings()).invoice_format;
  if (b.invoice_orientation === 'landscape' && !ORIENTATIONS[invFmt].includes('landscape'))
    return fail(res, 'A4 paysage (297 mm) dépasse la largeur maximale de la LQ-590 (257 mm)');
  if (!ORIENTATIONS[invFmt].includes(layout.invoice_orientation)) layout.invoice_orientation = 'portrait';
  await setS('print_layout', JSON.stringify(layout));
  if (b.invoice_format) await setS('invoice_format', b.invoice_format);
  logActivity(req.user, 'update_settings', 'settings', null, 'Mise en page des impressions modifiée');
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
