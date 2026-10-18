import type { Bridge } from './bridge.ts';

const STYLE = `
body[data-studio-edit] [data-content-field] { outline: 1.5px dashed rgba(37, 99, 235, 0.65); outline-offset: 3px; cursor: pointer; }
body[data-studio-edit] [data-content-field]:hover { outline-style: solid; }
body[data-studio-edit] [data-content-field][contenteditable] { outline: 2px solid rgb(37, 99, 235); cursor: text; }
body[data-studio-select] [data-studio-source]:hover { outline: 2px solid rgba(147, 51, 234, 0.75); outline-offset: 2px; cursor: crosshair; }
`;

function describe(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  return { rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, tag: element.tagName.toLowerCase(), text: (element.textContent ?? '').trim().slice(0, 200) };
}

export class EditMode {
  private editing: { element: HTMLElement; field: string; original: string } | null = null;
  private pendingContent: unknown = undefined;
  private timer: number | undefined;

  constructor(
    private readonly bridge: Bridge,
    private readonly applyContent: (values: unknown) => void,
  ) {
    const style = document.createElement('style');
    style.textContent = STYLE;
    document.head.append(style);
    document.addEventListener('click', event => this.onClick(event), true);
  }

  setEditing(on: boolean) {
    if (on) document.body.dataset.studioEdit = '';
    else {
      delete document.body.dataset.studioEdit;
      this.finish(true);
    }
  }

  setSelecting(on: boolean) {
    if (on) document.body.dataset.studioSelect = '';
    else delete document.body.dataset.studioSelect;
  }

  content(values: unknown) {
    if (this.editing) this.pendingContent = values;
    else this.applyContent(values);
  }

  private onClick(event: MouseEvent) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const body = document.body.dataset;
    if (body.studioSelect !== undefined) {
      const element = target.closest<HTMLElement>('[data-studio-source]');
      if (!element) return;
      event.preventDefault();
      event.stopPropagation();
      this.bridge.post('select', { source: element.dataset.studioSource, ...describe(element) });
      return;
    }
    if (body.studioEdit === undefined) return;
    const element = target.closest<HTMLElement>('[data-content-field]');
    if (!element) {
      const coded = target.closest<HTMLElement>('[data-studio-source]');
      if (coded) {
        event.preventDefault();
        event.stopPropagation();
        this.bridge.post('select', { source: coded.dataset.studioSource, editable: false, ...describe(coded) });
      }
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const field = element.dataset.contentField!;
    const kind = element.dataset.contentKind;
    if (kind === 'text' || kind === 'longText') this.begin(element, field, kind, event);
    else this.bridge.post('content-pick', { field, kind, source: element.dataset.studioSource ?? null, href: element.getAttribute('href'), ...describe(element) });
  }

  private begin(element: HTMLElement, field: string, kind: string, event: MouseEvent) {
    if (this.editing?.element === element) return;
    this.finish(false);
    this.editing = { element, field, original: element.textContent ?? '' };
    element.setAttribute('contenteditable', 'plaintext-only');
    element.focus();
    const atClick = document.caretRangeFromPoint?.(event.clientX, event.clientY);
    const range = atClick && element.contains(atClick.startContainer) ? atClick : document.createRange();
    if (range !== atClick) range.selectNodeContents(element);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    const send = (done: boolean) => this.bridge.post('content-edit', { field, value: element.textContent ?? '', done });
    element.oninput = () => {
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => send(false), 250);
    };
    element.onkeydown = keyboard => {
      if (keyboard.key === 'Escape') {
        element.textContent = this.editing?.original ?? '';
        this.finish(true);
      } else if (keyboard.key === 'Enter' && kind === 'text') {
        keyboard.preventDefault();
        this.finish(false);
      }
    };
    element.onblur = () => this.finish(false);
  }

  private finish(cancelled: boolean) {
    const current = this.editing;
    if (!current) return;
    this.editing = null;
    window.clearTimeout(this.timer);
    current.element.removeAttribute('contenteditable');
    current.element.oninput = current.element.onkeydown = current.element.onblur = null;
    if (!cancelled) this.bridge.post('content-edit', { field: current.field, value: current.element.textContent ?? '', done: true });
    if (this.pendingContent !== undefined) {
      this.applyContent(this.pendingContent);
      this.pendingContent = undefined;
    }
  }
}
