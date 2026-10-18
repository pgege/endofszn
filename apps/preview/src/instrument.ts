export interface StudioLog {
  pending: number;
  errors: string[];
  failed: string[];
  thrown: string[];
  last: { errors: string[]; faults: string[] } | null;
  take(): { errors: string[]; failed: string[]; thrown: string[] };
}

const LIMIT = 50;
const PICTURE_HINT = "add it to Assets with importAssetFromUrl and show it through the kit's Picture or Image";

function push(list: string[], value: string) {
  if (list.length < LIMIT && !list.includes(value)) list.push(value);
}

export function instrument(basename: string, allowedOrigins: string[] = []): StudioLog {
  const origins = new Set([location.origin, ...allowedOrigins.map(origin => new URL(origin, location.href).origin)]);
  const pictures = new Set<string>();
  const log: StudioLog = {
    pending: 0,
    errors: [],
    failed: [],
    thrown: [],
    last: null,
    take() {
      for (const image of Array.from(document.images)) {
        const source = image.currentSrc || image.src;
        if (!/^https?:/.test(source) || origins.has(new URL(source).origin) || pictures.has(source)) continue;
        pictures.add(source);
        push(log.failed, `The picture ${source} is blocked on the live site, which only shows the store's own pictures: ${PICTURE_HINT}`);
      }
      const out = { errors: [...log.errors], failed: [...log.failed], thrown: [...log.thrown] };
      log.errors.length = 0;
      log.failed.length = 0;
      log.thrown.length = 0;
      return out;
    },
  };
  Object.defineProperty(window, '__studio', { value: log, configurable: true });
  const shown = (url: string) => url.replace(location.origin, '').replace(basename, '').replace(/\/_studio\/preview\/[^/]+\//, '/_studio/');
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? 'GET';
    const shopApi = /\/shop-api(\?|$)/.test(url);
    if (!url.includes('/_studio/') && !origins.has(new URL(url, location.href).origin)) {
      push(log.failed, `${method} ${url} is blocked on the live site, which only talks to its own address: reach store data through the kit's Shop API helpers`);
    }
    log.pending++;
    try {
      const response = await original(input, init);
      if (shopApi && response.ok) {
        void response
          .clone()
          .json()
          .then((body: { errors?: Array<{ message?: string }> }) => {
            if (body.errors?.length) push(log.failed, `The Shop API refused a query: ${body.errors[0].message ?? 'no reason given'}. Check it with search_schema and validate on the Shop API`);
          })
          .catch(() => undefined);
      }
      if (response.status >= 400 && !url.includes('/_studio/')) {
        push(log.failed, shopApi ? `The Shop API answered ${response.status} to ${method} ${shown(url)}: the store's data didn't load` : `${response.status} ${method} ${shown(url)}`);
      }
      return response;
    } catch (error) {
      if (!url.includes('/_studio/')) {
        const reason = error instanceof Error ? error.message : String(error);
        push(log.failed, shopApi ? `The Shop API didn't answer ${method} ${shown(url)}: ${reason}` : `failed ${method} ${shown(url)}: ${reason}`);
      }
      throw error;
    } finally {
      log.pending--;
    }
  };
  const error = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    push(log.errors, args.map(arg => (arg instanceof Error ? `${arg.name}: ${arg.message}` : typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' ').slice(0, 500));
    error(...args);
  };
  window.addEventListener('error', event => push(log.errors, String(event.error?.message ?? event.message).slice(0, 500)));
  window.addEventListener('unhandledrejection', event => push(log.errors, String(event.reason?.message ?? event.reason).slice(0, 500)));
  window.addEventListener(
    'error',
    event => {
      const target = event.target as HTMLElement | null;
      if (!target || target === (window as unknown as HTMLElement) || !('src' in target)) return;
      const source = String((target as HTMLImageElement).src);
      if (target.tagName === 'IMG') pictures.add(source);
      if (target.tagName !== 'IMG') push(log.failed, `failed to load ${shown(source)}`);
      else if (/\/media\//.test(source)) push(log.failed, `The picture ${shown(source)} didn't load: media didn't answer for it, so check the asset is still in Assets`);
      else if (origins.has(new URL(source, location.href).origin)) push(log.failed, `The picture ${shown(source)} didn't load: there's no such file. Photos come from Assets: ${PICTURE_HINT}`);
      else push(log.failed, `The picture ${source} didn't load, and the live site would block it anyway: ${PICTURE_HINT}`);
    },
    true,
  );
  return log;
}
