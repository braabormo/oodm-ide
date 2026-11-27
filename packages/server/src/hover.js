'use strict';

const { render } = require('oodm-cli');
const { METRIC_META, STATUS_META } = render;

// Unicode BiDi isolate helpers so Arabic text with embedded English/code
// renders cleanly inside VS Code's LTR hover box.
const RLI = '\u2067'; // Right-to-Left Isolate
const LRI = '\u2066'; // Left-to-Right Isolate
const PDI = '\u2069'; // Pop Directional Isolate
const RLM = '\u200F'; // Right-to-Left Mark

function ltr(text) {
    return `${LRI}${text}${PDI}`;
}

function rtlLine(text) {
    return `${RLM}${RLI}${text}${PDI}`;
}

function statusLabelOf(metricId, value, lang) {
    const meta = METRIC_META[metricId];
    if (!meta || value === null || value === undefined) {
        return lang === 'ar' ? STATUS_META.na.ar : STATUS_META.na.en;
    }
    const [status] = meta.eval(value);
    return lang === 'ar' ? STATUS_META[status].ar : STATUS_META[status].en;
}

function securityFixTip(msg, lang) {
    const m = String(msg || '').toLowerCase();
    const ar = lang === 'ar';
    if (m.includes('sql')) {
        return ar
            ? 'استخدم الاستعلامات المعلمية (Parameterized Queries) بدلاً من دمج المتغيرات داخل نص الاستعلام.'
            : 'Use parameterized queries / prepared statements instead of concatenating variables into SQL strings.';
    }
    if (m.includes('eval') || m.includes('function(') || m.includes('dynamic code')) {
        return ar
            ? 'استبدل eval بـ JSON.parse أو جدول دوال (Map) محدد مسبقاً.'
            : 'Replace eval / new Function with JSON.parse() or an explicit function dispatch map.';
    }
    if (m.includes('md5') || m.includes('sha1') || m.includes('weak hash')) {
        return ar
            ? 'استبدل MD5 و SHA1 بـ SHA-256 للتحقق من البيانات، أو bcrypt / Argon2 لكلمات المرور.'
            : 'Replace MD5/SHA1 with SHA-256 for integrity checks, or bcrypt/Argon2 for password hashing.';
    }
    if (m.includes('tls') || m.includes('ssl') || m.includes('certificate') || m.includes('verify')) {
        return ar
            ? 'لا تعطّل التحقق من شهادات TLS في الإنتاج؛ استخدم حزمة شهادات CA موثوقة.'
            : 'Keep TLS/SSL certificate verification enabled; configure a trusted CA bundle instead.';
    }
    if (m.includes('secret') || m.includes('password') || m.includes('token') || m.includes('api')) {
        return ar
            ? 'انقل المفاتيح السرية إلى متغيرات البيئة (.env أو Secret Manager) ولا تكتبها داخل الكود.'
            : 'Move secrets and API keys to environment variables (.env / Secret Manager) instead of hardcoding them.';
    }
    if (m.includes('xss') || m.includes('innerhtml') || m.includes('document.write')) {
        return ar
            ? 'استخدم textContent بدلاً من innerHTML، أو عقّم الـ HTML بمكتبة مثل DOMPurify.'
            : 'Use textContent instead of innerHTML, or sanitize HTML with DOMPurify to prevent XSS.';
    }
    if (m.includes('shell') || m.includes('command') || m.includes('exec') || m.includes('process')) {
        return ar
            ? 'مرّر الوسائط كمصفوفة (Array) مع تعطيل shell وتحقق من المدخلات قبل التنفيذ.'
            : 'Pass arguments as an array with shell disabled and validate inputs before execution.';
    }
    if (m.includes('deserializ') || m.includes('pickle') || m.includes('yaml') || m.includes('unserialize')) {
        return ar
            ? 'تجنب فك التسلسل غير الآمن؛ استخدم JSON أو yaml.safe_load.'
            : 'Avoid unsafe deserialization on untrusted input; use JSON or yaml.safe_load().';
    }
    return ar ? METRIC_META[14].tipBadAr : METRIC_META[14].tipBadEn;
}

function bugFixTip(msg, lang) {
    const m = String(msg || '').toLowerCase();
    const ar = lang === 'ar';
    if (m.includes('catch') || m.includes('swallowed') || m.includes('except')) {
        return ar
            ? 'سجّل الخطأ أو أعد رميه أو عالجه بشكل صريح بدلاً من ترك كتلة catch فارغة.'
            : 'Log the error, handle it explicitly, or rethrow instead of swallowing it in an empty catch block.';
    }
    if (m.includes('mutable default')) {
        return ar
            ? 'اجعل القيمة الافتراضية None وأنشئ القائمة أو القاموس داخل جسم الدالة.'
            : 'Use None as the default value and initialize the list/dict inside the function body.';
    }
    if (m.includes('none')) {
        return ar
            ? 'استبدل المقارنة == None بـ is None، و != None بـ is not None.'
            : 'Use identity checks (is None / is not None) instead of == None / != None.';
    }
    if (m.includes('unreachable')) {
        return ar
            ? 'احذف الأسطر التي لا يمكن الوصول إليها بعد return أو throw أو break.'
            : 'Remove unreachable statements after return/throw/break or fix the branch condition.';
    }
    return ar ? METRIC_META[6].tipBadAr : METRIC_META[6].tipBadEn;
}

function buildClassHover(cls, workspace, lang) {
    const ar = lang === 'ar';
    const cboSet = workspace.cbo[cls.key] || new Set();
    const cboVal = cboSet.size;
    const cboPeers = [...cboSet].sort();
    const lcomVal = workspace.lcomByClass[cls.key];
    const ditVal = workspace.dit[cls.key] ?? 0;
    const nocVal = workspace.noc[cls.key] ?? 0;

    const cboBad = cboVal > 6;
    const lcomBad = lcomVal !== null && lcomVal !== undefined && lcomVal > 5;
    const ditBad = ditVal > 4;
    const nocBad = nocVal > 6;

    const cboStatus = statusLabelOf(1, cboVal, lang);
    const lcomStatus = lcomVal !== null && lcomVal !== undefined ? statusLabelOf(2, lcomVal, lang) : (ar ? 'غير مطبّق' : 'N/A');

    const lines = [];
    if (ar) {
        lines.push(`#### ${rtlLine(`تحليل OODM للكلاس ${ltr('`' + cls.name + '`')}`)}`);
        lines.push('');
        lines.push('| المقياس | القيمة | الحالة | المستهدف |');
        lines.push('| :--- | :---: | :---: | :---: |');
        lines.push(`| الاقتران (${ltr('CBO')}) | **${cboVal}** | ${cboStatus} | <= 4 |`);
        lines.push(`| نقص التماسك (${ltr('LCOM')}) | **${lcomVal ?? 'N/A'}** | ${lcomStatus} | 0 - 1 |`);
        lines.push(`| عمق الوراثة (${ltr('DIT')}) | **${ditVal}** | ${statusLabelOf(7, ditVal, lang)} | 0 - 3 |`);
        lines.push(`| الأبناء المباشرون (${ltr('NOC')}) | **${nocVal}** | ${statusLabelOf(8, nocVal, lang)} | 0 - 4 |`);
        lines.push('');
        lines.push(rtlLine(`**ما يقيسه ${ltr('CBO')}:** ${METRIC_META[1].descAr}`));
        if (cboPeers.length > 0) {
            const peerList = cboPeers.slice(0, 8).map((p) => ltr('`' + p + '`')).join('، ');
            const more = cboPeers.length > 8 ? ` (+${cboPeers.length - 8})` : '';
            lines.push('');
            lines.push(rtlLine(`**الكلاسات المرتبطة:** ${peerList}${more}`));
        }
        if (cboBad) {
            lines.push('');
            lines.push(rtlLine(`**كيفية إصلاح ${ltr('CBO')}:** ${METRIC_META[1].tipBadAr}`));
        }
        if (lcomVal !== null && lcomVal !== undefined) {
            lines.push('');
            lines.push(rtlLine(`**ما يقيسه ${ltr('LCOM')}:** ${METRIC_META[2].descAr}`));
            if (lcomBad && cls.mfields) {
                const isolated = cls.methods
                    .filter((m) => m !== '__init__' && m !== '__new__' && !(cls.statics && cls.statics.has(m)))
                    .filter((m) => (cls.mfields.get(m)?.size || 0) === 0);
                if (isolated.length > 0) {
                    const list = isolated.slice(0, 6).map((m) => ltr('`' + m + '()`')).join('، ');
                    lines.push('');
                    lines.push(rtlLine(`**دوال لا تستخدم خصائص الكلاس:** ${list}`));
                }
                lines.push('');
                lines.push(rtlLine(`**كيفية إصلاح ${ltr('LCOM')}:** ${METRIC_META[2].tipBadAr}`));
            }
        }
        if (ditBad) {
            lines.push('');
            lines.push(rtlLine(`**كيفية إصلاح ${ltr('DIT')}:** ${METRIC_META[7].tipBadAr}`));
        }
        if (nocBad) {
            lines.push('');
            lines.push(rtlLine(`**كيفية إصلاح ${ltr('NOC')}:** ${METRIC_META[8].tipBadAr}`));
        }
        lines.push('');
        lines.push(rtlLine('*انقر على سطر المقاييس أعلى الكلاس لفتح دليل الإصلاح الكامل من اليمين لليسار.*'));
    } else {
        lines.push(`#### OODM Class Analysis: \`${cls.name}\``);
        lines.push('');
        lines.push('| Metric | Value | Status | Target |');
        lines.push('| :--- | :---: | :---: | :---: |');
        lines.push(`| Coupling (CBO) | **${cboVal}** | ${cboStatus} | <= 4 |`);
        lines.push(`| Cohesion (LCOM) | **${lcomVal ?? 'N/A'}** | ${lcomStatus} | 0 - 1 |`);
        lines.push(`| Inheritance Depth (DIT) | **${ditVal}** | ${statusLabelOf(7, ditVal, lang)} | 0 - 3 |`);
        lines.push(`| Direct Children (NOC) | **${nocVal}** | ${statusLabelOf(8, nocVal, lang)} | 0 - 4 |`);
        lines.push('');
        lines.push(`**What CBO measures:** ${METRIC_META[1].descEn}`);
        if (cboPeers.length > 0) {
            const peerList = cboPeers.slice(0, 8).map((p) => `\`${p}\``).join(', ');
            const more = cboPeers.length > 8 ? ` (+${cboPeers.length - 8})` : '';
            lines.push(`- **Coupled classes (${cboPeers.length}):** ${peerList}${more}`);
        }
        if (cboBad) {
            lines.push(`- **How to fix CBO:** ${METRIC_META[1].tipBadEn}`);
        }
        if (lcomVal !== null && lcomVal !== undefined) {
            lines.push('');
            lines.push(`**What LCOM measures:** ${METRIC_META[2].descEn}`);
            if (lcomBad && cls.mfields) {
                const isolated = cls.methods
                    .filter((m) => m !== '__init__' && m !== '__new__' && !(cls.statics && cls.statics.has(m)))
                    .filter((m) => (cls.mfields.get(m)?.size || 0) === 0);
                if (isolated.length > 0) {
                    const list = isolated.slice(0, 6).map((m) => `\`${m}()\``).join(', ');
                    lines.push(`- **Methods using no class fields:** ${list}`);
                }
                lines.push(`- **How to fix LCOM:** ${METRIC_META[2].tipBadEn}`);
            }
        }
        if (ditBad) lines.push(`- **How to fix DIT:** ${METRIC_META[7].tipBadEn}`);
        if (nocBad) lines.push(`- **How to fix NOC:** ${METRIC_META[8].tipBadEn}`);
        lines.push('');
        lines.push('*Click the CodeLens above the class to open the full Refactoring Guide.*');
    }

    return lines.join('\n');
}

function buildFunctionHover(fn, maxCc, lang) {
    const ar = lang === 'ar';
    const meta = METRIC_META[5];
    const isHigh = fn.cc > maxCc;
    const isMedium = fn.cc > 5 && !isHigh;
    const status = statusLabelOf(5, fn.cc, lang);

    if (ar) {
        return [
            `#### ${rtlLine(`التعقيد الدوري للدالة ${ltr('`' + fn.qual + '()`')}`)}`,
            '',
            rtlLine(`**القيمة:** ${ltr(`CC = ${fn.cc}`)} | **الحالة:** ${status} | **الحد المسموح:** ${ltr(`<= ${maxCc}`)}`),
            '',
            rtlLine(`**ما يقيسه:** ${meta.descAr}`),
            '',
            rtlLine(`**${isHigh || isMedium ? 'كيفية الإصلاح' : 'التوصية'}:** ${isHigh || isMedium ? meta.tipBadAr : meta.tipGoodAr}`)
        ].join('\n');
    }

    return [
        `#### Cyclomatic Complexity: \`${fn.qual}()\``,
        '',
        `**Value:** \`CC = ${fn.cc}\` | **Status:** ${status} | **Threshold:** \`<= ${maxCc}\``,
        '',
        `**What it measures:** ${meta.descEn}`,
        '',
        `**${isHigh || isMedium ? 'How to fix' : 'Note'}:** ${isHigh || isMedium ? meta.tipBadEn : meta.tipGoodEn}`
    ].join('\n');
}

function buildSecurityHover(findings, lang) {
    const ar = lang === 'ar';
    const meta = METRIC_META[14];
    const lines = [
        ar ? `#### ${rtlLine('تنبيه أمني — OODM')}` : '#### OODM Security Finding',
        '',
        ar ? rtlLine(`**ما يقيسه:** ${meta.descAr}`) : `**What it checks:** ${meta.descEn}`
    ];
    for (const s of findings) {
        const sev = s.severity === 'high'
            ? (ar ? '[خطورة عالية]' : '[High Severity]')
            : (ar ? '[خطورة متوسطة]' : '[Medium Severity]');
        lines.push('');
        if (ar) {
            lines.push(rtlLine(`**الخلل ${sev}:** ${ltr('`' + s.message + '`')}`));
            lines.push('');
            lines.push(rtlLine(`**كيفية الإصلاح:** ${securityFixTip(s.message, 'ar')}`));
        } else {
            lines.push(`**Issue ${sev}:** \`${s.message}\``);
            lines.push(`- **How to fix:** ${securityFixTip(s.message, 'en')}`);
        }
    }
    return lines.join('\n');
}

function buildBugHover(findings, lang) {
    const ar = lang === 'ar';
    const meta = METRIC_META[6];
    const lines = [
        ar ? `#### ${rtlLine('نمط خطأ محتمل — OODM')}` : '#### OODM Potential Bug Pattern',
        '',
        ar ? rtlLine(`**ما يقيسه:** ${meta.descAr}`) : `**What it checks:** ${meta.descEn}`
    ];
    for (const b of findings) {
        lines.push('');
        if (ar) {
            lines.push(rtlLine(`**الخلل:** ${ltr('`' + b.message + '`')}`));
            lines.push('');
            lines.push(rtlLine(`**كيفية الإصلاح:** ${bugFixTip(b.message, 'ar')}`));
        } else {
            lines.push(`**Issue:** \`${b.message}\``);
            lines.push(`- **How to fix:** ${bugFixTip(b.message, 'en')}`);
        }
    }
    return lines.join('\n');
}

function buildArchHover(violations, lang) {
    const ar = lang === 'ar';
    const meta = METRIC_META[13];
    const lines = [
        ar ? `#### ${rtlLine('انتهاك معماري للطبقات — OODM')}` : '#### OODM Architecture Layer Violation',
        '',
        ar ? rtlLine(`**ما يقيسه:** ${meta.descAr}`) : `**What it checks:** ${meta.descEn}`
    ];
    for (const v of violations) {
        const allowed = v.allowedLayers.length > 0
            ? v.allowedLayers.map((l) => (ar ? ltr('`' + l + '`') : `\`${l}\``)).join(ar ? '، ' : ', ')
            : (ar ? 'لا توجد طبقات خارجية مسموحة' : 'none');
        const targetInfo = v.targetClass
            ? `${v.targetClass} (${v.targetFile})`
            : v.targetFile;
        lines.push('');
        if (ar) {
            lines.push(rtlLine(`**أين الخلل:** الطبقة ${ltr('`' + v.fromLayer + '`')} تعتمد على الطبقة ${ltr('`' + v.toLayer + '`')} عبر ${ltr('`' + targetInfo + '`')}.`));
            lines.push('');
            lines.push(rtlLine(`**الطبقات المسموحة:** ${allowed}`));
        } else {
            lines.push(`- **Where:** Layer \`${v.fromLayer}\` depends on forbidden layer \`${v.toLayer}\` via \`${targetInfo}\`.`);
            lines.push(`- **Allowed layers for \`${v.fromLayer}\`:** ${allowed}`);
        }
    }
    lines.push('');
    lines.push(ar ? rtlLine(`**كيفية الإصلاح:** ${meta.tipBadAr}`) : `**How to fix:** ${meta.tipBadEn}`);
    return lines.join('\n');
}

function buildHoverMarkdown(line1Based, info, workspace, settings) {
    const lang = settings.reportLanguage === 'ar' ? 'ar' : 'en';
    const maxCc = settings.maxCyclomaticComplexity || 10;
    const sections = [];

    const archViols = workspace.getArchViolations(info.path).filter((v) => v.line === line1Based);
    if (archViols.length > 0) sections.push(buildArchHover(archViols, lang));

    const secHere = (info.sec || []).filter((s) => s.line === line1Based);
    if (secHere.length > 0) sections.push(buildSecurityHover(secHere, lang));

    const bugsHere = (info.bugs || []).filter((b) => b.line === line1Based);
    if (bugsHere.length > 0) sections.push(buildBugHover(bugsHere, lang));

    const clsHere = (info.classes || []).find((c) => c.line === line1Based);
    if (clsHere) sections.push(buildClassHover(clsHere, workspace, lang));

    const fnHere = (info.funcs || []).find((f) => f.line === line1Based);
    if (fnHere) sections.push(buildFunctionHover(fnHere, maxCc, lang));

    if (sections.length === 0) return null;
    return sections.join('\n\n---\n\n');
}

module.exports = {
    securityFixTip,
    bugFixTip,
    statusLabelOf,
    buildHoverMarkdown
};
