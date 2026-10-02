// Test Suite for Cache-Busting Version Consistency
// Verifies that every module name has consistent version strings across all references

import fs from 'fs';
import path from 'path';

// Since we can't use import.meta in this Jest config, resolve relative to current working directory
// Tests are run from project root, so we can use relative paths
const projectRoot = process.cwd();

describe('Cache-Busting Version Consistency', () => {
    let versionMap = {}; // module name => Set of version strings found

    beforeAll(() => {
        // Read all JS files from js/ directory
        const jsDir = path.join(projectRoot, 'js');
        const jsFiles = fs
            .readdirSync(jsDir)
            .filter(file => file.endsWith('.js'))
            .map(file => path.join(jsDir, file));

        // Add index.html to the list of files to check
        const indexHtmlPath = path.join(projectRoot, 'index.html');
        const filesToCheck = [...jsFiles, indexHtmlPath];

        // Regex to match import/Worker/script references with version strings
        // Matches: module-name.js?v=VERSION-NUMBER
        const versionPattern = /(\w+(?:-\w+)*)\.js\?v=([\w-]+)/g;

        // Collect all version strings found
        filesToCheck.forEach(filePath => {
            const content = fs.readFileSync(filePath, 'utf8');
            let match;

            while ((match = versionPattern.exec(content)) !== null) {
                const moduleName = match[1];
                const version = match[2];

                if (!versionMap[moduleName]) {
                    versionMap[moduleName] = new Set();
                }
                versionMap[moduleName].add(version);
            }
        });
    });

    test('should have at least some versioned references', () => {
        expect(Object.keys(versionMap).length).toBeGreaterThan(0);
    });

    test('each module should have exactly one version string used everywhere', () => {
        const inconsistencies = [];

        Object.entries(versionMap).forEach(([moduleName, versions]) => {
            if (versions.size > 1) {
                inconsistencies.push(
                    `${moduleName}.js has multiple versions: ${Array.from(versions).join(', ')}`
                );
            }
        });

        expect(inconsistencies).toHaveLength(0);
    });

    test('should enforce consistent versions for all known modules', () => {
        // Verify that known modules (layout-engine, layout-worker, etc.) all have versions
        const knownModules = [
            'config',
            'state',
            'utils',
            'layout-engine',
            'layout-worker',
            'diagram-renderer',
            'export',
            'sql-parser',
            'app',
        ];

        const missingVersions = knownModules.filter(
            mod => !versionMap.hasOwnProperty(mod) || versionMap[mod].size === 0
        );

        expect(missingVersions).toEqual([]);
    });
});
