import type { IncomingMessage, ServerResponse } from 'http';
import { handleHealthHttp } from '../server/quoteBackend';

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
): Promise<void> {
  await handleHealthHttp(req, res);
}
