import { doc, getDocFromServer, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { rememberCrimeSave, restoreCrimeSave, saveCrime, watchCrimeSave } from './crimeSave';

jest.mock('firebase/firestore', () => ({
  collection: jest.fn(),
  doc: jest.fn(),
  getDocFromServer: jest.fn(),
  onSnapshot: jest.fn(),
  serverTimestamp: jest.fn(),
  setDoc: jest.fn(),
}));
jest.mock('firebase/functions', () => ({ getFunctions: jest.fn(), httpsCallable: jest.fn() }));
jest.mock('./firebaseConfig', () => ({
  auth: { currentUser: { uid: 'admin' } },
  db: {},
}));

const requestId = 'abcdABCD1234WXYZ7890';
const record = { crimeType: 'Theft' };

beforeEach(() => {
  jest.clearAllMocks();
  sessionStorage.clear();
  doc.mockImplementation((_db, _collection, id) => ({ id }));
  serverTimestamp.mockReturnValue('server-time');
  httpsCallable.mockReturnValue(() => Promise.reject({ code: 'functions/unavailable' }));
});

test('rejects a save receipt owned by another administrator', async () => {
  setDoc.mockRejectedValueOnce({ code: 'permission-denied' });
  getDocFromServer.mockResolvedValueOnce({ data: () => ({ requestedBy: 'someone-else' }) });
  await expect(saveCrime(record, undefined, requestId)).rejects.toThrow('Check your barangay access');
});

afterEach(() => jest.useRealTimers());

test('accepts a save receipt already owned by the submitting administrator', async () => {
  setDoc.mockRejectedValueOnce({ code: 'permission-denied' });
  getDocFromServer.mockResolvedValueOnce({ data: () => ({ requestedBy: 'admin' }) });
  await expect(saveCrime(record, undefined, requestId)).resolves.toEqual({ requestId, acknowledged: true });
  expect(setDoc).toHaveBeenCalledWith(
    { id: requestId },
    { crimeId: null, record, requestedBy: 'admin', state: 'pending', submittedAt: 'server-time' },
  );
});

test('continues tracking a slow submission without locking the form', async () => {
  jest.useFakeTimers();
  setDoc.mockImplementationOnce(() => new Promise(() => {}));
  const result = saveCrime(record, undefined, requestId);
  await Promise.resolve();
  expect(setDoc).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(8000);
  await expect(result).resolves.toEqual({ requestId, acknowledged: false });
});

test('restores the same request for its owner after a reload', () => {
  rememberCrimeSave('admin', requestId);
  expect(restoreCrimeSave('admin')).toBe(requestId);
  expect(restoreCrimeSave('another-admin')).toBeNull();
  rememberCrimeSave('admin', null);
  expect(restoreCrimeSave('admin')).toBeNull();
});

test('reports completion from the server even after the old confirmation deadline', () => {
  jest.useFakeTimers();
  const onChange = jest.fn();
  const onError = jest.fn();
  const unsubscribe = jest.fn();
  onSnapshot.mockReturnValueOnce(unsubscribe);
  expect(watchCrimeSave(requestId, onChange, onError)).toBe(unsubscribe);
  const [, , emit] = onSnapshot.mock.calls[0];
  const data = () => ({ state: 'completed', resultId: 'incident-id' });
  emit({ data, metadata: { fromCache: true, hasPendingWrites: false } });
  emit({ data, metadata: { fromCache: false, hasPendingWrites: true } });
  jest.advanceTimersByTime(30000);
  expect(onChange).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
  emit({ data, metadata: { fromCache: false, hasPendingWrites: false } });
  expect(onChange).toHaveBeenCalledWith({ state: 'completed', resultId: 'incident-id' });
});
