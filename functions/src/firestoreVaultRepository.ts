import type {Firestore} from 'firebase-admin/firestore';
import {writePrivateCredential} from './writePrivateCredential';

import {
  isEncryptedCredentialDocument,
  type SupportedProvider,
  type VaultDocument,
  type VaultRepository,
} from './vault';

const documentPath = (uid: string, provider: SupportedProvider): string =>
  `privateCredentialVault/${uid}/secrets/llm-${provider}`;

const isVaultDocument = (value: unknown): value is VaultDocument =>
  isEncryptedCredentialDocument(value) && value.provider === 'openai';

export class FirestoreVaultRepository implements VaultRepository {
  constructor(private readonly firestore: Firestore) {}

  async read(
    uid: string,
    provider: SupportedProvider,
  ): Promise<VaultDocument | null> {
    const snapshot = await this.firestore.doc(documentPath(uid, provider)).get();
    if (!snapshot.exists) return null;
    const value: unknown = snapshot.data();
    if (!isVaultDocument(value) || value.provider !== provider) {
      throw new Error('Invalid credential vault document');
    }
    return value;
  }

  async write(uid: string, document: VaultDocument): Promise<void> {
    await writePrivateCredential(this.firestore, uid, documentPath(uid, document.provider), document);
  }

  async remove(uid: string, provider: SupportedProvider): Promise<void> {
    await this.firestore.doc(documentPath(uid, provider)).delete();
  }
}
