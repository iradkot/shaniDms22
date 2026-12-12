import {
  firestoreSnapshot,
  firestoreTransaction,
} from '../firebase/firestoreTransaction';
import {guardPrivacyCloudGateway} from '../../../modules/privacy/cloudGateway';
import {getApp} from '@react-native-firebase/app';
import {
  doc,
  getDoc,
  getFirestore,
  runTransaction,
} from '@react-native-firebase/firestore';
import type {PersonalizationFirestoreGateway} from './firebaseProductPersonalizationRemoteAdapter';

/** The only personalization module coupled to the native Firestore SDK. */
export const createReactNativeFirebasePersonalizationGateway =
  (): PersonalizationFirestoreGateway => {
    const firestore = getFirestore(getApp());
    return guardPrivacyCloudGateway({
      async get(documentPath) {
        const snapshot = await getDoc(doc(firestore, documentPath));
        return firestoreSnapshot(snapshot);
      },
      runTransaction: operation =>
        runTransaction(firestore, transaction =>
          operation(firestoreTransaction(firestore, transaction)),
        ),
    });
  };
