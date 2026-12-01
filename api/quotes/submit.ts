import type { IncomingMessage, ServerResponse } from 'http';
import { handleQuoteSubmitHttp } from '../../server/quoteBackend';

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
): Promise<void> {
  await handleQuoteSubmitHttp(req, res);
}
