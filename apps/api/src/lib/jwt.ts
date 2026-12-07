import * as jose from "jose";

export async function signAccessToken(secret: string, payload: Record<string, unknown>, expiresIn = "2h") {
  const key = new TextEncoder().encode(secret);
  return new jose.SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(key);
}

export async function signRefreshToken(secret: string, payload: Record<string, unknown>) {
  return signAccessToken(secret, payload, "30d");
}

export async function verifyToken(secret: string, token: string) {
  const key = new TextEncoder().encode(secret);
  const { payload } = await jose.jwtVerify(token, key);
  return payload;
}
