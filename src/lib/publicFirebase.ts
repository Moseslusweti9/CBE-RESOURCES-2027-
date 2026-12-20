import { initializeApp } from 'firebase/app';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

export const publicDb = getFirestore(app, firebaseConfig.firestoreDatabaseId);

export enum PublicOperationType {
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export function handlePublicFirestoreError(
  error: unknown,
  operationType: PublicOperationType,
  path: string | null
): never {
  const info = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
  };
  const serialized = JSON.stringify(info);
  console.error('Database Error: ', serialized);
  throw new Error(serialized);
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(publicDb, 'test', 'connection'));
  } catch (err) {
    if (err instanceof Error && err.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
