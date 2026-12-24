// Main Application for ER Diagram Viewer

import { CONFIG, SAMPLE_DATA, DEFAULT_SETTINGS } from './config.js?v=20261222-203';
import {
    showToast,
    validateYAML,
    debounce,
    prefersDarkMode,
    copyToClipboard,
    patchTableViewYaml,
    clamp,
    zoomAnchoredPan,
    panToRevealRect,
    pinchTransform,
    withAlpha,
    downloadFile,
    exportBaseName,
    matchLineEndings,
    lintSchema,
    upsertView,
    replaceTopLevelYamlBlock,
    setLayoutBlock,
    searchTables,
    deepClone,
    displaySettingsFor,
    sameData,
    createSVGElement,
    getUrlParams,
    parseSourceUrl,
    fileNameFromUrl,
    tableForeignKeys,
    tableIndexes,
} from './utils.js?v=20261224-211';
import { stateManager } from './state.js?v=20261224-211';
import {
    layoutEngine,
    alignPositions,
    distributePositions,
    tablesInBox,
} from './layout-engine.js?v=20261224-211';
import { diagramRenderer, edgeKey } from './diagram-renderer.js?v=20261224-211';
import { exportManager } from './export.js?v=20261224-211';
import { sqlParser } from './sql-parser.js?v=20261222-203';
import { mermaidConverter } from './mermaid.js?v=20261224-211';
import { dbmlConverter } from './dbml.js?v=20261224-211';
import { plantUmlConverter } from './plantuml.js?v=20261224-211';
import { dataDictionaryGenerator } from './data-dictionary.js?v=20261224-211';
import { findJoinPath, buildJoinSQL } from './join-path.js?v=20261006-11';
import {
    diffSchemas,
    hasChanges,
    diffMarks,
    describeChange,
    describeForeignKey,
    describeIndex,
    describeEnumChange,
    detectSchemaFormat,
    generateMigrationSQL,
} from './schema-diff.js?v=20261224-211';
import {
    addColumnYaml,
    addGroupData,
    addGroupYaml,
    addTableYaml,
    deleteColumnYaml,
    deleteGroupData,
    deleteGroupYaml,
    deleteTableData,
    deleteTableYaml,
    editColumnsData,
    editColumnsYaml,
    moveTableToGroupData,
    moveTableToGroupYaml,
    renameTableData,
    renameTableYaml,
    setColumnKeysYaml,
    setForeignKeyYaml,
    setGroupColorData,
    setGroupColorYaml,
    setGroupNameData,
    setGroupNameYaml,
    setTableDescriptionYaml,
} from './yaml-edit.js?v=20261222-203';
import { CARDINALITIES, TableEditor } from './table-editor.js?v=20261222-203';

// Share links longer than this may be rejected by some browsers, servers or chat apps
const MAX_SHARE_URL_LENGTH = 8192;

// Colours given to new groups, in order, skipping any an existing group already uses
const NEW_GROUP_COLORS = [
    '#4a9eff',
    '#ff6b6b',
    '#4caf50',
    '#ffb74d',
    '#ab47bc',
    '#26c6da',
    '#ec407a',
    '#8d6e63',
];

// File types the open-file picker offers (each is routed by detectSchemaFormat)
const OPEN_FILE_EXTENSIONS = ['.yml', '.yaml', '.sql', '.dbml', '.mmd', '.mermaid'];

// Loading a schema from a ?src= URL: give up after this long, and refuse bigger responses
const SRC_FETCH_TIMEOUT_MS = 10000;
const SRC_MAX_BYTES = 2 * 1024 * 1024;

// Elements that can take focus inside a modal
const MODAL_FOCUSABLE =
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Schema issues panel sections: title and the lintSchema codes listed under it
const ISSUE_GROUPS = [
    ['Missing FK targets', ['fk-missing-table', 'fk-missing-column']],
    ['FK type mismatches', ['fk-type-mismatch']],
    ['No primary key', ['no-primary-key']],
    ['Orphan tables', ['orphan-table']],
];

// Schedule fn after the browser has performed DOM layout (double-rAF).
const afterLayout = fn => requestAnimationFrame(() => requestAnimationFrame(fn));

/**
 * Main Application Class
 */
class ERDiagramApp {
    constructor() {
        this.yamlData = null;
        this.isDragging = false;
        this.dragElement = null;
        this.dragOffset = { x: 0, y: 0 };
        this._dragRenderScheduled = false;
        this.isPanning = false;
        this._panPointerId = null;
        this._dragPointerId = null;
        this._touchPointers = new Map();
        this._pinch = null;
        this.spaceKeyDown = false;
        this.modalStack = [];
        this.panStart = { x: 0, y: 0 };
        this.currentTransform = { x: 0, y: 0 };

        // Editor state
        this.editorOpen = false;
        this.editorSyncPaused = false;
        this._editorDebounceTimer = null;
        // File System Access handle of the opened YAML file, so Ctrl+S can write back to it
        this._fileHandle = null;

        // Resize state
        this._isResizing = false;

        // Selected table names (Shift/Ctrl+click, Shift+drag on the canvas)
        this._selection = new Set();
        // Rubber-band selection in progress, or null
        this._marquee = null;

        // Search state
        this._searchMatches = [];
        this._searchColumnMatches = {};
        this._searchMatchIndex = 0;
        this._neighbourFilterActive = false;
        this._activeHighlightTarget = null;
        this._joinPathActive = false;
        // Base ("old") tables loaded into the schema diff panel, or null
        this._diffBase = null;
        // Settles the promise of the open form dialog (see ask), or null
        this._settleAsk = null;
        // Name for the diagram the next loadYAMLText call creates, or null
        this._incomingName = null;
        // Where the next loadYAMLText call's text came from (file name, "share link"...), or null
        this._incomingSource = null;
        // Error toast for the last rejected text or edit, dismissed once it is out of date
        this._rejectedToast = null;
        // What the issues panel lists for it, and whether the next refresh keeps both
        this._rejected = null;
        this._keepRejected = false;

        // Focus/solo mode state
        this._focusedGroup = null;
        this._focusedTable = null;
        this._focusedView = null;
        this._preFocusPositions = null;
        // Bumped on every focus enter/exit; deferred layout/view work scheduled
        // before the change checks it so it can't override the new view (#154)
        this._focusEpoch = 0;

        // Minimap state
        this._minimapCanvas = null;
        this._minimapCtx = null;
        this._minimapDragging = false;
        this._minimapInfo = null;

        // Layout worker
        this._layoutWorker = null;
        this._pendingLayouts = new Map();
        this._pendingLayoutArgs = new Map();
        this._layoutRequestId = 0;
    }

    /**
     * Initialize the application
     */
    async init() {
        console.warn('Initializing ER Diagram Viewer...');

        // Initialize DOM references
        this.initDOMReferences();

        // Initialize modules
        this.initModules();

        // Set up event listeners
        this.setupEventListeners();

        // Apply saved settings
        this.applySavedSettings();

        // Check for URL data
        await this.checkURLData();

        // Then a ?src= URL (a share link in the fragment wins, as it is an explicit snapshot)
        if (!this.yamlData) await this.loadFromSourceParam();

        // Restore the saved diagram, or load sample data when nothing is saved
        if (!this.yamlData) {
            // A link that was rejected still needs its errors shown once this has loaded
            this._keepRejected = this._rejectedToast !== null;
            const savedYaml = stateManager.get('yamlData');
            if (savedYaml) {
                this.elements.yamlInput.value = savedYaml;
                this.updateDiagramName();
                this.loadYAMLText(savedYaml, true, stateManager.get('tablePositions'));
            } else {
                this.loadSampleData();
            }
        }

        console.warn('ER Diagram Viewer initialized successfully');
    }

    /**
     * Initialize DOM references
     */
    initDOMReferences() {
        this.elements = {
            canvas: document.getElementById('diagramCanvas'),
            viewport: document.querySelector('.viewport'),
            yamlInput: document.getElementById('yamlInput'),
            themeSelect: document.getElementById('themeSelect'),
            lineStyleSelect: document.getElementById('lineStyleSelect'),
            layoutSelect: document.getElementById('layoutSelect'),
            spacingSelect: document.getElementById('spacingSelect'),
            columnDisplayModeSelect: document.getElementById('columnDisplayModeSelect'),
            maxVisibleColumnsInput: document.getElementById('maxVisibleColumnsInput'),
            saveLayoutCheckbox: document.getElementById('saveLayoutCheckbox'),
            yamlModal: document.getElementById('yamlModal'),
            sampleModal: document.getElementById('sampleModal'),
            diagramsModal: document.getElementById('diagramsModal'),
            askModal: document.getElementById('askModal'),
            askForm: document.getElementById('askForm'),
            tableEditorModal: document.getElementById('tableEditorModal'),
            diagramsList: document.getElementById('diagramsList'),
            diagramNameBtn: document.getElementById('diagramNameBtn'),
            sqlModal: document.getElementById('sqlModal'),
            sqlExportModal: document.getElementById('sqlExportModal'),
            pngExportModal: document.getElementById('pngExportModal'),
            sqlDialectSelect: document.getElementById('sqlDialectSelect'),
            keyboardHelp: document.getElementById('keyboardHelp'),
            sampleYamlDisplay: document.getElementById('sampleYamlDisplay'),
            toastContainer: document.getElementById('toastContainer'),
            // Editor panel
            editorPanel: document.getElementById('yamlEditorPanel'),
            editorTextarea: document.getElementById('yamlEditorTextarea'),
            editorStatus: document.getElementById('editorStatus'),
            editorStatusText: document.getElementById('editorStatusText'),
            editorResizeHandle: document.getElementById('editorResizeHandle'),
            // SQL
            sqlInput: document.getElementById('sqlInput'),
            sqlDialectBadge: document.getElementById('sqlDialectDetected'),
            sqlParseErrors: document.getElementById('sqlParseErrors'),
            // Mermaid
            mermaidModal: document.getElementById('mermaidModal'),
            mermaidInput: document.getElementById('mermaidInput'),
            mermaidParseErrors: document.getElementById('mermaidParseErrors'),
            // DBML
            dbmlModal: document.getElementById('dbmlModal'),
            dbmlInput: document.getElementById('dbmlInput'),
            dbmlParseErrors: document.getElementById('dbmlParseErrors'),
            // Drop overlay
            dropOverlay: document.getElementById('dropOverlay'),
            // Open-file picker
            openFileInput: document.getElementById('openFileInput'),
            // Settings modal/button
            settingsModal: document.getElementById('settingsModal'),
            settingsBtn: document.getElementById('settingsBtn'),
            closeSettingsBtn: document.getElementById('closeSettingsBtn'),
            menuBtn: document.getElementById('menuBtn'),
            actionsMenu: document.getElementById('actionsMenu'),
            // Search
            tableSearchInput: document.getElementById('tableSearchInput'),
            searchResultCount: document.getElementById('searchResultCount'),
            searchNeighboursBtn: document.getElementById('searchNeighboursBtn'),
            searchFocusBtn: document.getElementById('searchFocusBtn'),
            searchGroupBtn: document.getElementById('searchGroupBtn'),
            viewSelect: document.getElementById('viewSelect'),
            saveViewBtn: document.getElementById('saveViewBtn'),
            deleteViewBtn: document.getElementById('deleteViewBtn'),
            clearSearchBtn: document.getElementById('clearSearchBtn'),
            // Table selection
            selectionControlGroup: document.getElementById('selectionControlGroup'),
            selectionCount: document.getElementById('selectionCount'),
            arrangeSelect: document.getElementById('arrangeSelect'),
            selectionFitBtn: document.getElementById('selectionFitBtn'),
            selectionGroupBtn: document.getElementById('selectionGroupBtn'),
            selectionViewBtn: document.getElementById('selectionViewBtn'),
            clearSelectionBtn: document.getElementById('clearSelectionBtn'),
            minimapCanvas: document.getElementById('minimapCanvas'),
            minimapContainer: document.getElementById('minimapContainer'),
            // Schema issues
            issuesBtn: document.getElementById('issuesBtn'),
            issuesCount: document.getElementById('issuesCount'),
            issuesPanel: document.getElementById('issuesPanel'),
            issuesList: document.getElementById('issuesList'),
            closeIssuesBtn: document.getElementById('closeIssuesBtn'),
            // Join path finder
            pathPanel: document.getElementById('pathPanel'),
            pathFromSelect: document.getElementById('pathFromSelect'),
            pathToSelect: document.getElementById('pathToSelect'),
            pathStatus: document.getElementById('pathStatus'),
            pathSteps: document.getElementById('pathSteps'),
            pathSqlOutput: document.getElementById('pathSqlOutput'),
            // Schema diff
            diffPanel: document.getElementById('diffPanel'),
            diffInput: document.getElementById('diffInput'),
            diffFileInput: document.getElementById('diffFileInput'),
            diffStatus: document.getElementById('diffStatus'),
            diffList: document.getElementById('diffList'),
            diffDialect: document.getElementById('diffDialect'),
            diffSqlOutput: document.getElementById('diffSqlOutput'),
        };

        if (this.elements.viewport) {
            this.elements.viewport.title =
                'Pan: drag empty space, hold Space + drag, or middle mouse drag';
        }
    }

    /**
     * Initialize modules
     */
    initModules() {
        // Initialize diagram renderer
        diagramRenderer.init(this.elements.canvas);

        // Initialize export manager
        const svgElement = document.getElementById('connections');
        exportManager.init(this.elements.canvas, svgElement);

        // Subscribe to state changes
        stateManager.subscribe((state, updates) => {
            this.handleStateChange(state, updates);
        });

        this.tableEditor = new TableEditor(document.getElementById('tableEditorFields'));
        this.initMinimap();
        // Initialize layout web worker (falls back silently to sync if unsupported)
        this._initLayoutWorker();
    }

    _initLayoutWorker() {
        try {
            this._layoutWorker = new Worker('./js/layout-worker.js?v=20261224-211', {
                type: 'module',
            });
            this._layoutWorker.onmessage = ({ data: { id, positions, fallback, error } }) => {
                // Superseded requests resolve to null — callers must check for that
                const isStale = id !== this._layoutRequestId;
                if (fallback && !isStale) this._warnElkFallback(fallback);
                const resolve = this._pendingLayouts.get(id);
                if (resolve) {
                    const args = this._pendingLayoutArgs.get(id);
                    this._pendingLayouts.delete(id);
                    this._pendingLayoutArgs.delete(id);
                    if (error && !isStale) {
                        // The worker failed this request: lay it out here instead
                        console.warn(`Layout worker failed, laying out on main thread: ${error}`);
                        resolve(this._calculatePositionsSync(...args));
                        return;
                    }
                    resolve(isStale ? null : positions);
                }
            };
            this._layoutWorker.onerror = () => {
                this._layoutWorker = null;
                if (this._pendingLayouts.size > 0 && layoutEngine.layoutType === 'elk') {
                    this._warnElkFallback('layout worker failed');
                }
                // Resolve any in-flight requests synchronously so callers awaiting
                // _calculatePositionsAsync never hang forever
                for (const [id, resolve] of this._pendingLayouts) {
                    resolve(this._layoutOnMainThread(...this._pendingLayoutArgs.get(id)));
                }
                this._pendingLayouts.clear();
                this._pendingLayoutArgs.clear();
            };
        } catch {
            this._layoutWorker = null;
        }
    }

    _warnElkFallback(reason) {
        console.warn(`ELK layout unavailable, used Hierarchical instead: ${reason}`);
        showToast('ELK layout unavailable, used Hierarchical instead', 'warning');
    }

    // ELK only runs in the layout worker; on the main thread use Hierarchical
    _layoutOnMainThread(tableNames, tablesData, groups) {
        if (layoutEngine.layoutType !== 'elk') {
            return layoutEngine.calculatePositions(tableNames, tablesData, groups);
        }
        layoutEngine.setLayoutType('hierarchical');
        try {
            return layoutEngine.calculatePositions(tableNames, tablesData, groups);
        } finally {
            layoutEngine.setLayoutType('elk');
        }
    }

    _calculatePositionsSync(tableNames, tablesData, groups) {
        if (layoutEngine.layoutType === 'elk') {
            this._warnElkFallback('layout worker not available');
        }
        return this._layoutOnMainThread(tableNames, tablesData, groups);
    }

    _calculatePositionsAsync(tableNames, tablesData, groups) {
        if (!this._layoutWorker) {
            return Promise.resolve(this._calculatePositionsSync(tableNames, tablesData, groups));
        }
        const id = ++this._layoutRequestId;
        return new Promise(resolve => {
            this._pendingLayouts.set(id, resolve);
            this._pendingLayoutArgs.set(id, [tableNames, tablesData, groups]);
            this._layoutWorker.postMessage({
                id,
                payload: {
                    spacing: layoutEngine.spacing,
                    layoutType: layoutEngine.layoutType,
                    settings: layoutEngine.renderSettings,
                    tableNames,
                    tablesData: tablesData || null,
                    groups: groups || null,
                },
            });
        });
    }

    /**
     * Set up event listeners
     */
    setupEventListeners() {
        // Button events
        document
            .getElementById('loadYamlBtn')
            .addEventListener('click', () => this.showYamlModal());
        document.getElementById('openFileBtn').addEventListener('click', () => this.chooseFile());
        document
            .getElementById('openFileModalBtn')
            .addEventListener('click', () => this.chooseFile());
        this.elements.openFileInput.addEventListener('change', () => {
            const file = this.elements.openFileInput.files[0];
            this.elements.openFileInput.value = '';
            if (file) this.openFile(file);
        });
        document
            .getElementById('loadDiagramBtn')
            .addEventListener('click', () => this.loadFromYaml());
        document
            .getElementById('cancelYamlBtn')
            .addEventListener('click', () => this.hideYamlModal());
        document
            .getElementById('sampleBtn')
            .addEventListener('click', () => this.showSampleModal());
        document
            .getElementById('loadSampleBtn')
            .addEventListener('click', () => this.loadSampleData());
        document
            .getElementById('closeSampleBtn')
            .addEventListener('click', () => this.hideSampleModal());
        document.getElementById('tableEditorForm').addEventListener('submit', e => {
            e.preventDefault();
            this.saveTableEditor();
        });
        document.getElementById('cancelTableEditorBtn').addEventListener('click', () => {
            this.closeModal(this.elements.tableEditorModal);
        });
        this.elements.diagramNameBtn.addEventListener('click', () => this.showDiagramsModal());
        this.elements.diagramsModal.addEventListener('click', e => {
            if (e.target === this.elements.diagramsModal) {
                this.closeModal(this.elements.diagramsModal);
                return;
            }
            const button = e.target.closest('button[data-action]');
            if (button) this.applyDiagramAction(button.dataset.action, button.dataset.id);
        });
        this.elements.diagramsList.addEventListener('change', e => this.renameDiagram(e.target));
        document.getElementById('viewBtn').addEventListener('click', () => this.toggleView());
        document.getElementById('resetBtn').addEventListener('click', () => this.resetView());
        document
            .getElementById('optimizeBtn')
            .addEventListener('click', () => this.optimizeLayout());
        document.getElementById('exportPNGBtn').addEventListener('click', () => this.exportAsPNG());
        document.getElementById('exportSVGBtn').addEventListener('click', () => this.exportAsSVG());
        document
            .getElementById('exportYamlBtn')
            .addEventListener('click', () => this.downloadYaml());
        document
            .getElementById('copyYamlMenuBtn')
            .addEventListener('click', () => this.copyYamlToClipboard());
        document.getElementById('exportSQLBtn').addEventListener('click', () => this.exportAsSQL());
        document
            .getElementById('exportMermaidBtn')
            .addEventListener('click', () => this.exportAsMermaid());
        document
            .getElementById('exportDBMLBtn')
            .addEventListener('click', () => this.exportAsDBML());
        document
            .getElementById('exportPlantUMLBtn')
            .addEventListener('click', () => this.exportAsPlantUML());
        document
            .getElementById('exportDictionaryMdBtn')
            .addEventListener('click', () => this.exportAsDictionary('md'));
        document
            .getElementById('exportDictionaryHtmlBtn')
            .addEventListener('click', () => this.exportAsDictionary('html'));
        document
            .getElementById('copySQLBtn')
            .addEventListener('click', () => this.copyExportText('sql'));
        document
            .getElementById('copyMermaidBtn')
            .addEventListener('click', () => this.copyExportText('mermaid'));
        document
            .getElementById('copyDBMLBtn')
            .addEventListener('click', () => this.copyExportText('dbml'));
        document
            .getElementById('copyPlantUMLBtn')
            .addEventListener('click', () => this.copyExportText('plantuml'));
        document
            .getElementById('copyDictionaryBtn')
            .addEventListener('click', () => this.copyExportText('dictionary'));
        document
            .getElementById('copyShareLinkBtn')
            .addEventListener('click', () => this.copyShareLink());
        window.addEventListener('hashchange', () => {
            if (window.location.hash.includes('data=')) {
                this.checkURLData();
            }
        });

        // Settings modal
        const settingsBtn = document.getElementById('settingsBtn');
        if (settingsBtn) {
            settingsBtn.addEventListener('click', () => this.showSettingsModal());
        }
        const closeSettingsBtn = document.getElementById('closeSettingsBtn');
        if (closeSettingsBtn) {
            closeSettingsBtn.addEventListener('click', () => this.hideSettingsModal());
        }

        if (this.elements.menuBtn) {
            this.elements.menuBtn.addEventListener('click', event => {
                event.stopPropagation();
                this.toggleActionsMenu();
            });
        }

        // SQL Import
        document
            .getElementById('importSQLBtn')
            .addEventListener('click', () => this.showSQLModal());
        document.getElementById('loadSQLBtn').addEventListener('click', () => this.importSQL());
        document
            .getElementById('cancelSQLBtn')
            .addEventListener('click', () => this.hideSQLModal());

        // Mermaid Import
        document
            .getElementById('importMermaidBtn')
            .addEventListener('click', () => this.showMermaidModal());
        document
            .getElementById('loadMermaidBtn')
            .addEventListener('click', () => this.importMermaid());
        document
            .getElementById('cancelMermaidBtn')
            .addEventListener('click', () => this.hideMermaidModal());

        // DBML Import
        document
            .getElementById('importDBMLBtn')
            .addEventListener('click', () => this.showDBMLModal());
        document.getElementById('loadDBMLBtn').addEventListener('click', () => this.importDBML());
        document
            .getElementById('cancelDBMLBtn')
            .addEventListener('click', () => this.hideDBMLModal());

        // SQL input dialect auto-detect
        this.elements.sqlInput.addEventListener(
            'input',
            debounce(() => {
                const text = this.elements.sqlInput.value.trim();
                if (text) {
                    const dialect = sqlParser.detectDialect(text);
                    this.elements.sqlDialectBadge.textContent = `Dialect: ${dialect}`;
                    this.elements.sqlDialectBadge.classList.add('detected');
                } else {
                    this.elements.sqlDialectBadge.textContent = 'Dialect: auto-detect';
                    this.elements.sqlDialectBadge.classList.remove('detected');
                }
            }, 300)
        );

        // Editor panel
        document
            .getElementById('toggleEditorBtn')
            .addEventListener('click', () => this.toggleEditor());
        document
            .getElementById('closeEditorBtn')
            .addEventListener('click', () => this.toggleEditor(false));
        document
            .getElementById('copyYamlBtn')
            .addEventListener('click', () => this.copyYamlToClipboard());

        // Editor two-way sync: YAML textarea → diagram (debounced)
        this.elements.editorTextarea.addEventListener('input', () => {
            this.onEditorInput();
        });

        // Editor resize handle
        this.setupEditorResize();

        // File drag and drop
        this.setupFileDragDrop();

        // Zoom controls
        document.getElementById('zoomInBtn').addEventListener('click', () => this.zoomIn());
        document.getElementById('zoomOutBtn').addEventListener('click', () => this.zoomOut());
        document.getElementById('resetZoomBtn').addEventListener('click', () => this.resetZoom());
        document.getElementById('fitScreenBtn').addEventListener('click', () => this.fitToScreen());
        // Select changes
        this.elements.themeSelect.addEventListener('change', e => this.changeTheme(e.target.value));
        this.elements.lineStyleSelect.addEventListener('change', e =>
            this.changeLineStyle(e.target.value)
        );
        this.elements.layoutSelect.addEventListener('change', e =>
            this.changeLayout(e.target.value)
        );
        this.elements.spacingSelect.addEventListener('change', e =>
            this.changeSpacing(e.target.value)
        );
        this.elements.columnDisplayModeSelect.addEventListener('change', e =>
            this.changeColumnDisplayMode(e.target.value)
        );
        this.elements.saveLayoutCheckbox.addEventListener('change', e =>
            stateManager.setState({ settings: { saveLayout: e.target.checked } })
        );
        this.elements.maxVisibleColumnsInput.addEventListener('change', e =>
            this.changeMaxVisibleColumns(e.target.value)
        );

        // Per-table view controls emitted by renderer
        this.elements.canvas.addEventListener('er:table-view-change', event => {
            this.applyTableViewSettingChange(event.detail);
        });

        // Column add/rename/delete emitted by renderer
        this.elements.canvas.addEventListener('er:column-edit', event => {
            this.applyColumnEdit(event.detail);
        });

        // Table rename/delete/description emitted by renderer
        this.elements.canvas.addEventListener('er:table-edit', event => {
            this.applyTableEdit(event.detail);
        });

        // Double-click empty canvas to add a table there
        this.elements.viewport.addEventListener('dblclick', e => {
            const isBackground =
                e.target === this.elements.viewport ||
                e.target === this.elements.canvas ||
                e.target.id === 'connections';
            if (isBackground) this.addTableAt(e);
        });

        // Drag from a column's FK handle onto another column to add a foreign key
        this.elements.canvas.addEventListener('pointerdown', e => {
            const handle = e.target.closest('.field-fk-handle');
            if (handle && e.button === 0) this.startForeignKeyDrag(e, handle);
        });
        // A mouse press on the handle must not focus it or start a text selection
        this.elements.canvas.addEventListener('mousedown', e => {
            if (e.target.closest('.field-fk-handle') && e.button === 0) e.preventDefault();
        });

        // Group focus button (delegated from canvas)
        this.elements.canvas.addEventListener('click', e => {
            const focusBtn = e.target.closest('.group-focus-btn');
            if (!focusBtn) return;
            const groupEl = focusBtn.closest('[data-group-key]');
            const groupKey = groupEl?.getAttribute('data-group-key');
            if (groupKey) this.enterFocusMode(groupKey);
        });

        // Table focus button (emitted by renderer)
        this.elements.canvas.addEventListener('er:table-focus', event => {
            this.enterTableFocusMode(event.detail.tableName);
        });

        // Focus mode exit button (delegated from document)
        document.addEventListener('click', e => {
            if (e.target.id === 'focusModeExitBtn') this.exitFocusMode();
        });

        // Group collapse / expand toggle
        this.elements.canvas.addEventListener('click', e => {
            const btn = e.target.closest('.group-collapse-btn');
            if (!btn) return;
            const groupEl = btn.closest('[data-group-key]');
            const groupKey = groupEl?.getAttribute('data-group-key');
            if (groupKey && this.yamlData?.groups?.[groupKey]) {
                this.toggleGroupCollapse(groupKey);
            }
        });

        // Fit-to-group button inside group title bars
        this.elements.canvas.addEventListener('click', e => {
            const fitBtn = e.target.closest('.group-fit-btn');
            if (!fitBtn) return;
            e.stopPropagation();
            const groupEl = fitBtn.closest('[data-group-key]');
            if (groupEl) this.fitToGroup(groupEl.getAttribute('data-group-key'));
        });

        // Rename / delete buttons and colour picker inside group title bars
        this.elements.canvas.addEventListener('click', e => {
            const btn = e.target.closest('.group-rename-btn, .group-delete-btn');
            const groupKey = btn?.closest('[data-group-key]')?.getAttribute('data-group-key');
            if (!groupKey) return;
            e.stopPropagation();
            const action = btn.classList.contains('group-rename-btn') ? 'rename' : 'delete';
            this.applyGroupEdit(action, groupKey);
        });
        this.elements.canvas.addEventListener('change', e => {
            if (!e.target.matches('.group-color-input')) return;
            const groupKey = e.target.closest('[data-group-key]')?.getAttribute('data-group-key');
            if (groupKey) this.applyGroupEdit('color', groupKey, e.target.value);
        });

        // Keyboard shortcuts and pan modifier key state
        document.addEventListener('keydown', e => this.handleKeyboard(e));
        document.addEventListener('keyup', e => this.handleKeyboard(e));

        // Pointer events for panning (mouse, touch, pen) and two-finger pinch zoom
        this.elements.viewport.addEventListener('pointerdown', e => {
            this.trackPointerDown(e);
            if (!this.startMarquee(e)) this.startPan(e);
        });
        document.addEventListener('pointermove', e => {
            this.trackPointerMove(e);
            this.updateMarquee(e);
            this.handlePan(e);
        });
        const endPointer = e => {
            this.endMarquee(e);
            this.endPan(e);
            this.trackPointerEnd(e);
        };
        document.addEventListener('pointerup', endPointer);
        document.addEventListener('pointercancel', endPointer);
        // A plain click on a group's box (not its title bar) clears the selection, like empty canvas
        this.elements.viewport.addEventListener('click', e => {
            if (!e.target.classList.contains('table-group')) return;
            if (!e.shiftKey && !e.ctrlKey && !e.metaKey) this.clearSelection();
        });
        // .viewport is overflow: hidden but the browser still scrolls it to reveal focus; pan/zoom
        // don't know about that offset, so keep it at 0 and pan to the focused element instead
        this.elements.viewport.addEventListener('scroll', () => this.resetViewportScroll());
        this.elements.viewport.addEventListener('focusin', e => this.revealFocusedElement(e));
        this.elements.viewport.addEventListener('wheel', e => this.handleWheel(e), {
            passive: false,
        });

        // Window resize
        window.addEventListener(
            'resize',
            debounce(() => {
                this.refreshViewport();
            }, CONFIG.PERFORMANCE.DEBOUNCE_DELAY)
        );

        // Close modals on escape
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                // Close only the top-most open modal; otherwise dismiss menu/help
                if (this.modalStack.length) {
                    this.closeModal(this.modalStack[this.modalStack.length - 1].modal);
                    return;
                }
                const menuWasOpen = this.elements.actionsMenu?.classList.contains('show');
                this.hideActionsMenu();
                if (menuWasOpen) this.elements.menuBtn.focus();
                this.elements.keyboardHelp.classList.remove('show');
                if (this.elements.issuesPanel.contains(document.activeElement)) {
                    this.elements.issuesBtn.focus();
                }
                this.toggleIssuesPanel(false);
                if (this.elements.pathPanel.contains(document.activeElement)) {
                    this.elements.menuBtn.focus();
                }
                this.togglePathPanel(false);
                if (this.elements.diffPanel.contains(document.activeElement)) {
                    this.elements.menuBtn.focus();
                }
                this.toggleDiffPanel(false);
                this.clearSelection();
            } else if (e.key === 'Tab' && this.modalStack.length) {
                this.trapModalFocus(e);
            }
        });

        // YAML format reference modal (opened from keyboard help)
        this.elements.yamlFormatModal = document.getElementById('yamlFormatModal');
        document.getElementById('openYamlFormatBtn').addEventListener('click', () => {
            this.elements.keyboardHelp.classList.remove('show');
            this.openModal(this.elements.yamlFormatModal);
        });

        // Modal close (x) buttons
        document.querySelectorAll('.modal .close-btn').forEach(btn => {
            btn.addEventListener('click', () => this.closeModal(btn.closest('.modal')));
        });

        // Close modal on background click
        this.elements.yamlModal.addEventListener('click', e => {
            if (e.target === this.elements.yamlModal) {
                this.hideYamlModal();
            }
        });

        this.elements.sampleModal.addEventListener('click', e => {
            if (e.target === this.elements.sampleModal) {
                this.hideSampleModal();
            }
        });

        this.elements.sqlModal.addEventListener('click', e => {
            if (e.target === this.elements.sqlModal) {
                this.hideSQLModal();
            }
        });

        this.elements.sqlExportModal.addEventListener('click', e => {
            if (e.target === this.elements.sqlExportModal) {
                this.closeModal(this.elements.sqlExportModal);
            }
        });
        this.elements.pngExportModal.addEventListener('click', e => {
            if (e.target === this.elements.pngExportModal) {
                this.closeModal(this.elements.pngExportModal);
            }
        });
        document.getElementById('cancelPNGExportBtn').addEventListener('click', () => {
            this.closeModal(this.elements.pngExportModal);
        });
        document
            .getElementById('confirmPNGExportBtn')
            .addEventListener('click', () => this.confirmPNGExport());
        document.getElementById('cancelSQLExportBtn').addEventListener('click', () => {
            this.closeModal(this.elements.sqlExportModal);
        });
        document.getElementById('confirmSQLExportBtn').addEventListener('click', () => {
            this.confirmSQLExport();
        });

        this.elements.mermaidModal.addEventListener('click', e => {
            if (e.target === this.elements.mermaidModal) {
                this.hideMermaidModal();
            }
        });

        this.elements.dbmlModal.addEventListener('click', e => {
            if (e.target === this.elements.dbmlModal) {
                this.hideDBMLModal();
            }
        });

        if (this.elements.settingsModal) {
            this.elements.settingsModal.addEventListener('click', e => {
                if (e.target === this.elements.settingsModal) {
                    this.hideSettingsModal();
                }
            });
        }

        if (this.elements.actionsMenu) {
            this.elements.actionsMenu.addEventListener('click', event => {
                event.stopPropagation();
                if (event.target && event.target.closest('[data-menu-action="true"]')) {
                    this.hideActionsMenu();
                }
            });
        }

        document.addEventListener('click', event => {
            if (!this.elements.actionsMenu || !this.elements.menuBtn) return;

            const clickedMenu = this.elements.actionsMenu.contains(event.target);
            const clickedButton = this.elements.menuBtn.contains(event.target);

            if (!clickedMenu && !clickedButton) {
                this.hideActionsMenu();
            }
        });

        // Table search
        if (this.elements.tableSearchInput) {
            this.elements.tableSearchInput.addEventListener(
                'input',
                debounce(() => {
                    this.onSearchInput();
                }, 200)
            );

            this.elements.tableSearchInput.addEventListener('keydown', e => {
                if (e.key === 'Enter') {
                    this.cycleSearchMatch();
                } else if (e.key === 'Escape') {
                    this.clearSearch();
                }
            });
        }

        if (this.elements.clearSearchBtn) {
            this.elements.clearSearchBtn.addEventListener('click', () => this.clearSearch());
        }

        if (this.elements.searchNeighboursBtn) {
            this.elements.searchNeighboursBtn.addEventListener('click', () =>
                this.toggleNeighbourFilter()
            );
        }

        if (this.elements.searchFocusBtn) {
            this.elements.searchFocusBtn.addEventListener('click', () => {
                const tableName = this._searchMatches[this._searchMatchIndex];
                if (tableName) this.enterTableFocusMode(tableName);
            });
        }

        this.elements.searchGroupBtn.addEventListener('click', () =>
            this.assignTablesToGroup([...this._searchMatches])
        );

        // Saved views
        this.elements.viewSelect.addEventListener('change', e => {
            if (e.target.value) this.enterViewMode(e.target.value);
            else if (this._focusedView) this.exitFocusMode();
        });
        this.elements.saveViewBtn.addEventListener('click', () => this.saveCurrentView());
        this.elements.deleteViewBtn.addEventListener('click', () => this.deleteCurrentView());

        // At small widths the saved view controls sit in a popover under the header
        const viewsToggleBtn = document.getElementById('viewsToggleBtn');
        const viewsFields = document.getElementById('viewsFields');
        if (viewsToggleBtn && viewsFields) {
            const setViewsOpen = open => {
                viewsFields.classList.toggle('open', open);
                viewsToggleBtn.setAttribute('aria-expanded', String(open));
            };
            viewsToggleBtn.addEventListener('click', () =>
                setViewsOpen(!viewsFields.classList.contains('open'))
            );
            document.addEventListener('click', e => {
                if (!viewsFields.contains(e.target) && !viewsToggleBtn.contains(e.target)) {
                    setViewsOpen(false);
                }
            });
            document.addEventListener('keydown', e => {
                if (e.key === 'Escape' && viewsFields.classList.contains('open')) {
                    setViewsOpen(false);
                    viewsToggleBtn.focus();
                }
            });
        }

        // Selected tables
        this.elements.arrangeSelect.addEventListener('change', e => {
            const action = e.target.value;
            e.target.value = '';
            if (action) this.arrangeSelection(action);
        });
        this.elements.selectionFitBtn.addEventListener('click', () =>
            this.fitToTables([...this._selection], 'the selection')
        );
        this.elements.selectionGroupBtn.addEventListener('click', () =>
            this.assignTablesToGroup([...this._selection])
        );
        this.elements.selectionViewBtn.addEventListener('click', () =>
            this.saveCurrentView([...this._selection])
        );
        this.elements.clearSelectionBtn.addEventListener('click', () => this.clearSelection());

        // Schema issues panel
        this.elements.issuesBtn.addEventListener('click', () => this.toggleIssuesPanel());
        this.elements.closeIssuesBtn.addEventListener('click', () => {
            this.toggleIssuesPanel(false);
            this.elements.issuesBtn.focus();
        });
        this.elements.issuesList.addEventListener('click', e => {
            const item = e.target.closest('.issues-item');
            if (item) this.showIssueTable(item.dataset.table);
        });
        this.updateIssuesPanel();

        // Join path finder panel
        document
            .getElementById('findJoinPathBtn')
            .addEventListener('click', () => this.togglePathPanel(true));
        document.getElementById('closePathBtn').addEventListener('click', () => {
            this.togglePathPanel(false);
            this.elements.menuBtn.focus();
        });
        document.getElementById('findPathBtn').addEventListener('click', () => this.showJoinPath());
        document
            .getElementById('clearPathBtn')
            .addEventListener('click', () => this.clearJoinPath());
        document.getElementById('copyPathSqlBtn').addEventListener('click', async () => {
            const sql = this.elements.pathSqlOutput.value;
            if (!sql) return;
            const ok = await copyToClipboard(sql);
            showToast(
                ok ? 'JOIN SQL copied to clipboard' : 'Failed to copy',
                ok ? 'success' : 'error'
            );
        });

        // Schema diff panel
        document
            .getElementById('compareSchemaBtn')
            .addEventListener('click', () => this.toggleDiffPanel(true));
        document.getElementById('closeDiffBtn').addEventListener('click', () => {
            this.toggleDiffPanel(false);
            this.elements.menuBtn.focus();
        });
        document
            .getElementById('diffFileBtn')
            .addEventListener('click', () => this.elements.diffFileInput.click());
        this.elements.diffFileInput.addEventListener('change', async () => {
            const file = this.elements.diffFileInput.files[0];
            this.elements.diffFileInput.value = '';
            if (!file) return;
            this.elements.diffInput.value = await file.text();
            this.runSchemaDiff(file.name);
        });
        document.getElementById('runDiffBtn').addEventListener('click', () => this.runSchemaDiff());
        document
            .getElementById('clearDiffBtn')
            .addEventListener('click', () => this.clearSchemaDiff());
        this.elements.diffList.addEventListener('click', e => {
            const item = e.target.closest('.issues-item');
            if (item?.dataset.table) this.showIssueTable(item.dataset.table);
        });
        document.getElementById('copyDiffSqlBtn').addEventListener('click', async () => {
            const sql = this.elements.diffSqlOutput.value;
            if (!sql) return;
            const ok = await copyToClipboard(sql);
            showToast(
                ok ? 'Migration SQL copied to clipboard' : 'Failed to copy',
                ok ? 'success' : 'error'
            );
        });
    }

    /**
     * Apply saved settings from storage
     */
    applySavedSettings() {
        // Auto-detect theme if not saved
        const savedSettings = stateManager.get('settings');

        if (!savedSettings.theme && prefersDarkMode()) {
            stateManager.setState({ settings: { theme: 'dark' } });
        }

        // Apply theme
        this.elements.themeSelect.value = savedSettings.theme;
        this.changeTheme(savedSettings.theme, true);

        // Apply other settings
        this.elements.lineStyleSelect.value = savedSettings.lineStyle;
        this.elements.layoutSelect.value = savedSettings.layout;
        this.elements.spacingSelect.value = savedSettings.spacing;
        this.elements.columnDisplayModeSelect.value =
            savedSettings.columnDisplayMode || DEFAULT_SETTINGS.columnDisplayMode;
        this.elements.maxVisibleColumnsInput.value =
            savedSettings.maxVisibleColumns || DEFAULT_SETTINGS.maxVisibleColumns;

        this.elements.saveLayoutCheckbox.checked = savedSettings.saveLayout;

        this.updateViewButtonLabel(savedSettings.isDetailedView !== false);

        layoutEngine.setSpacing(savedSettings.spacing);
        layoutEngine.setLayoutType(savedSettings.layout);

        const savedZoom = stateManager.get('zoom') || CONFIG.CANVAS.DEFAULT_ZOOM;
        const savedPan = stateManager.get('pan') || { x: 0, y: 0 };
        this.currentTransform = { ...savedPan };
        this.applyCanvasTransform(savedZoom, savedPan);
    }

    /**
     * Check for data in URL parameters
     */
    async checkURLData() {
        const urlData = await exportManager.loadFromShareableURL();
        if (urlData) {
            // Loaded once; a reload must not add it to the saved diagrams again
            const pageUrl = new URL(window.location.href);
            pageUrl.hash = '';
            pageUrl.searchParams.delete('data');
            window.history.replaceState(window.history.state, '', pageUrl);

            this.elements.yamlInput.value = urlData;
            this._incomingName = 'Shared diagram';
            this._incomingSource = 'the share link';
            this.loadFromYaml();
        }
    }

    /**
     * Load the schema named by the ?src= URL parameter, if any. Failures are reported in a
     * toast and leave the saved diagram (or the sample) to load as usual.
     *
     * The fetched text goes through the normal importers and becomes a new saved diagram.
     */
    async loadFromSourceParam() {
        const raw = getUrlParams().src;
        if (raw === undefined) return;

        const { url, error } = parseSourceUrl(raw);
        if (!url) {
            showToast(`Could not load ?src=: ${error}`, 'error', 6000);
            return;
        }
        const host = new URL(url).host;

        showToast(`Loading diagram from ${host}...`, 'info');
        const text = await this.fetchSourceText(url);
        if (text === null) return;

        // Fetched once; a reload must not fetch it again and add another diagram
        const pageUrl = new URL(window.location.href);
        pageUrl.searchParams.delete('src');
        window.history.replaceState(window.history.state, '', pageUrl);

        await this.openText(text, fileNameFromUrl(url) || host);
    }

    /**
     * Fetch schema text from an https URL, with a timeout and a size cap. Shows an error
     * toast and returns null on failure.
     * @param {string} url - A URL accepted by parseSourceUrl
     * @returns {Promise<string|null>}
     */
    async fetchSourceText(url) {
        const host = new URL(url).host;
        const fail = reason => {
            showToast(`Could not load ${host}: ${reason}`, 'error', 8000);
            return null;
        };

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), SRC_FETCH_TIMEOUT_MS);
        try {
            const response = await fetch(url, {
                signal: controller.signal,
                credentials: 'omit',
                referrerPolicy: 'no-referrer',
            });
            if (!response.ok) {
                return fail(`the server answered ${response.status} ${response.statusText}`.trim());
            }
            if (response.url && parseSourceUrl(response.url).url === null) {
                return fail('it redirected to a URL that is not https');
            }
            const declared = Number(response.headers.get('content-length'));
            if (declared > SRC_MAX_BYTES) return fail('the file is larger than 2 MB');
            const text = await response.text();
            if (text.length > SRC_MAX_BYTES) return fail('the file is larger than 2 MB');
            return text;
        } catch (error) {
            if (error.name === 'AbortError') {
                return fail(`no response within ${SRC_FETCH_TIMEOUT_MS / 1000} seconds`);
            }
            // fetch() reports CORS blocks and network failures alike as a TypeError
            return fail(
                'the request failed. The server may be unreachable or may not allow requests from this site (CORS).'
            );
        } finally {
            clearTimeout(timer);
        }
    }

    /**
     * Handle state changes
     */
    handleStateChange(state, updates) {
        // Update zoom level display if it exists
        const zoomDisplay = document.getElementById('zoomLevel');
        if (zoomDisplay) {
            zoomDisplay.textContent = Math.round(state.zoom * 100) + '%';
        }

        if (updates.action === 'undo' || updates.action === 'redo') {
            this.restoreFromHistory(state);
        }

        if (updates.action === 'saveFailed') {
            showToast(
                'Could not save the diagram: browser storage is full or unavailable. Deleting saved diagrams frees space.',
                'error'
            );
            return;
        }

        // Auto-save if enabled
        if (state.settings.autoSave && updates.action !== 'undo' && updates.action !== 'redo') {
            stateManager.scheduleAutoSave();
        }
    }

    /**
     * Re-render the diagram and sync the YAML editor after an undo/redo
     * @param {Object} state - Restored state
     */
    restoreFromHistory(state) {
        if (!state.yamlData) return;

        // History positions are already in state; don't overwrite them with the pre-focus map
        this._dropFocusMode(false);
        const data = jsyaml.load(state.yamlData);
        const settingsChanged =
            JSON.stringify(data.settings) !== JSON.stringify(this.yamlData?.settings);
        this.yamlData = data;
        if (settingsChanged) this.applyYAMLSettingsOverrides(data);
        this.updateIssuesPanel();
        this.resetPathFinder();
        this.updateSchemaDiff();
        this.refreshViewPicker();
        layoutEngine.setRenderSettings(stateManager.get('settings'));
        this.renderDiagram(data, state.tablePositions);

        this.elements.yamlInput.value = state.yamlData;
        if (this.editorOpen) {
            this.editorSyncPaused = true;
            this.elements.editorTextarea.value = state.yamlData;
            this.editorSyncPaused = false;
        }
    }

    /**
     * Open a modal: remember the trigger, focus the first control, track for Escape/Tab trap.
     */
    openModal(modal) {
        if (!modal || modal.classList.contains('show')) return;
        this.modalStack.push({ modal, trigger: document.activeElement });
        modal.classList.add('show');
        modal.style.display = 'flex';
        const target =
            modal.querySelector(MODAL_FOCUSABLE) || modal.querySelector('.modal-content');
        if (target) {
            if (!target.matches(MODAL_FOCUSABLE)) target.tabIndex = -1;
            target.focus();
        }
    }

    /**
     * Close a modal and return focus to the element that opened it.
     */
    closeModal(modal) {
        if (!modal) return;
        const index = this.modalStack.findIndex(entry => entry.modal === modal);
        modal.classList.remove('show');
        modal.style.display = 'none';
        if (index === -1) return;
        if (modal === this.elements.askModal) {
            // However it was closed: null unless the form was submitted
            const settle = this._settleAsk;
            this._settleAsk = null;
            settle?.(null);
        }
        const [{ trigger }] = this.modalStack.splice(index, 1);
        if (trigger && trigger.isConnected && typeof trigger.focus === 'function') trigger.focus();
    }

    /**
     * Ask for input in a dialog.
     * @param {Object} options
     * @param {string} options.title
     * @param {string} [options.message]
     * @param {Array<{name: string, label: string, value?: string, type?: string,
     *     options?: Array<[string, string]>, showIf?: Function}>} [options.fields] - Text boxes,
     *     or selects when `options` ([value, text] pairs) is given; `showIf` gets the form's
     *     current values
     * @param {string} [options.okLabel]
     * @param {boolean} [options.danger] - Start on Cancel, for something that can't be taken back
     * @param {Function} [options.validate] - Given the values, returns an error message or null
     * @returns {Promise<Object|null>} Values by field name, or null if it was cancelled
     */
    ask({ title, message = '', fields = [], okLabel = 'OK', danger = false, validate = null }) {
        const { askModal, askForm } = this.elements;
        document.getElementById('askModalTitle').textContent = title;
        const text = document.createElement('p');
        text.textContent = message;
        text.hidden = !message;
        const error = document.createElement('p');
        error.className = 'table-editor-error';
        error.setAttribute('aria-live', 'assertive');

        const controls = fields.map(field => {
            const label = document.createElement('label');
            label.className = 'table-editor-field';
            const caption = document.createElement('span');
            caption.textContent = field.label;
            const control = document.createElement(field.options ? 'select' : 'input');
            if (field.options) {
                control.append(...field.options.map(([value, name]) => new Option(name, value)));
            } else {
                control.type = field.type || 'text';
            }
            control.value = field.value ?? '';
            label.append(caption, control);
            return { field, label, control };
        });
        const values = () =>
            Object.fromEntries(controls.map(c => [c.field.name, c.control.value.trim()]));
        const update = () => {
            controls.forEach(({ field, label }) => {
                label.hidden = field.showIf ? !field.showIf(values()) : false;
            });
        };

        const buttons = document.createElement('div');
        buttons.className = 'dialog-buttons';
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'btn btn-secondary';
        cancel.textContent = 'Cancel';
        cancel.onclick = () => this.closeModal(askModal);
        const ok = document.createElement('button');
        ok.type = 'submit';
        ok.className = 'btn';
        ok.textContent = okLabel;
        buttons.append(cancel, ok);

        askForm.replaceChildren(text, ...controls.map(c => c.label), error, buttons);
        askForm.onchange = update;
        update();

        return new Promise(resolve => {
            askForm.onsubmit = e => {
                e.preventDefault();
                const result = values();
                const problem = validate?.(result);
                if (problem) {
                    error.textContent = problem;
                    return;
                }
                this._settleAsk = null;
                this.closeModal(askModal);
                resolve(result);
            };
            this._settleAsk = resolve;
            this.openModal(askModal);
            const first = controls[0]?.control || (danger ? cancel : ok);
            first.focus();
            if (first.select) first.select();
        });
    }

    /**
     * Ask a yes/no question in a dialog.
     * @param {string} title
     * @param {string} message
     * @param {string} okLabel - What going ahead does, e.g. "Delete"
     * @returns {Promise<boolean>}
     */
    async confirmAction(title, message, okLabel) {
        return (await this.ask({ title, message, okLabel, danger: true })) !== null;
    }

    /**
     * Keep Tab / Shift+Tab inside the top-most open modal.
     */
    trapModalFocus(e) {
        const { modal } = this.modalStack[this.modalStack.length - 1];
        const items = [...modal.querySelectorAll(MODAL_FOCUSABLE)].filter(
            el => el.offsetParent !== null
        );
        if (!items.length) {
            e.preventDefault();
            return;
        }
        const first = items[0];
        const last = items[items.length - 1];
        if (!modal.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
        } else if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
        }
    }

    /**
     * Show YAML input modal
     */
    showYamlModal() {
        this.openModal(this.elements.yamlModal);
        this.elements.yamlInput.focus();
    }

    /**
     * Hide YAML input modal
     */
    hideYamlModal() {
        this.closeModal(this.elements.yamlModal);
    }

    /**
     * Show sample modal
     */
    showSampleModal() {
        this.elements.sampleYamlDisplay.textContent = SAMPLE_DATA;
        this.openModal(this.elements.sampleModal);
    }

    /**
     * Hide sample modal
     */
    hideSampleModal() {
        this.closeModal(this.elements.sampleModal);
    }

    /**
     * Show settings modal
     */
    showSettingsModal() {
        if (!this.elements.settingsModal) return;
        this.openModal(this.elements.settingsModal);
    }

    /**
     * Hide settings modal
     */
    hideSettingsModal() {
        if (!this.elements.settingsModal) return;
        this.closeModal(this.elements.settingsModal);
    }

    /**
     * Toggle actions menu.
     */
    toggleActionsMenu() {
        if (!this.elements.actionsMenu || !this.elements.menuBtn) return;

        const isOpen = this.elements.actionsMenu.classList.contains('show');
        if (isOpen) {
            this.hideActionsMenu();
            return;
        }

        this.elements.actionsMenu.classList.add('show');
        this.elements.menuBtn.setAttribute('aria-expanded', 'true');
    }

    /**
     * Hide actions menu.
     */
    hideActionsMenu() {
        if (!this.elements.actionsMenu || !this.elements.menuBtn) return;
        this.elements.actionsMenu.classList.remove('show');
        this.elements.menuBtn.setAttribute('aria-expanded', 'false');
    }

    /**
     * Load sample data
     */
    loadSampleData() {
        this.elements.yamlInput.value = SAMPLE_DATA;
        this._incomingName = 'Sample';
        this._incomingSource = 'the sample';
        this.loadFromYaml();
        this.hideSampleModal();
    }

    /**
     * Load and render diagram from YAML
     */
    loadFromYaml() {
        const yamlText = this.elements.yamlInput.value.trim();

        if (!yamlText) {
            showToast('Please enter YAML data', 'warning');
            return;
        }

        this.loadYAMLText(yamlText);
        this.hideYamlModal();
    }

    /**
     * Give text about to be loaded its own entry in the saved diagrams. The untouched sample is
     * replaced instead, and reloading the open diagram's own text stays in its entry.
     * @param {string} yamlText
     * @param {string} name - Name for the new diagram
     * @returns {boolean|null} Whether this is now a different diagram; null if the open one could
     *     not be saved, and nothing was changed
     */
    startIncomingDiagram(yamlText, name) {
        const open = (stateManager.get('yamlData') || '').trim();
        if (open && open === yamlText.trim()) return false;
        if (open === SAMPLE_DATA.trim()) {
            stateManager.deleteDiagram(stateManager.currentDiagramId);
        }
        if (!stateManager.startDiagram(name)) return null;
        this.currentTransform = { x: 0, y: 0 };
        return true;
    }

    /**
     * Ask whether to go on when the open diagram can't be saved (browser storage full or off).
     * @returns {Promise<boolean>}
     */
    confirmDiscardUnsaved() {
        return this.confirmAction(
            'Changes not saved',
            'The open diagram could not be saved in this browser, so its latest changes will be lost.',
            'Continue'
        );
    }

    /**
     * Load YAML text into the diagram (core method).
     * Updates editor panel if open.
     * @param {string} yamlText
     * @param {boolean} updateEditor - Whether to sync to the editor textarea
     * @param {Object} [savedPositions] - Table positions saved in this browser (restoring a saved
     *   diagram). They, or else the file's own `layout:` block, are used instead of a fresh
     *   layout; tables they don't cover are placed around the rest
     * @param {string|null} [format] - Format the text was converted from (e.g. "SQL"), named in
     *   the success toast unless the text came from a named source (file, share link)
     */
    async loadYAMLText(yamlText, updateEditor = true, savedPositions = null, format = null) {
        const name = this._incomingName || 'Untitled diagram';
        const origin = this._incomingSource || format;
        this._incomingName = null;
        this._incomingSource = null;
        try {
            // Parse YAML
            let data = jsyaml.load(yamlText);

            // Validate data
            const validation = validateYAML(data);
            if (!validation.valid) {
                console.error('Validation errors:', validation.errors);
                this.reportRejected('Invalid YAML: ', validation.errors, {
                    title: 'Text not loaded',
                    note: 'This text has errors, so it was not loaded. The diagram that was open is unchanged.',
                });
                this.setEditorStatus('error', validation.errors[0]);
                return false;
            }

            // Leave focus mode (restoring the full layout) before replacing the model
            this.leaveDiagram();
            // Matches from the previous model are stale
            this.clearSearch();
            this.clearSelection();

            // Positions live in the state from here on; saving and sharing write them back
            const filePositions = data.layout?.positions;
            if (data.layout !== undefined) {
                yamlText = setLayoutBlock(yamlText, null, jsyaml);
                data = jsyaml.load(yamlText);
            }

            let isNew = savedPositions ? false : this.startIncomingDiagram(yamlText, name);
            if (isNew === null) {
                if (!(await this.confirmDiscardUnsaved())) return false;
                stateManager.abandonDiagram();
                isNew = this.startIncomingDiagram(yamlText, name);
            }

            // Store data
            this._fileHandle = null; // a different model than the opened file
            this.yamlData = data;
            this.updateIssuesPanel();
            this.resetPathFinder();
            this.updateSchemaDiff();
            this.refreshViewPicker();
            // History is recorded by the tablePositions update below, so one load is one undo step
            stateManager.setState({ yamlData: yamlText }, yamlText, false);

            this.applyYAMLSettingsOverrides(data);

            const activeSettings = stateManager.get('settings');
            layoutEngine.setRenderSettings(activeSettings);

            // Reuse known positions, otherwise calculate (offloaded to layout worker when available)
            const tableNames = Object.keys(data.tables);
            const source = savedPositions || filePositions || {};
            const known = {};
            for (const name of tableNames) {
                if (source[name]) known[name] = source[name];
            }
            const added = tableNames.filter(name => !known[name]);
            const reusing = added.length < tableNames.length;
            const restoring = reusing && Boolean(savedPositions);
            let positions;
            if (reusing) {
                this._layoutRequestId++; // supersede any full layout still in flight
                positions = {
                    ...known,
                    ...layoutEngine.placeNewTables(known, added, data.tables, data.groups),
                };
            } else {
                positions = await this._calculatePositionsAsync(
                    tableNames,
                    data.tables,
                    data.groups
                );
                if (!positions) return false; // superseded by a newer request
            }

            // Store positions
            stateManager.setState({ tablePositions: positions });
            if (isNew) {
                stateManager.saveState();
                this.updateDiagramName();
                this.refreshDiagramsList();
            }
            if (restoring || isNew) {
                // Undo must not go back to the pre-restore (empty) state, or into another diagram
                stateManager.clearHistory();
            }

            // Render diagram
            this.renderDiagram(data, positions, reusing ? added : null);

            // Update editor panel if it's open
            if (updateEditor && this.editorOpen) {
                this.editorSyncPaused = true;
                this.elements.editorTextarea.value = yamlText;
                this.editorSyncPaused = false;
            }

            // The one success message for this load, plus any validation warning
            const tableCount = Object.keys(data.tables).length;
            const relCount = diagramRenderer.relationships.length;
            showToast(
                `Loaded ${tableCount} tables and ${relCount} relationships` +
                    (origin ? ` from ${origin}` : ''),
                'success'
            );
            if (validation.warnings.length > 0) {
                const more = validation.warnings.length - 1;
                showToast(
                    `Warning: ${validation.warnings[0]}` + (more > 0 ? ` (and ${more} more)` : ''),
                    'warning',
                    6000
                );
                this.setEditorStatus(
                    'warning',
                    `${tableCount} tables — ${validation.warnings.length} warning(s)`
                );
            } else {
                this.setEditorStatus('success', `${tableCount} tables, ${relCount} relationships`);
            }

            // Ensure default view is centered and fitted after load.
            // Use a readable floor to avoid tiny first-render zoom levels.
            // Restored diagrams keep their saved zoom/pan.
            if (!restoring) {
                this._afterLayoutSameFocus(() => this.fitToScreen(false, 0.25));
            }

            return true;
        } catch (error) {
            console.error('Error loading YAML:', error);
            this.updateIssuesPanel(); // drop the errors of an earlier rejected text
            this._rejectedToast = showToast('Error parsing YAML: ' + error.message, 'error');
            this.setEditorStatus('error', error.message);
            return false;
        }
    }

    // ──────────────────────────────────────────────
    // SQL Import
    // ──────────────────────────────────────────────

    /**
     * Show SQL import modal
     */
    showSQLModal() {
        this.openModal(this.elements.sqlModal);
        this.elements.sqlInput.focus();
        this.elements.sqlParseErrors.style.display = 'none';
    }

    /**
     * Hide SQL import modal
     */
    hideSQLModal() {
        this.closeModal(this.elements.sqlModal);
    }

    /**
     * Import SQL DDL → parse → convert to YAML → render diagram
     * @returns {Promise<boolean>} Whether the diagram was loaded
     */
    async importSQL() {
        const sqlText = this.elements.sqlInput.value.trim();
        if (!sqlText) {
            showToast('Please enter SQL DDL', 'warning');
            return false;
        }

        // Parse SQL
        const result = sqlParser.parse(sqlText);

        // Show parse errors if any
        if (result.errors.length > 0) {
            this.elements.sqlParseErrors.textContent = result.errors.join('\n');
            this.elements.sqlParseErrors.style.display = 'block';
        } else {
            this.elements.sqlParseErrors.style.display = 'none';
        }

        // Check if we got any tables
        const tableCount = Object.keys(result.tables).length;
        if (tableCount === 0) {
            showToast(
                'No tables found in SQL. Check that your SQL contains CREATE TABLE statements.',
                'error'
            );
            return false;
        }

        // Convert to YAML text
        const yamlText = sqlParser.toYAML(result);

        // Load into the app
        this.elements.yamlInput.value = yamlText;
        if (!(await this.loadYAMLText(yamlText, true, null, `${result.dialect} SQL`))) {
            return false;
        }

        // Close the SQL modal
        this.hideSQLModal();

        // Open the editor panel to show the generated YAML
        if (!this.editorOpen) {
            this.toggleEditor(true);
        }
        return true;
    }

    /**
     * Show Mermaid import modal
     */
    showMermaidModal() {
        this.openModal(this.elements.mermaidModal);
        this.elements.mermaidInput.focus();
        this.elements.mermaidParseErrors.style.display = 'none';
    }

    /**
     * Hide Mermaid import modal
     */
    hideMermaidModal() {
        this.closeModal(this.elements.mermaidModal);
    }

    /**
     * Import Mermaid erDiagram → parse → convert to YAML → render diagram
     * @returns {Promise<boolean>} Whether the diagram was loaded
     */
    async importMermaid() {
        const text = this.elements.mermaidInput.value.trim();
        if (!text) {
            showToast('Please enter a Mermaid erDiagram', 'warning');
            return false;
        }

        const result = mermaidConverter.parse(text);

        if (result.errors.length > 0) {
            this.showMermaidModal();
            this.elements.mermaidParseErrors.textContent = result.errors.join('\n');
            this.elements.mermaidParseErrors.style.display = 'block';
        } else {
            this.elements.mermaidParseErrors.style.display = 'none';
        }

        const tableCount = Object.keys(result.tables).length;
        if (tableCount === 0) {
            showToast('No entities found. Check that the text starts with "erDiagram".', 'error');
            return false;
        }

        const yamlText = jsyaml.dump({ tables: result.tables }, { lineWidth: -1 });
        this.elements.yamlInput.value = yamlText;
        if (!(await this.loadYAMLText(yamlText, true, null, 'Mermaid'))) return false;
        if (result.errors.length === 0) {
            this.hideMermaidModal();
        }

        if (!this.editorOpen) {
            this.toggleEditor(true);
        }
        if (result.errors.length > 0) {
            showToast(
                `${result.errors.length} line(s) could not be parsed and were skipped`,
                'warning',
                8000
            );
        }
        result.warnings.forEach(w => showToast(w, 'warning', 8000));
        return true;
    }

    /**
     * Show DBML import modal
     */
    showDBMLModal() {
        this.openModal(this.elements.dbmlModal);
        this.elements.dbmlInput.focus();
        this.elements.dbmlParseErrors.style.display = 'none';
    }

    /**
     * Hide DBML import modal
     */
    hideDBMLModal() {
        this.closeModal(this.elements.dbmlModal);
    }

    /**
     * Import DBML → parse → convert to YAML → render diagram
     * @returns {Promise<boolean>} Whether the diagram was loaded
     */
    async importDBML() {
        const text = this.elements.dbmlInput.value.trim();
        if (!text) {
            showToast('Please enter DBML', 'warning');
            return false;
        }

        const result = dbmlConverter.parse(text);

        if (result.errors.length > 0) {
            this.showDBMLModal();
            this.elements.dbmlParseErrors.textContent = result.errors.join('\n');
            this.elements.dbmlParseErrors.style.display = 'block';
        } else {
            this.elements.dbmlParseErrors.style.display = 'none';
        }

        const tableCount = Object.keys(result.tables).length;
        if (tableCount === 0) {
            showToast(
                'No tables found. Check that the text contains "Table name { ... }".',
                'error'
            );
            return false;
        }

        const data = {};
        if (result.description) data.description = result.description;
        if (Object.keys(result.enums).length > 0) data.enums = result.enums;
        data.tables = result.tables;
        if (Object.keys(result.groups).length > 0) data.groups = result.groups;
        const yamlText = jsyaml.dump(data, { lineWidth: -1 });
        this.elements.yamlInput.value = yamlText;
        if (!(await this.loadYAMLText(yamlText, true, null, 'DBML'))) return false;
        if (result.errors.length === 0) {
            this.hideDBMLModal();
        }

        if (!this.editorOpen) {
            this.toggleEditor(true);
        }
        if (result.errors.length > 0) {
            showToast(
                `${result.errors.length} problem(s) found; the affected statements were skipped`,
                'warning',
                8000
            );
        }
        result.warnings.forEach(w => showToast(w, 'warning', 8000));
        return true;
    }

    // ──────────────────────────────────────────────
    // YAML Editor Panel (split view)
    // ──────────────────────────────────────────────

    /**
     * Toggle the editor panel open/closed.
     * @param {boolean} [forceState] - Force open (true) or closed (false)
     */
    toggleEditor(forceState) {
        this.editorOpen = forceState !== undefined ? forceState : !this.editorOpen;

        if (this.editorOpen) {
            this.elements.editorPanel.classList.add('open');
            // Populate with current YAML
            const currentYaml = stateManager.get('yamlData');
            if (currentYaml) {
                this.editorSyncPaused = true;
                this.elements.editorTextarea.value = currentYaml;
                this.editorSyncPaused = false;
            }
            this.setEditorStatus('', 'Ready');
        } else {
            this.elements.editorPanel.classList.remove('open');
        }

        // Redraw relationships after layout shift
        afterLayout(() => this.refreshViewport());
    }

    /**
     * Handle input in the YAML editor textarea (two-way sync: editor → diagram).
     * Debounced to avoid re-rendering on every keystroke.
     */
    onEditorInput() {
        if (this.editorSyncPaused) return;

        clearTimeout(this._editorDebounceTimer);
        this.setEditorStatus('', 'Typing...');

        this._editorDebounceTimer = setTimeout(async () => {
            const yamlText = this.getEditorText().trim();
            if (!yamlText) {
                this.setEditorStatus('', 'Empty');
                return;
            }

            try {
                const data = jsyaml.load(yamlText);
                const validation = validateYAML(data);
                if (!validation.valid) {
                    this.setEditorStatus('error', validation.errors[0]);
                    return;
                }

                // Valid YAML — reload diagram without re-syncing back to editor.
                // Tables that still exist keep their position (read before yamlData changes,
                // and from the full layout if focus mode is on, which is left here).
                const oldNames = this.yamlData ? Object.keys(this.yamlData.tables) : [];
                const wasFocused = this._dropFocusMode();
                const live = wasFocused ? {} : this.getCurrentTablePositions();
                const known =
                    Object.keys(live).length > 0 ? live : stateManager.get('tablePositions') || {};
                const kept = {};
                Object.keys(data.tables).forEach(name => {
                    if (known[name]) kept[name] = known[name];
                });
                if (Object.keys(kept).length === 0) {
                    // A different schema was pasted in: use the positions it came with
                    Object.entries(data.layout?.positions || {}).forEach(([name, position]) => {
                        if (data.tables[name]) kept[name] = position;
                    });
                }
                const added = Object.keys(data.tables).filter(name => !kept[name]);
                const removed = oldNames.filter(name => !data.tables[name] && known[name]);
                // One table gone and one new: a rename, so the new one takes the old spot
                if (removed.length === 1 && added.length === 1) {
                    kept[added[0]] = known[removed[0]];
                    added.length = 0;
                }
                const keepLayout = Object.keys(kept).length > 0;

                this.yamlData = data;
                // A whole new diagram is laid out afresh, so drop the old selection
                if (!keepLayout) this.clearSelection();
                this.updateIssuesPanel();
                this.resetPathFinder();
                this.updateSchemaDiff();
                this.refreshViewPicker();
                stateManager.setState({ yamlData: yamlText }, yamlText, false);
                this.elements.yamlInput.value = yamlText;

                this.applyYAMLSettingsOverrides(data);

                const activeSettings = stateManager.get('settings');
                layoutEngine.setRenderSettings(activeSettings);

                let positions;
                if (keepLayout) {
                    // Supersede any full layout still in flight
                    this._layoutRequestId++;
                    positions = {
                        ...kept,
                        ...layoutEngine.placeNewTables(kept, added, data.tables, data.groups),
                    };
                } else {
                    positions = await this._calculatePositionsAsync(
                        Object.keys(data.tables),
                        data.tables,
                        data.groups
                    );
                    if (!positions) return; // superseded by a newer request
                }
                stateManager.setState({ tablePositions: positions });
                this.renderDiagram(data, positions, keepLayout ? added : null);
                if (keepLayout) this.syncSelection(); // drops tables that are gone

                const tableCount = Object.keys(data.tables).length;
                const relCount = diagramRenderer.relationships.length;
                if (validation.warnings.length > 0) {
                    this.setEditorStatus(
                        'warning',
                        `${tableCount} tables — ${validation.warnings.length} warning(s)`
                    );
                } else {
                    this.setEditorStatus(
                        'success',
                        `${tableCount} tables, ${relCount} relationships`
                    );
                }
            } catch (e) {
                this.setEditorStatus('error', e.message);
            }
        }, 600); // 600ms debounce for typing
    }

    /**
     * Set the editor status bar text and style.
     * @param {'error'|'success'|''} type
     * @param {string} message
     */
    setEditorStatus(type, message) {
        if (!this.elements.editorStatusText) return;
        this.elements.editorStatusText.textContent = message;
        this.elements.editorStatus.className = 'editor-status' + (type ? ' ' + type : '');
    }

    /**
     * The editor's text, with the line endings of the loaded YAML (a textarea turns CRLF into LF).
     * @returns {string}
     */
    getEditorText() {
        return matchLineEndings(
            this.elements.editorTextarea.value,
            stateManager.get('yamlData') || ''
        );
    }

    /**
     * The current YAML text: the editor's while it is open (it may have unapplied edits),
     * else the loaded one (the textarea is not synced while the editor is closed). Table
     * positions are included if the user wants them.
     * @returns {string}
     */
    getYamlText() {
        const editorText = this.editorOpen ? this.getEditorText() : '';
        return this.withLayout(editorText || stateManager.get('yamlData') || '');
    }

    /**
     * YAML text for use outside the app: with the current table positions as its `layout:`
     * block, or without one, depending on the user's setting.
     * @param {string} text
     * @returns {string}
     */
    withLayout(text) {
        if (!text || !this.yamlData) return text;
        if (!stateManager.get('settings.saveLayout')) return setLayoutBlock(text, null, jsyaml);
        // In focus mode the tables on screen are in a temporary layout
        const positions = this._preFocusPositions || this.getCurrentTablePositions();
        const current = Object.entries(positions).filter(([name]) => this.yamlData.tables[name]);
        return setLayoutBlock(text, Object.fromEntries(current), jsyaml);
    }

    /**
     * Copy the current YAML to clipboard.
     */
    async copyYamlToClipboard() {
        const text = this.getYamlText();
        if (!text) {
            showToast('No YAML to copy', 'warning');
            return;
        }
        const ok = await copyToClipboard(text);
        showToast(ok ? 'YAML copied to clipboard' : 'Failed to copy', ok ? 'success' : 'error');
    }

    /**
     * Download the current YAML, named after the diagram.
     * @returns {boolean} Whether there was YAML to download
     */
    downloadYaml() {
        const text = this.getYamlText();
        if (!text) {
            showToast('No YAML to download', 'warning');
            return false;
        }
        const fileName = this.exportFileName('.yml');
        downloadFile(text, fileName, 'text/yaml');
        showToast(`YAML downloaded as ${fileName}`, 'success');
        return true;
    }

    /**
     * Save the YAML: write back to the opened file where the browser allows it (File System
     * Access API), otherwise download it.
     */
    async saveYaml() {
        if (this._fileHandle) {
            const text = this.getYamlText();
            try {
                const writable = await this._fileHandle.createWritable();
                await writable.write(text);
                await writable.close();
                showToast(`Saved ${this._fileHandle.name}`, 'success');
                return;
            } catch (error) {
                console.warn('Could not write back to the opened file:', error);
                this._fileHandle = null;
            }
        }
        this.downloadYaml();
    }

    // ──────────────────────────────────────────────
    // Editor panel resize
    // ──────────────────────────────────────────────

    /**
     * Set up drag-to-resize for the editor panel.
     */
    setupEditorResize() {
        const handle = this.elements.editorResizeHandle;
        if (!handle) return;

        handle.addEventListener('pointerdown', e => {
            e.preventDefault();
            this._isResizing = true;
            handle.setPointerCapture?.(e.pointerId);
            handle.classList.add('dragging');
            document.body.style.cursor = 'col-resize';
            document.body.style.userSelect = 'none';
        });

        document.addEventListener('pointermove', e => {
            if (!this._isResizing) return;
            const panel = this.elements.editorPanel;
            const containerRect = panel.parentElement.getBoundingClientRect();
            const newWidth = e.clientX - containerRect.left;
            const clamped = Math.max(250, Math.min(newWidth, containerRect.width * 0.6));
            panel.style.width = clamped + 'px';
        });

        const endResize = () => {
            if (this._isResizing) {
                this._isResizing = false;
                const handle = this.elements.editorResizeHandle;
                if (handle) handle.classList.remove('dragging');
                document.body.style.cursor = '';
                document.body.style.userSelect = '';
                // Refresh visible set and relationships after resize
                afterLayout(() => this.refreshViewport());
            }
        };
        document.addEventListener('pointerup', endResize);
        document.addEventListener('pointercancel', endResize);
    }

    // ──────────────────────────────────────────────
    // File drag and drop
    // ──────────────────────────────────────────────

    /**
     * Set up file drag-and-drop on the document.
     */
    setupFileDragDrop() {
        let dragCounter = 0;
        const overlay = this.elements.dropOverlay;
        const hasFiles = e => Array.from(e.dataTransfer?.types || []).includes('Files');

        document.addEventListener('dragenter', e => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            dragCounter++;
            if (dragCounter === 1) {
                overlay.style.display = 'flex';
            }
        });

        document.addEventListener('dragleave', e => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            dragCounter--;
            if (dragCounter === 0) {
                overlay.style.display = 'none';
            }
        });

        document.addEventListener('dragover', e => {
            if (hasFiles(e)) e.preventDefault();
        });

        document.addEventListener('drop', e => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            dragCounter = 0;
            overlay.style.display = 'none';

            const files = e.dataTransfer?.files;
            if (!files || files.length === 0) return;

            this.openFile(files[0]);
        });
    }

    /**
     * Pick a file to open: with the File System Access API where available (so the YAML
     * can be saved back to it), otherwise the hidden file input.
     */
    async chooseFile() {
        if (!window.showOpenFilePicker) {
            this.elements.openFileInput.click();
            return;
        }
        try {
            const [handle] = await window.showOpenFilePicker({
                types: [
                    {
                        description: 'Schema files',
                        accept: { 'text/plain': OPEN_FILE_EXTENSIONS },
                    },
                ],
            });
            await this.openFile(await handle.getFile(), handle);
        } catch (error) {
            if (error.name !== 'AbortError') {
                console.error('Could not open file:', error);
                showToast('Could not open the file', 'error');
            }
        }
    }

    /**
     * Open a schema file (picked or dropped), importing it by its extension or, failing
     * that, its content.
     * @param {File} file
     * @param {FileSystemFileHandle} [handle] - Kept for Ctrl+S when the file is YAML
     */
    async openFile(file, handle = null) {
        await this.openText(await file.text(), file.name, handle);
    }

    /**
     * Import schema text, routed to an importer by the file name's extension or, failing
     * that, the content. Shared by opened files and ?src= URLs.
     * @param {string} content
     * @param {string} name - File name (shown in toasts; its extension picks the format)
     * @param {FileSystemFileHandle} [handle] - Kept for Ctrl+S when the text is YAML
     */
    async openText(content, name, handle = null) {
        this.hideYamlModal();
        this._incomingName = name.replace(/\.[^.]*$/, '') || null;
        this._incomingSource = name;
        try {
            await this.importText(content, name, handle);
        } finally {
            // An import that failed may not have used them
            this._incomingName = null;
            this._incomingSource = null;
        }
    }

    /**
     * Send schema text to the importer for its format (see openText).
     */
    async importText(content, name, handle) {
        switch (detectSchemaFormat(content, name)) {
            case 'mermaid':
                this.elements.mermaidInput.value = content;
                await this.importMermaid();
                break;
            case 'dbml':
                this.elements.dbmlInput.value = content;
                await this.importDBML();
                break;
            case 'sql':
                this.elements.sqlInput.value = content;
                await this.importSQL();
                break;
            default:
                this.elements.yamlInput.value = content;
                if (await this.loadYAMLText(content)) this._fileHandle = handle;
        }
    }

    // ──────────────────────────────────────────────
    // Saved diagrams
    // ──────────────────────────────────────────────

    /**
     * Show the open diagram's name in the header and the page title.
     */
    updateDiagramName() {
        const name = stateManager.getDiagramName();
        this.elements.diagramNameBtn.textContent = name;
        document.title = `${name} – ER Diagram Viewer`;
    }

    showDiagramsModal() {
        stateManager.saveState();
        this.refreshDiagramsList();
        this.openModal(this.elements.diagramsModal);
    }

    /**
     * Rebuild the saved diagrams list.
     */
    refreshDiagramsList() {
        const rows = stateManager.listDiagrams().map(({ id, name, updated }) => {
            const isOpen = id === stateManager.currentDiagramId;
            const row = document.createElement('li');
            row.className = 'diagrams-item';

            const input = document.createElement('input');
            input.type = 'text';
            input.value = name;
            input.dataset.id = id;
            input.setAttribute('aria-label', `Name of ${name}`);

            const edited = document.createElement('span');
            edited.className = 'diagrams-item-edited';
            edited.textContent =
                (isOpen ? 'Open now · ' : '') +
                `Edited ${new Date(updated).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`;

            row.append(input, edited);
            [
                ['open', 'Open'],
                ['duplicate', 'Duplicate'],
                ['delete', 'Delete'],
            ].forEach(([action, label]) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'btn btn-small btn-secondary';
                button.textContent = label;
                button.dataset.action = action;
                button.dataset.id = id;
                button.disabled = action === 'open' && isOpen;
                button.setAttribute('aria-label', `${label} ${name}`);
                row.append(button);
            });
            return row;
        });
        this.elements.diagramsList.replaceChildren(...rows);
    }

    /**
     * Open, duplicate or delete a saved diagram from the list.
     * @param {'open'|'duplicate'|'delete'} action
     * @param {string} id
     */
    async applyDiagramAction(action, id) {
        const entry = stateManager.listDiagrams().find(d => d.id === id);
        if (action === 'open') {
            if (await this.openDiagram(id)) this.closeModal(this.elements.diagramsModal);
            return;
        }
        if (action === 'duplicate' && !stateManager.duplicateDiagram(id)) {
            showToast('Could not duplicate the diagram (browser storage may be full)', 'error');
        }
        if (action === 'delete') {
            const sure = await this.confirmAction(
                'Delete diagram',
                `Delete "${entry?.name}"? This can't be undone.`,
                'Delete'
            );
            if (!sure) return;
            const wasOpen = id === stateManager.currentDiagramId;
            if (wasOpen) this.leaveDiagram();
            stateManager.deleteDiagram(id);
            if (wasOpen) {
                const next = stateManager.listDiagrams()[0];
                if (!next || !(await this.openDiagram(next.id))) this.loadSampleData();
            }
        }
        this.refreshDiagramsList();
        // The clicked button is gone; keep focus inside the dialog
        this.elements.diagramsModal.querySelector('.close-btn').focus();
    }

    /**
     * Get the open diagram ready to be replaced: put back the positions and view focus mode
     * changed, so they are what gets saved, and drop work still scheduled for it.
     */
    leaveDiagram() {
        const view = stateManager.get('preFocusTransform');
        this._dropFocusMode();
        this._focusEpoch++;
        if (view) this.setViewTransform(view.zoom, view.pan);
        // Editor text typed but not applied belongs to this diagram
        clearTimeout(this._editorDebounceTimer);
    }

    /**
     * Switch to a saved diagram.
     * @param {string} id
     * @returns {Promise<boolean>} Whether it was opened
     */
    async openDiagram(id) {
        this.leaveDiagram();
        if (!stateManager.openDiagram(id)) {
            const gone = !stateManager.listDiagrams().some(d => d.id === id);
            if (gone) showToast('That diagram is no longer saved in this browser', 'warning');
            if (gone || !(await this.confirmDiscardUnsaved())) return false;
            stateManager.abandonDiagram();
            if (!stateManager.openDiagram(id)) return false;
        }
        const yamlText = stateManager.get('yamlData');
        this.elements.yamlInput.value = yamlText;
        this.setViewTransform(stateManager.get('zoom'), stateManager.get('pan'));
        this.updateDiagramName();
        this.loadYAMLText(yamlText, true, stateManager.get('tablePositions'));
        return true;
    }

    /**
     * Rename a saved diagram from its text box in the list.
     * @param {HTMLInputElement} input
     */
    renameDiagram(input) {
        const entry = stateManager.listDiagrams().find(d => d.id === input.dataset.id);
        const name = input.value.trim();
        if (!entry || !name) {
            input.value = entry?.name || '';
            return;
        }
        stateManager.renameDiagram(entry.id, name);
        this.updateDiagramName();
    }

    /**
     * File name for exporting the open diagram.
     * @param {string} suffix - Extension, e.g. `.yml`
     * @returns {string}
     */
    exportFileName(suffix) {
        return exportBaseName(stateManager.getDiagramName()) + suffix;
    }

    /**
     * Make tables draggable
     */
    makeDraggable() {
        const tables = this.elements.canvas.querySelectorAll('.table');

        const isTableControl = e =>
            e.target.closest('.table-view-toggle') ||
            e.target.closest('.table-control-btn') ||
            e.target.closest('.field-action-btn');

        tables.forEach(table => {
            // A mouse press on the table must not focus it or start a text selection
            table.onmousedown = e => {
                if (isTableControl(e)) return;
                e.preventDefault();
            };

            table.onpointerdown = e => {
                if (isTableControl(e)) return;
                // A second finger while a table is being dragged is a pinch, not another drag
                if (this.isDragging && e.pointerType !== 'mouse') return;

                // Shift/Ctrl/Cmd+click adds the table to the selection (or takes it out)
                const tableName = table.getAttribute('data-table-name');
                if (e.shiftKey || e.ctrlKey || e.metaKey) {
                    this.toggleTableSelection(tableName);
                    return;
                }
                if (!this._selection.has(tableName)) this.clearSelection();
                // Dragging a selected table moves the whole selection with it
                this._dragGroup = this._selection.size > 1 ? this.selectionRects() : null;
                if (this._dragGroup) {
                    const rects = Object.values(this._dragGroup);
                    this._dragGroupMin = {
                        x: Math.min(...rects.map(r => r.x)),
                        y: Math.min(...rects.map(r => r.y)),
                    };
                }

                this.isDragging = true;
                this.dragElement = table;
                this._dragPointerId = e.pointerId;
                table.setPointerCapture?.(e.pointerId);

                const canvasRect = this.elements.canvas.getBoundingClientRect();
                const zoom = stateManager.get('zoom');
                const pan = stateManager.get('pan') || { x: 0, y: 0 };
                const tableLeft = parseInt(table.style.left, 10) || 0;
                const tableTop = parseInt(table.style.top, 10) || 0;

                const worldMouseX = (e.clientX - canvasRect.left - pan.x) / zoom;
                const worldMouseY = (e.clientY - canvasRect.top - pan.y) / zoom;

                this.dragOffset = {
                    x: worldMouseX - tableLeft,
                    y: worldMouseY - tableTop,
                };

                table.classList.add('dragging');
            };
        });
        this.syncSelection();

        if (this._dragListenersBound) {
            return;
        }

        this._dragListenersBound = true;

        document.addEventListener('pointermove', e => {
            if (!this.isDragging || !this.dragElement || e.pointerId !== this._dragPointerId) {
                return;
            }

            const canvasRect = this.elements.canvas.getBoundingClientRect();
            const zoom = stateManager.get('zoom');
            const pan = stateManager.get('pan') || { x: 0, y: 0 };

            const worldMouseX = (e.clientX - canvasRect.left - pan.x) / zoom;
            const worldMouseY = (e.clientY - canvasRect.top - pan.y) / zoom;

            const x = worldMouseX - this.dragOffset.x;
            const y = worldMouseY - this.dragOffset.y;

            if (this._dragGroup) {
                // Move every selected table by the same offset, stopping at the canvas edge
                const start = this._dragGroup[this.dragElement.getAttribute('data-table-name')];
                const dx = Math.max(x - start.x, -this._dragGroupMin.x);
                const dy = Math.max(y - start.y, -this._dragGroupMin.y);
                const positions = {};
                Object.entries(this._dragGroup).forEach(([name, rect]) => {
                    positions[name] = { x: rect.x + dx, y: rect.y + dy };
                });
                diagramRenderer.applyTablePositions(positions);
            } else {
                this.dragElement.style.left = Math.max(0, x) + 'px';
                this.dragElement.style.top = Math.max(0, y) + 'px';
            }

            // Reroute only the dragged table's own connections, coalesced to
            // one redraw per animation frame, so dragging stays smooth on
            // large diagrams instead of fully re-routing every connection on
            // every raw pointermove event.
            if (!this._dragRenderScheduled) {
                this._dragRenderScheduled = true;
                requestAnimationFrame(() => {
                    this._dragRenderScheduled = false;
                    if (!this.isDragging || !this.dragElement) return;
                    this.redrawRelationships({
                        onlyTable: this._dragGroup
                            ? new Set(Object.keys(this._dragGroup))
                            : this.dragElement.getAttribute('data-table-name'),
                    });
                });
            }
        });

        const endDragFor = e => {
            if (e.pointerId === this._dragPointerId) this.endTableDrag();
        };
        document.addEventListener('pointerup', endDragFor);
        document.addEventListener('pointercancel', endDragFor);
    }

    /**
     * Finish dragging the current table and persist its position.
     */
    endTableDrag() {
        if (this.isDragging && this.dragElement) {
            this.dragElement.classList.remove('dragging');
            this.isDragging = false;
            this.dragElement = null;
            this._dragPointerId = null;
            this._dragGroup = null;

            this.commitTableMove();
        }
    }

    /**
     * Save table positions after a move (one undo step) and redraw what depends on them.
     */
    commitTableMove() {
        // Save positions
        this.saveTablePositions();

        // Full re-render so any connection whose route might now clip
        // the moved table (only possible during the partial redraws
        // above) is corrected once dragging actually stops.
        afterLayout(() => {
            if (this.yamlData?.groups) {
                diagramRenderer.refitGroups(this.yamlData.groups);
            }
            this.redrawRelationships();
        });
    }

    /**
     * Current rects of the selected tables.
     * @returns {Object} Map of table name to {x, y, width, height}
     */
    selectionRects() {
        const rects = {};
        this._selection.forEach(name => {
            const rect = diagramRenderer.getTableRect(name);
            if (rect) rects[name] = rect;
        });
        return rects;
    }

    /**
     * Replace the selection.
     * @param {Iterable<string>} tableNames - Tables to select
     */
    setSelection(tableNames) {
        this._selection = new Set(tableNames);
        this.syncSelection();
    }

    /**
     * Add a table to the selection, or take it out if it is already selected.
     * @param {string} tableName - Table clicked
     */
    toggleTableSelection(tableName) {
        if (!this._selection.delete(tableName)) this._selection.add(tableName);
        this.syncSelection();
    }

    clearSelection() {
        if (this._selection.size === 0) return;
        this._selection.clear();
        this.syncSelection();
    }

    /**
     * Drop selected tables that are no longer drawn, mark the selected ones and
     * show the selection controls while anything is selected.
     */
    syncSelection() {
        const collapsedMembers = this.getCollapsedMemberTableNames();
        this._selection.forEach(name => {
            if (!diagramRenderer.tables.has(name) || collapsedMembers.has(name)) {
                this._selection.delete(name);
            }
        });
        this.elements.canvas.querySelectorAll('.table').forEach(el => {
            el.classList.toggle(
                'selected',
                this._selection.has(el.getAttribute('data-table-name'))
            );
        });

        const count = this._selection.size;
        this.elements.selectionControlGroup.style.display = count > 0 ? '' : 'none';
        this.elements.selectionCount.textContent = `${count} selected`;
        this.elements.arrangeSelect.querySelectorAll('option[data-min]').forEach(option => {
            option.disabled = count < Number(option.dataset.min);
        });
    }

    /**
     * Move tables to new positions as one undo step.
     * @param {Object} positions - Map of table name to {x, y}
     */
    moveTables(positions) {
        diagramRenderer.applyTablePositions(positions);
        this.commitTableMove();
    }

    /**
     * Align or distribute the selected tables.
     * @param {string} action - 'align-<left|centre|right|top|middle|bottom>' or
     *                          'distribute-<horizontal|vertical>'
     */
    arrangeSelection(action) {
        const rects = this.selectionRects();
        if (Object.keys(rects).length < 2) return;
        const [kind, how] = action.split('-');
        this.moveTables(
            kind === 'align' ? alignPositions(rects, how) : distributePositions(rects, how)
        );
    }

    /**
     * Move the selected tables by an offset, stopping at the canvas edge.
     * @param {number} dx - Horizontal offset
     * @param {number} dy - Vertical offset
     */
    nudgeSelection(dx, dy) {
        const positions = {};
        let moved = false;
        Object.entries(this.selectionRects()).forEach(([name, rect]) => {
            positions[name] = { x: Math.max(0, rect.x + dx), y: Math.max(0, rect.y + dy) };
            moved = moved || positions[name].x !== rect.x || positions[name].y !== rect.y;
        });
        // Already at the canvas edge: no move, so no empty undo step
        if (moved) this.moveTables(positions);
    }

    /**
     * Table names currently hidden inside a collapsed group — their stored
     * position is the group's own compacted position, not their own, so
     * callers that read positions must leave existing entries untouched.
     * @returns {Set<string>} Collapsed member table names
     */
    getCollapsedMemberTableNames() {
        return new Set(Object.keys(diagramRenderer._collapsedTableToGroup));
    }

    /**
     * Save current table positions
     */
    saveTablePositions() {
        stateManager.setState({ tablePositions: this.getCurrentTablePositions() });
    }

    /**
     * Redraw relationships
     * @param {Object} options - Forwarded to diagramRenderer.renderRelationships (e.g. onlyTable)
     */
    redrawRelationships(options = {}) {
        const settings = stateManager.get('settings');
        diagramRenderer.renderRelationships(settings.lineStyle, settings.showCardinality, options);
    }

    /**
     * Re-sync virtualization, relationships and minimap after the viewport
     * size changes without a pan/zoom (window resize, editor panel toggle/resize).
     */
    refreshViewport() {
        const zoom = stateManager.get('zoom') || CONFIG.CANVAS.DEFAULT_ZOOM;
        const pan = this.currentTransform || stateManager.get('pan') || { x: 0, y: 0 };
        this.applyCanvasTransform(zoom, pan);
        this.redrawRelationships();
        this.updateMinimap();
    }

    /**
     * Render diagram with current settings and refresh draggable bindings.
     * @param {Object} data - YAML object model
     * @param {Object} positions - Table positions
     * @param {string[]} [newNames] - When given, the post-render refit may only move these
     *     tables; the rest stay where the user put them
     */
    renderDiagram(data, positions, newNames = null) {
        const settings = stateManager.get('settings');
        const collapsedGroups = stateManager.get('collapsedGroups') || {};
        const zoom = stateManager.get('zoom') || CONFIG.CANVAS.DEFAULT_ZOOM;
        const pan = this.currentTransform || stateManager.get('pan') || { x: 0, y: 0 };
        const viewportRect = this.getViewportWorldRect(zoom, pan);
        diagramRenderer.render(data, positions, { ...settings, collapsedGroups, viewportRect });

        stateManager.setState({
            tables: Array.from(diagramRenderer.tables.values()),
            relationships: diagramRenderer.relationships,
        });

        this.makeDraggable();
        this._afterLayoutSameFocus(() => {
            this.refitTableDimensions(data, positions, newNames);
            this.updateMinimap();
        });
    }

    /**
     * Correct table positions once real DOM sizes are known. Layout runs
     * before tables are mounted, so estimated heights (e.g. for tables with
     * long wrapped descriptions) can undershoot the rendered size and leave
     * tables placed too close together.
     * @param {Object} data - YAML object model
     * @param {Object} positions - Positions used for the render just performed
     * @param {string[]} [newNames] - When given, the only tables that may move
     */
    refitTableDimensions(data, positions, newNames = null) {
        if (!diagramRenderer.measureAndCacheTableDimensions(data.tables)) return;

        if (newNames) {
            // Place the new tables again, now that their real sizes are known
            const kept = { ...positions };
            newNames.forEach(name => delete kept[name]);
            this.applyRefit(data, positions, {
                ...kept,
                ...layoutEngine.placeNewTables(kept, newNames, data.tables, data.groups),
            });
            return;
        }

        const groupMembers = {};
        const groupOf = {};
        const ungrouped = [];
        if (data.groups) {
            Object.keys(data.groups).forEach(groupKey => {
                // First listed group owns a shared table (matches the layout)
                const tables = (data.groups[groupKey].tables || []).filter(t => !groupOf[t]);
                groupMembers[groupKey] = tables;
                tables.forEach(tableName => {
                    groupOf[tableName] = groupKey;
                });
            });
            // Ungrouped tables share one collision key (so they still separate
            // from each other) but are not a group box: they are pushed out of
            // group boxes individually below.
            const ungroupedKey = layoutEngine.ungroupedKey(data.groups);
            Object.keys(positions).forEach(t => {
                if (!groupOf[t]) {
                    groupOf[t] = ungroupedKey;
                    ungrouped.push(t);
                }
            });
        }

        const collisionOptions = {};
        if (Object.keys(groupOf).length > 0) collisionOptions.groupOf = groupOf;
        if (layoutEngine.isLayeredLayout()) collisionOptions.axis = 'x';

        const corrected = JSON.parse(JSON.stringify(positions));
        if (layoutEngine.isLayeredLayout() && !data.groups) {
            layoutEngine.pushLayersDown(corrected, data.tables);
        }
        layoutEngine.resolveCollisions(corrected, data.tables, collisionOptions);
        if (data.groups) {
            layoutEngine._resolveGroupBoxOverlaps(corrected, data.tables, groupMembers);
            layoutEngine._pushUngroupedOutOfGroups(corrected, data.tables, groupMembers, ungrouped);
            layoutEngine.resolveCollisions(corrected, data.tables, collisionOptions);
            layoutEngine._pushUngroupedOutOfGroups(corrected, data.tables, groupMembers, ungrouped);
        }

        this.applyRefit(data, positions, corrected);
    }

    /**
     * Apply refitted positions, if any table actually moved.
     * @param {Object} data - YAML object model
     * @param {Object} positions - Positions before the refit
     * @param {Object} corrected - Positions after the refit
     */
    applyRefit(data, positions, corrected) {
        const moved = Object.keys(corrected).some(name => {
            const before = positions[name];
            const after = corrected[name];
            return (
                !before || Math.abs(before.x - after.x) > 0.5 || Math.abs(before.y - after.y) > 0.5
            );
        });
        if (!moved) return;

        diagramRenderer.applyTablePositions(corrected);
        stateManager.setState({ tablePositions: corrected }, undefined, false);
        this.makeDraggable();
        afterLayout(() => {
            if (data.groups) {
                diagramRenderer.refitGroups(data.groups);
            }
            this.redrawRelationships();
        });
    }

    // ──────────────────────────────────────────────
    // Minimap
    // ──────────────────────────────────────────────

    initMinimap() {
        const canvas = this.elements.minimapCanvas;
        if (!canvas) return;

        this._minimapCanvas = canvas;
        this._minimapCtx = canvas.getContext('2d');

        canvas.addEventListener('pointerdown', e => {
            this._minimapDragging = true;
            canvas.setPointerCapture?.(e.pointerId);
            this._panToMinimapPoint(e);
        });
        document.addEventListener('pointermove', e => {
            if (this._minimapDragging) this._panToMinimapPoint(e);
        });
        const endMinimapDrag = () => {
            this._minimapDragging = false;
        };
        document.addEventListener('pointerup', endMinimapDrag);
        document.addEventListener('pointercancel', endMinimapDrag);

        const toggleBtn = document.getElementById('minimapToggleBtn');
        if (toggleBtn) {
            toggleBtn.addEventListener('click', () => {
                this.elements.minimapContainer.classList.toggle('minimap-hidden');
            });
        }
    }

    _panToMinimapPoint(e) {
        if (!this._minimapInfo) return;
        const rect = this._minimapCanvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;

        const { scale, offsetX, offsetY, minX, minY } = this._minimapInfo;
        const worldX = (mx - offsetX) / scale + minX;
        const worldY = (my - offsetY) / scale + minY;

        const zoom = stateManager.get('zoom');
        const vw = this.elements.viewport.offsetWidth;
        const vh = this.elements.viewport.offsetHeight;
        const panX = vw / 2 - worldX * zoom;
        const panY = vh / 2 - worldY * zoom;

        this.setViewTransform(zoom, { x: panX, y: panY });
    }

    updateMinimap() {
        if (!this._minimapCtx) return;

        const ctx = this._minimapCtx;
        const canvas = this._minimapCanvas;
        const W = canvas.width;
        const H = canvas.height;

        ctx.clearRect(0, 0, W, H);

        const collapsedMembers = this.getCollapsedMemberTableNames();
        const tableNames = Array.from(diagramRenderer.tables.keys()).filter(
            name => !collapsedMembers.has(name)
        );
        if (tableNames.length === 0) return;

        let minX = Infinity,
            minY = Infinity,
            maxX = -Infinity,
            maxY = -Infinity;
        tableNames.forEach(name => {
            const rect = diagramRenderer.getTableRect(name);
            if (!rect) return;
            minX = Math.min(minX, rect.x);
            minY = Math.min(minY, rect.y);
            maxX = Math.max(maxX, rect.x + rect.width);
            maxY = Math.max(maxY, rect.y + rect.height);
        });

        const pad = 8;
        const contentW = Math.max(maxX - minX, 1);
        const contentH = Math.max(maxY - minY, 1);
        const scaleX = (W - pad * 2) / contentW;
        const scaleY = (H - pad * 2) / contentH;
        const scale = Math.min(scaleX, scaleY);
        const offsetX = pad + (W - pad * 2 - contentW * scale) / 2;
        const offsetY = pad + (H - pad * 2 - contentH * scale) / 2;

        this._minimapInfo = { scale, offsetX, offsetY, minX, minY };

        // Draw group backgrounds
        if (this.yamlData?.groups) {
            Object.values(this.yamlData.groups).forEach(gData => {
                if (!gData.tables?.length) return;
                let gMinX = Infinity,
                    gMinY = Infinity,
                    gMaxX = -Infinity,
                    gMaxY = -Infinity;
                gData.tables.forEach(tName => {
                    const rect = diagramRenderer.getTableRect(tName);
                    if (!rect) return;
                    gMinX = Math.min(gMinX, rect.x);
                    gMinY = Math.min(gMinY, rect.y);
                    gMaxX = Math.max(gMaxX, rect.x + (rect.width || 200));
                    gMaxY = Math.max(gMaxY, rect.y + (rect.height || 80));
                });
                if (!Number.isFinite(gMinX)) return;
                const color = gData.color || '#4a9eff';
                ctx.fillStyle = withAlpha(color, 0.16);
                ctx.strokeStyle = withAlpha(color, 0.6);
                ctx.lineWidth = 0.5;
                ctx.fillRect(
                    offsetX + (gMinX - minX - 20) * scale,
                    offsetY + (gMinY - minY - 20) * scale,
                    (gMaxX - gMinX + 40) * scale,
                    (gMaxY - gMinY + 40) * scale
                );
                ctx.strokeRect(
                    offsetX + (gMinX - minX - 20) * scale,
                    offsetY + (gMinY - minY - 20) * scale,
                    (gMaxX - gMinX + 40) * scale,
                    (gMaxY - gMinY + 40) * scale
                );
            });
        }

        // Draw table boxes
        ctx.fillStyle = 'rgba(74, 158, 255, 0.35)';
        ctx.strokeStyle = 'rgba(74, 158, 255, 0.85)';
        ctx.lineWidth = 0.5;
        tableNames.forEach(name => {
            const rect = diagramRenderer.getTableRect(name);
            if (!rect) return;
            const mx = offsetX + (rect.x - minX) * scale;
            const my = offsetY + (rect.y - minY) * scale;
            const mw = Math.max(rect.width * scale, 2);
            const mh = Math.max(rect.height * scale, 2);
            ctx.fillRect(mx, my, mw, mh);
            ctx.strokeRect(mx, my, mw, mh);
        });

        // Draw viewport indicator using live currentTransform
        const zoom = stateManager.get('zoom');
        const pan = this.currentTransform || stateManager.get('pan') || { x: 0, y: 0 };
        const viewportRect = this.getViewportWorldRect(zoom, pan);

        const vx = offsetX + (viewportRect.x - minX) * scale;
        const vy = offsetY + (viewportRect.y - minY) * scale;
        const vW = viewportRect.width * scale;
        const vH = viewportRect.height * scale;

        ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
        ctx.fillRect(vx, vy, vW, vH);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
        ctx.lineWidth = 1;
        ctx.strokeRect(vx, vy, vW, vH);
    }

    /**
     * Zoom/pan to fit all tables belonging to a group.
     * @param {string} groupKey
     */
    fitToGroup(groupKey) {
        const groupData = this.yamlData?.groups?.[groupKey];
        if (!groupData?.tables?.length) return;
        this.fitToTables(groupData.tables, `"${groupData.name || groupKey}"`);
    }

    /**
     * Zoom/pan to fit a set of tables.
     * @param {string[]} tableNames - Tables to fit
     * @param {string} label - What was fitted, for the toast
     */
    fitToTables(tableNames, label) {
        const tableRects = tableNames.map(t => diagramRenderer.getTableRect(t)).filter(Boolean);

        if (tableRects.length === 0) return;

        let minX = Infinity,
            minY = Infinity,
            maxX = -Infinity,
            maxY = -Infinity;
        tableRects.forEach(rect => {
            minX = Math.min(minX, rect.x);
            minY = Math.min(minY, rect.y);
            maxX = Math.max(maxX, rect.x + (rect.width || 200));
            maxY = Math.max(maxY, rect.y + (rect.height || 80));
        });

        const contentW = Math.max(maxX - minX, 1);
        const contentH = Math.max(maxY - minY, 1);
        const vw = this.elements.viewport.offsetWidth;
        const vh = this.elements.viewport.offsetHeight;
        const margin = 80;
        const zoom = Math.max(
            CONFIG.CANVAS.MIN_ZOOM,
            Math.min(
                (vw - margin * 2) / contentW,
                (vh - margin * 2) / contentH,
                CONFIG.CANVAS.MAX_ZOOM
            )
        );
        const panX = (vw - contentW * zoom) / 2 - minX * zoom;
        const panY = (vh - contentH * zoom) / 2 - minY * zoom;

        this.setViewTransform(zoom, { x: panX, y: panY });
        showToast(`Fitted to ${label}`, 'info', 1500);
    }

    /**
     * Recompute layout from current YAML and settings, then re-render.
     * @param {boolean} fitAfter - Whether to fit viewport after render
     */
    async relayoutFromData(fitAfter = false) {
        if (!this.yamlData) return;

        this._dropFocusMode();

        const settings = stateManager.get('settings');
        layoutEngine.setRenderSettings(settings);

        const positions = await this._calculatePositionsAsync(
            Object.keys(this.yamlData.tables),
            this.yamlData.tables,
            this.yamlData.groups
        );
        if (!positions) return; // superseded by a newer request

        stateManager.setState({ tablePositions: positions });
        this.renderDiagram(this.yamlData, positions);

        if (fitAfter) {
            this.fitToScreen(false, 0.25);
        }
    }

    /**
     * Capture current on-screen table positions.
     * @returns {Object} Positions map
     */
    getCurrentTablePositions() {
        const collapsedMembers = this.getCollapsedMemberTableNames();
        const previous = stateManager.get('tablePositions') || {};
        const currentNames = new Set(this.yamlData ? Object.keys(this.yamlData.tables) : []);
        const positions = {};

        currentNames.forEach(tableName => {
            if (previous[tableName]) positions[tableName] = previous[tableName];
        });

        diagramRenderer.tables.forEach((entry, tableName) => {
            if (collapsedMembers.has(tableName) || !currentNames.has(tableName)) return;
            const rect = diagramRenderer.getTableRect(tableName);
            if (rect) positions[tableName] = { x: rect.x, y: rect.y };
        });

        return positions;
    }

    /**
     * Re-render while preserving current manual table positions.
     */
    rerenderWithCurrentPositions() {
        if (!this.yamlData) return;

        // Live DOM positions are the focused layout; use the restored full layout instead
        const wasFocused = this._dropFocusMode();
        const livePositions = wasFocused ? {} : this.getCurrentTablePositions();
        const fallback = stateManager.get('tablePositions') || {};
        const positions = Object.keys(livePositions).length > 0 ? livePositions : fallback;

        stateManager.setState({ tablePositions: positions });
        this.renderDiagram(this.yamlData, positions);
        this.redrawRelationships();
    }

    /**
     * Persist current YAML object back to text stores (modal/editor/state).
     * @param {string|null} [patchedText] - Text to store instead of a re-dump
     * @param {boolean} [saveHistory=true] - Record an undo step
     */
    persistYamlFromData(patchedText = null, saveHistory = true) {
        if (!this.yamlData) return;

        const yamlText =
            patchedText ??
            jsyaml.dump(this.yamlData, {
                noRefs: true,
                lineWidth: -1,
            });

        stateManager.setState({ yamlData: yamlText }, yamlText, saveHistory);
        this.elements.yamlInput.value = yamlText;

        if (this.editorOpen) {
            this.editorSyncPaused = true;
            this.elements.editorTextarea.value = yamlText;
            this.editorSyncPaused = false;
        }
    }

    /**
     * Change theme
     */
    changeTheme(theme, silent = false) {
        document.body.setAttribute('data-theme', theme);
        stateManager.setState({ settings: { theme } });
        if (silent) return;
        showToast(`Theme changed to ${theme}`, 'info', 2000);
    }

    /**
     * Put the display settings for a diagram into effect: the file's `settings:` block where
     * it sets them, else the user's own preferences.
     * @param {Object} data - Parsed YAML model
     */
    applyYAMLSettingsOverrides(data) {
        const next = displaySettingsFor(data, stateManager.get('displayPrefs'));
        this.updateViewButtonLabel(next.isDetailedView);
        this.elements.columnDisplayModeSelect.value = next.columnDisplayMode;
        this.elements.maxVisibleColumnsInput.value = next.maxVisibleColumns;
        stateManager.setState({ settings: next });
    }

    /**
     * Record a display setting the user chose: it takes effect now and becomes their preference.
     * @param {Object} change - Changed keys of `displayPrefs`
     */
    setDisplayPreference(change) {
        stateManager.setState({ settings: change, displayPrefs: change });
    }

    /**
     * Toggle view mode
     */
    toggleView() {
        const settings = stateManager.get('settings');
        const isDetailed = !settings.isDetailedView;

        this.setDisplayPreference({ isDetailedView: isDetailed });
        this.relayoutFromData(false);
        this.updateViewButtonLabel(isDetailed);

        showToast(isDetailed ? 'Detailed view' : 'Simple view', 'info', 2000);
    }

    /**
     * Update header view button text to clarify active mode.
     * @param {boolean} isDetailed - Current detailed state
     */
    updateViewButtonLabel(isDetailed) {
        const btn = document.getElementById('viewBtn');
        if (!btn) return;
        btn.textContent = isDetailed ? 'View: Detailed' : 'View: Simple';
        btn.title = 'Toggle between detailed and simple table view';
    }

    /**
     * Explain panning controls in a visible, immediate way.
     */
    showPanHelp() {
        showToast(
            'Pan: drag empty background, or hold Space + drag, or use middle mouse drag',
            'info',
            5000
        );
    }

    /**
     * Change line style
     */
    changeLineStyle(style) {
        stateManager.setState({ settings: { lineStyle: style } });
        this.redrawRelationships();
        showToast(`Line style: ${style}`, 'info', 2000);
    }

    /**
     * Change layout
     */
    changeLayout(layout) {
        stateManager.setState({ settings: { layout } });
        layoutEngine.setLayoutType(layout);
        this.relayoutFromData(false);

        const option = [...this.elements.layoutSelect.options].find(o => o.value === layout);
        showToast(`Layout: ${option ? option.text : layout}`, 'info', 2000);
    }

    /**
     * Change spacing
     */
    changeSpacing(spacing) {
        stateManager.setState({ settings: { spacing } });
        layoutEngine.setSpacing(spacing);
        this.relayoutFromData(false);

        showToast(`Spacing: ${spacing}`, 'info', 2000);
    }

    /**
     * Change global column display mode.
     * @param {string} mode - all | key-ref-only
     */
    changeColumnDisplayMode(mode) {
        const normalizedMode = mode === 'key-ref-only' ? 'key-ref-only' : 'all';
        this.setDisplayPreference({ columnDisplayMode: normalizedMode });
        this.relayoutFromData(false);
        showToast(`Column mode: ${normalizedMode}`, 'info', 2000);
    }

    /**
     * Change max visible columns before table body scrolls.
     * @param {string|number} value - Requested max visible count
     */
    changeMaxVisibleColumns(value) {
        const parsed = Number.parseInt(value, 10);
        if (!Number.isFinite(parsed) || parsed <= 0) {
            this.elements.maxVisibleColumnsInput.value =
                stateManager.get('settings.maxVisibleColumns') ||
                DEFAULT_SETTINGS.maxVisibleColumns;
            showToast('Top columns must be a positive number', 'warning');
            return;
        }

        this.setDisplayPreference({ maxVisibleColumns: parsed });
        this.elements.maxVisibleColumnsInput.value = parsed;
        this.relayoutFromData(false);
        showToast(`Top visible columns: ${parsed}`, 'info', 2000);
    }

    /**
     * Apply per-table setting changes from table header controls and persist in YAML.
     * @param {Object} detail - Change detail from custom event
     */
    async applyTableViewSettingChange(detail) {
        if (!detail || !this.yamlData || !detail.tableName) return;

        const table = this.yamlData.tables?.[detail.tableName];
        if (!table) return;

        if (detail.setting === 'max_visible_columns' && detail.action === 'ask') {
            const result = await this.ask({
                title: `Visible rows in ${detail.tableName}`,
                message: 'Rows shown before the table scrolls. Leave blank to use the setting.',
                fields: [
                    {
                        name: 'rows',
                        label: 'Rows',
                        type: 'number',
                        value: String(table.view?.max_visible_columns ?? ''),
                    },
                ],
                validate: ({ rows }) =>
                    rows === '' || /^[1-9]\d*$/.test(rows) ? null : 'Enter a whole number above 0.',
            });
            if (!result) return;
            detail = { ...detail, value: result.rows === '' ? null : Number(result.rows) };
        }

        table.view = table.view || {};
        const edits = [];

        if (detail.setting === 'detail_mode') {
            const isDetailed = diagramRenderer.resolveTableViewSettings(table).isDetailedView;
            table.view.detail_mode = isDetailed ? 'simple' : 'detailed';
            edits.push(['detail_mode', table.view.detail_mode]);
        }

        if (detail.setting === 'column_mode' && detail.action === 'cycle') {
            const current = table.view.column_mode || 'inherit';
            let next;
            if (current === 'inherit') {
                next = 'all';
            } else if (current === 'all') {
                next = 'key-ref-only';
            } else {
                next = 'inherit';
            }

            if (next === 'inherit') {
                delete table.view.column_mode;
            } else {
                table.view.column_mode = next;
            }
            edits.push(['column_mode', next === 'inherit' ? null : next]);
        }

        if (detail.setting === 'max_visible_columns') {
            if (detail.value === null) {
                delete table.view.max_visible_columns;
                edits.push(['max_visible_columns', null]);
            } else {
                const parsed = Number.parseInt(detail.value, 10);
                if (Number.isFinite(parsed) && parsed > 0) {
                    table.view.max_visible_columns = parsed;
                    edits.push(['max_visible_columns', parsed]);
                }
            }
        }

        if (Object.keys(table.view).length === 0) {
            delete table.view;
        }

        // A relayout records the undo step (with the new YAML), so one change is one step
        const relayout = detail.setting !== 'detail_mode';
        this.persistTableViewEdits(detail.tableName, edits, !relayout);
        if (!relayout) {
            // Keep positions, then re-route once the table has its new height
            this.rerenderWithCurrentPositions();
            afterLayout(() => {
                diagramRenderer.refitGroups(this.yamlData.groups || {});
                this.redrawRelationships();
            });
        } else {
            this.relayoutFromData(false);
        }
        showToast(`Updated view settings for ${detail.tableName}`, 'success', 2000);
    }

    /**
     * Write per-table view edits into the YAML text in place so comments and
     * formatting survive; falls back to a full re-dump if the text can't be patched.
     * @param {string} tableName - Table whose view block changed
     * @param {Array<[string, (string|number|null)]>} edits - [key, value] pairs (null removes)
     * @param {boolean} [saveHistory=true] - Record an undo step for the YAML change
     */
    persistTableViewEdits(tableName, edits, saveHistory = true) {
        // Patch the loaded text, not the modal/editor box, which may hold unloaded pasted text
        let patched = stateManager.get('yamlData') || '';
        for (const [key, value] of edits) {
            patched = patched === null ? null : patchTableViewYaml(patched, tableName, key, value);
        }

        if (patched !== null) {
            try {
                const view = jsyaml.load(patched)?.tables?.[tableName]?.view;
                const expected = this.yamlData.tables[tableName].view;
                if (!edits.every(([key]) => view?.[key] === expected?.[key])) patched = null;
            } catch {
                patched = null;
            }
        }

        if (patched === null) {
            showToast(
                'Could not edit the YAML in place; comments and formatting were reset',
                'warning'
            );
        }
        this.persistYamlFromData(patched, saveHistory);
    }

    /**
     * Add, edit or delete a column from the table UI. Adding and editing open the table editor.
     * @param {Object} detail - {action: 'add'|'edit'|'delete', tableName, columnName}
     */
    async applyColumnEdit(detail) {
        const { action, tableName, columnName } = detail || {};
        if (!this.yamlData?.tables?.[tableName]) return;
        const findColumn = data =>
            data.tables[tableName].columns.find(column => column.name === columnName);
        // The diagram may still show columns from before an editor change
        if (action !== 'add' && !findColumn(this.yamlData)) return;

        if (action === 'add') {
            this.openTableEditor(tableName);
            this.tableEditor.addRow().name.focus();
        } else if (action === 'edit') {
            this.openTableEditor(tableName);
            this.tableEditor.rows.find(row => row.source === columnName)?.name.focus();
        } else if (action === 'delete') {
            const inUse = this.columnInUse(tableName, columnName);
            if (inUse) {
                showToast(inUse, 'warning', 6000);
                return;
            }
            const sure = await this.confirmAction(
                'Delete column',
                `Delete column ${tableName}.${columnName} from the YAML?`,
                'Delete'
            );
            if (!sure) return;
            this.commitSchemaEdit(
                data => {
                    const columns = data.tables[tableName].columns;
                    columns.splice(columns.indexOf(findColumn(data)), 1);
                },
                text => deleteColumnYaml(text, tableName, columnName),
                `Deleted column ${tableName}.${columnName}`
            );
        }
    }

    /**
     * Why a column can't be deleted, if a composite foreign key or an index needs it.
     * @param {string} tableName
     * @param {string} columnName
     * @returns {string|null}
     */
    columnInUse(tableName, columnName) {
        // A composite FK can't lose one of its columns, here or in the table it references
        const usedBy = Object.entries(this.yamlData.tables).flatMap(([name, t]) =>
            tableForeignKeys(t)
                .filter(fk => fk.tableLevel)
                .filter(
                    fk =>
                        (name === tableName && fk.columns.includes(columnName)) ||
                        (fk.refTable === tableName && fk.refColumns.includes(columnName))
                )
                .map(fk => `${name} (${fk.columns.join(', ')}) → ${fk.refTable}`)
        );
        if (usedBy.length > 0) {
            return `Can't delete ${tableName}.${columnName}: used by foreign key ${usedBy.join(', ')}`;
        }
        const indexedBy = tableIndexes(this.yamlData.tables[tableName])
            .filter(ix => ix.columns.includes(columnName))
            .map(ix => `${ix.name ? `${ix.name} ` : ''}(${ix.columns.join(', ')})`);
        if (indexedBy.length > 0) {
            return `Can't delete ${tableName}.${columnName}: used by index ${indexedBy.join(', ')}`;
        }
        return null;
    }

    /**
     * Open the table editor.
     * @param {string|null} tableName - Table to edit, or null for a new one
     * @param {{x: number, y: number}} [position] - Where a new table goes
     */
    openTableEditor(tableName, position = null) {
        this._newTablePosition = position;
        this.tableEditor.open({
            tableName,
            tables: this.yamlData.tables,
            enumNames: Object.keys(this.yamlData.enums || {}),
        });
        document.getElementById('tableEditorTitle').textContent =
            tableName === null ? 'New table' : `Edit table ${tableName}`;
        this.openModal(this.elements.tableEditorModal);
        this.tableEditor.nameInput.focus();
    }

    /**
     * Write the table editor's contents to the diagram and the YAML as one edit.
     */
    saveTableEditor() {
        const edit = this.tableEditor.read();
        if (!edit) return;
        const { name, description, columns, removed } = edit;
        const oldName = this.tableEditor.tableName;
        const setDescription = table => {
            if (description) table.description = description;
            else delete table.description;
        };
        const close = () => this.closeModal(this.elements.tableEditorModal);

        if (oldName === null) {
            const [first, ...rest] = columns;
            const position = this._newTablePosition;
            const added = this.commitSchemaEdit(
                data => {
                    data.tables[name] = {
                        columns: columns.map(c => ({ name: c.name, ...c.changes })),
                    };
                    setDescription(data.tables[name]);
                },
                text =>
                    [
                        t => addTableYaml(t, name, { name: first.name, type: first.changes.type }),
                        t => setColumnKeysYaml(t, name, first.name, first.changes),
                        ...rest.map(
                            c => t => addColumnYaml(t, name, { name: c.name, ...c.changes })
                        ),
                        t => setTableDescriptionYaml(t, name, description),
                    ].reduce((t, step) => t && step(t), text),
                `Added table ${name}`,
                positions => {
                    positions[name] = position;
                }
            );
            if (added) close();
            return;
        }

        const inUse = removed.map(column => this.columnInUse(oldName, column)).find(Boolean);
        if (inUse) {
            this.tableEditor.showError(inUse);
            return;
        }
        const oldNames = this.tableEditor.oldNames;
        const descriptionChanged = description !== this.tableEditor.oldDescription.trim();
        const columnsChanged =
            columns.length !== oldNames.length ||
            columns.some(
                (c, i) =>
                    c.source !== oldNames[i] ||
                    c.name !== c.source ||
                    Object.keys(c.changes).length > 0
            );
        if (name === oldName && !descriptionChanged && !columnsChanged) {
            close();
            return;
        }

        const saved = this.commitSchemaEdit(
            data => {
                if (columnsChanged) editColumnsData(data, oldName, columns);
                if (descriptionChanged) setDescription(data.tables[oldName]);
                if (name !== oldName) renameTableData(data, oldName, name);
            },
            text =>
                [
                    t => (columnsChanged ? editColumnsYaml(t, oldName, oldNames, columns) : t),
                    t =>
                        descriptionChanged ? setTableDescriptionYaml(t, oldName, description) : t,
                    t => (name !== oldName ? renameTableYaml(t, oldName, name) : t),
                ].reduce((t, step) => t && step(t), text),
            `Updated table ${name}`,
            positions => {
                if (name === oldName) return;
                if (positions[oldName]) positions[name] = positions[oldName];
                delete positions[oldName];
            }
        );
        if (!saved) return;
        close();
        // Search matches would point at a name that is gone
        if (name !== oldName && this._searchMatches.includes(oldName)) this.clearSearch();
    }

    /**
     * Open the editor for a new table where empty canvas was double-clicked.
     * @param {MouseEvent} e - dblclick on the canvas background
     */
    addTableAt(e) {
        if (!this.yamlData?.tables) {
            showToast('Load a diagram before adding tables', 'info');
            return;
        }
        if (this._focusedGroup || this._focusedTable || this._focusedView) {
            showToast('Leave focus mode to add a table', 'info');
            return;
        }
        const rect = this.elements.viewport.getBoundingClientRect();
        const zoom = stateManager.get('zoom') || CONFIG.CANVAS.DEFAULT_ZOOM;
        const pan = this.currentTransform || { x: 0, y: 0 };
        const position = {
            x: Math.round((e.clientX - rect.left - pan.x) / zoom),
            y: Math.round((e.clientY - rect.top - pan.y) / zoom),
        };

        this.openTableEditor(null, position);
    }

    /**
     * Edit a table or its description (in the table editor), delete it or move it to a group, from
     * the table header.
     * @param {Object} detail - {action: 'edit'|'delete'|'description'|'group', tableName}
     */
    async applyTableEdit(detail) {
        const { action, tableName } = detail || {};
        if (!this.yamlData?.tables?.[tableName]) return;

        if (action === 'edit') {
            this.openTableEditor(tableName);
        } else if (action === 'description') {
            this.openTableEditor(tableName);
            this.tableEditor.descriptionInput.focus();
        } else if (action === 'delete') {
            // Column and composite FKs from other tables; a self-reference doesn't block it
            const references = Object.entries(this.yamlData.tables).flatMap(([name, t]) =>
                name === tableName
                    ? []
                    : tableForeignKeys(t)
                          .filter(fk => fk.refTable === tableName)
                          .map(fk =>
                              fk.tableLevel
                                  ? `${name} (${fk.columns.join(', ')})`
                                  : `${name}.${fk.columns[0]}`
                          )
            );
            if (references.length > 0) {
                showToast(
                    `Can't delete ${tableName}: referenced by ${references.join(', ')}`,
                    'warning',
                    6000
                );
                return;
            }
            const sure = await this.confirmAction(
                'Delete table',
                `Delete table ${tableName} from the YAML? It is also removed from any groups and saved views.`,
                'Delete'
            );
            if (!sure) return;
            // Search matches would point at a table that is gone
            if (this._searchMatches.includes(tableName)) this.clearSearch();
            this.commitSchemaEdit(
                data => deleteTableData(data, tableName),
                text => deleteTableYaml(text, tableName),
                `Deleted table ${tableName}`,
                positions => {
                    delete positions[tableName];
                }
            );
        } else if (action === 'group') {
            this.assignTablesToGroup([tableName]);
        }
    }

    /**
     * Rename, recolour or delete a group from its title bar. Renaming changes the display
     * `name` only: the key, which collapsed state and focus mode use, is kept.
     * @param {'rename'|'color'|'delete'} action - Edit to make
     * @param {string} groupKey - Group key under `groups:`
     * @param {string} [value] - New colour, for 'color'
     */
    async applyGroupEdit(action, groupKey, value) {
        const group = this.yamlData?.groups?.[groupKey];
        if (!group) return;
        const label = group.name || groupKey;

        if (action === 'rename') {
            const result = await this.ask({
                title: 'Rename group',
                fields: [{ name: 'name', label: 'Name', value: label }],
                okLabel: 'Rename',
                validate: values => (values.name ? null : 'Enter a name.'),
            });
            const name = result?.name;
            if (!name || name === group.name) return;
            this.commitSchemaEdit(
                data => setGroupNameData(data, groupKey, name),
                text => setGroupNameYaml(text, groupKey, name),
                `Renamed group "${label}" to "${name}"`
            );
        } else if (action === 'color') {
            if (value.toLowerCase() === (group.color || '').toLowerCase()) return;
            this.commitSchemaEdit(
                data => setGroupColorData(data, groupKey, value),
                text => setGroupColorYaml(text, groupKey, value),
                `Changed the colour of "${label}"`
            );
        } else if (action === 'delete') {
            const sure = await this.confirmAction(
                'Delete group',
                `Delete group "${label}" from the YAML? Its tables stay on the diagram, ungrouped.`,
                'Delete'
            );
            if (!sure) return;
            const deleted = this.commitSchemaEdit(
                data => deleteGroupData(data, groupKey),
                text => deleteGroupYaml(text, groupKey),
                `Deleted group "${label}"`
            );
            // A later group with the same key shouldn't start collapsed
            const collapsed = { ...(stateManager.get('collapsedGroups') || {}) };
            if (deleted && groupKey in collapsed) {
                delete collapsed[groupKey];
                stateManager.setState({ collapsedGroups: collapsed }, undefined, false);
            }
        }
    }

    /**
     * Move tables to the group chosen in a dialog: an existing group, a new one (created with the
     * next unused colour, unless a group has that name already) or none. One edit and one undo
     * step however many tables move.
     * @param {string[]} tables - Table keys: one table's, or the search matches
     */
    async assignTablesToGroup(tables) {
        if (!this.yamlData || tables.length === 0) return;
        if (this._focusedGroup || this._focusedTable || this._focusedView) {
            showToast('Leave focus mode to change groups', 'info');
            return;
        }
        const groups = this.yamlData.groups || {};
        const groupsOf = table =>
            Object.keys(groups).filter(k => groups[k].tables?.includes(table));
        const what = tables.length === 1 ? tables[0] : `${tables.length} tables`;
        const current = tables.length === 1 ? groupsOf(tables[0])[0] : undefined;
        const [NONE, NEW] = ['none', 'new'];
        const keys = Object.keys(groups);
        const isNew = values => values.group === NEW;
        const result = await this.ask({
            title: `Move ${what} to a group`,
            fields: [
                {
                    name: 'group',
                    label: 'Group',
                    options: [
                        ...keys.map(key => [`key:${key}`, groups[key].name || key]),
                        [NEW, 'New group…'],
                        [NONE, 'No group'],
                    ],
                    value: keys.length > 0 ? `key:${current || keys[0]}` : NEW,
                },
                { name: 'name', label: 'New group name', showIf: isNew },
            ],
            okLabel: 'Move',
            validate: values => (isNew(values) && !values.name ? 'Enter a group name.' : null),
        });
        if (!result) return;
        const target =
            result.group === NEW
                ? keys.find(
                      key =>
                          key === result.name ||
                          (groups[key].name || key).toLowerCase() === result.name.toLowerCase()
                  )
                : keys.find(key => result.group === `key:${key}`) || null;
        const name = result.group === NEW ? result.name : target && (groups[target].name || target);
        const moving = tables.filter(table => {
            const inGroups = groupsOf(table);
            if (!name) return inGroups.length > 0;
            return !target || inGroups.length !== 1 || inGroups[0] !== target;
        });
        if (moving.length === 0) {
            showToast(name ? `Already in "${name}"` : `${what} is not in a group`, 'info');
            return;
        }

        // An empty group isn't drawn, so say so rather than have it vanish silently
        const emptied = Object.keys(groups)
            .filter(k => k !== target && groups[k].tables?.length > 0)
            .filter(k => groups[k].tables.every(t => moving.includes(t)))
            .map(k => `"${groups[k].name || k}"`);
        const note = emptied.length > 0 ? ` (${emptied.join(', ')} now empty)` : '';
        const moveAll = (text, groupKey) =>
            moving.reduce((t, table) => t && moveTableToGroupYaml(t, table, groupKey), text);
        // One table moved on its own is placed beside its new group, or out of its old box
        const position = tables.length === 1 ? this._groupMovePosition(tables[0], target) : null;
        const editPositions = position
            ? positions => {
                  positions[tables[0]] = position;
              }
            : null;

        if (name && !target) {
            const base =
                name
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, '_')
                    .replace(/^_+|_+$/g, '') || 'group';
            let key = base;
            for (let i = 2; key in groups; i++) key = `${base}_${i}`;
            const used = new Set(Object.values(groups).map(g => (g.color || '').toLowerCase()));
            const color =
                NEW_GROUP_COLORS.find(c => !used.has(c)) ||
                NEW_GROUP_COLORS[Object.keys(groups).length % NEW_GROUP_COLORS.length];
            const group = { name, color, tables: moving };
            this.commitSchemaEdit(
                data => {
                    moving.forEach(table => moveTableToGroupData(data, table, null));
                    addGroupData(data, key, group);
                },
                text => {
                    const ungrouped = moveAll(text, null);
                    return ungrouped && addGroupYaml(ungrouped, key, group);
                },
                `Created group "${name}"${note}`,
                editPositions
            );
            return;
        }
        this.commitSchemaEdit(
            data => moving.forEach(table => moveTableToGroupData(data, table, target)),
            text => moveAll(text, target),
            (target ? `Moved ${what} to "${groups[target].name || target}"` : `Ungrouped ${what}`) +
                note,
            editPositions
        );
    }

    /**
     * Where a table moving between groups goes: below the other tables of the group it joins,
     * else below the box of the group it leaves, so no box stretches across the diagram to
     * reach it or still covers it.
     * @param {string} tableName - Table that moves
     * @param {string|null} toKey - Group it joins, if an existing one
     * @returns {{x: number, y: number}|null} null to leave it where it is
     */
    _groupMovePosition(tableName, toKey) {
        const gap = 40;
        const groups = this.yamlData.groups || {};
        const rects = (toKey ? groups[toKey].tables : [])
            .filter(t => t !== tableName)
            .map(t => diagramRenderer.getTableRect(t))
            .filter(Boolean);
        if (rects.length > 0) {
            return {
                x: Math.round(Math.min(...rects.map(r => r.x))),
                y: Math.round(Math.max(...rects.map(r => r.y + r.height)) + gap),
            };
        }
        const fromKey = Object.keys(groups).find(k => groups[k].tables?.includes(tableName));
        const box = fromKey && diagramRenderer.tableGroups.get(fromKey);
        if (!box || box.collapsed) return null;
        return {
            x: box.element.offsetLeft,
            y: box.element.offsetTop + box.element.offsetHeight + gap,
        };
    }

    /**
     * Drag a rubber-band line from a column's FK handle; dropping it on another
     * column makes the source column a foreign key to it.
     * @param {PointerEvent} e - pointerdown on the handle
     * @param {HTMLElement} handle - The FK handle button
     */
    startForeignKeyDrag(e, handle) {
        e.stopPropagation();
        handle.setPointerCapture?.(e.pointerId);
        const source = handle.closest('.field');
        const rect = handle.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const overlay = createSVGElement('svg', { class: 'fk-drag-overlay' });
        const line = createSVGElement('line', { x1: x, y1: y, x2: x, y2: y });
        overlay.appendChild(line);
        document.body.appendChild(overlay);

        const move = ev => {
            if (ev.pointerId !== e.pointerId) return;
            line.setAttribute('x2', ev.clientX);
            line.setAttribute('y2', ev.clientY);
        };
        const finish = (ev, drop) => {
            if (ev.pointerId !== e.pointerId) return;
            document.removeEventListener('pointermove', move);
            document.removeEventListener('pointerup', up);
            document.removeEventListener('pointercancel', cancel);
            overlay.remove();
            if (!drop) return;
            const target = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.field');
            if (!target || target === source) return;
            this.addForeignKey(
                { table: source.dataset.table, column: source.dataset.field },
                { table: target.dataset.table, column: target.dataset.field }
            );
        };
        const up = ev => finish(ev, true);
        const cancel = ev => finish(ev, false);
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', up);
        document.addEventListener('pointercancel', cancel);
    }

    /**
     * Make `from` a foreign key to `to`, asking for the cardinality.
     * @param {{table: string, column: string}} from - FK column
     * @param {{table: string, column: string}} to - Referenced column
     */
    async addForeignKey(from, to) {
        const column = this.yamlData?.tables?.[from.table]?.columns.find(
            c => c.name === from.column
        );
        if (!column) return;
        const existing = column.foreign_key;
        const result = await this.ask({
            title: 'Foreign key',
            message:
                `${from.table}.${from.column} → ${to.table}.${to.column}` +
                (existing
                    ? `. This replaces its reference to ${existing.table}.${existing.column}.`
                    : ''),
            fields: [
                {
                    name: 'cardinality',
                    label: 'Cardinality',
                    options: CARDINALITIES.map(c => [c, c]),
                    value: CARDINALITIES.includes(existing?.cardinality)
                        ? existing.cardinality
                        : 'many-to-one',
                },
            ],
            okLabel: existing ? 'Replace' : 'Add',
        });
        if (!result) return;
        const { cardinality } = result;
        const fk = { table: to.table, column: to.column, cardinality };
        this.commitSchemaEdit(
            data => {
                const col = data.tables[from.table].columns.find(c => c.name === from.column);
                col.foreign_key = { ...col.foreign_key, ...fk };
            },
            text => setForeignKeyYaml(text, from.table, from.column, fk),
            `${from.table}.${from.column} → ${to.table}.${to.column} (${cardinality})`
        );
    }

    /**
     * Apply a schema edit to a copy of the model, validate it, write it into the YAML
     * text in place (falling back to a re-dump if the patch doesn't round-trip) and
     * re-render keeping positions. One edit is one undo step.
     * @param {Function} mutate - Changes the model copy
     * @param {Function} patch - (yamlText) => patched text, or null if it can't be patched
     * @param {string} message - Success toast
     * @param {Function} [editPositions] - Adjusts the table positions map (keyed by the old
     *     table names) for an added, renamed, deleted or regrouped table
     * @returns {boolean} Whether the edit was made
     */
    commitSchemaEdit(mutate, patch, message, editPositions = null) {
        // Don't overwrite editor text that hasn't been loaded yet
        if (
            this.editorOpen &&
            matchLineEndings(this.elements.editorTextarea.value, '').trim() !==
                matchLineEndings(stateManager.get('yamlData') || '', '').trim()
        ) {
            showToast('Apply or fix the YAML editor changes before editing the diagram', 'warning');
            return false;
        }
        let next = deepClone(this.yamlData);
        mutate(next);
        const validation = validateYAML(next);
        if (!validation.valid) {
            this.reportRejected('', validation.errors, {
                title: 'Edit not applied',
                note: 'This edit would make the schema invalid, so it was not applied.',
            });
            return false;
        }

        // Patch the loaded text, not the modal/editor box, which may hold unloaded pasted text
        let patched = patch(stateManager.get('yamlData') || '');
        try {
            const loaded = patched !== null && jsyaml.load(patched);
            if (sameData(loaded, next)) next = loaded;
            else patched = null;
        } catch {
            patched = null;
        }
        if (patched === null) {
            showToast(
                'Could not edit the YAML in place; comments and formatting were reset',
                'warning'
            );
        }

        if (editPositions) {
            // Positions are still keyed by the old names here; same sources as the re-render
            const wasFocused = this._dropFocusMode();
            const live = wasFocused ? {} : this.getCurrentTablePositions();
            const positions =
                Object.keys(live).length > 0 ? live : stateManager.get('tablePositions') || {};
            editPositions(positions);
            stateManager.setState({ tablePositions: positions }, undefined, false);
        }

        this.yamlData = next;
        // The re-render below records the undo step (with the new YAML)
        this.persistYamlFromData(patched, false);
        this.updateIssuesPanel();
        this.resetPathFinder();
        this.updateSchemaDiff();
        this.rerenderWithCurrentPositions();
        afterLayout(() => {
            diagramRenderer.refitGroups(this.yamlData.groups || {});
            this.redrawRelationships();
        });
        showToast(message, 'success', 2000);
        return true;
    }

    /**
     * Zoom in
     */
    zoomIn() {
        const currentZoom = stateManager.get('zoom');
        this.setZoom(currentZoom + CONFIG.CANVAS.ZOOM_STEP);
    }

    /**
     * Zoom out
     */
    zoomOut() {
        const currentZoom = stateManager.get('zoom');
        this.setZoom(currentZoom - CONFIG.CANVAS.ZOOM_STEP);
    }

    /**
     * Reset zoom to 100%
     */
    resetZoom() {
        this.setZoom(CONFIG.CANVAS.DEFAULT_ZOOM);
    }

    /**
     * Set zoom level (clamped), keeping a screen point fixed.
     * @param {number} zoom - Target zoom
     * @param {{x: number, y: number}} [anchor] - Point relative to the viewport; defaults to its centre
     */
    setZoom(zoom, anchor) {
        const current = stateManager.get('zoom') || CONFIG.CANVAS.DEFAULT_ZOOM;
        const pan = this.currentTransform || stateManager.get('pan') || { x: 0, y: 0 };
        const newZoom = clamp(zoom, CONFIG.CANVAS.MIN_ZOOM, CONFIG.CANVAS.MAX_ZOOM);
        const point = anchor || {
            x: this.elements.viewport.clientWidth / 2,
            y: this.elements.viewport.clientHeight / 2,
        };
        this.setViewTransform(newZoom, zoomAnchoredPan(current, pan, newZoom, point));
    }

    /**
     * Wheel / trackpad-pinch (ctrl+wheel) zoom anchored at the cursor.
     */
    handleWheel(e) {
        // Let a scroll-limited table body scroll its hidden columns until it hits an end
        const body = e.target.closest?.('.table-body');
        if (!e.ctrlKey && body && body.scrollHeight > body.clientHeight) {
            const atTop = body.scrollTop <= 0;
            const atBottom = body.scrollTop + body.clientHeight >= body.scrollHeight - 1;
            if ((e.deltaY < 0 && !atTop) || (e.deltaY > 0 && !atBottom)) return;
        }
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 16 : 1;
        const sensitivity = e.ctrlKey ? 0.01 : 0.002;
        const rect = this.elements.viewport.getBoundingClientRect();
        const zoom = stateManager.get('zoom') || CONFIG.CANVAS.DEFAULT_ZOOM;
        this.setZoom(zoom * Math.exp(-e.deltaY * unit * sensitivity), {
            x: e.clientX - rect.left,
            y: e.clientY - rect.top,
        });
    }

    /**
     * Fit diagram to screen
     */
    fitToScreen(showNotification = true, minZoomFloor = CONFIG.CANVAS.MIN_ZOOM) {
        const collapsedMembers = this.getCollapsedMemberTableNames();
        const tableNames = Array.from(diagramRenderer.tables.keys()).filter(
            name => !collapsedMembers.has(name)
        );
        if (tableNames.length === 0) return;

        let minX = Infinity,
            minY = Infinity,
            maxX = -Infinity,
            maxY = -Infinity;

        tableNames.forEach(tableName => {
            const rect = diagramRenderer.getTableRect(tableName);
            if (!rect) return;

            minX = Math.min(minX, rect.x);
            minY = Math.min(minY, rect.y);
            maxX = Math.max(maxX, rect.x + rect.width);
            maxY = Math.max(maxY, rect.y + rect.height);
        });

        const contentWidth = Math.max(maxX - minX, 1);
        const contentHeight = Math.max(maxY - minY, 1);
        const viewportWidth = this.elements.viewport.offsetWidth;
        const viewportHeight = this.elements.viewport.offsetHeight;

        const margin = 80;
        const zoomX = (viewportWidth - margin * 2) / contentWidth;
        const zoomY = (viewportHeight - margin * 2) / contentHeight;
        const clampedFloor = Math.max(CONFIG.CANVAS.MIN_ZOOM, Math.min(minZoomFloor, 1));
        const newZoom = Math.max(clampedFloor, Math.min(zoomX, zoomY, 1));

        const panX = (viewportWidth - contentWidth * newZoom) / 2 - minX * newZoom;
        const panY = (viewportHeight - contentHeight * newZoom) / 2 - minY * newZoom;

        this.setViewTransform(newZoom, { x: panX, y: panY });
        if (showNotification) {
            showToast('Fitted to screen', 'info', 2000);
        }
    }

    /**
     * Reset view
     */
    resetView() {
        this.setViewTransform(CONFIG.CANVAS.DEFAULT_ZOOM, { x: 0, y: 0 });
        showToast('View reset', 'info', 2000);
    }

    /**
     * Apply a consistent canvas transform where pan is in screen pixels.
     * @param {number} zoom - Zoom factor
     * @param {Object} pan - Pan offset in pixels
     */
    applyCanvasTransform(zoom, pan) {
        this.elements.canvas.style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`;

        if (diagramRenderer.virtualizationActive) {
            const changed = diagramRenderer.updateVirtualViewport(
                this.getViewportWorldRect(zoom, pan)
            );
            if (changed) {
                this.makeDraggable();
                if (this._activeHighlightTarget) {
                    diagramRenderer.highlightTable(this._activeHighlightTarget);
                }
                if (this._neighbourFilterActive && this._searchMatches.length > 0) {
                    this.applyNeighbourFilter(this._searchMatches[this._searchMatchIndex]);
                }
            }
        }
    }

    /**
     * Visible canvas area in world (unzoomed/unpanned) coordinates.
     * @param {number} zoom - Zoom factor
     * @param {Object} pan - Pan offset in pixels
     * @returns {Object} Rectangle {x, y, width, height}
     */
    getViewportWorldRect(zoom, pan) {
        const vw = this.elements.viewport.offsetWidth;
        const vh = this.elements.viewport.offsetHeight;
        return {
            x: -pan.x / zoom,
            y: -pan.y / zoom,
            width: vw / zoom,
            height: vh / zoom,
        };
    }

    /**
     * Undo any browser-initiated scroll of the (overflow: hidden) viewport.
     */
    resetViewportScroll() {
        const viewport = this.elements.viewport;
        if (viewport.scrollLeft !== 0) viewport.scrollLeft = 0;
        if (viewport.scrollTop !== 0) viewport.scrollTop = 0;
    }

    /**
     * Pan so a keyboard-focused element inside the canvas is visible, at the current zoom.
     * Uses canvas-local offsets (not getBoundingClientRect) so the canvas transition can't skew it.
     * @param {FocusEvent} e - focusin event
     */
    revealFocusedElement(e) {
        // Reset first: the browser has already scrolled the viewport by the time focus arrives
        this.resetViewportScroll();
        const el = e.target;
        const canvas = this.elements.canvas;
        let keyboard = false;
        try {
            keyboard = el.matches(':focus-visible');
        } catch {
            return;
        }
        if (!keyboard || !canvas.contains(el)) return;

        const rect = { x: 0, y: 0, width: el.offsetWidth, height: el.offsetHeight };
        for (let node = el; node && node !== canvas; node = node.offsetParent) {
            rect.x += node.offsetLeft;
            rect.y += node.offsetTop;
            const parent = node.offsetParent;
            if (parent && parent !== canvas) {
                // A scrolled table body shifts its children
                rect.x -= parent.scrollLeft;
                rect.y -= parent.scrollTop;
            }
        }
        const viewport = this.elements.viewport;
        const zoom = stateManager.get('zoom') || CONFIG.CANVAS.DEFAULT_ZOOM;
        const pan = this.currentTransform || stateManager.get('pan') || { x: 0, y: 0 };
        const next = panToRevealRect(zoom, pan, rect, {
            width: viewport.clientWidth,
            height: viewport.clientHeight,
        });
        if (next.x !== pan.x || next.y !== pan.y) this.setViewTransform(zoom, next);
    }

    /**
     * Update zoom and pan together and keep state/current transform synchronized.
     * @param {number} zoom - Zoom factor
     * @param {Object} pan - Pan offset in pixels
     */
    setViewTransform(zoom, pan) {
        this.currentTransform = { ...pan };
        stateManager.setState({
            zoom,
            pan: { ...pan },
        });
        this.applyCanvasTransform(zoom, pan);
        this.updateMinimap();
    }

    /**
     * Optimize layout
     */
    optimizeLayout() {
        if (!this.yamlData) return;

        const positions = stateManager.get('tablePositions');
        const workingPositions = JSON.parse(JSON.stringify(positions));
        const optimized = layoutEngine.optimizeLayout(
            workingPositions,
            this.yamlData.tables,
            diagramRenderer.relationships,
            this.yamlData.groups
        );

        // Apply optimized positions
        Object.keys(optimized).forEach(tableName => {
            const entry = diagramRenderer.tables.get(tableName);
            if (!entry) return;
            entry.position = optimized[tableName];
            if (entry.element) {
                entry.element.style.left = optimized[tableName].x + 'px';
                entry.element.style.top = optimized[tableName].y + 'px';
            }
        });

        stateManager.setState({ tablePositions: optimized });
        this.redrawRelationships();
        this.fitToScreen(false);
        showToast('Layout optimized', 'success');
    }

    /**
     * Whether a pointer target is empty canvas (or the connections overlay), not a table.
     * @param {Element} target - Event target
     * @returns {boolean}
     */
    isCanvasBackground(target) {
        return (
            target === this.elements.viewport ||
            target === this.elements.canvas ||
            target.id === 'connections' ||
            !!target.closest('#connections')
        );
    }

    /**
     * Start a rubber-band selection on Shift/Ctrl/Cmd+drag over empty canvas.
     * @param {PointerEvent} e - pointerdown on the viewport
     * @returns {boolean} True if a rubber band started (so no pan)
     */
    startMarquee(e) {
        if (this._pinch || e.button !== 0 || !(e.shiftKey || e.ctrlKey || e.metaKey)) {
            return false;
        }
        // A group's box counts as canvas here, so the band can start inside a group
        const onGroupBox = e.target.classList.contains('table-group');
        if (!this.isCanvasBackground(e.target) && !onGroupBox) return false;

        e.preventDefault();
        const rect = this.elements.viewport.getBoundingClientRect();
        const el = document.createElement('div');
        el.className = 'selection-marquee';
        this.elements.viewport.appendChild(el);
        this.elements.viewport.setPointerCapture?.(e.pointerId);
        this._marquee = {
            pointerId: e.pointerId,
            x: e.clientX - rect.left,
            y: e.clientY - rect.top,
            el,
        };
        this.updateMarquee(e);
        return true;
    }

    /**
     * Resize the rubber band to the pointer.
     * @param {PointerEvent} e - pointermove
     */
    updateMarquee(e) {
        const marquee = this._marquee;
        if (!marquee || e.pointerId !== marquee.pointerId) return;
        const rect = this.elements.viewport.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        marquee.box = {
            x: Math.min(marquee.x, x),
            y: Math.min(marquee.y, y),
            width: Math.abs(x - marquee.x),
            height: Math.abs(y - marquee.y),
        };
        marquee.el.style.left = `${marquee.box.x}px`;
        marquee.el.style.top = `${marquee.box.y}px`;
        marquee.el.style.width = `${marquee.box.width}px`;
        marquee.el.style.height = `${marquee.box.height}px`;
    }

    /**
     * Finish the rubber band: add the tables it touches to the selection.
     * @param {PointerEvent} e - pointerup / pointercancel
     */
    endMarquee(e) {
        const marquee = this._marquee;
        if (!marquee || e.pointerId !== marquee.pointerId) return;
        marquee.el.remove();
        this._marquee = null;

        const zoom = stateManager.get('zoom') || CONFIG.CANVAS.DEFAULT_ZOOM;
        const pan = this.currentTransform || { x: 0, y: 0 };
        const box = {
            x: (marquee.box.x - pan.x) / zoom,
            y: (marquee.box.y - pan.y) / zoom,
            width: marquee.box.width / zoom,
            height: marquee.box.height / zoom,
        };
        const collapsedMembers = this.getCollapsedMemberTableNames();
        const rects = {};
        diagramRenderer.tables.forEach((entry, name) => {
            if (!collapsedMembers.has(name)) rects[name] = diagramRenderer.getTableRect(name);
        });
        this.setSelection([...this._selection, ...tablesInBox(rects, box)]);
    }

    /**
     * Start panning
     */
    startPan(e) {
        if (this._pinch) return;

        const isMiddleClick = e.button === 1;
        const isPanModifier = this.spaceKeyDown;
        const isBackgroundTarget = this.isCanvasBackground(e.target);

        if (!isMiddleClick && !isPanModifier && !isBackgroundTarget) {
            return;
        }

        if (isMiddleClick || isPanModifier) {
            e.preventDefault();
        }

        this.beginPan(e.pointerId, e.clientX, e.clientY);
        // A plain click on empty canvas (no drag) clears the selection
        this._panClickClears = isBackgroundTarget && !isMiddleClick && !isPanModifier;
    }

    /**
     * Start a pan driven by one pointer.
     * @param {number} pointerId - Pointer that drives the pan
     * @param {number} x - Pointer clientX
     * @param {number} y - Pointer clientY
     */
    beginPan(pointerId, x, y) {
        this.isPanning = true;
        this._panPointerId = pointerId;
        this.elements.viewport.setPointerCapture?.(pointerId);
        this.panStart = { x, y };
        this._panClickClears = false;
        this.panOrigin = { ...this.currentTransform };
        this.elements.viewport.classList.add('panning');
    }

    /**
     * Handle panning
     */
    handlePan(e) {
        if (!this.isPanning || this.isDragging || e.pointerId !== this._panPointerId) return;

        const zoom = stateManager.get('zoom');
        this.currentTransform = {
            x: this.panOrigin.x + e.clientX - this.panStart.x,
            y: this.panOrigin.y + e.clientY - this.panStart.y,
        };

        // Move the canvas immediately; coalesce virtualization (mount/unmount + re-route) and minimap to one per frame
        this.elements.canvas.style.transform = `translate(${this.currentTransform.x}px, ${this.currentTransform.y}px) scale(${zoom})`;
        if (!this._panMinimapFrame) {
            this._panMinimapFrame = requestAnimationFrame(() => {
                this._panMinimapFrame = 0;
                this.applyCanvasTransform(stateManager.get('zoom'), this.currentTransform);
                this.updateMinimap();
            });
        }
    }

    /**
     * End panning
     * @param {PointerEvent} [e] - Releasing pointer; ignored unless it is the one driving the pan
     */
    endPan(e) {
        if (e && e.pointerId !== this._panPointerId) return;
        if (this.isPanning) {
            const moved = e
                ? Math.hypot(e.clientX - this.panStart.x, e.clientY - this.panStart.y)
                : 0;
            if (this._panClickClears && moved < 4) this.clearSelection();
            this.isPanning = false;
            this._panPointerId = null;
            this.elements.viewport.classList.remove('panning');
            stateManager.setState({ pan: { ...this.currentTransform } });
        }
    }

    /**
     * Track a non-mouse pointer pressed on the viewport; a second one starts a pinch.
     * (Mouse is excluded: it can never be a second finger and must not leave stale entries.)
     * @param {PointerEvent} e - pointerdown on the viewport
     */
    trackPointerDown(e) {
        if (e.pointerType === 'mouse') return;
        this._touchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this._touchPointers.size === 2) this.startPinch();
    }

    /**
     * Update a tracked pointer's position and apply the pinch if one is active.
     * @param {PointerEvent} e - pointermove
     */
    trackPointerMove(e) {
        const pointer = this._touchPointers.get(e.pointerId);
        if (!pointer) return;
        pointer.x = e.clientX;
        pointer.y = e.clientY;
        if (this._pinch) this.updatePinch();
    }

    /**
     * Forget a lifted pointer. If it ended a pinch, re-pinch with two remaining
     * fingers or resume panning with the last one from where it is now.
     * @param {PointerEvent} e - pointerup / pointercancel
     */
    trackPointerEnd(e) {
        if (!this._touchPointers.delete(e.pointerId)) return;
        if (!this._pinch?.ids.includes(e.pointerId)) return;

        this._pinch = null;
        if (this._touchPointers.size >= 2) {
            this.startPinch();
        } else if (this._touchPointers.size === 1) {
            const [id, pos] = [...this._touchPointers.entries()][0];
            this.beginPan(id, pos.x, pos.y);
        }
    }

    /**
     * Midpoint (relative to the viewport) and distance of the two pinching fingers.
     * @param {number[]} ids - Pointer ids of the pinching fingers
     * @returns {{mid: {x: number, y: number}, distance: number}} Gesture metrics
     */
    getPinchMetrics(ids) {
        const rect = this.elements.viewport.getBoundingClientRect();
        const a = this._touchPointers.get(ids[0]);
        const b = this._touchPointers.get(ids[1]);
        return {
            mid: { x: (a.x + b.x) / 2 - rect.left, y: (a.y + b.y) / 2 - rect.top },
            distance: Math.hypot(a.x - b.x, a.y - b.y),
        };
    }

    /**
     * Begin a two-finger pinch, cancelling any one-finger pan or table drag.
     */
    startPinch() {
        this.endPan();
        if (this.isDragging) this.endTableDrag();
        if (this._marquee) {
            this._marquee.el.remove();
            this._marquee = null;
        }

        const ids = [...this._touchPointers.keys()].slice(0, 2);
        const { mid, distance } = this.getPinchMetrics(ids);
        this._pinch = {
            ids,
            startZoom: stateManager.get('zoom') || CONFIG.CANVAS.DEFAULT_ZOOM,
            startPan: { ...(this.currentTransform || stateManager.get('pan') || { x: 0, y: 0 }) },
            startMid: mid,
            startDistance: Math.max(distance, 1),
        };
    }

    /**
     * Apply the current pinch: zoom around the gesture midpoint, following it as it moves.
     */
    updatePinch() {
        const pinch = this._pinch;
        const { mid, distance } = this.getPinchMetrics(pinch.ids);
        const next = pinchTransform(
            pinch.startZoom,
            pinch.startPan,
            pinch.startMid,
            mid,
            pinch.startDistance,
            distance,
            CONFIG.CANVAS.MIN_ZOOM,
            CONFIG.CANVAS.MAX_ZOOM
        );
        this.setViewTransform(next.zoom, next.pan);
    }

    /**
     * Handle keyboard shortcuts
     */
    handleKeyboard(e) {
        const typingInField =
            e.target.tagName === 'INPUT' ||
            e.target.tagName === 'TEXTAREA' ||
            e.target.tagName === 'SELECT';

        if (e.type === 'keydown' && e.code === 'Space') {
            if (typingInField) return;
            this.spaceKeyDown = true;
            this.elements.viewport.classList.add('pan-ready');
            return;
        }

        if (e.type === 'keyup' && e.code === 'Space') {
            if (typingInField) return;
            this.spaceKeyDown = false;
            this.elements.viewport.classList.remove('pan-ready');
            return;
        }

        // Only handle on keydown from here on
        if (e.type !== 'keydown') return;

        // Return early if any modal is open (but allow Escape through for closing modals)
        const anyModalOpen = document.querySelector('.modal.show');
        if (anyModalOpen && e.key !== 'Escape') return;

        // Ctrl+S: save YAML (write back to the opened file, else download). Also while
        // typing, so it works from the YAML editor
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            this.saveYaml();
            return;
        }

        // Don't handle shortcuts when typing in input fields
        if (typingInField) return;

        // Ctrl+Z: undo, Ctrl+Y / Ctrl+Shift+Z: redo
        if (e.ctrlKey || e.metaKey) {
            const key = e.key.toLowerCase();
            if (key === 'z' || key === 'y') {
                e.preventDefault();
                if (key === 'y' || e.shiftKey) {
                    stateManager.redo();
                } else {
                    stateManager.undo();
                }
                return;
            }
        }

        // Return early if any modifier key is held (prevents hijacking browser shortcuts)
        if (e.ctrlKey || e.metaKey || e.altKey) return;

        switch (e.key) {
            case '+':
            case '=':
                e.preventDefault();
                this.zoomIn();
                break;
            case '-':
                e.preventDefault();
                this.zoomOut();
                break;
            case '0':
                e.preventDefault();
                this.resetZoom();
                break;
            case 'f':
            case 'F':
                e.preventDefault();
                this.fitToScreen();
                break;
            case 'o':
            case 'O':
                e.preventDefault();
                this.optimizeLayout();
                break;
            case 'v':
            case 'V':
                e.preventDefault();
                this.toggleView();
                break;
            case 'e':
            case 'E':
                e.preventDefault();
                this.toggleEditor();
                break;
            case '?':
                e.preventDefault();
                this.elements.keyboardHelp.classList.toggle('show');
                break;
            case 'ArrowLeft':
            case 'ArrowRight':
            case 'ArrowUp':
            case 'ArrowDown': {
                // Arrow keys nudge the selected tables (Shift: 10px)
                if (this._selection.size === 0) break;
                e.preventDefault();
                const step = e.shiftKey ? 10 : 1;
                const dx = { ArrowLeft: -step, ArrowRight: step }[e.key] || 0;
                const dy = { ArrowUp: -step, ArrowDown: step }[e.key] || 0;
                this.nudgeSelection(dx, dy);
                break;
            }
        }
    }

    /**
     * Open the PNG export dialog
     */
    exportAsPNG() {
        if (!this.yamlData) {
            showToast('No diagram to export', 'warning');
            return;
        }
        this.openModal(this.elements.pngExportModal);
    }

    /**
     * Export the PNG with the options chosen in the dialog
     */
    confirmPNGExport() {
        this.closeModal(this.elements.pngExportModal);
        exportManager.exportAsPNG(this.exportFileName('.png'), {
            scale: Number(document.getElementById('pngScaleSelect').value),
            transparent: document.getElementById('pngTransparentCheckbox').checked,
        });
    }

    /**
     * Export as SVG
     */
    exportAsSVG() {
        exportManager.exportAsSVG(this.exportFileName('.svg'));
    }

    // ──────────────────────────────────────────────
    // Group focus / solo mode
    // ──────────────────────────────────────────────

    enterFocusMode(groupKey) {
        if (!this.yamlData?.groups?.[groupKey]) return;
        if (this._focusedGroup === groupKey) return;

        this._saveFocusRestorePoint();
        stateManager.setState({ focusedGroup: groupKey }, undefined, false);
        this._focusedGroup = groupKey;
        this._focusedTable = null;
        this._focusedView = null;
        this.refreshViewPicker();

        // Layout only the focused group's tables
        const groupData = this.yamlData.groups[groupKey];
        const groupTableKeys = (groupData.tables || []).filter(t => this.yamlData.tables[t]);
        const focusedTablesData = {};
        groupTableKeys.forEach(t => {
            focusedTablesData[t] = this.yamlData.tables[t];
        });

        const activeSettings = stateManager.get('settings');
        layoutEngine.setRenderSettings(activeSettings);

        const positions = this._layoutOnMainThread(groupTableKeys, focusedTablesData, null);
        this._renderFocusLayout(positions, { focusedGroup: groupKey }, groupData.name || groupKey);
    }

    /**
     * Show only a table and the tables one FK hop away, the table in the centre
     * and its neighbours on a ring around it. Shares the restore path with group focus.
     * @param {string} tableName - Table to centre on
     */
    enterTableFocusMode(tableName) {
        if (!this.yamlData?.tables?.[tableName]) return;
        if (this._focusedTable === tableName) return;

        this._saveFocusRestorePoint();
        stateManager.setState({ focusedGroup: null }, undefined, false);
        this._focusedGroup = null;
        this._focusedTable = tableName;
        this._focusedView = null;
        this.refreshViewPicker();

        const activeSettings = stateManager.get('settings');
        layoutEngine.setRenderSettings(activeSettings);

        const neighbours = layoutEngine.collectNeighbours(tableName, this.yamlData.tables);
        const positions = layoutEngine.calculateRadialLayout(
            tableName,
            neighbours,
            this.yamlData.tables
        );
        this._renderFocusLayout(
            positions,
            { focusedTables: [tableName, ...neighbours] },
            tableName
        );
    }

    /**
     * Capture the zoom/pan and full layout to restore on exit. Only done when
     * entering from the full diagram; switching focus keeps the original restore point.
     */
    _saveFocusRestorePoint() {
        if (this._focusedGroup || this._focusedTable || this._focusedView) return;
        // Save zoom/pan so we can restore on exit
        const zoom = stateManager.get('zoom');
        const pan = stateManager.get('pan') || { x: 0, y: 0 };
        stateManager.setState({ preFocusTransform: { zoom, pan } }, undefined, false);

        // Stash the full pre-focus layout so exitFocusMode can restore manual
        // arrangements instead of recalculating from scratch
        this._preFocusPositions = stateManager.get('tablePositions');
        stateManager.setState({ preFocusPositions: this._preFocusPositions }, undefined, false);
    }

    /**
     * Render a focus-mode layout, show the banner and fit it to the screen.
     * @param {Object} positions - Positions of the focused tables
     * @param {Object} focusSettings - Renderer focus option (focusedGroup or focusedTables)
     * @param {string} label - Name shown in the banner
     */
    _renderFocusLayout(positions, focusSettings, label) {
        const epoch = ++this._focusEpoch;
        // Keep the full map in state so autosave doesn't persist only the focused subset
        stateManager.setState(
            { tablePositions: { ...this._preFocusPositions, ...positions } },
            undefined,
            false
        );

        diagramRenderer.render(this.yamlData, positions, {
            ...stateManager.get('settings'),
            ...focusSettings,
        });
        this.makeDraggable();

        this.showFocusBanner(label);
        setTimeout(() => {
            if (epoch === this._focusEpoch) this.fitToScreen(false, 0.25);
        }, 150);
    }

    exitFocusMode() {
        const preFocus = stateManager.get('preFocusTransform');
        const restorePositions = this._preFocusPositions;
        stateManager.setState(
            { focusedGroup: null, preFocusTransform: null, preFocusPositions: null },
            undefined,
            false
        );
        this._focusedGroup = null;
        this._focusedTable = null;
        this._focusedView = null;
        this._focusEpoch++;
        this.hideFocusBanner();
        this.refreshViewPicker();

        if (!this.yamlData) return;

        let positions;
        if (restorePositions) {
            // Restore the manual arrangement instead of recalculating it away
            positions = restorePositions;
        } else {
            const activeSettings = stateManager.get('settings');
            layoutEngine.setRenderSettings(activeSettings);
            positions = this._layoutOnMainThread(
                Object.keys(this.yamlData.tables),
                this.yamlData.tables,
                this.yamlData.groups
            );
        }
        this._preFocusPositions = null;
        stateManager.setState({ tablePositions: positions }, undefined, false);
        this.renderDiagram(this.yamlData, positions);

        if (preFocus) {
            this._afterLayoutSameFocus(() => this.setViewTransform(preFocus.zoom, preFocus.pan));
        } else {
            this._afterLayoutSameFocus(() => this.fitToScreen(false, 0.25));
        }
    }

    /**
     * Leave focus mode without re-rendering, for callers that render the full
     * diagram themselves: restores the pre-focus layout and view, clears flags and banner.
     * @param {boolean} [restorePositions=true] - Write the pre-focus positions back into state
     * @returns {boolean} Whether focus mode was active
     */
    _dropFocusMode(restorePositions = true) {
        if (!this._focusedGroup && !this._focusedTable && !this._focusedView) return false;
        const preFocus = stateManager.get('preFocusTransform');
        if (restorePositions && this._preFocusPositions) {
            stateManager.setState({ tablePositions: this._preFocusPositions }, undefined, false);
        }
        stateManager.setState(
            { focusedGroup: null, preFocusTransform: null, preFocusPositions: null },
            undefined,
            false
        );
        this._focusedGroup = null;
        this._focusedTable = null;
        this._focusedView = null;
        this._preFocusPositions = null;
        this._focusEpoch++;
        this.hideFocusBanner();
        this.refreshViewPicker();
        if (preFocus) {
            this._afterLayoutSameFocus(() => this.setViewTransform(preFocus.zoom, preFocus.pan));
        }
        return true;
    }

    /**
     * afterLayout, skipped if focus mode was entered or left in the meantime —
     * the callback was computed for a view that is no longer shown (#154).
     * @param {Function} fn - Callback
     */
    _afterLayoutSameFocus(fn) {
        const epoch = this._focusEpoch;
        afterLayout(() => {
            if (epoch === this._focusEpoch) fn();
        });
    }

    showFocusBanner(groupName) {
        let banner = document.getElementById('focusModeBanner');
        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'focusModeBanner';
            banner.className = 'focus-mode-banner';
            document.querySelector('.diagram-container').appendChild(banner);
        }
        banner.textContent = '';
        const label = document.createElement('span');
        label.className = 'focus-mode-label';
        label.append('Focused: ');
        const strong = document.createElement('strong');
        strong.textContent = groupName;
        label.appendChild(strong);

        const exitBtn = document.createElement('button');
        exitBtn.id = 'focusModeExitBtn';
        exitBtn.className = 'btn btn-secondary btn-small focus-mode-exit-btn';
        exitBtn.textContent = '← Back to full diagram';

        banner.appendChild(label);
        banner.appendChild(exitBtn);
        banner.style.display = 'flex';
    }

    hideFocusBanner() {
        const banner = document.getElementById('focusModeBanner');
        if (banner) banner.style.display = 'none';
    }

    // ──────────────────────────────────────────────
    // Saved views (#149)
    // ──────────────────────────────────────────────

    /**
     * Show only a saved view's tables: at their saved positions when every table
     * has one, otherwise laid out afresh. Shares the restore path with group focus.
     * @param {string} viewKey - Key under `views:`
     */
    enterViewMode(viewKey) {
        const view = this.yamlData?.views?.[viewKey];
        if (!view || this._focusedView === viewKey) return;
        const tables = view.tables.filter(t => this.yamlData.tables[t]);
        if (tables.length === 0) {
            showToast(`View "${view.name || viewKey}" has no tables in this diagram`, 'warning');
            this.refreshViewPicker();
            return;
        }

        this._saveFocusRestorePoint();
        stateManager.setState({ focusedGroup: null }, undefined, false);
        this._focusedGroup = null;
        this._focusedTable = null;
        this._focusedView = viewKey;
        this.refreshViewPicker();

        const saved = view.positions || {};
        let positions = {};
        if (tables.every(t => saved[t])) {
            tables.forEach(t => {
                positions[t] = { x: saved[t].x, y: saved[t].y };
            });
        } else {
            const tablesData = {};
            tables.forEach(t => {
                tablesData[t] = this.yamlData.tables[t];
            });
            layoutEngine.setRenderSettings(stateManager.get('settings'));
            positions = this._layoutOnMainThread(tables, tablesData, null);
        }
        this._renderFocusLayout(positions, { focusedTables: tables }, view.name || viewKey);
    }

    /**
     * Save the tables on screen as a view in the YAML, with their current positions:
     * the given tables, else the tables shown in focus mode (group, table or view), otherwise
     * the search matches.
     * @param {string[]} [selected] - Tables to save, e.g. the selected tables
     */
    async saveCurrentView(selected = null) {
        if (!this.yamlData) return;
        let tables = [...this._searchMatches];
        if (selected) {
            tables = selected;
        } else if (this._focusedGroup) {
            // The renderer also holds stubs for outside tables; save just the group's own
            const groupTables = this.yamlData.groups[this._focusedGroup].tables || [];
            tables = groupTables.filter(t => this.yamlData.tables[t]);
        } else if (this._focusedTable || this._focusedView) {
            tables = [...diagramRenderer.tables.keys()];
        }
        if (tables.length === 0) {
            showToast('Focus a group or table, or search, to choose the tables to save', 'info');
            return;
        }

        const current = this.yamlData.views?.[this._focusedView];
        const result = await this.ask({
            title: 'Save view',
            message: `Save ${tables.length} table${tables.length === 1 ? '' : 's'} as a view.`,
            fields: [{ name: 'name', label: 'Name', value: current?.name || '' }],
            okLabel: 'Save',
            validate: values => (values.name ? null : 'Enter a name.'),
        });
        if (!result) return;
        const { name } = result;

        const { views, key } = upsertView(
            this.yamlData.views,
            name,
            tables,
            this.getCurrentTablePositions()
        );
        if (
            this.yamlData.views?.[key] &&
            key !== this._focusedView &&
            !(await this.confirmAction(
                'Replace view',
                `Replace the existing view "${views[key].name}"?`,
                'Replace'
            ))
        ) {
            return;
        }

        this.yamlData.views = views;
        this.persistViews();
        this.refreshViewPicker();
        this.enterViewMode(key);
        showToast(`Saved view "${views[key].name}"`, 'success', 2000);
    }

    /**
     * Remove the active view from the YAML and return to the full diagram.
     */
    async deleteCurrentView() {
        const key = this._focusedView;
        const view = key && this.yamlData?.views?.[key];
        if (!view) return;
        const sure = await this.confirmAction(
            'Delete view',
            `Delete the view "${view.name || key}" from the YAML?`,
            'Delete'
        );
        if (!sure) return;

        const views = { ...this.yamlData.views };
        delete views[key];
        this.yamlData.views = views;
        this.persistViews();
        this.exitFocusMode();
        showToast(`Deleted view "${view.name || key}"`, 'success', 2000);
    }

    /**
     * Write `views` into the YAML text in place so comments and formatting elsewhere
     * survive; falls back to a full re-dump if the patched text doesn't round-trip.
     */
    persistViews() {
        const views = this.yamlData.views;
        if (!views || Object.keys(views).length === 0) delete this.yamlData.views;
        const block = this.yamlData.views
            ? jsyaml.dump({ views }, { noRefs: true, lineWidth: -1, flowLevel: 4 })
            : null;

        let patched = replaceTopLevelYamlBlock(stateManager.get('yamlData') || '', 'views', block);
        try {
            if (JSON.stringify(jsyaml.load(patched)) !== JSON.stringify(this.yamlData)) {
                patched = null;
            }
        } catch {
            patched = null;
        }
        if (patched === null) {
            showToast(
                'Could not edit the YAML in place; comments and formatting were reset',
                'warning'
            );
        }
        this.persistYamlFromData(patched);
    }

    /**
     * Rebuild the view picker from the model and reflect the active view.
     */
    refreshViewPicker() {
        const select = this.elements.viewSelect;
        select.replaceChildren(new Option('All tables', ''));
        Object.entries(this.yamlData?.views || {}).forEach(([key, view]) => {
            select.add(new Option(view.name || key, key));
        });
        select.value = this._focusedView || '';
        this.elements.deleteViewBtn.disabled = !this._focusedView;
    }

    // ──────────────────────────────────────────────
    // Group collapse / expand
    // ──────────────────────────────────────────────

    toggleGroupCollapse(groupKey) {
        this._dropFocusMode();
        const collapsed = stateManager.get('collapsedGroups') || {};
        const isNowCollapsed = !collapsed[groupKey];
        stateManager.setState(
            { collapsedGroups: { ...collapsed, [groupKey]: isNowCollapsed } },
            undefined,
            false
        );

        const positions = stateManager.get('tablePositions') || {};
        this.renderDiagram(this.yamlData, positions);

        const groupName = this.yamlData.groups[groupKey].name || groupKey;
        showToast(
            isNowCollapsed ? `"${groupName}" collapsed` : `"${groupName}" expanded`,
            'info',
            1500
        );
    }

    /**
     * Last chosen SQL dialect, used by the SQL export dialog and Copy SQL
     */
    getSQLDialect() {
        const saved = stateManager.state.settings.sqlDialect;
        const options = [...this.elements.sqlDialectSelect.options];
        return options.some(o => o.value === saved) ? saved : 'postgresql';
    }

    /**
     * Open the SQL export dialog, preselecting the last chosen dialect
     */
    exportAsSQL() {
        if (!this.yamlData) {
            showToast('No diagram to export', 'warning');
            return;
        }
        this.elements.sqlDialectSelect.value = this.getSQLDialect();
        this.openModal(this.elements.sqlExportModal);
    }

    /**
     * Export SQL in the dialect chosen in the dialog and remember the choice
     */
    confirmSQLExport() {
        const dialect = this.elements.sqlDialectSelect.value;
        stateManager.setState({ settings: { sqlDialect: dialect } }, null, false);
        this.closeModal(this.elements.sqlExportModal);
        exportManager.exportAsSQL(this.yamlData, dialect, this.exportFileName('.sql'));
    }

    /**
     * Export as Mermaid erDiagram, warning about anything Mermaid can't represent
     */
    exportAsMermaid() {
        if (!this.yamlData) {
            showToast('No diagram to export', 'warning');
            return;
        }
        const { text, warnings } = mermaidConverter.toMermaid(this.yamlData);
        downloadFile(text, this.exportFileName('.mmd'), 'text/plain');
        showToast('Mermaid exported', 'success');
        warnings.forEach(w => showToast(w, 'warning', 8000));
    }

    /**
     * Export as DBML, warning about anything DBML can't represent
     */
    exportAsDBML() {
        if (!this.yamlData) {
            showToast('No diagram to export', 'warning');
            return;
        }
        const { text, warnings } = dbmlConverter.toDbml(this.yamlData);
        downloadFile(text, this.exportFileName('.dbml'), 'text/plain');
        showToast('DBML exported', 'success');
        warnings.forEach(w => showToast(w, 'warning', 8000));
    }

    /**
     * Export as PlantUML, warning about anything PlantUML can't represent
     */
    exportAsPlantUML() {
        if (!this.yamlData) {
            showToast('No diagram to export', 'warning');
            return;
        }
        const { text, warnings } = plantUmlConverter.toPlantUml(this.yamlData);
        downloadFile(text, this.exportFileName('.puml'), 'text/plain');
        showToast('PlantUML exported', 'success');
        warnings.forEach(w => showToast(w, 'warning', 8000));
    }

    /**
     * Export the data dictionary as Markdown or a standalone HTML page
     * @param {'md'|'html'} format
     */
    exportAsDictionary(format) {
        if (!this.yamlData) {
            showToast('No diagram to export', 'warning');
            return;
        }
        if (format === 'html') {
            const { text } = dataDictionaryGenerator.toHtml(this.yamlData);
            downloadFile(text, this.exportFileName('-dictionary.html'), 'text/html');
        } else {
            const { text } = dataDictionaryGenerator.toMarkdown(this.yamlData);
            downloadFile(text, this.exportFileName('-dictionary.md'), 'text/markdown');
        }
        showToast('Data dictionary exported', 'success');
    }

    /**
     * Copy a text export (sql | mermaid | dbml | plantuml) to the clipboard. Generates the
     * same text as the matching download, with the same warnings.
     */
    async copyExportText(format) {
        if (!this.yamlData) {
            showToast('No diagram to copy', 'warning');
            return;
        }
        let label;
        let text;
        let warnings = [];
        if (format === 'sql') {
            label = 'SQL';
            text = exportManager.generateSQL(
                this.yamlData.tables,
                this.getSQLDialect(),
                this.yamlData.enums
            );
        } else if (format === 'mermaid') {
            label = 'Mermaid';
            ({ text, warnings } = mermaidConverter.toMermaid(this.yamlData));
        } else if (format === 'dictionary') {
            label = 'Dictionary';
            ({ text, warnings } = dataDictionaryGenerator.toMarkdown(this.yamlData));
        } else if (format === 'plantuml') {
            label = 'PlantUML';
            ({ text, warnings } = plantUmlConverter.toPlantUml(this.yamlData));
        } else {
            label = 'DBML';
            ({ text, warnings } = dbmlConverter.toDbml(this.yamlData));
        }
        const ok = await copyToClipboard(text);
        showToast(
            ok ? `${label} copied to clipboard` : `Failed to copy ${label}`,
            ok ? 'success' : 'error'
        );
        if (ok) {
            warnings.forEach(w => showToast(w, 'warning', 8000));
        }
    }

    async copyShareLink() {
        const yaml = stateManager.get('yamlData');
        if (!yaml) {
            showToast('No diagram to share', 'warning');
            return;
        }
        const url = await exportManager.generateShareableURL(this.withLayout(yaml));
        if (!url) {
            showToast('Failed to generate share link', 'error');
            return;
        }
        const ok = await copyToClipboard(url);
        showToast(
            ok ? 'Share link copied to clipboard' : 'Failed to copy share link',
            ok ? 'success' : 'error'
        );
        if (url.length > MAX_SHARE_URL_LENGTH) {
            showToast(
                'Share link is very long (' +
                    Math.round(url.length / 1024) +
                    ' KB) and may not work in all browsers or apps',
                'warning',
                5000
            );
        }
    }

    // ──────────────────────────────────────────────
    // Schema Issues
    // ──────────────────────────────────────────────

    /**
     * Show or hide the schema issues panel.
     * @param {boolean} [open] - Force open/closed; toggles when omitted
     */
    toggleIssuesPanel(open = this.elements.issuesPanel.hidden) {
        // The path finder and schema diff share the same corner
        if (open) {
            this.togglePathPanel(false);
            this.toggleDiffPanel(false);
        }
        this.elements.issuesPanel.hidden = !open;
        this.elements.issuesBtn.setAttribute('aria-expanded', String(open));
    }

    /**
     * Re-run lintSchema on the current model and rebuild the issues list and count.
     */
    updateIssuesPanel(rejected = null) {
        const keep = this._keepRejected && !rejected;
        this._keepRejected = false;
        if (keep) {
            rejected = this._rejected;
        } else {
            this._rejectedToast?.dismiss();
            this._rejectedToast = null;
        }
        this._rejected = rejected;
        const findings = lintSchema(this.yamlData);
        const list = this.elements.issuesList;
        const rejectedCount = rejected ? rejected.errors.length : 0;
        this.elements.issuesCount.textContent = String(findings.length + rejectedCount);
        list.textContent = '';

        if (rejected) {
            const heading = document.createElement('h5');
            heading.className = 'issues-group-title';
            heading.id = 'issuesRejectedTitle';
            heading.textContent = `${rejected.title} (${rejectedCount})`;
            const note = document.createElement('p');
            note.className = 'issues-empty';
            note.textContent = rejected.note;
            const ul = document.createElement('ul');
            ul.className = 'issues-group';
            ul.setAttribute('aria-labelledby', heading.id);
            rejected.errors.forEach(message => {
                const li = document.createElement('li');
                li.className = 'issues-item severity-error issues-rejected-item';
                li.textContent = message;
                ul.appendChild(li);
            });
            list.append(heading, note, ul);
        }

        if (findings.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'issues-empty';
            empty.textContent = rejected
                ? 'No issues found in the open diagram.'
                : 'No issues found.';
            list.appendChild(empty);
            return;
        }

        ISSUE_GROUPS.forEach(([title, codes], index) => {
            const items = findings.filter(f => codes.includes(f.code));
            if (items.length === 0) return;

            const heading = document.createElement('h5');
            heading.className = 'issues-group-title';
            heading.id = `issuesGroup${index}`;
            heading.textContent = `${title} (${items.length})`;
            const ul = document.createElement('ul');
            ul.className = 'issues-group';
            ul.setAttribute('aria-labelledby', heading.id);

            items.forEach(finding => {
                const li = document.createElement('li');
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = `issues-item severity-${finding.severity}`;
                btn.dataset.table = finding.table;
                btn.textContent = finding.message;
                li.appendChild(btn);
                ul.appendChild(li);
            });
            list.append(heading, ul);
        });
    }

    /**
     * Report validation errors of text or an edit that was rejected: a toast with the first
     * error and the count, and every error in the issues panel.
     * @param {string} prefix - Put before the first error in the toast
     * @param {string[]} errors
     * @param {{title: string, note: string}} panel - Heading and explanation in the panel
     */
    reportRejected(prefix, errors, panel) {
        this.updateIssuesPanel({ ...panel, errors });
        const more = errors.length - 1;
        this._rejectedToast = showToast(
            prefix + errors[0] + (more > 0 ? ` (and ${more} more, see Issues)` : ''),
            'error'
        );
    }

    /**
     * Select and scroll to a table from the issues panel, via the table search.
     * @param {string} tableName
     */
    showIssueTable(tableName) {
        this.elements.tableSearchInput.value = `table:${tableName}`;
        this.onSearchInput();
        // The name can also be a substring of other tables; jump to the exact match
        const index = this._searchMatches.indexOf(tableName);
        if (index > 0) {
            this._searchMatchIndex = index;
            this.focusSearchMatch(index);
        }
    }

    // ──────────────────────────────────────────────
    // Join Path Finder
    // ──────────────────────────────────────────────

    /**
     * Show or hide the join path finder. Closing it also clears the path highlight.
     * @param {boolean} open
     */
    togglePathPanel(open) {
        if (!open) {
            if (!this.elements.pathPanel.hidden) this.clearJoinPath();
            this.elements.pathPanel.hidden = true;
            return;
        }
        this.toggleIssuesPanel(false);
        this.toggleDiffPanel(false);
        this.populatePathSelects();
        this.elements.pathPanel.hidden = false;
        this.elements.pathFromSelect.focus();
    }

    /**
     * Fill both table selects from the current model, keeping still-valid selections.
     */
    populatePathSelects() {
        const names = Object.keys(this.yamlData?.tables || {});
        [this.elements.pathFromSelect, this.elements.pathToSelect].forEach((select, i) => {
            const previous = select.value;
            select.textContent = '';
            names.forEach(name => select.add(new Option(name, name)));
            select.value = names.includes(previous)
                ? previous
                : names[Math.min(i, names.length - 1)];
        });
    }

    /**
     * Find the join path between the selected tables, list it, build the SQL and
     * highlight it. Focus mode is left first so the whole path is drawn.
     */
    showJoinPath() {
        const from = this.elements.pathFromSelect.value;
        const to = this.elements.pathToSelect.value;
        if (!this.yamlData || !from || !to) return;

        const path = findJoinPath(this.yamlData.tables, from, to);
        this.clearJoinPath();
        if (!path) {
            this.elements.pathStatus.textContent = `No FK path between ${from} and ${to}.`;
            return;
        }

        if (this._focusedGroup || this._focusedTable || this._focusedView) this.exitFocusMode();
        // The search filter shares the renderer's dimming; the path replaces it
        this.clearSearch();

        const hops = path.steps.length;
        this.elements.pathStatus.textContent =
            hops === 0 ? 'Same table: no joins needed.' : `${hops} join${hops === 1 ? '' : 's'}:`;
        const edgeKeys = new Set();
        path.steps.forEach(step => {
            const li = document.createElement('li');
            li.textContent = `${step.to} ON ${step.from}.${step.fromColumn} = ${step.to}.${step.toColumn}`;
            this.elements.pathSteps.appendChild(li);
            edgeKeys.add(
                step.fkTable === step.from
                    ? edgeKey(step.from, step.fromColumn, step.to, step.toColumn)
                    : edgeKey(step.to, step.toColumn, step.from, step.fromColumn)
            );
        });
        this.elements.pathSqlOutput.value = buildJoinSQL(path);
        diagramRenderer.setNeighbourFilter(new Set(path.tables), edgeKeys);
        this._joinPathActive = true;
    }

    /**
     * Remove the path highlight and results (the table selections are kept).
     */
    clearJoinPath() {
        this.elements.pathStatus.textContent = '';
        this.elements.pathSteps.textContent = '';
        this.elements.pathSqlOutput.value = '';
        if (this._joinPathActive) diagramRenderer.setNeighbourFilter(null);
        this._joinPathActive = false;
    }

    /**
     * The model changed: drop any stale path and refresh the table lists.
     */
    resetPathFinder() {
        this.clearJoinPath();
        if (!this.elements.pathPanel.hidden) this.populatePathSelects();
    }

    // ──────────────────────────────────────────────
    // Schema Diff
    // ──────────────────────────────────────────────

    /**
     * Show or hide the schema diff panel. Closing it keeps the highlights; Clear removes them.
     * @param {boolean} open
     */
    toggleDiffPanel(open) {
        if (!open) {
            this.elements.diffPanel.hidden = true;
            return;
        }
        this.toggleIssuesPanel(false);
        this.togglePathPanel(false);
        this.elements.diffDialect.textContent = this.getSQLDialect();
        // The SQL dialect may have changed since the last diff
        this.updateSchemaDiff();
        this.elements.diffPanel.hidden = false;
        this.elements.diffInput.focus();
    }

    /**
     * Parse the base schema text with the parser for its format.
     * @param {string} text
     * @param {string} [fileName] - Used to pick the format by extension
     * @returns {{tables: Object|null, enums?: Object, error: string|null}}
     */
    parseDiffBase(text, fileName) {
        try {
            const format = detectSchemaFormat(text, fileName);
            if (format === 'yaml') {
                const data = jsyaml.load(text);
                const validation = validateYAML(data);
                if (!validation.valid) return { tables: null, error: validation.errors[0] };
                return { tables: data.tables, enums: data.enums, error: null };
            }
            const parser = { sql: sqlParser, mermaid: mermaidConverter, dbml: dbmlConverter }[
                format
            ];
            const result = parser.parse(text);
            if (Object.keys(result.tables).length === 0) {
                return { tables: null, error: `no tables found in the ${format} text` };
            }
            // SQL goes through its YAML conversion, as on import
            const { tables, enums } =
                format === 'sql' ? jsyaml.load(sqlParser.toYAML(result)) : result;
            return { tables, enums, error: null };
        } catch (error) {
            return { tables: null, error: error.message };
        }
    }

    /**
     * Load the base schema from the panel and diff the current diagram against it.
     * @param {string} [fileName] - Name of a picked file, to pick the format by extension
     */
    runSchemaDiff(fileName) {
        const text = this.elements.diffInput.value.trim();
        if (!text) {
            showToast('Paste or choose the base schema to compare against', 'warning');
            return;
        }
        if (!this.yamlData) {
            showToast('Load a diagram first', 'warning');
            return;
        }
        const { tables, enums, error } = this.parseDiffBase(text, fileName);
        if (error) {
            this.elements.diffStatus.textContent = `Could not read the base schema: ${error}`;
            return;
        }
        this._diffBase = { tables, enums };
        this.updateSchemaDiff();
    }

    /**
     * Re-diff the current model against the loaded base and rebuild the change
     * list, migration SQL and diagram highlights. No-op when no base is loaded.
     */
    updateSchemaDiff() {
        if (!this._diffBase || !this.yamlData) return;
        const diff = diffSchemas(this._diffBase, this.yamlData);
        const dialect = this.getSQLDialect();
        diagramRenderer.setDiffHighlights(diffMarks(diff));
        this.elements.diffDialect.textContent = dialect;
        this.elements.diffSqlOutput.value = generateMigrationSQL(
            diff,
            this.yamlData.tables,
            dialect,
            exportManager,
            this.yamlData.enums
        );

        const list = this.elements.diffList;
        list.textContent = '';
        if (!hasChanges(diff)) {
            this.elements.diffStatus.textContent = 'No differences found.';
            return;
        }
        const count =
            diff.addedTables.length + diff.removedTables.length + diff.changedTables.length;
        const enums = [
            ...diff.enums.added.map(name => ({ table: name, details: ['added'] })),
            ...diff.enums.removed.map(name => ({ table: name, details: ['removed'] })),
            ...diff.enums.changed.map(e => ({ table: e.name, details: [describeEnumChange(e)] })),
        ];
        const counts = [
            count && `${count} table${count === 1 ? '' : 's'}`,
            enums.length && `${enums.length} enum${enums.length === 1 ? '' : 's'}`,
        ].filter(Boolean);
        this.elements.diffStatus.textContent = `${counts.join(' and ')} differ:`;

        const section = (title, kind, entries) => {
            if (entries.length === 0) return;
            const heading = document.createElement('h5');
            heading.className = 'issues-group-title';
            heading.textContent = `${title} (${entries.length})`;
            const ul = document.createElement('ul');
            ul.className = 'issues-group';
            entries.forEach(({ table, details }) => {
                const li = document.createElement('li');
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = `issues-item diff-${kind}`;
                // Removed tables and enums are not on the diagram, so there is nothing to jump to
                if (kind === 'removed' || kind === 'enum') btn.disabled = true;
                else btn.dataset.table = table;
                btn.textContent = table;
                if (details.length) {
                    const small = document.createElement('span');
                    small.className = 'diff-details';
                    small.textContent = details.join('; ');
                    btn.appendChild(small);
                }
                li.appendChild(btn);
                ul.appendChild(li);
            });
            list.append(heading, ul);
        };

        section(
            'Added tables',
            'added',
            diff.addedTables.map(table => ({ table, details: [] }))
        );
        section(
            'Changed tables',
            'changed',
            diff.changedTables.map(t => ({
                table: t.name,
                details: [
                    ...t.addedColumns.map(c => `+ ${c}`),
                    ...t.removedColumns.map(c => `− ${c} (removed)`),
                    ...t.changedColumns.map(
                        c => `${c.name}: ${c.changes.map(describeChange).join(', ')}`
                    ),
                    ...t.addedForeignKeys.map(fk => `+ FK ${describeForeignKey(fk)}`),
                    ...t.removedForeignKeys.map(fk => `− FK ${describeForeignKey(fk)} (removed)`),
                    ...t.addedIndexes.map(ix => `+ index ${describeIndex(ix)}`),
                    ...t.removedIndexes.map(ix => `− index ${describeIndex(ix)} (removed)`),
                    ...(t.description ? ['description changed'] : []),
                ],
            }))
        );
        section(
            'Removed tables',
            'removed',
            diff.removedTables.map(table => ({ table, details: [] }))
        );
        section('Enums', 'enum', enums);
    }

    /**
     * Forget the base schema and remove the diff highlights and results.
     */
    clearSchemaDiff() {
        this._diffBase = null;
        diagramRenderer.setDiffHighlights(null);
        this.elements.diffStatus.textContent = '';
        this.elements.diffList.textContent = '';
        this.elements.diffSqlOutput.value = '';
    }

    // ──────────────────────────────────────────────
    // Table Search
    // ──────────────────────────────────────────────

    onSearchInput() {
        const query = this.elements.tableSearchInput.value.trim().toLowerCase();

        if (!query) {
            this.clearSearch();
            return;
        }

        const result = searchTables(this.yamlData?.tables, query);
        this._searchMatches = result.tables;
        this._searchColumnMatches = result.columns;
        diagramRenderer.setColumnMatches(result.columns);
        this._searchMatchIndex = 0;

        const count = this._searchMatches.length;
        this.elements.searchResultCount.textContent =
            count === 0 ? 'No results' : `${count} result${count === 1 ? '' : 's'}`;
        this.elements.clearSearchBtn.style.display = 'inline-flex';
        this.elements.searchNeighboursBtn.style.display = count > 0 ? 'inline-flex' : 'none';
        this.elements.searchFocusBtn.style.display = count > 0 ? 'inline-flex' : 'none';
        this.elements.searchGroupBtn.style.display = count > 0 ? 'inline-flex' : 'none';

        if (count > 0) {
            this.focusSearchMatch(0);
        } else {
            this._activeHighlightTarget = null;
            this.elements.searchResultCount.title = '';
            diagramRenderer.clearHighlights();
            if (this._neighbourFilterActive) {
                this.applyNeighbourFilter(null);
            }
        }
    }

    cycleSearchMatch() {
        if (this._searchMatches.length === 0) return;
        this._searchMatchIndex = (this._searchMatchIndex + 1) % this._searchMatches.length;
        this.focusSearchMatch(this._searchMatchIndex);
    }

    focusSearchMatch(index) {
        const tableName = this._searchMatches[index];
        if (!tableName) return;

        this._activeHighlightTarget = tableName;
        diagramRenderer.highlightTable(tableName);

        if (this._neighbourFilterActive) {
            this.applyNeighbourFilter(tableName);
        }

        this.panToTable(tableName);

        const count = this._searchMatches.length;
        const columns = this._searchColumnMatches[tableName] || [];
        const columnHint = columns.length
            ? ` · ${columns.slice(0, 3).join(', ')}${columns.length > 3 ? '…' : ''}`
            : '';
        this.elements.searchResultCount.textContent = `${index + 1}/${count}${columnHint}`;
        this.elements.searchResultCount.title = columns.join(', ');
    }

    panToTable(tableName) {
        const rect = diagramRenderer.getTableRect(tableName);
        if (!rect) return;

        const viewportW = this.elements.viewport.offsetWidth;
        const viewportH = this.elements.viewport.offsetHeight;

        const currentZoom = stateManager.get('zoom');
        const zoom = Math.max(currentZoom, 0.6);

        const panX = viewportW / 2 - (rect.x + rect.width / 2) * zoom;
        const panY = viewportH / 2 - (rect.y + rect.height / 2) * zoom;

        this.setViewTransform(zoom, { x: panX, y: panY });
    }

    toggleNeighbourFilter() {
        this._neighbourFilterActive = !this._neighbourFilterActive;
        this.elements.searchNeighboursBtn.classList.toggle('active', this._neighbourFilterActive);

        if (this._neighbourFilterActive && this._searchMatches.length > 0) {
            this.applyNeighbourFilter(this._searchMatches[this._searchMatchIndex]);
        } else {
            this.applyNeighbourFilter(null);
        }
    }

    applyNeighbourFilter(tableName) {
        // Search dimming replaces any join path highlight
        this._joinPathActive = false;
        if (!tableName) {
            diagramRenderer.setNeighbourFilter(null);
            return;
        }

        // Derive neighbours from the full relationship list (not rendered paths) so
        // a neighbour that's currently off-screen/unmounted is still included.
        const neighbourSet = new Set([tableName]);
        diagramRenderer.relationships.forEach(rel => {
            if (rel.from === tableName || rel.to === tableName) {
                neighbourSet.add(rel.from);
                neighbourSet.add(rel.to);
            }
        });

        diagramRenderer.setNeighbourFilter(neighbourSet);
    }

    clearSearch() {
        this.elements.tableSearchInput.value = '';
        this.elements.searchResultCount.textContent = '';
        this.elements.searchResultCount.title = '';
        this.elements.clearSearchBtn.style.display = 'none';
        this.elements.searchNeighboursBtn.style.display = 'none';
        this.elements.searchNeighboursBtn.classList.remove('active');
        this.elements.searchFocusBtn.style.display = 'none';
        this.elements.searchGroupBtn.style.display = 'none';

        this._searchMatches = [];
        this._searchColumnMatches = {};
        this._searchMatchIndex = 0;
        this._neighbourFilterActive = false;
        this._activeHighlightTarget = null;

        diagramRenderer.clearHighlights();
        diagramRenderer.setColumnMatches(null);
        this.applyNeighbourFilter(null);
    }
}

// Initialize app when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    const app = new ERDiagramApp();
    app.init();

    // Make app globally accessible for debugging
    window.erDiagramApp = app;
});
