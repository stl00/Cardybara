// The public key that signs bank reading recipes (#1125), as a JWK {kty:'EC',crv:'P-256',x,y}. Only the public half
// ever lives here; the private key lives only in the protected `recipes` CI environment (steps: scripts/sign-recipes.mjs).
// null: no key yet, so the connector never fetches a recipe and reads with the packaged ones only.
export const RECIPE_PUBLIC_KEY=null;
