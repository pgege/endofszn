export function studioGraph({ base = process.env.STUDIO_URL ?? 'http://localhost:3105', key = process.env.COMMERCE_INTERNAL_KEY ?? '' } = {}) {
  return async function graph(query, variables = {}, { store, actor } = {}) {
    const response = await fetch(`${base}/internal/studio/graphql`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-key': key,
        ...(store ? { 'x-studio-store': store } : {}),
        ...(actor ? { 'x-studio-principal': Buffer.from(JSON.stringify(actor)).toString('base64url') } : {}),
      },
      body: JSON.stringify({ query, variables }),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body) throw new Error(`The studio answered ${response.status}: ${JSON.stringify(body).slice(0, 300)}`);
    if (body.errors?.length) {
      const error = new Error(body.errors[0].message);
      error.code = body.errors[0].extensions?.code;
      throw error;
    }
    return { ...body.data, activity: body.extensions?.activity ?? [] };
  };
}
