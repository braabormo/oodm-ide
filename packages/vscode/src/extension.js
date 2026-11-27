'use strict';

const vscode = require('vscode');
const { LanguageClient, TransportKind } = require('vscode-languageclient/node');
const { analyze, render } = require('oodm-cli');
const { showGuidancePanel, refreshGuidancePanelIfOpen } = require('./guidancePanel');
const { OodmMetricsProvider, OodmHotspotsProvider } = require('./sidebarProvider');

let client;
let statusBarItem;

function formatStatusBarTooltip(summary) {
    const ar = summary.lang === 'ar';
    const md = new vscode.MarkdownString();
    md.isTrusted = true;

    md.appendMarkdown(
        ar
            ? `**OODM — \`${summary.rel}\`**\n\n`
            : `**OODM — \`${summary.rel}\`**\n\n`
    );

    if (summary.mi !== null) {
        md.appendMarkdown(
            ar
                ? `**مؤشر قابلية الصيانة (MI):** \`${summary.mi} / 100\` (${summary.statusLabel})\n\n`
                : `**Maintainability Index (MI):** \`${summary.mi} / 100\` (${summary.statusLabel})\n\n`
        );
        md.appendMarkdown(`${summary.miDesc}\n\n`);
    }

    md.appendMarkdown(
        ar
            ? `الكلاسات: \`${summary.classesCount}\` | الدوال: \`${summary.funcsCount}\`\n\n`
            : `Classes: \`${summary.classesCount}\` | Functions: \`${summary.funcsCount}\`\n\n`
    );
    md.appendMarkdown(
        ar
            ? `معمارية: \`${summary.archViolations}\` | أمان: \`${summary.highSec + summary.medSec}\` | أخطاء: \`${summary.bugsCount}\` | تعقيد: \`${summary.highCcCount}\`\n\n`
            : `Arch: \`${summary.archViolations}\` | Security: \`${summary.highSec + summary.medSec}\` | Bugs: \`${summary.bugsCount}\` | High CC: \`${summary.highCcCount}\`\n\n`
    );

    md.appendMarkdown(
        ar
            ? `[فتح التقرير الكامل](command:oodm.openDashboard) &nbsp;|&nbsp; [Switch to English](command:oodm.switchLanguage)`
            : `[Open Full Dashboard](command:oodm.openDashboard) &nbsp;|&nbsp; [التبديل إلى العربية](command:oodm.switchLanguage)`
    );

    return md;
}

async function updateStatusBar(editor) {
    if (!statusBarItem || !client) return;
    if (!editor || editor.document.uri.scheme !== 'file') {
        statusBarItem.hide();
        return;
    }

    try {
        const summary = await client.sendRequest('oodm/getFileSummary', {
            uri: editor.document.uri.toString()
        });
        if (!summary || summary.mi === null) {
            statusBarItem.hide();
            return;
        }

        const icon = summary.status === 'poor'
            ? '$(error)'
            : summary.status === 'acceptable'
                ? '$(warning)'
                : '$(graph)';

        const issueCount = summary.highSec + summary.archViolations + summary.bugsCount + summary.highCcCount;
        const issueBadge = issueCount > 0 ? ` | ${issueCount} issues` : '';
        statusBarItem.text = `${icon} OODM: MI ${summary.mi} (${summary.statusLabel})${issueBadge}`;
        statusBarItem.tooltip = formatStatusBarTooltip(summary);
        statusBarItem.show();
    } catch {
        statusBarItem.hide();
    }
}

function activate(context) {
    // 1. Start Language Server
    const serverModule = require.resolve('oodm-language-server');
    const serverOptions = {
        run: { module: serverModule, transport: TransportKind.ipc },
        debug: { module: serverModule, transport: TransportKind.ipc }
    };

    const archWatcher = vscode.workspace.createFileSystemWatcher('**/arch*.json');
    const srcWatcher = vscode.workspace.createFileSystemWatcher(
        '**/*.{py,java,cs,js,jsx,mjs,cjs,ts,tsx,mts,cts,cpp,cc,cxx,hpp,hh,hxx,h,c,dart,php,kt,kts,swift,go,rs,rb}'
    );
    context.subscriptions.push(archWatcher, srcWatcher);

    const clientOptions = {
        documentSelector: [
            'python', 'java', 'csharp', 'javascript', 'javascriptreact',
            'typescript', 'typescriptreact', 'cpp', 'c', 'dart',
            'php', 'kotlin', 'swift', 'go', 'rust', 'ruby'
        ].map((language) => ({ scheme: 'file', language })),
        synchronize: {
            configurationSection: 'oodm',
            fileEvents: [archWatcher, srcWatcher]
        }
    };

    client = new LanguageClient('oodmServer', 'OODM Language Server', serverOptions, clientOptions);

    // 2. Sidebar TreeViews (Project Metrics + Refactoring Hotspots)
    let clientReady = false;
    const getOverview = async () => {
        if (!clientReady || !client) return null;
        try {
            return await client.sendRequest('oodm/getWorkspaceOverview');
        } catch {
            return null;
        }
    };

    const metricsProvider = new OodmMetricsProvider(getOverview);
    const hotspotsProvider = new OodmHotspotsProvider(getOverview);

    context.subscriptions.push(
        vscode.window.registerTreeDataProvider('oodmMetricsView', metricsProvider),
        vscode.window.registerTreeDataProvider('oodmHotspotsView', hotspotsProvider)
    );

    // 3. Status Bar Item
    statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    statusBarItem.command = 'oodm.openDashboard';
    context.subscriptions.push(statusBarItem);

    client.start().then(() => {
        clientReady = true;
        client.onNotification('oodm/fileAnalyzed', (params) => {
            const active = vscode.window.activeTextEditor;
            if (active && params && active.document.uri.toString() === params.uri) {
                updateStatusBar(active);
            }
        });
        client.onNotification('oodm/workspaceUpdated', () => {
            metricsProvider.refresh();
            hotspotsProvider.refresh();
        });
        updateStatusBar(vscode.window.activeTextEditor);
        metricsProvider.refresh();
        hotspotsProvider.refresh();
    });

    context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor((editor) => {
            updateStatusBar(editor);
        })
    );

    // 4. Commands
    const switchLangCmd = vscode.commands.registerCommand('oodm.switchLanguage', async () => {
        const cfg = vscode.workspace.getConfiguration('oodm');
        const current = cfg.get('reportLanguage', 'en');
        const picked = await vscode.window.showQuickPick(
            [
                { label: 'English', description: current === 'en' ? '(Active)' : '', value: 'en' },
                { label: 'العربية (Arabic)', description: current === 'ar' ? '(مفعّلة)' : '', value: 'ar' }
            ],
            { placeHolder: 'Select OODM language / اختر لغة الإضافة' }
        );
        if (!picked) return;
        await cfg.update('reportLanguage', picked.value, vscode.ConfigurationTarget.Global);
        refreshGuidancePanelIfOpen();
        setTimeout(() => {
            updateStatusBar(vscode.window.activeTextEditor);
            metricsProvider.refresh();
            hotspotsProvider.refresh();
        }, 250);
    });

    const showGuidanceCmd = vscode.commands.registerCommand('oodm.showGuidance', (arg) => {
        // Supports both direct payload (from CodeLens / CodeAction) and TreeItem (from Sidebar context menu)
        const payload = arg && arg.payload ? arg.payload : arg;
        if (!payload) return;
        showGuidancePanel(payload);
    });

    const jumpCmd = vscode.commands.registerCommand('oodm.jumpToLocation', async (filePath, line, payload) => {
        if (!filePath) return;
        try {
            const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
            const editor = await vscode.window.showTextDocument(doc, { preview: false });
            const zeroLine = Math.max(0, (line || 1) - 1);
            const pos = new vscode.Position(zeroLine, 0);
            editor.selection = new vscode.Selection(pos, pos);
            editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
        } catch (err) {
            vscode.window.showErrorMessage(`OODM: Could not open file — ${err.message}`);
        }
    });

    const refreshSidebarCmd = vscode.commands.registerCommand('oodm.refreshSidebar', () => {
        metricsProvider.refresh();
        hotspotsProvider.refresh();
        updateStatusBar(vscode.window.activeTextEditor);
    });

    const openDashCmd = vscode.commands.registerCommand('oodm.openDashboard', async () => {
        const folder = vscode.workspace.workspaceFolders?.[0];
        if (!folder) {
            vscode.window.showWarningMessage('OODM: Open a project folder first.');
            return;
        }

        const cfg = vscode.workspace.getConfiguration('oodm');
        const checkDocstrings = cfg.get('checkDocstrings', true);

        await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: 'OODM: Analyzing project...' },
            async () => {
                try {
                    const rep = await analyze({
                        path: folder.uri.fsPath,
                        noDocstringCheck: !checkDocstrings,
                        includeTests: false,
                        archScore: null
                    });
                    if (!rep) {
                        vscode.window.showInformationMessage('OODM: No supported source files found.');
                        return;
                    }
                    const panel = vscode.window.createWebviewPanel(
                        'oodmDashboard',
                        'OODM Quality Dashboard',
                        vscode.ViewColumn.Beside,
                        { enableScripts: true }
                    );
                    panel.webview.html = render.renderHtml(rep);
                } catch (err) {
                    vscode.window.showErrorMessage(`OODM: Analysis failed — ${err.message}`);
                }
            }
        );
    });

    context.subscriptions.push(switchLangCmd, showGuidanceCmd, jumpCmd, refreshSidebarCmd, openDashCmd);
}

function deactivate() {
    return client ? client.stop() : undefined;
}

module.exports = { activate, deactivate };
