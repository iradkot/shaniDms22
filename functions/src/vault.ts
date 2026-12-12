import type {SupportedProvider} from './contracts';
export type {SupportedProvider} from './contracts';

export interface EncryptedEnvelope {
  readonly version: 1;
  readonly algorithm: 'AES-256-GCM+KMS';
  readonly kmsKeyName: string;
  readonly encryptedDekBase64: string;
  readonly ivBase64: string;
  readonly ciphertextBase64: string;
  readonly authTagBase64: string;
}

export interface EnvelopeCipher {
  encrypt(plaintext: string, associatedData: string): Promise<EncryptedEnvelope>;
  decrypt(envelope: EncryptedEnvelope, associatedData: string): Promise<string>;
}

export interface EncryptedCredentialDocument {
  readonly version: 1;
  readonly envelope: EncryptedEnvelope;
  readonly updatedAtIso: string;
}

/** Each repository must also check its own provider or kind before returning a document. */
export const isEncryptedCredentialDocument = (
  value: unknown,
): value is EncryptedCredentialDocument & Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const document = value as Record<string, unknown>;
  const envelope = document.envelope;
  if (typeof envelope !== 'object' || envelope === null || Array.isArray(envelope)) {
    return false;
  }
  const encrypted = envelope as Record<string, unknown>;
  return (
    document.version === 1 &&
    typeof document.updatedAtIso === 'string' &&
    encrypted.version === 1 &&
    encrypted.algorithm === 'AES-256-GCM+KMS' &&
    typeof encrypted.kmsKeyName === 'string' &&
    typeof encrypted.encryptedDekBase64 === 'string' &&
    typeof encrypted.ivBase64 === 'string' &&
    typeof encrypted.ciphertextBase64 === 'string' &&
    typeof encrypted.authTagBase64 === 'string'
  );
};

export interface VaultDocument extends EncryptedCredentialDocument {
  readonly provider: SupportedProvider;
}

export interface VaultRepository {
  read(uid: string, provider: SupportedProvider): Promise<VaultDocument | null>;
  write(uid: string, document: VaultDocument): Promise<void>;
  remove(uid: string, provider: SupportedProvider): Promise<void>;
}

export interface CredentialVault {
  has(uid: string, provider: SupportedProvider): Promise<boolean>;
  put(uid: string, provider: SupportedProvider, credential: string): Promise<void>;
  get(uid: string, provider: SupportedProvider): Promise<string | null>;
  remove(uid: string, provider: SupportedProvider): Promise<void>;
}

const associatedData = (uid: string, provider: SupportedProvider): string =>
  `shanidms:v1:${uid}:llm:${provider}`;

export class EncryptedCredentialVault implements CredentialVault {
  constructor(
    private readonly repository: VaultRepository,
    private readonly cipher: EnvelopeCipher,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async has(uid: string, provider: SupportedProvider): Promise<boolean> {
    return (await this.repository.read(uid, provider)) !== null;
  }

  async put(
    uid: string,
    provider: SupportedProvider,
    credential: string,
  ): Promise<void> {
    const envelope = await this.cipher.encrypt(
      credential,
      associatedData(uid, provider),
    );
    await this.repository.write(uid, {
      version: 1,
      provider,
      envelope,
      updatedAtIso: this.now().toISOString(),
    });
  }

  async get(uid: string, provider: SupportedProvider): Promise<string | null> {
    const stored = await this.repository.read(uid, provider);
    if (!stored) return null;
    if (stored.version !== 1 || stored.provider !== provider) {
      throw new Error('Invalid encrypted vault document');
    }
    return this.cipher.decrypt(
      stored.envelope,
      associatedData(uid, provider),
    );
  }

  remove(uid: string, provider: SupportedProvider): Promise<void> {
    return this.repository.remove(uid, provider);
  }
}
