import { runMigrations } from '@vendure/core';
import { config } from './vendure-config';

/**
 * Applies pending database migrations and exits: the deploy runs it as a one-off task before the services roll out,
 * so the server and the worker can start together (the server still checks at start, and finds nothing to do).
 */
runMigrations(config)
    .then(() => process.exit(0))
    .catch(err => {
        console.error(err);
        process.exit(1);
    });
