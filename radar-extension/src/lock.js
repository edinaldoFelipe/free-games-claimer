// Trava da área privada: biometria do sistema (Touch ID, Windows Hello…) via WebAuthn, com senha de reserva.
// Serve para manter a área longe de olhares de quem usa o mesmo navegador; não criptografa os dados salvos.

const ITERATIONS = 210000;

const toB64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const random = n => crypto.getRandomValues(new Uint8Array(n));

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(salt), iterations }, key, 256);
  return toB64(bits);
}

export async function biometricAvailable() {
  try {
    return Boolean(window.PublicKeyCredential
      && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch {
    return false;
  }
}

// Cria a configuração da trava. A senha é sempre exigida: é a reserva caso a biometria falhe.
export async function createLock(password, useBiometric) {
  const salt = toB64(random(16));
  const lock = { enabled: true, salt, iterations: ITERATIONS, hash: await derive(password, salt, ITERATIONS), credId: null };
  if (useBiometric) lock.credId = await registerBiometric();
  return lock;
}

async function registerBiometric() {
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge: random(32),
      rp: { name: 'Radar' },
      user: { id: random(16), name: 'radar', displayName: 'Radar' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      attestation: 'none',
      timeout: 60000,
    },
  });
  return toB64(cred.rawId);
}

export const checkPassword = async (lock, password) =>
  (await derive(password, lock.salt, lock.iterations)) === lock.hash;

// true só quando o sistema confirmou o usuário (flag UV do authenticatorData).
export async function checkBiometric(lock) {
  if (!lock.credId) return false;
  const res = await navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      allowCredentials: [{ type: 'public-key', id: fromB64(lock.credId), transports: ['internal'] }],
      userVerification: 'required',
      timeout: 60000,
    },
  });
  const flags = new Uint8Array(res.response.authenticatorData)[32];
  return Boolean(flags & 0x04);
}
