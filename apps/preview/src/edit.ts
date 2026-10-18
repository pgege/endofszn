import type { Bridge } from './bridge.ts';

const STYLE = `
body[data-studio-select] [data-studio-source]:hover { outline: 2px solid rgba(147, 51, 234, 0.75); outline-offset: 2px; cursor: crosshair; }
`;

function describe(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  return { rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, tag: element.tagName.toLowerCase(), text: (element.textContent ?? '').trim().slice(0, 200) };
}

export class EditMode {
  constructor(private readonly bridge: Bridge) {
    const style = document.createElement('style');
    style.textContent = STYLE;
    document.head.append(style);
    document.addEventListener('click', event => this.onClick(event), true);
  }

  setSelecting(on: boolean) {
    if (on) document.body.dataset.studioSelect = '';
    else delete document.body.dataset.studioSelect;
  }

  private onClick(event: MouseEvent) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || document.body.dataset.studioSelect === undefined) return;
    const element = target.closest<HTMLElement>('[data-studio-source]');
    if (!element) return;
    event.preventDefault();
    event.stopPropagation();
    this.bridge.post('select', { at: element.dataset.studioSource, ...describe(element) });
  }
}
