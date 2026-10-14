#!/usr/bin/env node
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const base = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const [code = 'northside', email = 'shopper@example.com'] = process.argv.slice(2);

const res = await fetch(`${base}/api/commerce/storefront?store=${code}`);
if (!res.ok) {
    console.error(`Unknown store ${code}`);
    process.exit(1);
}
const store = await res.json();
const { token, result, errors } = await signInWithTestIssuer({ channelToken: store.token, email });
if (!token || result?.__typename !== 'CurrentUser') {
    console.error(JSON.stringify(result ?? errors));
    process.exit(1);
}
console.log(token);
process.exit(0);
