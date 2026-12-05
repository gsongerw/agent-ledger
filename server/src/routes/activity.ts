import type { FastifyInstance } from 'fastify';
import { listActivity } from '../services/activity';

export async function activityRoutes(app: FastifyInstance) {
  app.get('/activity', async () => ({ items: listActivity() }));
}
