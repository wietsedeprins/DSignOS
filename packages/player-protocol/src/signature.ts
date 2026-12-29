import {
  createPrivateKey,
  createPublicKey,
  hkdfSync,
  type KeyObject,
  sign,
  verify,
} from 'node:crypto';
import { type Manifest, manifestSchema, type SignedManifest } from './manifest.js';

/** Keeps a signature from being valid for anything but a manifest. */
const CONTEXT = 'dsignos manifest v1';

/** The fixed start of an Ed25519 private key in PKCS #8. The 32 bytes of the key follow. */
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

const signedBytes = (payload: string) => Buffer.from(`${CONTEXT}\n${payload}`, 'utf8');

export class ManifestSigner {
  /** For the player, in base64. */
  readonly publicKey: string;
  private readonly privateKey: KeyObject;

  /** The same secret always gives the same key. It must be random: this does not slow down guessing. */
  constructor(secret: string) {
    const seed = Buffer.from(hkdfSync('sha256', secret, '', CONTEXT, 32));
    this.privateKey = createPrivateKey({
      key: Buffer.concat([PKCS8_PREFIX, seed]),
      format: 'der',
      type: 'pkcs8',
    });
    this.publicKey = createPublicKey(this.privateKey)
      .export({ format: 'der', type: 'spki' })
      .toString('base64');
  }

  sign(payload: string): SignedManifest {
    const signature = sign(null, signedBytes(payload), this.privateKey).toString('base64');
    return { payload, signature };
  }
}

/** Reads a manifest only after checking its signature. Throws when anything is wrong with it. */
export function openManifest({ payload, signature }: SignedManifest, publicKey: string): Manifest {
  const key = createPublicKey({
    key: Buffer.from(publicKey, 'base64'),
    format: 'der',
    type: 'spki',
  });
  if (
    key.asymmetricKeyType !== 'ed25519' ||
    !verify(null, signedBytes(payload), key, Buffer.from(signature, 'base64'))
  ) {
    throw new Error('The signature of the manifest is wrong');
  }
  return manifestSchema.parse(JSON.parse(payload));
}
