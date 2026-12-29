import { Router } from 'express';
import { ExpressAdapter } from 'ask-sdk-express-adapter';
import { alexaConfig, alexaConfigured } from '../services/alexa-settings';
import { createAlexaSkill } from '../services/alexa-skill';

// Mount before all body parsers. Read the DB on every request so admin saves
// and database restores take effect immediately, without restarting Node.
export function createAlexaSkillRouter() {
  const router = Router();
  let skillId = '';
  let adapterRouter: ReturnType<typeof Router>;
  router.post('/', (req, res, next) => {
    const config = alexaConfig();
    if (!alexaConfigured(config)) {
      res.status(503).json({ error: 'Alexa integration is not configured. Configure Alexa in Admin > Superuser.' });
      return;
    }
    if (skillId !== config.skillId) {
      const adapter = new ExpressAdapter(createAlexaSkill(config.skillId), true, true);
      adapterRouter = Router();
      adapterRouter.post('/', adapter.getRequestHandlers());
      skillId = config.skillId;
    }
    adapterRouter(req, res, next);
  });
  return router;
}
