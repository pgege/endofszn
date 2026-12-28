import { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import CssWorker from 'monaco-editor/language/css/css.worker?worker';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker?worker';

(self as unknown as { MonacoEnvironment: monaco.Environment }).MonacoEnvironment = {
    getWorker(_id: string, label: string) {
        if (label === 'css' || label === 'scss' || label === 'less') return new CssWorker();
        if (label === 'json') return new JsonWorker();
        return new EditorWorker();
    },
};

const SYNTAX_ONLY = {
    completionItems: false,
    hovers: false,
    documentSymbols: false,
    definitions: false,
    references: false,
    documentHighlights: false,
    rename: false,
    diagnostics: false,
    documentRangeFormattingEdits: false,
    signatureHelp: false,
    onTypeFormattingEdits: false,
    codeActions: false,
    inlayHints: false,
};
monaco.typescript.typescriptDefaults.setModeConfiguration(SYNTAX_ONLY);
monaco.typescript.javascriptDefaults.setModeConfiguration(SYNTAX_ONLY);
monaco.css.cssDefaults.setOptions({ validate: false });

loader.config({ monaco });

export { monaco };
