'use strict';

const fs = require('fs');
const path = require('path');
const { parsers, analyzers, metrics, diagrams } = require('oodm-cli');

class OodmWorkspace {
    constructor(rootDir, options = {}) {
        this.rootDir = rootDir;
        this.checkDocstrings = options.checkDocstrings !== false;
        this.fileCache = new Map(); // relPath -> fileInfo (non-test source files)
        this.transientCache = new Map(); // relPath -> fileInfo (test files, excluded from design metrics)
        this.classes = {};
        this.cbo = {};
        this.lcomByClass = {};
        this.dit = {};
        this.noc = {};
        this.archFile = null;
        this.archConfig = null;
        this.archViolationsByFile = new Map(); // relPath -> Array<violation>
    }

    setCheckDocstrings(val) {
        this.checkDocstrings = !!val;
    }

    reloadArchitectureConfig(logger) {
        try {
            const archFiles = diagrams.findInputs(this.rootDir, ['arch*.json']);
            if (archFiles.length > 0) {
                this.archFile = archFiles[0];
                let raw = fs.readFileSync(this.archFile, 'utf8');
                if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
                this.archConfig = JSON.parse(raw);
            } else {
                this.archFile = null;
                this.archConfig = null;
            }
        } catch (err) {
            this.archConfig = null;
            if (logger) logger(`[OODM] Failed to parse architecture config: ${err.message}`);
        }
        this.recomputeArchitecture();
    }

    // مسح أولي للمشروع مرة واحدة عند فتح الـ IDE
    async indexProject(logger) {
        this.fileCache.clear();
        const files = parsers.collectFiles(this.rootDir)
            .filter((f) => !parsers.isTestPath(f, this.rootDir));

        for (const fp of files) {
            try {
                const lang = parsers.langOf(fp);
                const parser = await parsers.getParser(lang);
                if (!parser) continue;
                const res = analyzers.analyzeFile(fp, this.rootDir, lang, parser, this.checkDocstrings);
                if (res.info) this.fileCache.set(res.info.rel, res.info);
            } catch (err) {
                if (logger) logger(`[OODM] Failed to index ${fp}: ${err.message}`);
            }
        }
        this.reloadArchitectureConfig(logger);
        this.recomputeDesignMetrics();
    }

    // تحديث ملف واحد فقط من الذاكرة (أقل من 5 ملي ثانية)
    async updateDocument(filePath, text) {
        const lang = parsers.langOf(filePath);
        if (!lang) return null;
        const parser = await parsers.getParser(lang);
        if (!parser) return null;

        const rel = parsers.toPosix(path.relative(this.rootDir, filePath));
        const res = analyzers.analyzeSource(text, rel, lang, parser, this.checkDocstrings, filePath);
        if (res.info) {
            if (!parsers.isTestPath(filePath, this.rootDir)) {
                this.fileCache.set(rel, res.info);
                this.recomputeDesignMetrics();
            } else {
                this.transientCache.set(rel, res.info);
            }
            return res.info;
        }
        return null;
    }

    async reloadFileFromDisk(filePath, logger) {
        try {
            if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
                this.removeDocument(filePath);
                return;
            }
            if (parsers.isTestPath(filePath, this.rootDir)) return;
            const lang = parsers.langOf(filePath);
            if (!lang) return;
            const parser = await parsers.getParser(lang);
            if (!parser) return;
            const res = analyzers.analyzeFile(filePath, this.rootDir, lang, parser, this.checkDocstrings);
            if (res.info) {
                this.fileCache.set(res.info.rel, res.info);
                this.recomputeDesignMetrics();
            }
        } catch (err) {
            if (logger) logger(`[OODM] Failed to reload ${filePath}: ${err.message}`);
        }
    }

    removeDocument(filePath) {
        const rel = parsers.toPosix(path.relative(this.rootDir, filePath));
        if (this.fileCache.delete(rel)) {
            this.recomputeDesignMetrics();
        }
    }

    recomputeDesignMetrics() {
        const allInfos = [...this.fileCache.values()];
        this.classes = analyzers.buildClasses(allInfos);
        this.cbo = metrics.cboMap(this.classes);
        this.dit = metrics.ditMap(this.classes);
        this.noc = metrics.nocMap(this.classes);
        this.lcomByClass = {};
        for (const [k, c] of Object.entries(this.classes)) {
            this.lcomByClass[k] = metrics.lcom(c);
        }
        this.recomputeArchitecture();
    }

    recomputeArchitecture() {
        this.archViolationsByFile.clear();
        if (!this.archConfig) return;
        const allInfos = [...this.fileCache.values()];
        const res = diagrams.findArchitectureViolations(this.archConfig, allInfos, this.classes);
        for (const v of res.violations || []) {
            if (!this.archViolationsByFile.has(v.file)) {
                this.archViolationsByFile.set(v.file, []);
            }
            this.archViolationsByFile.get(v.file).push(v);
        }
    }

    getRelPath(filePath) {
        return parsers.toPosix(path.relative(this.rootDir, filePath));
    }

    getFileInfo(filePath) {
        const rel = this.getRelPath(filePath);
        return this.fileCache.get(rel) || this.transientCache.get(rel) || null;
    }

    getArchViolations(filePath) {
        return this.archViolationsByFile.get(this.getRelPath(filePath)) || [];
    }

    getFileMaintainabilityIndex(filePath) {
        const info = this.getFileInfo(filePath);
        if (!info || !info.stats) return null;
        const ccSum = (info.funcs || []).reduce((acc, f) => acc + f.cc, 0);
        return metrics.maintainabilityIndex(info.stats, ccSum);
    }
}

module.exports = { OodmWorkspace };
