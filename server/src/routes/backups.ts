import { getBrand } from '../branding';
import { Router, raw } from 'express';
import path from 'path';
import db from '../db';
import { reconfigureWebpush } from '../webpush-config';
import { BACKUP_LIMIT, decryptDatabase, exportDatabase, exportFolder, restoreDatabase, restoreFolder, validatePassword } from '../services/backups';

const router = Router();
const roots = {
  images: path.resolve(__dirname, '..', '..', '..', 'public', 'collectables'),
  games: path.resolve(__dirname, '..', '..', 'games'),
};
let busy = false;

router.post('/:kind/export', async (req, res) => {
  const kind = String(req.params.kind);
  if (kind !== 'database' && kind !== 'images' && kind !== 'games') { res.status(404).json({ error: 'Unknown backup option.' }); return; }
  if (busy) { res.status(409).json({ error: 'Another backup or restore is running. Try again shortly.' }); return; }
  busy = true;
  try {
    if (kind === 'database') validatePassword(req.body?.password);
    const data = kind === 'database' ? await exportDatabase(db, req.body.password) : exportFolder(roots[kind], kind);
    res.setHeader('Cache-Control', 'no-store');
    res.attachment(`${getBrand(req).id}-${kind}-${new Date().toISOString().slice(0, 10)}.${kind === 'database' ? 'db.enc' : 'taskit.gz'}`);
    res.type('application/octet-stream').send(data);
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Could not export backup.' });
  } finally { busy = false; }
});

router.post('/:kind/restore', raw({ type: 'application/octet-stream', limit: BACKUP_LIMIT }), async (req, res) => {
  const kind = String(req.params.kind);
  if (kind !== 'database' && kind !== 'images' && kind !== 'games') { res.status(404).json({ error: 'Unknown backup option.' }); return; }
  if (!Buffer.isBuffer(req.body) || !req.body.length) { res.status(400).json({ error: 'Upload a backup file.' }); return; }
  if (busy) { res.status(409).json({ error: 'Another backup or restore is running. Try again shortly.' }); return; }
  busy = true;
  try {
    if (kind === 'database') {
      const password = Buffer.from(req.get('X-Backup-Password') || '', 'base64').toString('utf8');
      restoreDatabase(db, await decryptDatabase(req.body, password));
      reconfigureWebpush();
    } else restoreFolder(roots[kind], kind, req.body);
    res.json({ ok: true });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Could not restore backup.' });
  } finally { busy = false; }
});

export default router;
