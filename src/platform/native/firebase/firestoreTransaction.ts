import {
  doc,
  type FirebaseFirestoreTypes,
  type getFirestore,
} from '@react-native-firebase/firestore';

export const firestoreSnapshot = (
  snapshot: FirebaseFirestoreTypes.DocumentSnapshot,
) => {
  const data = snapshot.data();
  return snapshot.exists() && data !== undefined
    ? ({exists: true, data} as const)
    : ({exists: false} as const);
};

/** Expose only path-based reads and writes to the privacy-guarded gateway. */
export const firestoreTransaction = (
  firestore: ReturnType<typeof getFirestore>,
  transaction: FirebaseFirestoreTypes.Transaction,
) => ({
  get: async (documentPath: string) =>
    firestoreSnapshot(await transaction.get(doc(firestore, documentPath))),
  set(documentPath: string, value: Readonly<Record<string, unknown>>) {
    transaction.set(doc(firestore, documentPath), value);
  },
});
