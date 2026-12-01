import {
  applicationDefault,
  cert,
  getApp,
  getApps,
  initializeApp
} from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getMessaging } from 'firebase-admin/messaging';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

function parseServiceAccount(rawValue = process.env.FIREBASE_SERVICE_ACCOUNT) {
  if (!rawValue) return null;

  let serviceAccount;
  try {
    serviceAccount = JSON.parse(rawValue);
  } catch {
    throw new Error('FIREBASE_SERVICE_ACCOUNT must be valid JSON');
  }

  const required = ['project_id', 'client_email', 'private_key'];
  const missing = required.filter((field) => !serviceAccount?.[field]);
  if (missing.length > 0) {
    throw new Error(`FIREBASE_SERVICE_ACCOUNT is missing: ${missing.join(', ')}`);
  }

  return serviceAccount;
}

export function buildFirebaseAppOptions(env = process.env) {
  const serviceAccount = parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT);
  const projectId = serviceAccount?.project_id || env.FIREBASE_PROJECT_ID;
  if (serviceAccount?.project_id && env.FIREBASE_PROJECT_ID && serviceAccount.project_id !== env.FIREBASE_PROJECT_ID) {
    throw new Error('Firebase server project identities do not match');
  }
  if (env.VERCEL_ENV === 'preview' && (!projectId || projectId === 'minitiendai')) {
    throw new Error('Preview Firebase runtime requires an isolated project');
  }
  if (env.VERCEL_ENV === 'preview' && ![`${projectId}.firebasestorage.app`, `${projectId}.appspot.com`].includes(env.FIREBASE_STORAGE_BUCKET)) {
    throw new Error('Preview Firebase runtime requires an isolated storage bucket configuration');
  }
  const options = {
    credential: serviceAccount ? cert(serviceAccount) : applicationDefault()
  };
  if (projectId) options.projectId = projectId;
  if (env.FIREBASE_STORAGE_BUCKET) options.storageBucket = env.FIREBASE_STORAGE_BUCKET;
  if (env.FIREBASE_DB_URL) options.databaseURL = env.FIREBASE_DB_URL;

  return options;
}

export function getFirebaseApp() {
  if (getApps().length > 0) return getApp();
  return initializeApp(buildFirebaseAppOptions());
}

export function getFirebaseAuth() {
  return getAuth(getFirebaseApp());
}

export function getFirestoreDb() {
  return getFirestore(getFirebaseApp());
}

export function getFirebaseMessaging() {
  return getMessaging(getFirebaseApp());
}

export async function probeFirebase() {
  const db = getFirestoreDb();
  await db.collection('_health').doc('runtime').get();
  return true;
}

export { FieldValue, parseServiceAccount };
