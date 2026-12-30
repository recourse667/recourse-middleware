/**
 * Testnet HTTP service backed by Stellar RPC. Deploy `recourse-contract` first, then set the
 * variables listed in `.env.example`. The server holds no keys: buyers sign the XDR it prepares.
 */
import { createServer } from 'node:http';
import { rpc } from '@stellar/stellar-sdk';
import {
  EscrowTxBuilder,
  JsonFileJobStore,
  nodeListener,
  Recourse,
  RpcChainReader,
  RpcSubmitter,
  type JobRunner,
} from '../../src/index.js';

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing environment variable ${name}`);
  return v;
}

const network = env('STELLAR_NETWORK_PASSPHRASE');
const server = new rpc.Server(env('STELLAR_RPC_URL'));
const seller = env('RECOURSE_SELLER');

// A toy asynchronous job that completes five seconds after it starts.
const jobs = new Map<string, number>();
const runner: JobRunner = {
  async start({ requestId }) {
    if (!jobs.has(requestId)) jobs.set(requestId, Date.now());
  },
  async status(requestId) {
    const started = jobs.get(requestId);
    if (started === undefined) return 'unknown';
    return Date.now() - started > 5_000 ? 'completed' : 'running';
  },
};

const recourse = new Recourse({
  network,
  escrowContract: env('RECOURSE_CONTRACT_ID'),
  asset: env('RECOURSE_ASSET_ID'),
  jobTimeoutSeconds: 600,
  price: () => ({ amount: 1_000_000n, seller }),
  chain: new RpcChainReader(server),
  txBuilder: new EscrowTxBuilder(server, network),
  submitter: new RpcSubmitter(server, network),
  store: new JsonFileJobStore('jobs.json'),
  runner,
});

const routes = recourse.handler();
const port = Number(process.env.PORT || 3000);

createServer(
  nodeListener(async (req) => {
    if (new URL(req.url).pathname === '/export') {
      const gate = await recourse.guard(req);
      if (!gate.ok) return gate.response;
      return Response.json(gate.report, { status: 202 });
    }
    return routes(req);
  }),
).listen(port, '127.0.0.1', () => console.log(`listening on http://127.0.0.1:${port}`));
