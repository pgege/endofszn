export type ParentMessage =
  | { type: 'edit-mode'; on: boolean }
  | { type: 'select-mode'; on: boolean }
  | { type: 'content'; values: unknown }
  | { type: 'navigate'; path: string }
  | { type: 'reload' };

const SOURCE = 'endofszn-preview';

export class Bridge {
  private readonly handlers = new Set<(message: ParentMessage) => void>();

  constructor(private readonly origins: string[]) {
    window.addEventListener('message', event => {
      if (!this.origins.includes(event.origin) || event.source !== window.parent) return;
      const data = event.data as { source?: string } & ParentMessage;
      if (data?.source !== 'endofszn-studio') return;
      for (const handler of this.handlers) handler(data);
    });
  }

  embedded(): boolean {
    return window.parent !== window;
  }

  onMessage(handler: (message: ParentMessage) => void) {
    this.handlers.add(handler);
  }

  post(type: string, data: Record<string, unknown> = {}) {
    if (!this.embedded()) return;
    for (const origin of this.origins) window.parent.postMessage({ source: SOURCE, type, ...data }, origin);
  }
}
