import type { IncomingMessage, ServerResponse } from 'node:http';

const MAX_BODY_BYTES = 64 * 1024;

/** Adapt a Fetch-style handler to `http.createServer`. */
export function nodeListener(handler: (req: Request) => Promise<Response>) {
  return async (incoming: IncomingMessage, outgoing: ServerResponse): Promise<void> => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of incoming) {
      size += (c as Buffer).length;
      if (size > MAX_BODY_BYTES) {
        outgoing.writeHead(413).end();
        return;
      }
      chunks.push(c as Buffer);
    }
    const host = incoming.headers.host ?? 'localhost';
    const method = incoming.method ?? 'GET';
    const headers = new Headers();
    for (const [k, v] of Object.entries(incoming.headers)) {
      if (typeof v === 'string') headers.set(k, v);
    }
    const body = method === 'GET' || method === 'HEAD' ? undefined : Buffer.concat(chunks);
    const res = await handler(new Request(`http://${host}${incoming.url ?? '/'}`, { method, headers, body }));
    outgoing.writeHead(res.status, Object.fromEntries(res.headers));
    outgoing.end(Buffer.from(await res.arrayBuffer()));
  };
}
