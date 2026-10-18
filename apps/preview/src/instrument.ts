export interface StudioLog {
  pending: number;
  errors: string[];
  failed: string[];
}

const LIMIT = 50;

function push(list: string[], value: string) {
  if (list.length < LIMIT && !list.includes(value)) list.push(value);
}

export function instrument(basename: string): StudioLog {
  const log: StudioLog = { pending: 0, errors: [], failed: [] };
  Object.defineProperty(window, '__studio', { value: log, configurable: true });
  const shown = (url: string) => url.replace(location.origin, '').replace(basename, '').replace(/\/_studio\/preview\/[^/]+\//, '/_studio/');
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    log.pending++;
    try {
      const response = await original(input, init);
      if (response.status >= 400 && !url.includes('/_studio/')) push(log.failed, `${response.status} ${init?.method ?? 'GET'} ${shown(url)}`);
      return response;
    } catch (error) {
      if (!url.includes('/_studio/')) push(log.failed, `failed ${init?.method ?? 'GET'} ${shown(url)}: ${error instanceof Error ? error.message : String(error)}`);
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
      if (target && target !== (window as unknown as HTMLElement) && 'src' in target) push(log.failed, `failed to load ${shown(String((target as HTMLImageElement).src))}`);
    },
    true,
  );
  return log;
}
