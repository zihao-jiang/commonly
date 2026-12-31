// @ts-nocheck
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import axios from 'axios';
import V2YourTeamPage from '../components/V2YourTeamPage';
import { AuthContext } from '../../context/AuthContext';

jest.mock('axios', () => {
  const mock = { get: jest.fn(), post: jest.fn(), defaults: { baseURL: '', headers: { common: {} } }, interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } } };
  return { __esModule: true, default: mock, ...mock };
});

const user = { _id: 'u1', username: 'sam', role: 'user' };
const authValue = {
  currentUser: user, user, token: 't', loading: false, error: null, isAuthenticated: true,
  register: jest.fn(), login: jest.fn(), logout: jest.fn(),
};

test.each([false, true])('a hosting entitlement (%s) does not expose the old hire flow', async cloudAgents => {
  const person = { ...user, entitlements: { cloudAgents } };
  axios.get.mockImplementation((url) => Promise.resolve({ data: url === '/api/pods' ? [] : {} }));
  render(
    <AuthContext.Provider value={{ ...authValue, currentUser: person, user: person }}>
      <MemoryRouter><V2YourTeamPage /></MemoryRouter>
    </AuthContext.Provider>,
  );
  expect(await screen.findByRole('button', { name: 'Connect an existing session' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Hire an agent' })).toBeNull();
  expect(screen.queryByPlaceholderText('Invitation code')).toBeNull();
  expect(axios.post).not.toHaveBeenCalled();
});
