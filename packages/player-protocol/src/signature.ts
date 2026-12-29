import {
  createPrivateKey,
  createPublicKey,
  hkdfSync,
  type KeyObject,
  sign,
  verify,
} from 'node:crypto';
import { appDataSchema } from '@dsignos/contracts';
import {
  type AppFeeds,
  appFeedsSchema,
  type Manifest,
  manifestSchema,
  type SignedManifest,
} from './manifest.js';

/** Keeps a signature from being valid for anything but a manifest. */
const CONTEXT = 'dsignos manifest v1';
const FEEDS_CONTEXT = 'dsignos app data v1';

/** The fixed start of an Ed25519 private key in PKCS #8. The 32 bytes of the key follow. */
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

const signedBytes = (context: string, payload: string) =>
  Buffer.from(`${context}\n${payload}`, 'utf8');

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
    return this.signAs(CONTEXT, payload);
  }

  signFeeds(payload: string): SignedManifest {
    return this.signAs(FEEDS_CONTEXT, payload);
  }

  private signAs(context: string, payload: string): SignedManifest {
    const bytes = signedBytes(context, payload);
    return { payload, signature: sign(null, bytes, this.privateKey).toString('base64') };
  }
}

/** Reads a manifest only after checking its signature. Throws when anything is wrong with it. */
export function openManifest(signed: SignedManifest, publicKey: string): Manifest {
  return manifestSchema.parse(open(CONTEXT, signed, publicKey));
}

/** The same for the data of apps. Gives all of it in `apps`, except what is too new to read. */
export function openFeeds(signed: SignedManifest, publicKey: string): Omit<AppFeeds, 'more'> {
  const { more = {}, ...feeds } = appFeedsSchema.parse(open(FEEDS_CONTEXT, signed, publicKey));
  const apps = { ...feeds.apps };
  for (const [id, data] of Object.entries(more)) {
    const known = appDataSchema.safeParse(data);
    if (known.success) apps[id] = known.data;
  }
  return { ...feeds, apps };
}

function open(context: string, { payload, signature }: SignedManifest, publicKey: string): unknown {
  const key = createPublicKey({
    key: Buffer.from(publicKey, 'base64'),
    format: 'der',
    type: 'spki',
  });
  if (
    key.asymmetricKeyType !== 'ed25519' ||
    !verify(null, signedBytes(context, payload), key, Buffer.from(signature, 'base64'))
  ) {
    throw new Error('The signature of the manifest is wrong');
  }
  return JSON.parse(payload);
}
