import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import V2MessageRow from '../components/V2MessageRow';
import type { V2Message } from '../hooks/useV2PodDetail';

jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ currentUser: { username: 'viewer' } }),
}));

const command = [
  'npm i -g @commonlyai/cli@latest',
  'commonly login',
  'commonly agent attach opencode --pod pod-1 --name sam-opencode --env /Users/you/agents/environment.json',
  'commonly agent run sam-opencode',
].join('\n');
const message = (commands: Record<string, string>): V2Message => ({
  id: 'handoff-1',
  pod_id: 'pod-1',
  user_id: 'scout-1',
  content: 'Connect a local agent with the command below.',
  message_type: 'card',
  created_at: '2026-10-22T00:00:00.000Z',
  user: { username: 'scout', isBot: true },
  payload: {
    kind: 'byo-handoff',
    adapter: 'opencode',
    agentName: 'sam-opencode',
    podId: 'pod-1',
    os: 'mac',
    commands,
    supportedOs: ['mac'],
  },
});

describe('V2BYOHandoffCard', () => {
  it.each(['mac', 'linux', 'windows'])('shows a safe setup link instead of a stored %s command', os => {
    const msg = message({ [os]: command });
    render(<MemoryRouter><V2MessageRow message={msg} /></MemoryRouter>);
    const link = screen.getByRole('link', { name: 'Connect an existing session' });
    expect(link).toHaveAttribute('href', '/v2/agents/byo?pod=pod-1&name=sam-opencode');
    expect(screen.queryByText(/commonly agent run/)).toBeNull();
    expect(screen.queryByRole('button', { name: /copy/i })).toBeNull();
  });
});
