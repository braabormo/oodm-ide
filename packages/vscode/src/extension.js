'use strict';

const path = require('path');
const vscode = require('vscode');
const { LanguageClient, TransportKind } = require('vscode-languageclient/node');
const { analyze, render } = require('oodm-cli');

let client;

function activate(context) {
    // 1. تشغيل الـ Language Server
    const serverModule = require.resolve('oodm-language-server');
    const serverOptions = {
        run: { module: serverModule, transport: TransportKind.ipc },
        debug: { module: serverModule, transport: TransportKind.ipc }
    };

    const clientOptions = {
        // دعم اللغات الـ 15 تلقائياً
        documentSelector: [
            'python', 'java', 'csharp', 'javascript', 'javascriptreact',
            'typescript', 'typescriptreact', 'cpp', 'c', 'dart',
            'php', 'kotlin', 'swift', 'go', 'rust', 'ruby'
        ].map((language) => ({ scheme: 'file', language }))
    };

    client = new LanguageClient('oodmServer', 'OODM Language Server', serverOptions, clientOptions);
    client.start();

    // 2. تسجيل أمر فتح التقرير التفاعلي داخل VS Code Webview
    const openDashCmd = vscode.commands.registerCommand('oodm.openDashboard', async () => {
        const folder = vscode.workspace.workspaceFolders?.[0];
        if (!folder) {
            vscode.window.showWarningMessage('OODM: Open a project folder first.');
            return;
        }

        await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: 'OODM: Analyzing project...' },
            async () => {
                const rep = await analyze({ path: folder.uri.fsPath, noDocstringCheck: false, includeTests: false, archScore: null });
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
            }
        );
    });

    context.subscriptions.push(openDashCmd);
}

function deactivate() {
    return client ? client.stop() : undefined;
}

module.exports = { activate, deactivate };