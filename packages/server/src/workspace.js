'use strict';

const path = require('path');
const { parsers, analyzers, metrics } = require('oodm-cli');

class OodmWorkspace {
    constructor(rootDir) {
        this.rootDir = rootDir;
        this.fileCache = new Map(); // relPath -> fileInfo
        this.classes = {};
        this.cbo = {};
        this.lcomByClass = {};
    }

    // مسح أولي للمشروع مرة واحدة عند فتح الـ IDE
    async indexProject() {
        const files = parsers.collectFiles(this.rootDir)
            .filter((f) => !parsers.isTestPath(f, this.rootDir));

        for (const fp of files) {
            const lang = parsers.langOf(fp);
            const parser = await parsers.getParser(lang);
            if (!parser) continue;
            const res = analyzers.analyzeFile(fp, this.rootDir, lang, parser, true);
            if (res.info) this.fileCache.set(res.info.rel, res.info);
        }
        this.recomputeDesignMetrics();
    }

    // تحديث ملف واحد فقط من الذاكرة (أقل من 5 ملي ثانية!)
    async updateDocument(filePath, text) {
        const lang = parsers.langOf(filePath);
        if (!lang) return null;
        const parser = await parsers.getParser(lang);
        if (!parser) return null;

        const rel = parsers.toPosix(path.relative(this.rootDir, filePath));
        const res = analyzers.analyzeSource(text, rel, lang, parser, true, filePath);
        if (res.info) {
            this.fileCache.set(rel, res.info);
            this.recomputeDesignMetrics();
            return res.info;
        }
        return null;
    }

    recomputeDesignMetrics() {
        const allInfos = [...this.fileCache.values()];
        this.classes = analyzers.buildClasses(allInfos);
        this.cbo = metrics.cboMap(this.classes);
        this.lcomByClass = {};
        for (const [k, c] of Object.entries(this.classes)) {
            this.lcomByClass[k] = metrics.lcom(c);
        }
    }

    getFileInfo(filePath) {
        const rel = parsers.toPosix(path.relative(this.rootDir, filePath));
        return this.fileCache.get(rel) || null;
    }
}

module.exports = { OodmWorkspace };