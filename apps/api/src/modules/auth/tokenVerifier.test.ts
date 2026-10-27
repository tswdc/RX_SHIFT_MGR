import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { createEntraTokenVerifier, type TokenVerifier } from './tokenVerifier';

const TENANT = '11111111-1111-1111-1111-111111111111';
const CLIENT_ID = '22222222-2222-2222-2222-222222222222';
const AUDIENCE = `api://${CLIENT_ID}`;

let privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
let verify: TokenVerifier;

beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256' };
  verify = createEntraTokenVerifier({
    tenantId: TENANT,
    audiences: [AUDIENCE, CLIENT_ID],
    requiredScope: 'access_as_user',
    keys: createLocalJWKSet({ keys: [jwk] }),
  });
});

function sign(claims: JWTPayload, options: { iss?: string; aud?: string; exp?: string } = {}) {
  return new SignJWT({
    tid: TENANT,
    oid: 'oid-1',
    scp: 'access_as_user',
    preferred_username: 'Jane.Doe@Pharmacy.test',
    name: 'Jane Doe',
    ...claims,
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(options.iss ?? `https://login.microsoftonline.com/${TENANT}/v2.0`)
    .setAudience(options.aud ?? CLIENT_ID)
    .setIssuedAt()
    .setExpirationTime(options.exp ?? '1h')
    .sign(privateKey);
}

describe('createEntraTokenVerifier', () => {
  it('accepts a v2 token and returns a normalized identity', async () => {
    await expect(verify(await sign({}))).resolves.toEqual({
      objectId: 'oid-1',
      email: 'jane.doe@pharmacy.test',
      name: 'Jane Doe',
    });
  });

  it('accepts a v1 token (sts.windows.net issuer, App ID URI audience)', async () => {
    const token = await sign(
      { upn: 'jane@pharmacy.test', preferred_username: undefined },
      {
        iss: `https://sts.windows.net/${TENANT}/`,
        aud: AUDIENCE,
      },
    );
    await expect(verify(token)).resolves.toMatchObject({ email: 'jane@pharmacy.test' });
  });

  it.each([
    ['another tenant', { tid: '99999999-9999-9999-9999-999999999999' }, {}],
    ['the wrong audience', {}, { aud: 'api://someone-else' }],
    ['a foreign issuer', {}, { iss: 'https://login.microsoftonline.com/common/v2.0' }],
    ['no access_as_user scope', { scp: 'User.Read' }, {}],
    ['an expired token', {}, { exp: '-10m' }],
    ['no oid', { oid: undefined }, {}],
  ])('rejects %s with 401', async (_label, claims, options) => {
    await expect(verify(await sign(claims, options))).rejects.toMatchObject({ status: 401 });
  });

  it('rejects a token signed by another key', async () => {
    const other = await generateKeyPair('RS256');
    const token = await new SignJWT({ tid: TENANT, oid: 'x', scp: 'access_as_user' })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(`https://login.microsoftonline.com/${TENANT}/v2.0`)
      .setAudience(CLIENT_ID)
      .setExpirationTime('1h')
      .sign(other.privateKey);
    await expect(verify(token)).rejects.toMatchObject({ status: 401 });
  });
});
