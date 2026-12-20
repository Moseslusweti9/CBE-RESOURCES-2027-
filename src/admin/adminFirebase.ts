import { initializeApp } from 'firebase/app';
import { GoogleAuthProvider, getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

export const adminDb = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const adminAuth = getAuth(app);
export const adminGoogleProvider = new GoogleAuthProvider();
adminGoogleProvider.setCustomParameters({ prompt: 'select_account' });

export enum AdminOperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export function handleAdminFirestoreError(
  error: unknown,
  operationType: AdminOperationType,
  path: string | null
): never {
  const currentUser = adminAuth.currentUser;
  const info = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: currentUser?.uid ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
    },
  };
  const serialized = JSON.stringify(info);
  console.error('Admin Operation Error: ', serialized);
  throw new Error(serialized);
}
