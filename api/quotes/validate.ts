import type { IncomingMessage, ServerResponse } from 'http';
import { handleQuoteValidateHttp } from '../../server/quoteBackend';

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
): Promise<void> {
  await handleQuoteValidateHttp(req, res);
}
