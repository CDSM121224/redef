import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { onSnapshot } from 'firebase/firestore';
import { useNavigate } from 'react-router-dom';
import { apiService, incidentQuery } from '../services/apiService';
import TopBar from './TopBar';

jest.mock('firebase/firestore', () => ({ onSnapshot: jest.fn() }));
jest.mock('react-router-dom', () => ({ useNavigate: jest.fn() }));
jest.mock('../services/firebaseConfig', () => ({ db: {} }));
jest.mock('../services/apiService', () => ({
  apiService: { getIncidentNotifications: jest.fn() },
  incidentQuery: jest.fn(),
}));
jest.mock('../context/AuthContext', () => ({
  useAuth: () => ({ admin: { id: 'banago-admin' }, assignedBarangayPsgc: '064501003', isBrgyAdmin: true }),
}));

test('the barangay bell alerts when an older report first becomes visible after verification', async () => {
  const navigate = jest.fn();
  useNavigate.mockReturnValue(navigate);
  onSnapshot.mockReturnValue(jest.fn());
  incidentQuery.mockReturnValue('banago-incidents');
  apiService.getIncidentNotifications.mockRejectedValue(new Error('Notification history unavailable'));
  localStorage.setItem('isroute_notif_read_ids', '["late-report"]');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  try {
    act(() => root.render(<TopBar />));
    expect(incidentQuery).toHaveBeenCalledWith('incidents', '064501003');
    expect(onSnapshot).toHaveBeenCalledTimes(1);
    const receive = onSnapshot.mock.calls[0][2];
    const first = { id: 'first-report', data: () => ({ type: 'Theft', timestamp: '2025-03-14T10:00:00Z' }) };
    const late = { id: 'late-report', data: () => ({ type: 'Vandalism', timestamp: '2025-03-14T09:00:00Z' }) };
    const bell = container.querySelector('#notif-bell-btn');

    await act(async () => receive({ docs: [first], metadata: { fromCache: false } }));
    act(() => bell.click());
    const panel = container.querySelector('#notif-panel');
    expect(panel.textContent).toContain('1 unread');

    await act(async () => panel.querySelector('[title="Mark all as read"]').click());
    expect(panel.textContent).not.toContain('1 unread');
    await act(async () => receive({ docs: [first, late], metadata: { fromCache: false } }));
    expect(panel.textContent).toContain('1 unread');
    expect(panel.textContent).toContain('Vandalism');

    const notification = [...panel.querySelectorAll('button')].find(button => button.textContent.includes('Vandalism'));
    act(() => notification.click());
    expect(navigate).toHaveBeenCalledWith('/incidents/late-report', expect.any(Object));
    expect(JSON.parse(localStorage.getItem('isroute_notif_read_ids:banago-admin'))).toEqual(['first-report', 'late-report']);
  } finally {
    act(() => root.unmount());
    container.remove();
    localStorage.clear();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  }
});
