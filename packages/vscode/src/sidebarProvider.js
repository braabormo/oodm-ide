'use strict';

const vscode = require('vscode');

function metricIcon(status) {
    if (status === 'excellent' || status === 'good') {
        return new vscode.ThemeIcon('pass', new vscode.ThemeColor('testing.iconPassed'));
    }
    if (status === 'acceptable') {
        return new vscode.ThemeIcon('warning', new vscode.ThemeColor('editorWarning.foreground'));
    }
    if (status === 'poor') {
        return new vscode.ThemeIcon('error', new vscode.ThemeColor('editorError.foreground'));
    }
    return new vscode.ThemeIcon('circle-outline');
}

function hotspotIcon(severity) {
    if (severity === 'error') {
        return new vscode.ThemeIcon('error', new vscode.ThemeColor('editorError.foreground'));
    }
    if (severity === 'warning') {
        return new vscode.ThemeIcon('warning', new vscode.ThemeColor('editorWarning.foreground'));
    }
    return new vscode.ThemeIcon('info', new vscode.ThemeColor('editorInfo.foreground'));
}

class OodmMetricsProvider {
    constructor(getOverview) {
        this.getOverview = getOverview;
        this._onDidChangeTreeData = new vscode.EventEmitter();
        this.onDidChangeTreeData = this._onDidChangeTreeData.event;
    }

    refresh() {
        this._onDidChangeTreeData.fire();
    }

    getTreeItem(element) {
        return element;
    }

    async getChildren() {
        const overview = await this.getOverview();
        if (!overview) {
            const empty = new vscode.TreeItem('Open a supported project to see OODM metrics.');
            empty.iconPath = new vscode.ThemeIcon('info');
            return [empty];
        }

        const ar = overview.lang === 'ar';
        const items = [];

        const header = new vscode.TreeItem(
            ar ? `الملفات: ${overview.filesCount} | الكلاسات: ${overview.classesCount}` : `Files: ${overview.filesCount} | Classes: ${overview.classesCount}`
        );
        header.iconPath = new vscode.ThemeIcon('folder-opened');
        items.push(header);

        for (const row of overview.summaryRows || []) {
            const item = new vscode.TreeItem(row.label, vscode.TreeItemCollapsibleState.None);
            item.description = `${row.value}  (${row.statusLabel})`;
            item.tooltip = row.description;
            item.iconPath = metricIcon(row.status);
            item.command = {
                command: 'oodm.openDashboard',
                title: 'Open OODM Dashboard'
            };
            items.push(item);
        }

        return items;
    }
}

class OodmHotspotsProvider {
    constructor(getOverview) {
        this.getOverview = getOverview;
        this._onDidChangeTreeData = new vscode.EventEmitter();
        this.onDidChangeTreeData = this._onDidChangeTreeData.event;
    }

    refresh() {
        this._onDidChangeTreeData.fire();
    }

    getTreeItem(element) {
        return element;
    }

    async getChildren() {
        const overview = await this.getOverview();
        if (!overview) return [];
        const ar = overview.lang === 'ar';

        if (!overview.hotspots || overview.hotspots.length === 0) {
            const clean = new vscode.TreeItem(ar ? 'لا توجد مشاكل حرجة حالياً' : 'No refactoring hotspots detected');
            clean.iconPath = new vscode.ThemeIcon('pass', new vscode.ThemeColor('testing.iconPassed'));
            return [clean];
        }

        return overview.hotspots.map((h) => {
            const item = new vscode.TreeItem(`[${h.category}] ${h.label}`, vscode.TreeItemCollapsibleState.None);
            item.description = h.description;
            item.tooltip = ar
                ? `${h.label}\n${h.description}\nانقر للانتقال إلى السطر`
                : `${h.label}\n${h.description}\nClick to jump to line`;
            item.iconPath = hotspotIcon(h.severity);
            item.contextValue = 'oodmHotspot';
            item.payload = h.payload;
            item.command = {
                command: 'oodm.jumpToLocation',
                title: 'Jump to Hotspot',
                arguments: [h.filePath, h.line, h.payload]
            };
            return item;
        });
    }
}

module.exports = {
    OodmMetricsProvider,
    OodmHotspotsProvider
};
