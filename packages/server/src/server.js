#!/usr/bin/env node
'use strict';

const path = require('path');
const {
    createConnection, TextDocuments, ProposedFeatures,
    TextDocumentSyncKind, DiagnosticSeverity, MarkupKind, FileChangeType, CodeActionKind
} = require('vscode-languageserver/node');
const { TextDocument } = require('vscode-languageserver-textdocument');
const { URI } = require('vscode-uri');
const { render, metrics } = require('oodm-cli');
const { OodmWorkspace } = require('./workspace');
const { buildHoverMarkdown, securityFixTip, bugFixTip } = require('./hover');

const { METRIC_META, STATUS_META } = render;

const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments(TextDocument);

let workspace = null;
const debounceTimers = new Map();

let settings = {
    enableCodeLens: true,
    maxCyclomaticComplexity: 10,
    checkDocstrings: true,
    reportLanguage: 'en',
    debounceMs: 400
};

function logError(context, err) {
    connection.console.error(`[OODM] ${context}: ${err && err.stack ? err.stack : err}`);
}

function lineRange(doc, line1Based) {
    const line = Math.max(0, Math.min((line1Based || 1) - 1, Math.max(0, doc.lineCount - 1)));
    const lineText = doc.getText({
        start: { line, character: 0 },
        end: { line: line + 1, character: 0 }
    }).replace(/\r?\n$/, '');
    const firstNonWs = lineText.search(/\S/);
    const startChar = firstNonWs >= 0 ? firstNonWs : 0;
    const endChar = Math.max(startChar + 1, lineText.length);
    return {
        start: { line, character: startChar },
        end: { line, character: endChar }
    };
}

connection.onInitialize((params) => {
    try {
        const rootUri = params.workspaceFolders?.[0]?.uri || params.rootUri;
        if (rootUri) {
            workspace = new OodmWorkspace(URI.parse(rootUri).fsPath, {
                checkDocstrings: settings.checkDocstrings
            });
        }
    } catch (err) {
        logError('onInitialize', err);
    }

    return {
        capabilities: {
            textDocumentSync: TextDocumentSyncKind.Incremental,
            codeLensProvider: { resolveProvider: false },
            hoverProvider: true,
            codeActionProvider: {
                codeActionKinds: [CodeActionKind.QuickFix]
            }
        }
    };
});

async function refreshSettings() {
    try {
        const cfg = await connection.workspace.getConfiguration('oodm');
        if (cfg && typeof cfg === 'object') {
            if (typeof cfg.enableCodeLens === 'boolean') settings.enableCodeLens = cfg.enableCodeLens;
            if (typeof cfg.maxCyclomaticComplexity === 'number' && cfg.maxCyclomaticComplexity >= 1) {
                settings.maxCyclomaticComplexity = cfg.maxCyclomaticComplexity;
            }
            if (typeof cfg.checkDocstrings === 'boolean') settings.checkDocstrings = cfg.checkDocstrings;
            if (cfg.reportLanguage === 'ar' || cfg.reportLanguage === 'en') {
                settings.reportLanguage = cfg.reportLanguage;
            }
            if (typeof cfg.debounceMs === 'number' && cfg.debounceMs >= 50) {
                settings.debounceMs = cfg.debounceMs;
            }
            if (workspace) workspace.setCheckDocstrings(settings.checkDocstrings);
        }
    } catch {
        // Client may not support workspace/configuration
    }
}

async function revalidateAllOpenDocuments() {
    for (const doc of documents.all()) {
        await validateDocument(doc);
    }
    try {
        await connection.languages.codeLens?.refresh?.();
    } catch {
        // ignore if client does not support codeLens refresh
    }
    connection.sendNotification('oodm/workspaceUpdated', {});
}

connection.onInitialized(async () => {
    try {
        await refreshSettings();
        if (workspace) {
            await workspace.indexProject((msg) => connection.console.error(msg));
            await revalidateAllOpenDocuments();
        }
    } catch (err) {
        logError('onInitialized', err);
    }
});

connection.onDidChangeConfiguration(async () => {
    try {
        await refreshSettings();
        await revalidateAllOpenDocuments();
    } catch (err) {
        logError('onDidChangeConfiguration', err);
    }
});

connection.onDidChangeWatchedFiles(async (params) => {
    if (!workspace) return;
    try {
        let archChanged = false;
        let filesChanged = false;
        const openUris = new Set(documents.all().map((d) => d.uri));

        for (const change of params.changes || []) {
            const fsPath = URI.parse(change.uri).fsPath;
            const base = path.basename(fsPath).toLowerCase();
            if (base.startsWith('arch') && base.endsWith('.json')) {
                archChanged = true;
                continue;
            }
            if (change.type === FileChangeType.Deleted) {
                workspace.removeDocument(fsPath);
                connection.sendDiagnostics({ uri: change.uri, diagnostics: [] });
                filesChanged = true;
            } else if (!openUris.has(change.uri)) {
                await workspace.reloadFileFromDisk(fsPath, (msg) => connection.console.error(msg));
                filesChanged = true;
            }
        }

        if (archChanged) {
            workspace.reloadArchitectureConfig((msg) => connection.console.error(msg));
        }
        if (archChanged || filesChanged) {
            await revalidateAllOpenDocuments();
        }
    } catch (err) {
        logError('onDidChangeWatchedFiles', err);
    }
});

documents.onDidOpen((event) => {
    validateDocument(event.document).catch((err) => logError('onDidOpen', err));
});

documents.onDidClose((event) => {
    const uri = event.document.uri;
    clearTimeout(debounceTimers.get(uri));
    debounceTimers.delete(uri);
});

documents.onDidChangeContent((change) => {
    const uri = change.document.uri;
    clearTimeout(debounceTimers.get(uri));
    debounceTimers.set(
        uri,
        setTimeout(() => {
            validateDocument(change.document).catch((err) => logError('validateDocument', err));
        }, settings.debounceMs)
    );
});

function classGuidancePayload(c, filePath) {
    const cboSet = workspace.cbo[c.key] || new Set();
    const peers = [...cboSet].sort().map((k) => ({
        name: k,
        file: workspace.classes[k] ? workspace.classes[k].rel : null
    }));
    const lcomVal = workspace.lcomByClass[c.key];
    const isolatedMethods = c.mfields
        ? c.methods
            .filter((m) => m !== '__init__' && m !== '__new__' && !(c.statics && c.statics.has(m)))
            .filter((m) => (c.mfields.get(m)?.size || 0) === 0)
        : [];
    return {
        kind: 'class',
        name: c.name,
        file: c.rel,
        filePath,
        line: c.line,
        cbo: cboSet.size,
        peers,
        lcom: lcomVal,
        dit: workspace.dit[c.key] ?? 0,
        noc: workspace.noc[c.key] ?? 0,
        methodsCount: c.methods ? c.methods.length : 0,
        fieldsCount: c.allFields ? c.allFields.size : 0,
        isolatedMethods
    };
}

function functionGuidancePayload(fn, filePath) {
    return {
        kind: 'function',
        name: fn.qual,
        file: fn.rel,
        filePath,
        line: fn.line,
        cc: fn.cc,
        maxCc: settings.maxCyclomaticComplexity
    };
}

async function validateDocument(doc) {
    if (!workspace) return;
    try {
        const filePath = URI.parse(doc.uri).fsPath;
        const info = await workspace.updateDocument(filePath, doc.getText());
        if (!info) return;

        const ar = settings.reportLanguage === 'ar';
        const maxCc = settings.maxCyclomaticComplexity;
        const diagnostics = [];

        // 1. Architecture Violations
        const archViols = workspace.getArchViolations(filePath);
        for (const v of archViols) {
            const allowed = v.allowedLayers.length > 0 ? v.allowedLayers.join(', ') : (ar ? 'لا يوجد' : 'none');
            diagnostics.push({
                severity: DiagnosticSeverity.Error,
                code: 'oodm-architecture',
                range: lineRange(doc, v.line),
                message: ar
                    ? `انتهاك معماري: الطبقة '${v.fromLayer}' تعتمد على '${v.toLayer}' (${v.targetFile}). الطبقات المسموحة: ${allowed}.`
                    : `Architecture violation: layer '${v.fromLayer}' cannot depend on '${v.toLayer}' (${v.targetFile}). Allowed: ${allowed}.`,
                source: 'oodm',
                data: { kind: 'architecture', violation: v, filePath }
            });
        }

        // 2. Security Issues
        for (const s of info.sec) {
            diagnostics.push({
                severity: s.severity === 'high' ? DiagnosticSeverity.Error : DiagnosticSeverity.Warning,
                code: 'oodm-security',
                range: lineRange(doc, s.line),
                message: ar
                    ? `تنبيه أمني: ${s.message} — الإصلاح: ${securityFixTip(s.message, 'ar')}`
                    : `Security: ${s.message} — Fix: ${securityFixTip(s.message, 'en')}`,
                source: 'oodm',
                data: { kind: 'security', finding: s, filePath }
            });
        }

        // 3. Bug Patterns
        for (const b of info.bugs) {
            diagnostics.push({
                severity: DiagnosticSeverity.Warning,
                code: 'oodm-bug',
                range: lineRange(doc, b.line),
                message: ar
                    ? `خطأ محتمل: ${b.message} — الإصلاح: ${bugFixTip(b.message, 'ar')}`
                    : `Bug pattern: ${b.message} — Fix: ${bugFixTip(b.message, 'en')}`,
                source: 'oodm',
                data: { kind: 'bug', finding: b, filePath }
            });
        }

        // 4. High Cyclomatic Complexity
        for (const fn of info.funcs) {
            if (fn.cc > maxCc) {
                diagnostics.push({
                    severity: fn.cc > maxCc * 1.5 ? DiagnosticSeverity.Error : DiagnosticSeverity.Warning,
                    code: 'oodm-complexity',
                    range: lineRange(doc, fn.line),
                    message: ar
                        ? `تعقيد مرتفع في الدالة '${fn.qual}': CC = ${fn.cc} (الحد المسموح <= ${maxCc}).`
                        : `High Cyclomatic Complexity in '${fn.qual}': CC = ${fn.cc} (target <= ${maxCc}).`,
                    source: 'oodm',
                    data: functionGuidancePayload(fn, filePath)
                });
            }
        }

        // 5. Class Design Warnings (High CBO / High LCOM)
        for (const c of info.classes) {
            const cboSet = workspace.cbo[c.key];
            const cboVal = cboSet ? cboSet.size : 0;
            const lcomVal = workspace.lcomByClass[c.key];
            const payload = classGuidancePayload(c, filePath);

            if (cboVal > 6) {
                const peers = [...cboSet].sort().slice(0, 4).join(', ');
                diagnostics.push({
                    severity: cboVal > 10 ? DiagnosticSeverity.Warning : DiagnosticSeverity.Information,
                    code: 'oodm-cbo',
                    range: lineRange(doc, c.line),
                    message: ar
                        ? `اقتران مرتفع (CBO = ${cboVal}) في الكلاس '${c.name}' مع: ${peers}${cboVal > 4 ? '...' : ''} (المستهدف <= 4).`
                        : `High coupling (CBO = ${cboVal}) in class '${c.name}' with: ${peers}${cboVal > 4 ? '...' : ''} (target <= 4).`,
                    source: 'oodm',
                    data: payload
                });
            }

            if (lcomVal !== null && lcomVal !== undefined && lcomVal > 5) {
                diagnostics.push({
                    severity: lcomVal > 15 ? DiagnosticSeverity.Warning : DiagnosticSeverity.Information,
                    code: 'oodm-lcom',
                    range: lineRange(doc, c.line),
                    message: ar
                        ? `ضعف التماسك (LCOM = ${lcomVal}) في الكلاس '${c.name}' (المستهدف 0 - 1).`
                        : `Low cohesion (LCOM = ${lcomVal}) in class '${c.name}' (target 0 - 1).`,
                    source: 'oodm',
                    data: payload
                });
            }
        }

        connection.sendDiagnostics({ uri: doc.uri, diagnostics });
        connection.sendNotification('oodm/fileAnalyzed', { uri: doc.uri });
        connection.sendNotification('oodm/workspaceUpdated', {});
    } catch (err) {
        logError('validateDocument', err);
    }
}

// Hover Provider
connection.onHover((params) => {
    try {
        if (!workspace) return null;
        const filePath = URI.parse(params.textDocument.uri).fsPath;
        const info = workspace.getFileInfo(filePath);
        if (!info) return null;

        const line1Based = params.position.line + 1;
        const md = buildHoverMarkdown(line1Based, info, workspace, settings);
        if (!md) return null;

        return {
            contents: {
                kind: MarkupKind.Markdown,
                value: md
            }
        };
    } catch (err) {
        logError('onHover', err);
        return null;
    }
});

// Code Actions (Quick Fixes & Refactoring Guide via Ctrl+.)
connection.onCodeAction((params) => {
    try {
        const doc = documents.get(params.textDocument.uri);
        if (!doc) return [];
        const ar = settings.reportLanguage === 'ar';
        const actions = [];

        const oodmDiags = (params.context.diagnostics || []).filter((d) => d.source === 'oodm');
        for (const diag of oodmDiags) {
            // Automatic safe fix: Python == None / != None -> is None / is not None
            if (diag.code === 'oodm-bug' && diag.data?.finding?.message?.includes('comparison to None')) {
                const lineText = doc.getText(diag.range);
                const fixed = lineText
                    .replace(/==\s*None\b/g, 'is None')
                    .replace(/!=\s*None\b/g, 'is not None')
                    .replace(/\bNone\s*==/g, 'None is')
                    .replace(/\bNone\s*!=/g, 'None is not');
                if (fixed !== lineText) {
                    actions.push({
                        title: ar ? 'OODM: استبدال المقارنة بـ is None / is not None' : 'OODM: Replace with is None / is not None',
                        kind: CodeActionKind.QuickFix,
                        diagnostics: [diag],
                        isPreferred: true,
                        edit: {
                            changes: {
                                [params.textDocument.uri]: [{ range: diag.range, newText: fixed }]
                            }
                        }
                    });
                }
            }

            if (diag.data) {
                actions.push({
                    title: ar ? 'OODM: عرض شرح المشكلة ودليل الإصلاح' : 'OODM: Explain Issue & Refactoring Guide',
                    kind: CodeActionKind.QuickFix,
                    diagnostics: [diag],
                    command: {
                        title: 'Show OODM Guidance',
                        command: 'oodm.showGuidance',
                        arguments: [diag.data]
                    }
                });
            }
        }

        if (oodmDiags.length > 0) {
            actions.push({
                title: ar ? 'OODM: فتح لوحة جودة المشروع الكاملة' : 'OODM: Open Full Quality Dashboard',
                kind: CodeActionKind.QuickFix,
                command: {
                    title: 'Open OODM Dashboard',
                    command: 'oodm.openDashboard'
                }
            });
        }

        return actions;
    } catch (err) {
        logError('onCodeAction', err);
        return [];
    }
});

// CodeLens above classes and complex functions (clean text, no emojis)
connection.onCodeLens((params) => {
    try {
        if (!workspace || !settings.enableCodeLens) return [];
        const filePath = URI.parse(params.textDocument.uri).fsPath;
        const info = workspace.getFileInfo(filePath);
        if (!info) return [];

        const lenses = [];
        const ar = settings.reportLanguage === 'ar';
        const maxCc = settings.maxCyclomaticComplexity;

        for (const c of info.classes) {
            const line = Math.max(0, c.line - 1);
            const cboVal = workspace.cbo[c.key]?.size ?? 0;
            const lcomVal = workspace.lcomByClass[c.key];
            const hasIssue = cboVal > 6 || (lcomVal !== null && lcomVal !== undefined && lcomVal > 5);
            const tag = hasIssue ? (ar ? '[يحتاج مراجعة]' : '[Review]') : (ar ? '[جيد]' : '[OK]');
            const lcomText = lcomVal !== null && lcomVal !== undefined ? ` | LCOM: ${lcomVal}` : '';
            const payload = classGuidancePayload(c, filePath);

            lenses.push({
                range: { start: { line, character: 0 }, end: { line, character: 0 } },
                command: {
                    title: `OODM ${tag} CBO: ${cboVal}${lcomText} | Methods: ${c.methods.length}`,
                    tooltip: ar ? 'انقر لفتح شرح المقاييس ودليل الإصلاح لهذا الكلاس' : 'Click to open metric explanation & refactoring guide for this class',
                    command: 'oodm.showGuidance',
                    arguments: [payload]
                }
            });
        }

        for (const fn of info.funcs) {
            if (fn.cc > 5) {
                const line = Math.max(0, fn.line - 1);
                const over = fn.cc > maxCc;
                const tag = over ? (ar ? '[تعقيد مرتفع]' : '[High CC]') : '[CC]';
                const payload = functionGuidancePayload(fn, filePath);

                lenses.push({
                    range: { start: { line, character: 0 }, end: { line, character: 0 } },
                    command: {
                        title: `OODM ${tag} CC: ${fn.cc} (<= ${maxCc})`,
                        tooltip: ar ? 'انقر لعرض كيفية تبسيط هذه الدالة' : 'Click to see how to simplify this function',
                        command: 'oodm.showGuidance',
                        arguments: [payload]
                    }
                });
            }
        }

        return lenses;
    } catch (err) {
        logError('onCodeLens', err);
        return [];
    }
});

// Status Bar file summary
connection.onRequest('oodm/getFileSummary', (params) => {
    try {
        if (!workspace || !params || !params.uri) return null;
        const filePath = URI.parse(params.uri).fsPath;
        const info = workspace.getFileInfo(filePath);
        if (!info) return null;

        const mi = workspace.getFileMaintainabilityIndex(filePath);
        const lang = settings.reportLanguage === 'ar' ? 'ar' : 'en';
        let status = 'na';
        let statusLabel = lang === 'ar' ? STATUS_META.na.ar : STATUS_META.na.en;
        if (mi !== null) {
            [status] = METRIC_META[4].eval(mi);
            statusLabel = lang === 'ar' ? STATUS_META[status].ar : STATUS_META[status].en;
        }

        const highSec = (info.sec || []).filter((s) => s.severity === 'high').length;
        const medSec = (info.sec || []).filter((s) => s.severity !== 'high').length;
        const bugsCount = (info.bugs || []).length;
        const archViolations = workspace.getArchViolations(filePath).length;
        const highCcCount = (info.funcs || []).filter((f) => f.cc > settings.maxCyclomaticComplexity).length;

        return {
            rel: info.rel,
            lang,
            mi: mi !== null ? Math.round(mi * 10) / 10 : null,
            status,
            statusLabel,
            miDesc: lang === 'ar' ? METRIC_META[4].descAr : METRIC_META[4].descEn,
            classesCount: (info.classes || []).length,
            funcsCount: (info.funcs || []).length,
            highSec,
            medSec,
            bugsCount,
            archViolations,
            highCcCount
        };
    } catch (err) {
        logError('oodm/getFileSummary', err);
        return null;
    }
});

// Sidebar Workspace Overview (Metrics Summary + Clickable Refactoring Hotspots)
connection.onRequest('oodm/getWorkspaceOverview', () => {
    try {
        if (!workspace) return null;
        const lang = settings.reportLanguage === 'ar' ? 'ar' : 'en';
        const ar = lang === 'ar';
        const allInfos = [...workspace.fileCache.values()];
        const classList = Object.values(workspace.classes);
        const maxCc = settings.maxCyclomaticComplexity;

        // Compute summary metrics
        const cboVals = classList.map((c) => workspace.cbo[c.key]?.size ?? 0);
        const avgCbo = cboVals.length ? cboVals.reduce((a, b) => a + b, 0) / cboVals.length : null;

        const lcomVals = classList.map((c) => workspace.lcomByClass[c.key]).filter((v) => v !== null && v !== undefined);
        const avgLcom = lcomVals.length ? lcomVals.reduce((a, b) => a + b, 0) / lcomVals.length : null;

        const allFuncs = allInfos.flatMap((fi) => fi.funcs || []);
        const avgCc = allFuncs.length ? allFuncs.reduce((a, f) => a + f.cc, 0) / allFuncs.length : null;

        const miVals = [];
        for (const fi of allInfos) {
            const ccSum = (fi.funcs || []).reduce((acc, f) => acc + f.cc, 0);
            const v = metrics.maintainabilityIndex(fi.stats, ccSum);
            if (v !== null) miVals.push(v);
        }
        const avgMi = miVals.length ? miVals.reduce((a, b) => a + b, 0) / miVals.length : null;

        const allSec = allInfos.flatMap((fi) => (fi.sec || []).map((s) => ({ ...s, filePath: fi.path })));
        const highSec = allSec.filter((s) => s.severity === 'high').length;
        const allBugs = allInfos.flatMap((fi) => (fi.bugs || []).map((b) => ({ ...b, filePath: fi.path })));
        const allArch = [...workspace.archViolationsByFile.values()].flat();

        const makeMetricRow = (id, labelEn, labelAr, val, display) => {
            let status = 'na';
            let statusLabel = ar ? STATUS_META.na.ar : STATUS_META.na.en;
            if (val !== null && val !== undefined && METRIC_META[id]) {
                [status] = METRIC_META[id].eval(val);
                statusLabel = ar ? STATUS_META[status].ar : STATUS_META[status].en;
            }
            return {
                id,
                label: ar ? labelAr : labelEn,
                value: val !== null && val !== undefined ? display : 'N/A',
                status,
                statusLabel,
                description: METRIC_META[id] ? (ar ? METRIC_META[id].descAr : METRIC_META[id].descEn) : ''
            };
        };

        const summaryRows = [
            makeMetricRow(4, 'Maintainability (MI)', 'قابلية الصيانة (MI)', avgMi, avgMi !== null ? `${avgMi.toFixed(1)}/100` : 'N/A'),
            makeMetricRow(1, 'Coupling (CBO)', 'الاقتران (CBO)', avgCbo, avgCbo !== null ? avgCbo.toFixed(2) : 'N/A'),
            makeMetricRow(2, 'Cohesion (LCOM)', 'نقص التماسك (LCOM)', avgLcom, avgLcom !== null ? avgLcom.toFixed(2) : 'N/A'),
            makeMetricRow(5, 'Complexity (CC)', 'التعقيد الدوري (CC)', avgCc, avgCc !== null ? avgCc.toFixed(2) : 'N/A'),
            makeMetricRow(14, 'High Security Issues', 'ثغرات أمنية عالية', highSec, String(highSec)),
            {
                id: 6,
                label: ar ? 'أنماط الأخطاء المحتملة' : 'Bug Patterns',
                value: String(allBugs.length),
                status: allBugs.length === 0 ? 'excellent' : allBugs.length <= 5 ? 'acceptable' : 'poor',
                statusLabel: allBugs.length === 0 ? (ar ? 'ممتاز' : 'Excellent') : (ar ? 'يحتاج مراجعة' : 'Review'),
                description: ar ? METRIC_META[6].descAr : METRIC_META[6].descEn
            },
            {
                id: 13,
                label: ar ? 'انتهاكات معمارية' : 'Architecture Violations',
                value: workspace.archConfig ? String(allArch.length) : 'N/A',
                status: !workspace.archConfig ? 'na' : allArch.length === 0 ? 'excellent' : 'poor',
                statusLabel: !workspace.archConfig ? (ar ? 'غير مفعّل' : 'No arch.json') : allArch.length === 0 ? (ar ? 'ممتاز' : 'Clean') : (ar ? 'انتهاك' : 'Violation'),
                description: ar ? METRIC_META[13].descAr : METRIC_META[13].descEn
            }
        ];

        // Build top hotspots (clickable jump to file:line)
        const hotspots = [];

        for (const v of allArch.slice(0, 10)) {
            const fp = path.join(workspace.rootDir, v.file);
            hotspots.push({
                severity: 'error',
                category: ar ? 'معمارية' : 'Architecture',
                label: `${v.fromLayer} -> ${v.toLayer}`,
                description: `${v.file}:${v.line}`,
                filePath: fp,
                line: v.line,
                payload: { kind: 'architecture', violation: v, filePath: fp }
            });
        }

        for (const s of allSec.slice(0, 10)) {
            hotspots.push({
                severity: s.severity === 'high' ? 'error' : 'warning',
                category: ar ? 'أمان' : 'Security',
                label: s.message,
                description: `${s.file}:${s.line}`,
                filePath: s.filePath,
                line: s.line,
                payload: { kind: 'security', finding: s, filePath: s.filePath }
            });
        }

        const complexFns = allInfos
            .flatMap((fi) => (fi.funcs || []).map((f) => ({ ...f, filePath: fi.path })))
            .filter((f) => f.cc > maxCc)
            .sort((a, b) => b.cc - a.cc)
            .slice(0, 10);
        for (const fn of complexFns) {
            hotspots.push({
                severity: fn.cc > maxCc * 1.5 ? 'error' : 'warning',
                category: ar ? 'تعقيد' : 'Complexity',
                label: `${fn.qual}() — CC: ${fn.cc}`,
                description: `${fn.rel}:${fn.line}`,
                filePath: fn.filePath,
                line: fn.line,
                payload: functionGuidancePayload(fn, fn.filePath)
            });
        }

        const badClasses = classList
            .map((c) => ({
                cls: c,
                cbo: workspace.cbo[c.key]?.size ?? 0,
                lcom: workspace.lcomByClass[c.key] ?? 0
            }))
            .filter((x) => x.cbo > 6 || x.lcom > 5)
            .sort((a, b) => (b.cbo + b.lcom) - (a.cbo + a.lcom))
            .slice(0, 10);
        for (const item of badClasses) {
            const fp = path.join(workspace.rootDir, item.cls.rel);
            hotspots.push({
                severity: (item.cbo > 10 || item.lcom > 15) ? 'warning' : 'info',
                category: ar ? 'تصميم' : 'Design',
                label: `${item.cls.name} — CBO: ${item.cbo} | LCOM: ${item.lcom}`,
                description: `${item.cls.rel}:${item.cls.line}`,
                filePath: fp,
                line: item.cls.line,
                payload: classGuidancePayload(item.cls, fp)
            });
        }

        return {
            lang,
            filesCount: allInfos.length,
            classesCount: classList.length,
            summaryRows,
            hotspots
        };
    } catch (err) {
        logError('oodm/getWorkspaceOverview', err);
        return null;
    }
});

documents.listen(connection);
connection.listen();
