/**
 * Development behaviour (test payment methods, the local webhook secret, open CORS, plain cookies) only where it's
 * asked for by name: `APP_ENV=local` on a developer's machine, `ci` in CI. Anything else, a missing or misspelt value
 * included, runs as production, so a configuration slip can never switch test payments on.
 */
export const IS_DEV = process.env.APP_ENV === 'local' || process.env.APP_ENV === 'ci';
