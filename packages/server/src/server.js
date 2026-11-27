#!/usr/bin/env node
'use strict';

const {
    createConnection, TextDocuments, ProposedFeatures,
    TextDocumentSyncKind, DiagnosticSeverity
} = require('vscode-languageserver/node');
const { TextDocument } = require('vscode-languageserver-textdocument');
const { URI } = require('vscode-uri');
const { OodmWorkspace } = require('./workspace');

const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments(TextDocument);

let workspace = null;
const debounceTimers = new Map();

connection.onInitialize((params) => {
    const rootUri = params.workspaceFolders?.[0]?.uri || params.rootUri;
    if (rootUri) {
        workspace = new OodmWorkspace(URI.parse(rootUri).fsPath);
    }
    return {
        capabilities: {
            textDocumentSync: TextDocumentSyncKind.Incremental,
            codeLensProvider: { resolveProvider: false }
        }
    };
});

connection.onInitialized(async () => {
    if (workspace) {
        await workspace.indexProject();
        // بعد انتهاء الفهرسة، أرسل التشخيصات لكل الملفات المفتوحة
        for (const doc of documents.all()) {
            await validateDocument(doc);
        }
        connection.languages.codeLens?.refresh?.();
    }
});

// تحليل لحظي مع Debounce 400ms حتى لا يرهق المعالج أثناء الكتابة السريعة
documents.onDidChangeContent((change) => {
    const uri = change.document.uri;
    clearTimeout(debounceTimers.get(uri));
    debounceTimers.set(uri, setTimeout(() => validateDocument(change.document), 400));
});

async function validateDocument(doc) {
    if (!workspace) return;
    const filePath = URI.parse(doc.uri).fsPath;
    const info = await workspace.updateDocument(filePath, doc.getText());
    if (!info) return;

    const diagnostics = [];

    // 1. الثغرات الأمنية (خطوط حمراء / صفراء)
    for (const s of info.sec) {
        const line = Math.max(0, s.line - 1);
        diagnostics.push({
            severity: s.severity === 'high' ? DiagnosticSeverity.Error : DiagnosticSeverity.Warning,
            range: { start: { line, character: 0 }, end: { line, character: 120 } },
            message: `[OODM Security] ${s.message}`,
            source: 'oodm'
        });
    }

    // 2. أنماط الأخطاء (Bug Patterns)
    for (const b of info.bugs) {
        const line = Math.max(0, b.line - 1);
        diagnostics.push({
            severity: DiagnosticSeverity.Warning,
            range: { start: { line, character: 0 }, end: { line, character: 120 } },
            message: `[OODM Bug] ${b.message}`,
            source: 'oodm'
        });
    }

    // 3. الدوال عالية التعقيد (CC > 10)
    for (const fn of info.funcs) {
        if (fn.cc > 10) {
            const line = Math.max(0, fn.line - 1);
            diagnostics.push({
                severity: DiagnosticSeverity.Warning,
                range: { start: { line, character: 0 }, end: { line, character: 120 } },
                message: `[OODM Complexity] Function '${fn.qual}' has high Cyclomatic Complexity (CC = ${fn.cc}, target ≤ 10)`,
                source: 'oodm'
            });
        }
    }

    connection.sendDiagnostics({ uri: doc.uri, diagnostics });
}

// عرض المقاييس مباشرة فوق كل كلاس ودالة (CodeLens)
connection.onCodeLens((params) => {
    if (!workspace) return [];
    const filePath = URI.parse(params.textDocument.uri).fsPath;
    const info = workspace.getFileInfo(filePath);
    if (!info) return [];

    const lenses = [];

    for (const c of info.classes) {
        const line = Math.max(0, c.line - 1);
        const cboVal = workspace.cbo[c.key]?.size ?? 0;
        const lcomVal = workspace.lcomByClass[c.key];
        const status = (cboVal > 6 || (lcomVal !== null && lcomVal > 5)) ? '⚠️' : '✓';
        const lcomText = lcomVal !== null ? ` | LCOM: ${lcomVal}` : '';

        lenses.push({
            range: { start: { line, character: 0 }, end: { line, character: 0 } },
            command: {
                title: `${status} OODM — CBO: ${cboVal}${lcomText} | Methods: ${c.methods.length}`,
                command: 'oodm.openDashboard'
            }
        });
    }

    return lenses;
});

documents.listen(connection);
connection.listen();