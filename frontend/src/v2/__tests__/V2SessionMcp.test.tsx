import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import V2SessionMcp from '../components/V2SessionMcp';
import { copyText } from '../utils/copyText';
import { mcpConfig } from '../utils/sessionMcp';

const mockApi = { get: jest.fn(), post: jest.fn() };
jest.mock('../hooks/useV2Api', () => ({ useV2Api: () => mockApi }));
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ currentUser: { _id: 'owner' } }) }));
jest.mock('../components/V2FeaturePage', () => function MockFeaturePage({ children }: { children: React.ReactNode }) {
  return <div>{children}</div>;
});
const seat = { name: 'reviewer', instanceId: 'default', status: 'active', installedBy: 'owner', runtime: { listens: false } };
const createdAt = '2026-11-12T10:00:00Z';
const accessKey = { createdAt, lastUsedAt: null };
const mockToken = ['cm', 'agent', 'example'].join('_');

function setup(rows: unknown[] = [], keys: unknown[] = [accessKey], query = '?pod=p1&name=reviewer') {
  mockApi.get.mockImplementation(async (path: string) => {
    if (path === '/api/pods') return [
      { _id: 'p1', name: 'Design', type: 'team', joinPolicy: 'invite-only', publicRead: false, communityListed: false },
      { _id: 'p2', name: 'QA', type: 'chat' },
      { _id: 'p3', name: 'DM', type: 'agent-room' },
    ];
    if (path.endsWith('/instances/default')) return { exists: false };
    if (path.endsWith('/agents')) return { agents: rows };
    if (path.endsWith('/runtime-tokens')) return { tokens: keys };
    throw Error('Unexpected endpoint');
  });
  return render(<MemoryRouter initialEntries={['/v2/agents/byo' + query]}><V2SessionMcp /></MemoryRouter>);
}

beforeEach(() => {
  jest.resetAllMocks();
  mockApi.post.mockImplementation(async (path: string) => {
    if (path === '/api/registry/install') return { installation: { ...seat, agentName: seat.name } };
    if (path.endsWith('/runtime-tokens')) return { token: mockToken, createdAt };
    throw Error('Unexpected endpoint');
  });
});

test('a stale link cannot silently choose a different pod or a DM', async () => {
  setup([], [], '?pod=gone&name=reviewer');
  expect(await screen.findByRole('alert')).toHaveTextContent(/not joined/i);
  expect(screen.queryByRole('option', { name: 'DM' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Create MCP identity' })).toBeDisabled();
  expect(mockApi.post).not.toHaveBeenCalled();
});

test('new install uses no listener and a one-time download; instructions, DOM and storage contain no bearer', async () => {
  setup();
  const create = screen.getByRole('button', { name: 'Create MCP identity' });
  await waitFor(() => expect(create).toBeEnabled());
  fireEvent.click(create);
  fireEvent.click(create);
  const copy = await screen.findByRole('button', { name: 'Copy instructions' });
  expect(mockApi.post).toHaveBeenCalledTimes(2);
  expect(mockApi.post.mock.calls[0][1]).toMatchObject({
    agentName: 'reviewer', podId: 'p1', config: { runtime: { listens: false, runtimeType: 'webhook' } },
  });
  expect(mockApi.post.mock.calls[1][1]).not.toHaveProperty('force');
  expect(await screen.findByText('Key issued. Waiting for first use.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Download key file' })).toBeEnabled();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  Object.defineProperty(document, 'execCommand', { configurable: true, value: jest.fn(() => false) });
  fireEvent.click(copy);
  await screen.findByText(/Text selected/);
  const field = screen.getByRole('textbox', { name: 'Copy instructions' }) as HTMLTextAreaElement;
  expect(field.selectionEnd - field.selectionStart).toEqual(field.value.length);
  expect(field.value).toContain('commonly_get_messages');
  expect(field.value).toContain('COMMONLY_TOKEN_FILE');
  expect(field.value).toContain('commonly-reviewer-');
  expect(field.value).toContain('p1');
  expect(document.body.innerHTML + JSON.stringify(localStorage) + JSON.stringify(sessionStorage)).not.toContain(mockToken);
});

test('an existing credential is checked without rotation', async () => {
  setup([seat], [{ ...accessKey, lastUsedAt: createdAt }]);
  fireEvent.click(await screen.findByRole('button', { name: 'View connection' }));
  expect(await screen.findByText('Key use detected')).toBeInTheDocument();
  expect(screen.queryByText('Download key file')).toBeNull();
  expect(mockApi.post).not.toHaveBeenCalled();
});

test('a teammate cannot claim the agent from a deep link', async () => {
  setup([{ ...seat, installedBy: 'peer' }]);
  await screen.findByText(/already in the pod/);
  expect(screen.getByRole('button', { name: 'Create MCP identity' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'View connection' })).toBeNull();
  expect(mockApi.post).not.toHaveBeenCalled();
});

test('an existing installation with no key resumes issuance without reinstalling', async () => {
  const keys: unknown[] = [];
  setup([seat], keys);
  mockApi.post.mockImplementation(async () => { keys.push(accessKey); return { token: mockToken, createdAt }; });
  fireEvent.click(await screen.findByRole('button', { name: 'View connection' }));
  await screen.findByText('Key issued. Waiting for first use.');
  expect(mockApi.post.mock.calls.map(c => c[0])).toEqual(['/api/registry/pods/p1/agents/reviewer/runtime-tokens']);
});

test('no key is minted and no retry is made if the server refuses membership', async () => {
  setup();
  mockApi.post.mockRejectedValue({ response: { status: 403 } });
  const create = screen.getByRole('button', { name: 'Create MCP identity' });
  await waitFor(() => expect(create).toBeEnabled());
  fireEvent.click(create);
  await screen.findByText(/Check your pod membership/);
  expect(mockApi.post).toHaveBeenCalledTimes(1);
  expect(create).toBeDisabled();
});

test('an old credential cannot prove a new connection', async () => {
  setup([], [{ ...accessKey, createdAt: '2024-01-01T00:00:00Z', lastUsedAt: createdAt }]);
  const create = screen.getByRole('button', { name: 'Create MCP identity' });
  await waitFor(() => expect(create).toBeEnabled());
  fireEvent.click(create);
  await screen.findByText(/No matching active key/);
  expect(screen.queryByText('Key use detected')).toBeNull();
});

test.each([true, false])('legacy HTTP copy returns the real result (%s), including after permission refusal', async success => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: jest.fn().mockRejectedValue(Error('denied')) } });
  Object.defineProperty(document, 'execCommand', { configurable: true, value: jest.fn(() => success) });
  const count = document.querySelectorAll('textarea').length;
  expect(await copyText('safe handoff')).toEqual(success);
  expect(document.execCommand).toHaveBeenCalledWith('copy');
  expect(document.querySelectorAll('textarea')).toHaveLength(count);
});

test('the native clipboard writes exactly the supplied instructions', async () => {
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  expect(await copyText('MCP')).toBe(true);
  expect(writeText).toHaveBeenCalledWith('MCP');
});

test('configuration passes the path to stdio without interpolating it as a command', () => {
  const origin = 'https://example.test';
  const path = 'C:\\Documents\\test folder\\agent.key';
  const json = JSON.parse(mcpConfig(origin, path, 'json')).mcpServers.commonly;
  expect(json.env.COMMONLY_TOKEN_FILE).toEqual(path);
  expect(json.args).not.toContain(path);
  expect(mcpConfig(origin, path, 'toml')).toContain(JSON.stringify(path));
});

test('a name from a different pod cannot silently grant its old key membership', async () => {
  setup();
  const button = screen.getByRole('button', { name: 'Create MCP identity' });
  await waitFor(() => expect(button).toBeEnabled());
  mockApi.get.mockResolvedValueOnce({ exists: true, installations: [] });
  fireEvent.click(button);
  expect(await screen.findByRole('alert')).toHaveTextContent(/another identity/);
  expect(mockApi.post).not.toHaveBeenCalled();
  fireEvent.change(screen.getByPlaceholderText('order-api'), { target: { value: 'other-name' } });
  expect(button).toBeEnabled();
});

test('notification instructions bind the existing identity and use no credential or model invocation', async () => {
  setup([seat], [{ ...accessKey, lastUsedAt: createdAt }]);
  fireEvent.click(await screen.findByRole('button', { name: 'View connection' }));
  expect(await screen.findByRole('button', { name: 'Download receiver' })).toBeEnabled();
  const prompt = () => (screen.getByRole('textbox', { name: 'Copy receiver instructions' }) as HTMLTextAreaElement).value;
  expect(prompt()).toContain('COMMONLY_POD_ID=p1');
  expect(prompt()).toContain('COMMONLY_AGENT_NAME=reviewer');
  expect(prompt()).toContain('digest');
  fireEvent.change(screen.getByRole('combobox', { name: 'Delivery' }), { target: { value: 'mentions' } });
  expect(prompt()).toContain('mentions');
  expect(prompt()).not.toContain(mockToken);
  expect(prompt()).not.toContain('codex exec');
  expect(mockApi.post).not.toHaveBeenCalled();
});

test('a shared pod without an invitation policy offers no receiver', async () => {
  setup([seat], [accessKey], '?pod=p2&name=reviewer');
  fireEvent.click(await screen.findByRole('button', { name: 'View connection' }));
  expect(await screen.findByText(/Receiving requires a private/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Download receiver' })).toBeNull();
});
