'use strict';

const vscode = require('vscode');
const { render } = require('oodm-cli');

const { METRIC_META, STATUS_META } = render;

let activePanel = null;
let lastPayload = null;

function esc(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function badgeClass(status) {
    if (status === 'excellent') return 'badge-good';
    if (status === 'good') return 'badge-info';
    if (status === 'acceptable') return 'badge-warn';
    if (status === 'poor') return 'badge-err';
    return 'badge-na';
}

function evalBadge(metricId, value, ar) {
    const meta = METRIC_META[metricId];
    if (!meta || value === null || value === undefined) {
        return { cls: 'badge-na', text: ar ? STATUS_META.na.ar : STATUS_META.na.en };
    }
    const [status] = meta.eval(value);
    return { cls: badgeClass(status), text: ar ? STATUS_META[status].ar : STATUS_META[status].en };
}

function renderClassSection(p, ar) {
    const cboB = evalBadge(1, p.cbo, ar);
    const lcomB = evalBadge(2, p.lcom, ar);
    const ditB = evalBadge(7, p.dit, ar);
    const nocB = evalBadge(8, p.noc, ar);

    const peersHtml = (p.peers && p.peers.length > 0)
        ? `<ul class="list">${p.peers.map((peer) =>
            `<li><code>${esc(peer.name)}</code>${peer.file ? ` <span class="muted">(${esc(peer.file)})</span>` : ''}</li>`
        ).join('')}</ul>`
        : `<p class="muted">${ar ? 'لا يرتبط بكلاسات أخرى داخل المشروع.' : 'No direct coupling to other project classes.'}</p>`;

    const isolatedHtml = (p.isolatedMethods && p.isolatedMethods.length > 0)
        ? `<div class="box">
            <h3>${ar ? 'دوال لا تستخدم أي خاصية من الكلاس (مرشّحة للنقل)' : 'Methods not using any class fields (extraction candidates)'}</h3>
            <p>${p.isolatedMethods.map((m) => `<code>${esc(m)}()</code>`).join(' &nbsp; ')}</p>
           </div>`
        : '';

    const exampleCode = `// Before: One class doing multiple unrelated responsibilities
class OrderManager {
  saveToDb() { /* DB logic */ }
  sendEmail() { /* Email logic */ }
  formatPdf() { /* PDF logic */ }
}

// After: Split into focused, cohesive classes + dependency injection
class OrderService {
  constructor(orderRepo, notifier) {
    this.orderRepo = orderRepo;
    this.notifier = notifier;
  }
  placeOrder(order) {
    this.orderRepo.save(order);
    this.notifier.sendConfirmation(order);
  }
}`;

    return `
      <div class="header-meta">
        <span>${ar ? 'الكلاس' : 'Class'}: <code>${esc(p.name)}</code></span>
        <span>${ar ? 'الموقع' : 'Location'}: <code>${esc(p.file)}:${esc(p.line)}</code></span>
        <span>${ar ? 'الدوال' : 'Methods'}: <strong>${esc(p.methodsCount)}</strong> · ${ar ? 'الخصائص' : 'Fields'}: <strong>${esc(p.fieldsCount)}</strong></span>
      </div>

      <table class="metrics-table">
        <thead>
          <tr>
            <th>${ar ? 'المقياس' : 'Metric'}</th>
            <th>${ar ? 'القيمة' : 'Value'}</th>
            <th>${ar ? 'الحالة' : 'Status'}</th>
            <th>${ar ? 'المستهدف' : 'Target'}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>${ar ? 'الاقتران بين الكائنات (CBO)' : 'Coupling Between Objects (CBO)'}</td>
            <td><strong>${esc(p.cbo)}</strong></td>
            <td><span class="badge ${cboB.cls}">${esc(cboB.text)}</span></td>
            <td>&lt;= 4</td>
          </tr>
          <tr>
            <td>${ar ? 'نقص التماسك (LCOM)' : 'Lack of Cohesion in Methods (LCOM)'}</td>
            <td><strong>${p.lcom !== null && p.lcom !== undefined ? esc(p.lcom) : 'N/A'}</strong></td>
            <td><span class="badge ${lcomB.cls}">${esc(lcomB.text)}</span></td>
            <td>0 - 1</td>
          </tr>
          <tr>
            <td>${ar ? 'عمق الوراثة (DIT)' : 'Depth of Inheritance Tree (DIT)'}</td>
            <td><strong>${esc(p.dit)}</strong></td>
            <td><span class="badge ${ditB.cls}">${esc(ditB.text)}</span></td>
            <td>0 - 3</td>
          </tr>
          <tr>
            <td>${ar ? 'الأبناء المباشرون (NOC)' : 'Number of Children (NOC)'}</td>
            <td><strong>${esc(p.noc)}</strong></td>
            <td><span class="badge ${nocB.cls}">${esc(nocB.text)}</span></td>
            <td>0 - 4</td>
          </tr>
        </tbody>
      </table>

      <div class="box">
        <h3>${ar ? 'ماذا تقيس هذه الأرقام؟' : 'What do these metrics measure?'}</h3>
        <p><strong>CBO:</strong> ${esc(ar ? METRIC_META[1].descAr : METRIC_META[1].descEn)}</p>
        <p><strong>LCOM:</strong> ${esc(ar ? METRIC_META[2].descAr : METRIC_META[2].descEn)}</p>
      </div>

      <div class="box">
        <h3>${ar ? `أين الخلل؟ الكلاسات المرتبطة (${p.peers ? p.peers.length : 0})` : `Where is the coupling? Coupled classes (${p.peers ? p.peers.length : 0})`}</h3>
        ${peersHtml}
      </div>

      ${isolatedHtml}

      <div class="box">
        <h3>${ar ? 'خطوات الإصلاح المقترحة' : 'Recommended Refactoring Steps'}</h3>
        <ol class="list">
          <li>${esc(ar ? METRIC_META[1].tipBadAr : METRIC_META[1].tipBadEn)}</li>
          <li>${esc(ar ? METRIC_META[2].tipBadAr : METRIC_META[2].tipBadEn)}</li>
        </ol>
        <pre dir="ltr"><code>${esc(exampleCode)}</code></pre>
      </div>
    `;
}

function renderFunctionSection(p, ar) {
    const ccB = evalBadge(5, p.cc, ar);
    const exampleCode = `// Before: Deeply nested conditions (High CC)
function processOrder(order) {
  if (order) {
    if (order.isPaid) {
      if (order.items.length > 0) {
        // main logic
      }
    }
  }
}

// After: Guard clauses (Early Returns) + extracted helpers
function processOrder(order) {
  if (!order || !order.isPaid || order.items.length === 0) return;
  fulfillItems(order.items);
}`;

    return `
      <div class="header-meta">
        <span>${ar ? 'الدالة' : 'Function'}: <code>${esc(p.name)}()</code></span>
        <span>${ar ? 'الموقع' : 'Location'}: <code>${esc(p.file)}:${esc(p.line)}</code></span>
      </div>

      <div class="stat-row">
        <div class="stat-card">
          <div class="stat-label">${ar ? 'التعقيد الدوري (CC)' : 'Cyclomatic Complexity (CC)'}</div>
          <div class="stat-val">${esc(p.cc)}</div>
          <span class="badge ${ccB.cls}">${esc(ccB.text)}</span>
        </div>
        <div class="stat-card">
          <div class="stat-label">${ar ? 'الحد الأقصى المسموح' : 'Configured Threshold'}</div>
          <div class="stat-val">&lt;= ${esc(p.maxCc || 10)}</div>
          <span class="muted">${ar ? 'قابل للتعديل من الإعدادات' : 'Configurable in settings'}</span>
        </div>
      </div>

      <div class="box">
        <h3>${ar ? 'ماذا يقيس التعقيد الدوري (CC)؟' : 'What does Cyclomatic Complexity measure?'}</h3>
        <p>${esc(ar ? METRIC_META[5].descAr : METRIC_META[5].descEn)}</p>
      </div>

      <div class="box">
        <h3>${ar ? 'كيفية تبسيط الدالة' : 'How to simplify this function'}</h3>
        <p>${esc(ar ? METRIC_META[5].tipBadAr : METRIC_META[5].tipBadEn)}</p>
        <pre dir="ltr"><code>${esc(exampleCode)}</code></pre>
      </div>
    `;
}

function renderArchitectureSection(p, ar) {
    const v = p.violation;
    const allowed = (v.allowedLayers && v.allowedLayers.length > 0)
        ? v.allowedLayers.map((l) => `<code>${esc(l)}</code>`).join(' , ')
        : `<span class="muted">${ar ? 'لا توجد طبقات خارجية مسموحة' : 'None'}</span>`;

    return `
      <div class="header-meta">
        <span>${ar ? 'الملف' : 'File'}: <code>${esc(v.file)}:${esc(v.line)}</code></span>
        <span class="badge badge-err">${ar ? 'انتهاك معماري' : 'Architecture Violation'}</span>
      </div>

      <div class="box">
        <h3>${ar ? 'أين الخلل؟' : 'Where is the violation?'}</h3>
        <p>${ar
            ? `الملف ينتمي إلى الطبقة <code>${esc(v.fromLayer)}</code> لكنه يعتمد مباشرة على الطبقة <code>${esc(v.toLayer)}</code> عبر <code>${esc(v.targetFile)}</code>${v.targetClass ? ` (الكلاس <code>${esc(v.targetClass)}</code>)` : ''}.`
            : `This file belongs to layer <code>${esc(v.fromLayer)}</code>, which is not allowed to depend on layer <code>${esc(v.toLayer)}</code> via <code>${esc(v.targetFile)}</code>${v.targetClass ? ` (class <code>${esc(v.targetClass)}</code>)` : ''}.`
        }</p>
        <p><strong>${ar ? 'الطبقات المسموح بالاعتماد عليها:' : 'Allowed target layers:'}</strong> ${allowed}</p>
      </div>

      <div class="box">
        <h3>${ar ? 'ماذا يقيس الامتثال المعماري؟' : 'What does Architectural Compliance measure?'}</h3>
        <p>${esc(ar ? METRIC_META[13].descAr : METRIC_META[13].descEn)}</p>
      </div>

      <div class="box">
        <h3>${ar ? 'كيفية الإصلاح' : 'How to fix'}</h3>
        <p>${esc(ar ? METRIC_META[13].tipBadAr : METRIC_META[13].tipBadEn)}</p>
      </div>
    `;
}

function renderFindingSection(p, ar) {
    const isSec = p.kind === 'security';
    const f = p.finding;
    const meta = isSec ? METRIC_META[14] : METRIC_META[6];
    const sevCls = isSec && f.severity === 'high' ? 'badge-err' : 'badge-warn';
    const sevText = isSec
        ? (f.severity === 'high' ? (ar ? 'خطورة عالية' : 'High Severity') : (ar ? 'خطورة متوسطة' : 'Medium Severity'))
        : (ar ? 'نمط خطأ محتمل' : 'Bug Pattern');

    return `
      <div class="header-meta">
        <span>${ar ? 'الموقع' : 'Location'}: <code>${esc(f.file)}:${esc(f.line)}</code></span>
        <span class="badge ${sevCls}">${esc(sevText)}</span>
      </div>

      <div class="box">
        <h3>${ar ? 'المشكلة المكتشفة' : 'Detected Issue'}</h3>
        <p><code>${esc(f.message)}</code></p>
      </div>

      <div class="box">
        <h3>${ar ? 'ماذا يقيس هذا الفحص؟' : 'What does this check measure?'}</h3>
        <p>${esc(ar ? meta.descAr : meta.descEn)}</p>
      </div>

      <div class="box">
        <h3>${ar ? 'كيفية الإصلاح' : 'How to fix'}</h3>
        <p>${esc(ar ? meta.tipBadAr : meta.tipBadEn)}</p>
      </div>
    `;
}

function buildHtml(payload, lang) {
    const ar = lang === 'ar';
    const dir = ar ? 'rtl' : 'ltr';
    let body = '';
    if (payload.kind === 'class') body = renderClassSection(payload, ar);
    else if (payload.kind === 'function') body = renderFunctionSection(payload, ar);
    else if (payload.kind === 'architecture') body = renderArchitectureSection(payload, ar);
    else body = renderFindingSection(payload, ar);

    return `<!DOCTYPE html>
<html lang="${lang}" dir="${dir}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style>
  body {
    font-family: var(--vscode-font-family), system-ui, -apple-system, sans-serif;
    font-size: var(--vscode-font-size, 13px);
    color: var(--vscode-foreground);
    background: var(--vscode-editor-background);
    padding: 16px 20px;
    line-height: 1.65;
    margin: 0;
  }
  .topbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    border-bottom: 1px solid var(--vscode-panel-border);
    padding-bottom: 12px;
    margin-bottom: 16px;
  }
  .topbar h2 { margin: 0; font-size: 16px; font-weight: 600; }
  .actions { display: flex; gap: 8px; }
  button {
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    border: 1px solid var(--vscode-panel-border);
    padding: 5px 10px;
    border-radius: 4px;
    cursor: pointer;
    font-size: 12px;
  }
  button:hover { background: var(--vscode-button-secondaryHoverBackground); }
  button.primary {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
    border-color: transparent;
  }
  button.primary:hover { background: var(--vscode-button-hoverBackground); }
  .header-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    align-items: center;
    margin-bottom: 16px;
    font-size: 12.5px;
  }
  .metrics-table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 16px;
  }
  .metrics-table th, .metrics-table td {
    border: 1px solid var(--vscode-panel-border);
    padding: 8px 10px;
    text-align: start;
  }
  .metrics-table th {
    background: var(--vscode-sideBar-background);
    font-weight: 600;
  }
  .stat-row { display: flex; gap: 12px; margin-bottom: 16px; flex-wrap: wrap; }
  .stat-card {
    flex: 1;
    min-width: 160px;
    border: 1px solid var(--vscode-panel-border);
    border-radius: 6px;
    padding: 12px 14px;
    background: var(--vscode-sideBar-background);
  }
  .stat-label { font-size: 12px; opacity: 0.85; }
  .stat-val { font-size: 22px; font-weight: 700; margin: 4px 0 6px; }
  .box {
    border: 1px solid var(--vscode-panel-border);
    border-radius: 6px;
    padding: 12px 14px;
    margin-bottom: 14px;
    background: var(--vscode-sideBar-background);
  }
  .box h3 { margin: 0 0 8px; font-size: 13.5px; font-weight: 600; }
  .box p { margin: 6px 0; }
  .list { margin: 6px 0; padding-inline-start: 20px; }
  .list li { margin: 4px 0; }
  code {
    font-family: var(--vscode-editor-font-family), Consolas, monospace;
    background: var(--vscode-textCodeBlock-background);
    padding: 1px 5px;
    border-radius: 3px;
    direction: ltr;
    unicode-bidi: embed;
  }
  pre {
    background: var(--vscode-textCodeBlock-background);
    border: 1px solid var(--vscode-panel-border);
    border-radius: 4px;
    padding: 10px 12px;
    overflow-x: auto;
    margin-top: 10px;
    text-align: left;
  }
  pre code { background: none; padding: 0; }
  .muted { opacity: 0.75; }
  .badge {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 10px;
    font-size: 11.5px;
    font-weight: 600;
  }
  .badge-good { background: rgba(46, 160, 67, 0.22); color: var(--vscode-testing-iconPassed, #3fb950); }
  .badge-info { background: rgba(56, 139, 253, 0.22); color: var(--vscode-textLink-foreground, #58a6ff); }
  .badge-warn { background: rgba(210, 153, 34, 0.22); color: var(--vscode-editorWarning-foreground, #d29922); }
  .badge-err  { background: rgba(248, 81, 73, 0.22);  color: var(--vscode-editorError-foreground, #f85149); }
  .badge-na   { background: rgba(140, 140, 140, 0.2); color: var(--vscode-foreground); }
</style>
</head>
<body>
  <div class="topbar">
    <h2>${ar ? 'دليل الإصلاح والشرح — OODM' : 'OODM Explanation & Refactoring Guide'}</h2>
    <div class="actions">
      <button onclick="send('switchLanguage')">${ar ? 'English' : 'العربية'}</button>
      <button class="primary" onclick="send('openDashboard')">${ar ? 'التقرير الكامل' : 'Full Dashboard'}</button>
    </div>
  </div>
  ${body}
  <script>
    const vscode = acquireVsCodeApi();
    function send(cmd) { vscode.postMessage({ command: cmd }); }
  </script>
</body>
</html>`;
}

function showGuidancePanel(payload) {
    lastPayload = payload;
    const cfg = vscode.workspace.getConfiguration('oodm');
    const lang = cfg.get('reportLanguage', 'en') === 'ar' ? 'ar' : 'en';

    if (!activePanel) {
        activePanel = vscode.window.createWebviewPanel(
            'oodmGuidance',
            lang === 'ar' ? 'OODM — دليل الإصلاح' : 'OODM — Refactoring Guide',
            vscode.ViewColumn.Beside,
            { enableScripts: true }
        );
        activePanel.onDidDispose(() => {
            activePanel = null;
        });
        activePanel.webview.onDidReceiveMessage((msg) => {
            if (msg.command === 'switchLanguage') {
                vscode.commands.executeCommand('oodm.switchLanguage');
            } else if (msg.command === 'openDashboard') {
                vscode.commands.executeCommand('oodm.openDashboard');
            }
        });
    } else {
        activePanel.reveal(vscode.ViewColumn.Beside);
    }

    activePanel.title = lang === 'ar' ? 'OODM — دليل الإصلاح' : 'OODM — Refactoring Guide';
    activePanel.webview.html = buildHtml(payload, lang);
}

function refreshGuidancePanelIfOpen() {
    if (activePanel && lastPayload) {
        showGuidancePanel(lastPayload);
    }
}

module.exports = {
    showGuidancePanel,
    refreshGuidancePanelIfOpen
};
