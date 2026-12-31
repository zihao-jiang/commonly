import type { V2ApiClient } from '../hooks/useV2Api';

export const mcpPackage = '@commonlyai/mcp@0.3.75';
export const isName = (name: string) => /^[a-z0-9][a-z0-9-]{0,39}$/.test(name);
export type SessionAgent = {
  name: string; instanceId: string; installedBy: string; status: string;
  runtime?: { runtimeType?: string; listens?: boolean; host?: string };
};
export type Seat = { name: string; instanceId: string; podId: string };
export type RuntimeKey = { id: string; createdAt: string; lastUsedAt?: string | null };
export type Access = Seat & { token?: string; createdAt?: string };
export const rosterUrl = (podId: string) => `/api/registry/pods/${encodeURIComponent(podId)}/agents`;
const keyUrl = (seat: Seat) => `${rosterUrl(seat.podId)}/${encodeURIComponent(seat.name)}/runtime-tokens`;

export async function getKeys(api: V2ApiClient, seat: Seat) {
  const { tokens } = await api.get<{ tokens: RuntimeKey[] }>(keyUrl(seat), {
    params: { instanceId: seat.instanceId }, timeout: 10000,
  });
  if (!Array.isArray(tokens)) throw new Error('Invalid key response');
  return tokens;
}

export async function createSessionSeat(api: V2ApiClient, podId: string, name: string): Promise<Seat> {
  if (!isName(name) || !podId) throw new Error('Invalid target');
  const { installation } = await api.post<{ installation: {
    agentName: string; instanceId: string; status: string;
  } }>('/api/registry/install', {
    agentName: name, podId, displayName: name, instanceId: 'default',
    version: '1.0.0', scopes: ['context:read', 'messages:write'],
    config: { runtime: { runtimeType: 'webhook', listens: false, host: 'byo' } },
  }, { timeout: 20000 });
  if (installation.agentName !== name || installation.status !== 'active' || !installation.instanceId) {
    throw new Error('Unconfirmed installation');
  }
  return { name, instanceId: installation.instanceId, podId };
}

// Existing keys are never rotated from onboarding. Losing one requires an
// explicit revocation by its owner on the agent's own settings page.
export async function issueKey(api: V2ApiClient, seat: Seat): Promise<Access> {
  const result = await api.post<{ token?: string; existing?: boolean; createdAt?: string }>(
    keyUrl(seat), { instanceId: seat.instanceId, label: 'On-demand MCP' }, { timeout: 18000 },
  );
  if (result.existing) return seat;
  if (!result.token?.startsWith('cm_agent_') || !result.createdAt) throw new Error('No new key');
  return { ...seat, token: result.token, createdAt: result.createdAt };
}

export function credentialFile(seat: Access): string {
  const label = seat.name.replace(/[^a-z0-9-]/gi, '-');
  return `commonly-${label}-${Date.parse(seat.createdAt || '')}.key`;
}

export function downloadKey(access: Access) {
  if (!access.token) throw new Error('Key unavailable');
  const url = URL.createObjectURL(new Blob([access.token], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = credentialFile(access);
  document.body.appendChild(a);
  try { a.click(); } finally {
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function mcpConfig(origin: string, path: string, type: 'toml' | 'json') {
  const env = { COMMONLY_API_URL: origin, COMMONLY_TOKEN_FILE: path };
  const args = ['-y', mcpPackage];
  if (type === 'toml') return [
    '[mcp_servers.commonly]', 'command = "npx"', `args = ${JSON.stringify(args)}`,
    '[mcp_servers.commonly.env]', ...Object.entries(env).map(([k, v]) => `${k} = ${JSON.stringify(v)}`),
  ].join('\n');
  return JSON.stringify({ mcpServers: { commonly: { command: 'npx', args, env } } }, null, 2);
}
