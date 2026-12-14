#!/usr/bin/env node
import { ensureTestIssuer, mintIdToken } from '../../../scripts/test-issuer.mjs';

const [store, email] = process.argv.slice(2);
if (!store || !email?.includes('@')) {
    console.error('Usage: yarn link-admin <store code> <your email>');
    process.exit(1);
}
const base = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const adminOrigin = process.env.ADMIN_ORIGIN ?? 'http://admin.localhost:4210';

async function adminApi(query, bearer) {
    const res = await fetch(`${base}/admin-api`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
        body: JSON.stringify({ query }),
    });
    const body = await res.json();
    if (body.errors?.length) throw new Error(body.errors[0].message);
    return { data: body.data, authToken: res.headers.get('vendure-auth-token') };
}

await ensureTestIssuer();
const idToken = await mintIdToken({
    audience: 'merchant',
    email: 'link-admin@endofszn.test',
    groups: [process.env.OIDC_PLATFORM_ADMIN_GROUP ?? 'platform-admins'],
});
const signIn = await adminApi(
    `mutation { authenticate(input: { oidc: { idToken: "${idToken}" } }) { __typename ... on InvalidCredentialsError { authenticationError } } }`,
);
if (signIn.data.authenticate.__typename !== 'CurrentUser') {
    throw new Error(`The test issuer sign-in failed: ${signIn.data.authenticate.authenticationError}`);
}
const { data } = await adminApi(
    '{ administrators(options: { take: 500 }) { items { id emailAddress user { roles { code } } } } }',
    signIn.authToken,
);
const administrator = data.administrators.items.find(item => item.user.roles.some(role => role.code === `${store}-admin`));
if (!administrator) {
    throw new Error(`No administrator manages the store "${store}"`);
}
await adminApi(
    `mutation { updateAdministrator(input: { id: "${administrator.id}", emailAddress: ${JSON.stringify(email)} }) { id } }`,
    signIn.authToken,
);
console.log(`${store}: administrator ${administrator.emailAddress} is now ${email}.`);
console.log(`Sign in at ${adminOrigin}/dashboard with that verified email to open ${store}.`);
process.exit(0);
