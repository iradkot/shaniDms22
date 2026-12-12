import type {Firestore} from 'firebase-admin/firestore';
import {isEncryptedCredentialDocument} from './vault';
import {writePrivateCredential} from './writePrivateCredential';

import type {
  NightscoutVaultDocument,
  NightscoutVaultRepository,
} from './nightscoutVault';

const documentPath = (uid: string): string =>
  `privateCredentialVault/${uid}/secrets/nightscout`;

const isNightscoutVaultDocument = (
  value: unknown,
): value is NightscoutVaultDocument =>
  isEncryptedCredentialDocument(value) &&
  value.kind === 'nightscout' &&
  Object.keys(value).every(key =>
    ['version', 'kind', 'envelope', 'updatedAtIso'].includes(key),
  );

export class FirestoreNightscoutVaultRepository
  implements NightscoutVaultRepository
{
  constructor(private readonly firestore: Firestore) {}

  async read(uid: string): Promise<NightscoutVaultDocument | null> {
    const snapshot = await this.firestore.doc(documentPath(uid)).get();
    if (!snapshot.exists) return null;
    const value: unknown = snapshot.data();
    if (!isNightscoutVaultDocument(value)) {
      throw new Error('Invalid Nightscout credential vault document');
    }
    return value;
  }

  async write(uid: string, document: NightscoutVaultDocument): Promise<void> {
    await writePrivateCredential(this.firestore, uid, documentPath(uid), document);
  }

  async remove(uid: string): Promise<void> {
    await this.firestore.doc(documentPath(uid)).delete();
  }
}
