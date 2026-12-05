/**
 * Owner gate for project routes that anonymous builders also use: the
 * creating browser of an anon_ project (signed cb_anon cookie), or the
 * signed-in owner. Everyone else gets 404 so project ids are not confirmed.
 */
import { projectService } from '../services/projectService.js';
import { requireAuthOrSession } from '../routes/oauth.js';
import { callerHoldsAnonProject } from '../lib/anonProjectAccess.js';

export async function allowAnonProjectOwner(req, res, next) {
  const { projectId } = req.params;
  if (!projectId) return res.status(400).json({ error: 'projectId required' });
  const project = await projectService.getProject(projectId);
  if (!project) return res.status(404).json({ error: 'project not found' });
  req.project = project;
  // An anonymous project answers only to the browser whose signed cookie
  // created it; the anon_ id alone is learnable and proves nothing.
  if (await callerHoldsAnonProject(req, project)) {
    req.auth = { sub: project.userId, scopes: ['projects'], client_id: 'anon' };
    return next();
  }
  return requireAuthOrSession(req, res, (err) => {
    if (err) return next(err);
    if (!project.userId || project.userId !== req.auth?.sub) {
      return res.status(404).json({ error: 'project not found' });
    }
    next();
  });
}
