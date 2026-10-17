export const errorMessage = (err: unknown, fallback: string) =>
    (err instanceof Error ? err.message.replace(/^GraphQL Request Error: /, '') : '') || fallback;
