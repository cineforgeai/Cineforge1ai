import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'] as const;

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of DRIVE_SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({ prompt: 'select_account' });

// STRICT SECURITY: Access token stays ONLY in memory — NEVER in localStorage or sessionStorage!
let cachedAccessToken: string | null = null;
let isSigningIn = false;

export interface DriveAuthState {
  connected: boolean;
  reauthRequired: boolean;
  user: {
    displayName: string;
    email: string;
    photoURL: string | null;
  } | null;
}

type Listener = (state: DriveAuthState) => void;
const listeners = new Set<Listener>();
let currentState: DriveAuthState = {
  connected: false,
  reauthRequired: false,
  user: null,
};

function emit(next: DriveAuthState) {
  currentState = next;
  listeners.forEach((fn) => fn(next));
}

export function subscribeDriveAuth(listener: Listener): () => void {
  listeners.add(listener);
  listener(currentState);
  return () => {
    listeners.delete(listener);
  };
}

export function initDriveAuth() {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        emit({
          connected: true,
          reauthRequired: false,
          user: {
            displayName: user.displayName || 'Google Account',
            email: user.email || '',
            photoURL: user.photoURL,
          },
        });
      } else if (!isSigningIn) {
        emit({
          connected: false,
          reauthRequired: true,
          user: {
            displayName: user.displayName || 'Google Account',
            email: user.email || '',
            photoURL: user.photoURL,
          },
        });
      }
    } else {
      cachedAccessToken = null;
      emit({ connected: false, reauthRequired: false, user: null });
    }
  });
}

export async function signInWithGoogleDrive(): Promise<{
  accessToken: string;
  user: { displayName: string; email: string; photoURL: string | null };
}> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google did not return a Drive access token. Please allow Drive access and try again.');
    }
    cachedAccessToken = credential.accessToken;
    const userInfo = {
      displayName: result.user.displayName || 'Google Account',
      email: result.user.email || '',
      photoURL: result.user.photoURL,
    };
    emit({ connected: true, reauthRequired: false, user: userInfo });
    return { accessToken: cachedAccessToken, user: userInfo };
  } finally {
    isSigningIn = false;
  }
}

export function getDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export function markDriveReauthRequired() {
  cachedAccessToken = null;
  emit({
    connected: false,
    reauthRequired: Boolean(currentState.user),
    user: currentState.user,
  });
}

export async function disconnectGoogleDriveLocally() {
  await auth.signOut();
  cachedAccessToken = null;
  emit({ connected: false, reauthRequired: false, user: null });
}

export async function revokeAndDisconnectGoogleDrive(): Promise<{ revoked: boolean }> {
  let revoked = false;
  const token = cachedAccessToken;
  if (token) {
    try {
      const res = await fetch('/api/drive/revoke', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      revoked = Boolean(data.revoked);
    } catch {
      revoked = false;
    }
  }
  await disconnectGoogleDriveLocally();
  return { revoked };
}

export async function driveApiFetch(
  path: string,
  init: RequestInit = {}
): Promise<Response> {
  const token = cachedAccessToken;
  if (!token) {
    markDriveReauthRequired();
    throw new Error('Google Drive is not connected. Click "Sign in with Google" to reconnect.');
  }
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(path, { ...init, headers });
  if (res.status === 401) {
    markDriveReauthRequired();
  }
  return res;
}
