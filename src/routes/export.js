// Export d'un rapport (rapport de période ou clôture du jour) en Excel ou Word.
// Le navigateur envoie le document déjà mis en forme (titres, tableaux) ; le
// serveur ne fait que l'écrire au format demandé. Le PDF passe par la fenêtre
// d'impression du navigateur (« Enregistrer au format PDF »).
const { Router } = require('../router');
const { fail } = require('../config');
const { auth } = require('../middleware');
const { toXlsx, toDocx } = require('../export');
const { logActivity } = require('../helpers');

const router = Router();
const TYPES = {
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', toXlsx],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', toDocx],
};

router.post('/:fmt', auth('reports.export', 'cash.close', 'cash.view'), async (req, res) => {
  const t = Object.prototype.hasOwnProperty.call(TYPES, req.params.fmt) ? TYPES[req.params.fmt] : null;
  if (!t) return fail(res, 'Format inconnu', 404);
  let buf;
  try { buf = t[1](req.body && req.body.doc); } catch (e) { return fail(res, e.message || 'Document invalide'); }
  const base = String((req.body && req.body.filename) || 'rapport').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9_.-]+/g, '_').slice(0, 80) || 'rapport';
  logActivity(req.user, 'export_report', 'report', null, `${base}.${req.params.fmt}`);
  res.setHeader('Content-Type', t[0]);
  res.setHeader('Content-Disposition', `attachment; filename="${base}.${req.params.fmt}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(buf);
});

module.exports = router;
